import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { adminCreateUserSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

// ============================================================================
// ADMIN USER MANAGEMENT (Strictly government_admin only)
// ============================================================================
router.get('/admin/users', authenticate, authorize(ROLES.GOVERNMENT_ADMIN), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('*, department:departments(id, name, code)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Users retrieved', { users: data });
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/users', authenticate, authorize(ROLES.GOVERNMENT_ADMIN), async (req, res, next) => {
  try {
    const parsed = adminCreateUserSchema.parse(req.body);

    const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
      email: parsed.email,
      password: parsed.password,
      email_confirm: true,
      user_metadata: {
        full_name: parsed.full_name,
        phone: parsed.phone || null,
        locality: parsed.locality || 'Mangalore',
      },
    });

    if (authErr) throw new AppError(authErr.message, 400);

    // Explicitly set official role & department
    const { data: profile, error: profErr } = await supabaseAdmin
      .from('profiles')
      .update({
        role: parsed.role,
        department_id: parsed.department_id || null,
        full_name: parsed.full_name,
        phone: parsed.phone || null,
        locality: parsed.locality || 'Mangalore',
        account_status: 'active',
      })
      .eq('id', authData.user.id)
      .select('*')
      .single();

    if (profErr) throw profErr;

    await logAudit({
      user: req.profile,
      action: 'OFFICIAL_ACCOUNT_CREATED',
      entityType: 'profile',
      entityId: profile.id,
      newValue: { email: profile.email, role: profile.role, department_id: profile.department_id },
    });

    return sendSuccess(res, 'Official user provisioned successfully', { user: profile }, 201);
  } catch (err) {
    return next(err);
  }
});

router.patch('/admin/users/:id', authenticate, authorize(ROLES.GOVERNMENT_ADMIN), async (req, res, next) => {
  try {
    const { role, account_status, department_id } = req.body;
    const { data: existing } = await supabaseAdmin
      .from('profiles')
      .select('role, account_status, department_id')
      .eq('id', req.params.id)
      .single();

    if (!existing) throw new AppError('User not found', 404);

    const updates = {};
    if (role) updates.role = role;
    if (account_status) updates.account_status = account_status;
    if (department_id !== undefined) updates.department_id = department_id || null;

    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (error) throw error;

    await logAudit({
      user: req.profile,
      action: 'USER_ACCESS_UPDATED',
      entityType: 'profile',
      entityId: req.params.id,
      previousValue: existing,
      newValue: updates,
    });

    return sendSuccess(res, 'User access updated', { user: data });
  } catch (err) {
    return next(err);
  }
});

// ============================================================================
// AUDIT LOGS (Read-only for Auditor & Government Admin)
// ============================================================================
router.get(
  '/audit',
  authenticate,
  authorize(ROLES.AUDITOR, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return sendSuccess(res, 'Audit logs retrieved', { logs: data });
    } catch (err) {
      return next(err);
    }
  }
);

// ============================================================================
// ANALYTICS OVERVIEW (Computed from persisted DB records)
// ============================================================================
router.get('/analytics/overview', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const [{ data: issues }, { data: reports }, { data: workOrders }, { data: budgets }, { data: teams }] =
      await Promise.all([
        supabaseAdmin
          .from('master_issues')
          .select('*, category:issue_categories(name), department:departments(name)'),
        supabaseAdmin.from('reports').select('id, created_at'),
        supabaseAdmin.from('work_orders').select('id, status, estimated_cost, actual_cost, department_id'),
        supabaseAdmin.from('budgets').select('*, department:departments(name)'),
        supabaseAdmin.from('maintenance_teams').select('id, status'),
      ]);

    const issueList = issues || [];
    const woList = workOrders || [];

    const summary = {
      total_master_issues: issueList.length,
      total_reports: (reports || []).length,
      verified_issues: issueList.filter((i) => i.verification_status === 'field_verified').length,
      unverified_issues: issueList.filter((i) => i.verification_status === 'unverified').length,
      urgent_issues: issueList.filter((i) => i.is_emergency || i.priority_level === 'critical').length,
      awaiting_inspection: issueList.filter((i) =>
        ['under_analysis', 'awaiting_verification'].includes(i.status)
      ).length,
      pending_work_orders: woList.filter((w) => ['awaiting_approval', 'work_order_created', 'assigned'].includes(w.status)).length,
      ongoing_repairs: woList.filter((w) => w.status === 'in_progress').length,
      completed_repairs: issueList.filter((i) => i.status === 'resolved').length,
      reopened_issues: issueList.filter((i) => i.status === 'reopened' || (i.reopened_count || 0) > 0).length,
      available_teams: (teams || []).filter((t) => t.status === 'available').length,
      has_demo_records: issueList.some((i) => i.is_demo_data),
    };

    const byCategory = {};
    const byLocality = {};
    const byPriority = {};
    const byDepartment = {};

    for (const issue of issueList) {
      const cat = issue.category?.name || 'Uncategorized';
      byCategory[cat] = (byCategory[cat] || 0) + 1;

      const loc = issue.locality || 'Unknown';
      byLocality[loc] = (byLocality[loc] || 0) + 1;

      const pri = issue.priority_level || 'medium';
      byPriority[pri] = (byPriority[pri] || 0) + 1;

      const dept = issue.department?.name || 'Unassigned';
      if (!byDepartment[dept]) {
        byDepartment[dept] = { name: dept, total: 0, resolved: 0, urgent: 0 };
      }
      byDepartment[dept].total += 1;
      if (issue.status === 'resolved') byDepartment[dept].resolved += 1;
      if (issue.is_emergency || issue.priority_level === 'critical') byDepartment[dept].urgent += 1;
    }

    return sendSuccess(res, 'Analytics overview retrieved', {
      summary,
      category_distribution: Object.entries(byCategory).map(([name, count]) => ({ name, count })),
      locality_distribution: Object.entries(byLocality).map(([name, count]) => ({ name, count })),
      priority_distribution: Object.entries(byPriority).map(([name, count]) => ({ name, count })),
      department_performance: Object.values(byDepartment),
      budget_utilization: (budgets || []).map((b) => ({
        department: b.department?.name || 'Dept',
        allocated: Number(b.allocated_amount),
        approved: Number(b.approved_amount),
        spent: Number(b.spent_amount),
        remaining: Number(b.remaining_amount),
      })),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
