import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import {
  createWorkOrderSchema,
  assignWorkOrderSchema,
  workProgressSchema,
  repairVerificationSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

// ============================================================================
// RESOURCES (Teams, Equipment) & BUDGETS
// ============================================================================
router.get('/resources/teams', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('maintenance_teams')
      .select('*, department:departments(id, name, code), skills:team_skills(*)')
      .order('name', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Maintenance teams retrieved', { teams: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/resources/equipment', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('equipment')
      .select('*, department:departments(id, name), team:maintenance_teams(id, name)')
      .order('code', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Equipment retrieved', { equipment: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/budgets', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('budgets')
      .select('*, department:departments(id, name, code)')
      .order('fiscal_year', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Department budgets retrieved', { budgets: data });
  } catch (err) {
    return next(err);
  }
});

// ============================================================================
// WORK ORDERS & REPAIR WORKFLOW
// ============================================================================
router.get('/work-orders', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    let query = supabaseAdmin
      .from('work_orders')
      .select(`
        *,
        master_issue:master_issues(id, issue_code, title, locality, risk_score, priority_level, is_emergency),
        department:departments(id, name, code),
        assignments:work_order_assignments(*, team:maintenance_teams(id, name)),
        progress:work_progress(*),
        verifications:repair_verifications(*)
      `)
      .order('created_at', { ascending: false });

    // Contractors only see work orders assigned to them
    if (req.profile.role === ROLES.CONTRACTOR) {
      query = query.eq('contractor_id', req.profile.id);
    }

    const { data, error } = await query;
    if (error) throw error;
    return sendSuccess(res, 'Work orders retrieved', { work_orders: data });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/work-orders',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const parsed = createWorkOrderSchema.parse(req.body);

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('id, department_id, issue_code')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      const deptId = parsed.department_id || issue.department_id;
      const { data: budget } = await supabaseAdmin
        .from('budgets')
        .select('id')
        .eq('department_id', deptId)
        .maybeSingle();

      const { data: wo, error } = await supabaseAdmin
        .from('work_orders')
        .insert({
          master_issue_id: parsed.master_issue_id,
          department_id: deptId,
          budget_id: budget?.id || null,
          created_by: req.profile.id,
          approved_by: req.profile.id,
          title: parsed.title,
          work_description: parsed.work_description,
          estimated_cost: parsed.estimated_cost,
          approved_budget: parsed.approved_budget ?? parsed.estimated_cost,
          status: 'work_order_created',
          start_date: parsed.start_date || null,
          target_completion_date: parsed.target_completion_date || null,
        })
        .select('*')
        .single();

      if (error) throw error;

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'work_order_created' })
        .eq('id', parsed.master_issue_id);

      await logAudit({
        user: req.profile,
        action: 'WORK_ORDER_CREATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: { work_order_code: wo.work_order_code, estimated_cost: wo.estimated_cost },
      });

      return sendSuccess(res, 'Work order created successfully', { work_order: wo }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/work-orders/:id/assign',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const parsed = assignWorkOrderSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin
        .from('work_orders')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (!wo) throw new AppError('Work order not found', 404);

      const { data: assignment, error } = await supabaseAdmin
        .from('work_order_assignments')
        .insert({
          work_order_id: wo.id,
          team_id: parsed.team_id || null,
          contractor_id: parsed.contractor_id || null,
          assigned_by: req.profile.id,
          notes: parsed.notes || null,
        })
        .select('*')
        .single();

      if (error) throw error;

      await supabaseAdmin
        .from('work_orders')
        .update({
          status: 'assigned',
          contractor_id: parsed.contractor_id || wo.contractor_id,
        })
        .eq('id', wo.id);

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'assigned' })
        .eq('id', wo.master_issue_id);

      await logAudit({
        user: req.profile,
        action: 'WORK_ORDER_ASSIGNED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { team_id: parsed.team_id, contractor_id: parsed.contractor_id },
      });

      return sendSuccess(res, 'Work order assigned', { assignment });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/work-orders/:id/progress',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.DEPARTMENT_OFFICER, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const parsed = workProgressSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin
        .from('work_orders')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (!wo) throw new AppError('Work order not found', 404);

      const { data: progress, error } = await supabaseAdmin
        .from('work_progress')
        .insert({
          work_order_id: wo.id,
          updated_by: req.profile.id,
          progress_percent: parsed.progress_percent,
          status_note: parsed.status_note,
          materials_used: parsed.materials_used,
          actual_cost_incurred: parsed.actual_cost_incurred,
        })
        .select('*')
        .single();

      if (error) throw error;

      // Never mark issue as 'resolved' on contractor submission — moves to 'awaiting_repair_verification'
      const newStatus = parsed.mark_completed || parsed.progress_percent === 100
        ? 'awaiting_repair_verification'
        : 'in_progress';

      await supabaseAdmin
        .from('work_orders')
        .update({
          status: newStatus,
          actual_cost: Number(wo.actual_cost || 0) + Number(parsed.actual_cost_incurred || 0),
          actual_completion_date: newStatus === 'awaiting_repair_verification' ? new Date().toISOString().slice(0, 10) : null,
        })
        .eq('id', wo.id);

      await supabaseAdmin
        .from('master_issues')
        .update({ status: newStatus })
        .eq('id', wo.master_issue_id);

      await logAudit({
        user: req.profile,
        action: newStatus === 'awaiting_repair_verification' ? 'REPAIR_SUBMITTED_FOR_VERIFICATION' : 'WORK_PROGRESS_UPDATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { progress_percent: parsed.progress_percent, status: newStatus },
        reason: parsed.status_note,
      });

      return sendSuccess(res, 'Repair progress recorded', { progress, status: newStatus });
    } catch (err) {
      return next(err);
    }
  }
);

// Independent Repair Verification (Inspector / Supervisor / Officer)
router.post(
  '/work-orders/:id/verify',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = repairVerificationSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin
        .from('work_orders')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (!wo) throw new AppError('Work order not found', 404);

      const { data: verification, error } = await supabaseAdmin
        .from('repair_verifications')
        .insert({
          work_order_id: wo.id,
          master_issue_id: wo.master_issue_id,
          verified_by: req.profile.id,
          verification_status: parsed.verification_status,
          observations: parsed.observations,
        })
        .select('*')
        .single();

      if (error) throw error;

      const isApproved = parsed.verification_status === 'approved_resolved';
      const nextStatus = isApproved ? 'resolved' : 'reopened';

      await supabaseAdmin
        .from('work_orders')
        .update({ status: nextStatus })
        .eq('id', wo.id);

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('reopened_count')
        .eq('id', wo.master_issue_id)
        .single();

      await supabaseAdmin
        .from('master_issues')
        .update({
          status: nextStatus,
          resolved_at: isApproved ? new Date().toISOString() : null,
          reopened_count: isApproved ? issue?.reopened_count || 0 : (issue?.reopened_count || 0) + 1,
        })
        .eq('id', wo.master_issue_id);

      await logAudit({
        user: req.profile,
        action: isApproved ? 'REPAIR_VERIFIED_RESOLVED' : 'REPAIR_REJECTED_REOPENED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { status: nextStatus },
        reason: parsed.observations,
      });

      return sendSuccess(res, `Repair verification complete: ${nextStatus}`, { verification, status: nextStatus });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
