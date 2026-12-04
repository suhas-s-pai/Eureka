import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { overridePrioritySchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk, generateRepairSchedulePlan } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

// Automatic priority queue (ranked by emergency -> risk_score)
router.get('/queue', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { department_id, jurisdiction_id, category_id, priority_level, verification_status } = req.query;

    let query = supabaseAdmin
      .from('master_issues')
      .select(`
        *,
        category:issue_categories(id, name, slug),
        department:departments(id, name, code),
        jurisdiction:jurisdictions(id, name, code, authority_name),
        latest_assessment:risk_assessments(*)
      `)
      .not('status', 'in', '("community_verification","resolved","rejected_with_reason")')
      .order('is_emergency', { ascending: false })
      .order('risk_score', { ascending: false })
      .limit(100);

    if (department_id) query = query.eq('department_id', department_id);
    if (jurisdiction_id) query = query.eq('jurisdiction_id', jurisdiction_id);
    if (category_id) query = query.eq('category_id', category_id);
    if (priority_level) query = query.eq('priority_level', priority_level);
    if (verification_status) query = query.eq('verification_status', verification_status);

    const { data, error } = await query;
    if (error) throw error;

    // Keep only latest assessment per issue for clean response
    const queue = (data || []).map((item) => {
      const sorted = (item.latest_assessment || []).sort(
        (a, b) => new Date(b.assessed_at) - new Date(a.assessed_at)
      );
      return {
        ...item,
        latest_assessment: sorted[0] || null,
      };
    });

    return sendSuccess(res, 'Explainable priority queue retrieved', { queue });
  } catch (err) {
    return next(err);
  }
});

// Recalculate risk & confidence for a master issue
router.post('/recalculate/:id', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const assessment = await assessMasterIssueRisk(req.params.id);
    if (!assessment) throw new AppError('Master issue not found', 404);
    return sendSuccess(res, 'Risk assessment recalculated', { assessment });
  } catch (err) {
    return next(err);
  }
});

// Authorized Priority Override (requires mandatory reason + full audit history)
router.post(
  '/override/:id',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = overridePrioritySchema.parse(req.body);
      const issueId = req.params.id;

      const { data: issue, error: fetchErr } = await supabaseAdmin
        .from('master_issues')
        .select('*')
        .eq('id', issueId)
        .single();

      if (fetchErr || !issue) throw new AppError('Master issue not found', 404);

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('master_issues')
        .update({
          risk_score: parsed.risk_score,
          priority_level: parsed.priority_level,
          recommended_action: parsed.recommended_action,
          is_emergency: parsed.priority_level === 'emergency' || issue.is_emergency,
        })
        .eq('id', issueId)
        .select('*')
        .single();

      if (updErr) throw updErr;

      await supabaseAdmin.from('risk_assessments').insert({
        master_issue_id: issueId,
        scoring_version: 'MANUAL-OVERRIDE',
        risk_score: parsed.risk_score,
        evidence_confidence: issue.evidence_confidence,
        priority_level: parsed.priority_level,
        recommended_action: parsed.recommended_action,
        is_emergency: parsed.priority_level === 'emergency',
        calculation_breakdown: { override: true },
        explanation_reasons: [`Manual override by ${req.profile.full_name} (${req.profile.role}): ${parsed.reason}`],
        is_override: true,
        override_by: req.profile.id,
        override_reason: parsed.reason,
        previous_score: issue.risk_score,
        previous_recommendation: issue.recommended_action,
      });

      await logAudit({
        user: req.profile,
        action: 'PRIORITY_OVERRIDE',
        entityType: 'master_issue',
        entityId: issueId,
        relatedIssueId: issueId,
        previousValue: {
          risk_score: issue.risk_score,
          priority_level: issue.priority_level,
          recommended_action: issue.recommended_action,
        },
        newValue: {
          risk_score: parsed.risk_score,
          priority_level: parsed.priority_level,
          recommended_action: parsed.recommended_action,
        },
        reason: parsed.reason,
      });

      return sendSuccess(res, 'Priority override recorded with audit trail', { issue: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Get active scoring configuration & criteria
router.get('/scoring-config', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('scoring_configurations')
      .select('*, scoring_criteria(*)')
      .order('effective_date', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Scoring configurations retrieved', { configurations: data });
  } catch (err) {
    return next(err);
  }
});

// Rule-based resource-aware repair scheduling plan
router.get('/schedule-plan', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const [{ data: issues }, { data: teams }, { data: budgets }] = await Promise.all([
      supabaseAdmin
        .from('master_issues')
        .select('*')
        .not('status', 'in', '("community_verification","resolved","rejected_with_reason")')
        .order('is_emergency', { ascending: false })
        .order('risk_score', { ascending: false }),
      supabaseAdmin.from('maintenance_teams').select('*'),
      supabaseAdmin.from('budgets').select('*'),
    ]);

    const plan = generateRepairSchedulePlan({
      issues: issues || [],
      teams: teams || [],
      budgets: budgets || [],
    });

    return sendSuccess(res, 'Resource-aware repair schedule plan generated', { plan });
  } catch (err) {
    return next(err);
  }
});

export default router;
