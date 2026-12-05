import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { overridePrioritySchema, emergencyEscalationSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import {
  assessMasterIssueRisk,
  evaluateIssueIntelligence,
  generateRepairSchedulePlan,
} from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';
import { createAndDispatchNotification } from '../services/notificationService.js';

const router = express.Router();

// Automatic explainable priority queue (ranked by emergency -> risk_score)
router.get('/queue', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const {
      department_id,
      jurisdiction_id,
      category_id,
      priority_level,
      verification_status,
      search,
      include_pending_community = 'true',
    } = req.query;

    let query = supabaseAdmin
      .from('master_issues')
      .select(`
        *,
        category:issue_categories(id, name, slug),
        department:departments(id, name, code),
        jurisdiction:jurisdictions(id, name, code, authority_name),
        media:report_media(id, public_url, media_type),
        latest_assessment:risk_assessments(*)
      `)
      .not('status', 'in', '("resolved","rejected_with_reason")')
      .order('is_emergency', { ascending: false })
      .order('risk_score', { ascending: false })
      .limit(100);

    if (include_pending_community === 'false') {
      query = query.neq('status', 'community_verification');
    }
    if (department_id) query = query.eq('department_id', department_id);
    if (jurisdiction_id) query = query.eq('jurisdiction_id', jurisdiction_id);
    if (category_id) query = query.eq('category_id', category_id);
    if (priority_level) query = query.eq('priority_level', priority_level);
    if (verification_status) query = query.eq('verification_status', verification_status);
    if (search) {
      query = query.or(
        `issue_code.ilike.%${search}%,title.ilike.%${search}%,locality.ilike.%${search}%,address.ilike.%${search}%`
      );
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = Array.isArray(data) ? data : [];
    const issueIds = rows.map((r) => r.id).filter(Boolean);
    const distinctReportersByIssue = new Map();

    if (issueIds.length > 0) {
      const { data: repRows } = await supabaseAdmin
        .from('reports')
        .select('master_issue_id, reporter_id')
        .in('master_issue_id', issueIds);

      for (const r of repRows || []) {
        if (!r?.master_issue_id || !r?.reporter_id) continue;
        if (!distinctReportersByIssue.has(r.master_issue_id)) {
          distinctReportersByIssue.set(r.master_issue_id, new Set());
        }
        distinctReportersByIssue.get(r.master_issue_id).add(r.reporter_id);
      }
    }

    const queue = rows.map((item) => {
      const sortedAssessments = (item.latest_assessment || []).sort(
        (a, b) => new Date(b.assessed_at) - new Date(a.assessed_at)
      );
      const latest = sortedAssessments[0] || null;
      const distinctCount = distinctReportersByIssue.has(item.id)
        ? distinctReportersByIssue.get(item.id).size
        : 0;
      const fallbackEval = latest ? null : evaluateIssueIntelligence(item);
      const breakdown = latest?.calculation_breakdown || fallbackEval?.calculation_breakdown || {};
      const reasons = latest?.explanation_reasons || fallbackEval?.explanation_reasons || [];

      return {
        ...item,
        distinct_citizen_confirmations: distinctCount,
        eligible_for_government_review:
          item.status === 'community_verification' ? distinctCount >= 2 : true,
        unknown_factors: breakdown.unknown_factors || [],
        emergency_triggers: reasons.filter((r) => String(r).startsWith('Emergency trigger:')),
        latest_assessment: latest
          ? latest
          : {
              scoring_version: 'BASELINE-HEURISTIC',
              risk_score: item.risk_score,
              evidence_confidence: item.evidence_confidence,
              priority_level: item.priority_level,
              recommended_action: item.recommended_action,
              calculation_breakdown: breakdown,
              explanation_reasons: reasons,
            },
        assessment_count: sortedAssessments.length,
      };
    });

    return sendSuccess(res, 'Explainable priority queue retrieved', { queue });
  } catch (err) {
    return next(err);
  }
});

// Assessment & Escalation History for a master issue
router.get('/history/:id', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const issueId = req.params.id;
    const [{ data: assessments, error: assErr }, { data: audits }] = await Promise.all([
      supabaseAdmin
        .from('risk_assessments')
        .select('*')
        .eq('master_issue_id', issueId)
        .order('assessed_at', { ascending: false }),
      supabaseAdmin
        .from('audit_logs')
        .select('*')
        .eq('related_issue_id', issueId)
        .in('action', [
          'PRIORITY_OVERRIDE',
          'EMERGENCY_ESCALATED',
          'EMERGENCY_ACKNOWLEDGED',
          'EMERGENCY_CLEARED',
        ])
        .order('created_at', { ascending: false }),
    ]);

    if (assErr) throw assErr;
    return sendSuccess(res, 'Intelligence history retrieved', {
      assessments: assessments || [],
      escalation_history: audits || [],
    });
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

// Authorized Emergency Escalation / Acknowledge / Clear (never automatically overrides government decision)
router.post(
  '/escalate/:id',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = emergencyEscalationSchema.parse(req.body);
      const issueId = req.params.id;

      const { data: issue, error: fetchErr } = await supabaseAdmin
        .from('master_issues')
        .select('*')
        .eq('id', issueId)
        .single();

      if (fetchErr || !issue) throw new AppError('Master issue not found', 404);

      let updates = {};
      let auditAction = 'EMERGENCY_ACKNOWLEDGED';
      let assessmentNote = '';

      if (parsed.action === 'escalate') {
        updates = {
          is_emergency: true,
          emergency_reason: parsed.reason.trim(),
          priority_level: 'emergency',
          recommended_action: 'immediate_safety_escalation',
        };
        auditAction = 'EMERGENCY_ESCALATED';
        assessmentNote = `Manual emergency escalation by ${req.profile.full_name}: ${parsed.reason.trim()}`;
      } else if (parsed.action === 'acknowledge') {
        updates = {
          is_emergency: true,
          emergency_reason: issue.emergency_reason || parsed.reason.trim(),
        };
        auditAction = 'EMERGENCY_ACKNOWLEDGED';
        assessmentNote = `Emergency acknowledged by ${req.profile.full_name}: ${parsed.reason.trim()}`;
      } else {
        updates = {
          is_emergency: false,
          emergency_reason: null,
          priority_level: issue.risk_score >= 82 ? 'critical' : issue.risk_score >= 65 ? 'high' : 'medium',
          recommended_action: issue.risk_score >= 65 ? 'priority_repair' : 'scheduled_maintenance',
        };
        auditAction = 'EMERGENCY_CLEARED';
        assessmentNote = `Emergency flag cleared by ${req.profile.full_name}: ${parsed.reason.trim()}`;
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('master_issues')
        .update(updates)
        .eq('id', issueId)
        .select('*')
        .single();

      if (updErr) throw updErr;

      await supabaseAdmin.from('risk_assessments').insert({
        master_issue_id: issueId,
        scoring_version: 'EMERGENCY-DECISION',
        risk_score: updated.risk_score,
        evidence_confidence: updated.evidence_confidence,
        priority_level: updated.priority_level,
        recommended_action: updated.recommended_action,
        is_emergency: updated.is_emergency,
        calculation_breakdown: { escalation_action: parsed.action },
        explanation_reasons: [assessmentNote],
        is_override: true,
        override_by: req.profile.id,
        override_reason: parsed.reason.trim(),
        previous_score: issue.risk_score,
        previous_recommendation: issue.recommended_action,
      });

      if (parsed.action === 'escalate') {
        const { data: admins } = await supabaseAdmin
          .from('profiles')
          .select('id')
          .in('role', [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER])
          .eq('account_status', 'active');
        for (const adm of admins || []) {
          await createAndDispatchNotification(supabaseAdmin, {
            user_id: adm.id,
            title: `Manual Emergency Escalation: ${issue.issue_code}`,
            message: `${req.profile.full_name} escalated ${issue.issue_code}: ${parsed.reason.trim()}`,
            type: 'emergency',
            related_issue_id: issueId,
            metadata: { action_url: '/gov/intelligence' },
          });
        }
      }

      await logAudit({
        user: req.profile,
        action: auditAction,
        entityType: 'master_issue',
        entityId: issueId,
        relatedIssueId: issueId,
        previousValue: {
          is_emergency: issue.is_emergency,
          emergency_reason: issue.emergency_reason,
          priority_level: issue.priority_level,
        },
        newValue: updates,
        reason: parsed.reason.trim(),
      });

      return sendSuccess(res, 'Emergency escalation state updated', { issue: updated });
    } catch (err) {
      return next(err);
    }
  }
);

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
