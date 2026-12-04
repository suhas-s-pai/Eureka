import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { inspectionSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

router.get('/', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('inspections')
      .select(`
        *,
        master_issue:master_issues(id, issue_code, title, locality, status, risk_score),
        inspector:profiles(id, full_name, role)
      `)
      .order('inspected_at', { ascending: false })
      .limit(100);

    if (error) throw error;
    return sendSuccess(res, 'Inspections retrieved', { inspections: data });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = inspectionSchema.parse(req.body);

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('id, status, verification_status')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      const { data: inspection, error } = await supabaseAdmin
        .from('inspections')
        .insert({
          ...parsed,
          inspector_id: req.profile.id,
          inspector_role: req.profile.role,
        })
        .select('*')
        .single();

      if (error) throw error;

      // Update verification_status and status on master_issue
      const statusMap = {
        verified: { verification_status: 'field_verified', status: 'verified' },
        needs_more_evidence: { verification_status: 'urgent_verification_needed', status: 'awaiting_verification' },
        rejected: { verification_status: 'rejected', status: 'rejected_with_reason' },
        emergency_escalated: { verification_status: 'field_verified', status: 'awaiting_approval', is_emergency: true },
      };

      await supabaseAdmin
        .from('master_issues')
        .update(statusMap[parsed.verification_result])
        .eq('id', parsed.master_issue_id);

      // Re-run intelligence engine to reflect verified evidence confidence
      const assessment = await assessMasterIssueRisk(parsed.master_issue_id);

      await logAudit({
        user: req.profile,
        action: `INSPECTION_${parsed.verification_result.toUpperCase()}`,
        entityType: 'inspection',
        entityId: inspection.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: {
          verification_result: parsed.verification_result,
          estimated_repair_cost: parsed.estimated_repair_cost,
        },
        reason: parsed.physical_observations,
      });

      return sendSuccess(res, 'Inspection recorded and issue reassessed', { inspection, assessment }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
