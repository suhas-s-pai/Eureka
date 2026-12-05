import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import {
  adminCreateUserSchema,
  upsertBudgetSchema,
  createExpenditureSchema,
  reviewExpenditureSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';
import { buildInfrastructureAnalytics } from '../services/analyticsService.js';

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
// FIELD ENGINEERS, PROVISIONING, AVAILABILITY & BLOCKING
// ============================================================================
function isMissingSchemaError(err) {
  return ['42P01', 'PGRST205', 'PGRST200', '42703', 'PGRST204'].includes(err?.code);
}

async function fetchEngineersWithTelemetry() {
  let { data: engineers, error } = await supabaseAdmin
    .from('profiles')
    .select(
      'id, full_name, email, phone, role, department_id, locality, ward, expertise, assigned_jurisdiction, availability_status, account_status, block_reason, blocked_at, created_at, department:departments(id, name, code)'
    )
    .in('role', [ROLES.FIELD_INSPECTOR, ROLES.ENGINEER])
    .order('full_name', { ascending: true });

  if (error && (error.code === '42703' || error.code === 'PGRST204')) {
    const retry = await supabaseAdmin
      .from('profiles')
      .select(
        'id, full_name, email, phone, role, department_id, locality, ward, account_status, created_at, department:departments(id, name, code)'
      )
      .in('role', [ROLES.FIELD_INSPECTOR, ROLES.ENGINEER])
      .order('full_name', { ascending: true });
    engineers = retry.data;
    error = retry.error;
  }

  if (error) throw error;

  const engineerIds = (engineers || []).map((e) => e.id);

  const [reqsRes, inspRes, appsRes, auditsRes, deptsRes] = await Promise.all([
    supabaseAdmin
      .from('field_verification_requests')
      .select('id, engineer_id, status')
      .then((r) => (r.error ? { data: [] } : r))
      .catch(() => ({ data: [] })),
    supabaseAdmin
      .from('inspections')
      .select('id, inspector_id, verification_result, inspected_at')
      .then((r) => (r.error ? { data: [] } : r))
      .catch(() => ({ data: [] })),
    supabaseAdmin
      .from('field_engineer_applications')
      .select('user_id, application_code, qualification, specialization, technical_skills, service_area, years_of_experience, status')
      .eq('status', 'APPROVED')
      .then((r) => (r.error ? { data: [] } : r))
      .catch(() => ({ data: [] })),
    engineerIds.length > 0
      ? supabaseAdmin
          .from('audit_logs')
          .select('entity_id, action, reason, new_value, user_email, created_at')
          .in('entity_id', engineerIds)
          .in('action', [
            'FIELD_ENGINEER_BLOCKED',
            'FIELD_ENGINEER_REACTIVATED',
            'FIELD_ENGINEER_AVAILABILITY_UPDATED',
            'FIELD_ENGINEER_PROVISIONED',
          ])
          .order('created_at', { ascending: false })
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    supabaseAdmin
      .from('departments')
      .select('id, name, code')
      .then((r) => (r.error ? { data: [] } : r))
      .catch(() => ({ data: [] })),
  ]);

  const deptById = {};
  for (const d of deptsRes.data || []) {
    deptById[d.id] = d;
  }

  const appByUser = {};
  for (const a of appsRes.data || []) {
    appByUser[a.user_id] = a;
  }

  const blockMetaByEng = {};
  const availMetaByEng = {};
  const provisionMetaByEng = {};
  for (const a of auditsRes.data || []) {
    if (
      !blockMetaByEng[a.entity_id] &&
      ['FIELD_ENGINEER_BLOCKED', 'FIELD_ENGINEER_REACTIVATED'].includes(a.action)
    ) {
      blockMetaByEng[a.entity_id] = a;
    }
    if (!availMetaByEng[a.entity_id] && a.action === 'FIELD_ENGINEER_AVAILABILITY_UPDATED') {
      availMetaByEng[a.entity_id] = a;
    }
    if (!provisionMetaByEng[a.entity_id] && a.action === 'FIELD_ENGINEER_PROVISIONED') {
      provisionMetaByEng[a.entity_id] = a;
    }
  }

  const activeStatuses = ['pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'report_submitted'];
  const completedReqStatuses = ['reviewed', 'approved', 'completed'];
  const countsByEng = {};
  for (const r of reqsRes.data || []) {
    if (!countsByEng[r.engineer_id]) {
      countsByEng[r.engineer_id] = { total: 0, pending: 0, completed: 0, activeSite: 0 };
    }
    countsByEng[r.engineer_id].total += 1;
    if (activeStatuses.includes(r.status)) countsByEng[r.engineer_id].pending += 1;
    if (completedReqStatuses.includes(r.status)) countsByEng[r.engineer_id].completed += 1;
    if (['pending', 'assigned', 'accepted', 'in_progress'].includes(r.status)) {
      countsByEng[r.engineer_id].activeSite += 1;
    }
  }

  const inspCountsByEng = {};
  for (const ins of inspRes.data || []) {
    if (!ins.inspector_id) continue;
    inspCountsByEng[ins.inspector_id] = (inspCountsByEng[ins.inspector_id] || 0) + 1;
  }

  return (engineers || []).map((e) => {
    const appInfo = appByUser[e.id];
    const blockAudit = blockMetaByEng[e.id];
    const availAudit = availMetaByEng[e.id];
    const provAudit = provisionMetaByEng[e.id];

    const isBlocked = e.account_status !== 'active';
    const pendingCount = countsByEng[e.id]?.pending || 0;
    const completedCount = Math.max(countsByEng[e.id]?.completed || 0, inspCountsByEng[e.id] || 0);
    const totalCount = Math.max(countsByEng[e.id]?.total || 0, completedCount + pendingCount);

    const resolvedAvailability =
      e.availability_status ||
      availAudit?.new_value?.availability_status ||
      provAudit?.new_value?.availability_status ||
      (pendingCount >= 4 ? 'busy' : 'available');

    const resolvedBlockReason = isBlocked
      ? e.block_reason ||
        (blockAudit?.action === 'FIELD_ENGINEER_BLOCKED' ? blockAudit.reason : null) ||
        'Account blocked by Government Administrator'
      : null;

    const resolvedBlockedAt = isBlocked
      ? e.blocked_at || (blockAudit?.action === 'FIELD_ENGINEER_BLOCKED' ? blockAudit.created_at : null)
      : null;

    return {
      ...e,
      department: e.department || (e.department_id ? deptById[e.department_id] || null : null),
      expertise:
        e.expertise ||
        [appInfo?.specialization, appInfo?.technical_skills].filter(Boolean).join(' — ') ||
        (e.role === ROLES.ENGINEER
          ? 'Civil & Road Structural Inspection'
          : 'Field Infrastructure Verification'),
      assigned_jurisdiction:
        e.assigned_jurisdiction ||
        provAudit?.new_value?.assigned_jurisdiction ||
        appInfo?.service_area ||
        [e.locality, e.ward].filter(Boolean).join(' • ') ||
        'Mangalore City Limits',
      availability_status: isBlocked ? 'unavailable' : resolvedAvailability,
      account_blocked: isBlocked,
      block_reason: resolvedBlockReason,
      blocked_at: resolvedBlockedAt,
      blocked_by_email:
        isBlocked && blockAudit?.action === 'FIELD_ENGINEER_BLOCKED' ? blockAudit.user_email : null,
      assignments_total: totalCount,
      assignments_completed: completedCount,
      assignments_pending: pendingCount,
      active_inspections: countsByEng[e.id]?.activeSite || 0,
      application_code: appInfo?.application_code || null,
      qualification: appInfo?.qualification || null,
      specialization: appInfo?.specialization || null,
    };
  });
}

router.get(
  '/admin/engineers',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const enriched = await fetchEngineersWithTelemetry();
      return sendSuccess(res, 'Field engineers retrieved', { engineers: enriched });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/admin/engineers/:id',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const all = await fetchEngineersWithTelemetry();
      const engineer = all.find((e) => e.id === req.params.id);
      if (!engineer) throw new AppError('Field engineer not found', 404);

      const [reqsRes, inspRes, auditsRes] = await Promise.all([
        supabaseAdmin
          .from('field_verification_requests')
          .select('*, master_issue:master_issues(id, issue_code, title, locality, status)')
          .eq('engineer_id', req.params.id)
          .order('created_at', { ascending: false })
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] })),
        supabaseAdmin
          .from('inspections')
          .select('*, master_issue:master_issues(id, issue_code, title, locality, status)')
          .eq('inspector_id', req.params.id)
          .order('inspected_at', { ascending: false })
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] })),
        supabaseAdmin
          .from('audit_logs')
          .select('*')
          .eq('entity_id', req.params.id)
          .order('created_at', { ascending: false })
          .limit(30)
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] })),
      ]);

      return sendSuccess(res, 'Engineer details retrieved', {
        engineer,
        assignments: reqsRes.data || [],
        inspections: inspRes.data || [],
        audit_history: auditsRes.data || [],
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/admin/engineers/provision',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const {
        application_id,
        email,
        password,
        full_name,
        phone,
        role = ROLES.ENGINEER,
        department_id,
        assigned_jurisdiction,
        locality,
        availability_status = 'available',
        account_status = 'active',
      } = req.body;

      if (![ROLES.ENGINEER, ROLES.FIELD_INSPECTOR].includes(role)) {
        throw new AppError('Provisioned role must be engineer or field_inspector.', 400);
      }
      if (!['available', 'busy', 'unavailable'].includes(availability_status)) {
        throw new AppError('Invalid availability_status. Must be available, busy, or unavailable.', 400);
      }

      let targetUserId = null;
      let resolvedName = full_name;
      let resolvedLocality = locality || assigned_jurisdiction || 'Mangalore';

      if (application_id) {
        const { data: appRow, error: appErr } = await supabaseAdmin
          .from('field_engineer_applications')
          .select('*')
          .eq('id', application_id)
          .single();

        if (appErr || !appRow) throw new AppError('Field Engineer application not found', 404);
        if (appRow.status !== 'APPROVED') {
          throw new AppError('Only APPROVED Field Engineer applications can be provisioned here.', 400);
        }

        const { data: existingProf } = await supabaseAdmin
          .from('profiles')
          .select('id, role, account_status')
          .eq('id', appRow.user_id)
          .maybeSingle();

        if (
          existingProf &&
          [ROLES.ENGINEER, ROLES.FIELD_INSPECTOR].includes(existingProf.role) &&
          existingProf.account_status === 'active'
        ) {
          throw new AppError(
            `Duplicate provisioning prevented: ${appRow.full_name} (${appRow.application_code}) is already provisioned as an active ${existingProf.role}.`,
            409
          );
        }

        targetUserId = appRow.user_id;
        resolvedName = resolvedName || appRow.full_name;
        resolvedLocality = locality || assigned_jurisdiction || appRow.service_area || 'Mangalore';
      } else {
        if (!email || !password || !full_name) {
          throw new AppError('email, password, and full_name are required when creating a new engineer account.', 400);
        }
        const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: {
            full_name,
            phone: phone || null,
            locality: resolvedLocality,
          },
        });
        if (authErr) throw new AppError(authErr.message, 400);
        targetUserId = authData.user.id;
      }

      const extendedPayload = {
        role,
        department_id: department_id || null,
        full_name: resolvedName,
        phone: phone || null,
        locality: resolvedLocality,
        assigned_jurisdiction: assigned_jurisdiction || resolvedLocality,
        availability_status,
        account_status,
      };

      let { data: profile, error: profErr } = await supabaseAdmin
        .from('profiles')
        .update(extendedPayload)
        .eq('id', targetUserId)
        .select('*')
        .single();

      if (profErr && isMissingSchemaError(profErr)) {
        const retry = await supabaseAdmin
          .from('profiles')
          .update({
            role,
            department_id: department_id || null,
            full_name: resolvedName,
            phone: phone || null,
            locality: resolvedLocality,
            account_status,
          })
          .eq('id', targetUserId)
          .select('*')
          .single();
        profile = retry.data;
        profErr = retry.error;
      }

      if (profErr) throw profErr;

      await logAudit({
        user: req.profile,
        action: 'FIELD_ENGINEER_PROVISIONED',
        entityType: 'profile',
        entityId: targetUserId,
        newValue: {
          role,
          department_id: department_id || null,
          assigned_jurisdiction: assigned_jurisdiction || resolvedLocality,
          availability_status,
          account_status,
          application_id: application_id || null,
        },
      });

      return sendSuccess(res, 'Field engineer provisioned successfully', { engineer: profile }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/admin/engineers/:id/department',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const { department_id, assigned_jurisdiction } = req.body;
      const targetDeptId = department_id ? String(department_id).trim() : null;

      const { data: existing, error: fetchErr } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, role, department_id, locality')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !existing) throw new AppError('Field engineer not found', 404);
      if (![ROLES.ENGINEER, ROLES.FIELD_INSPECTOR].includes(existing.role)) {
        throw new AppError('Profile is not a field engineer or inspector.', 400);
      }

      let deptRow = null;
      if (targetDeptId) {
        const { data: dept, error: deptErr } = await supabaseAdmin
          .from('departments')
          .select('id, name, code')
          .eq('id', targetDeptId)
          .single();
        if (deptErr || !dept) throw new AppError('Selected department not found', 404);
        deptRow = dept;
      }

      const trimmedJurisdiction =
        assigned_jurisdiction !== undefined ? String(assigned_jurisdiction || '').trim() || null : undefined;

      const updates = {
        department_id: targetDeptId,
        ...(trimmedJurisdiction !== undefined
          ? { assigned_jurisdiction: trimmedJurisdiction, locality: trimmedJurisdiction || existing.locality }
          : {}),
      };

      let { data: updated, error: updErr } = await supabaseAdmin
        .from('profiles')
        .update(updates)
        .eq('id', req.params.id)
        .select('*, department:departments(id, name, code)')
        .single();

      if (updErr && isMissingSchemaError(updErr)) {
        const fallbackUpdates = {
          department_id: targetDeptId,
          ...(trimmedJurisdiction !== undefined && trimmedJurisdiction ? { locality: trimmedJurisdiction } : {}),
        };
        const retry = await supabaseAdmin
          .from('profiles')
          .update(fallbackUpdates)
          .eq('id', req.params.id)
          .select('*, department:departments(id, name, code)')
          .single();
        updated = retry.data;
        updErr = retry.error;
      }

      if (updErr) throw updErr;

      await supabaseAdmin.from('notifications').insert({
        user_id: existing.id,
        title: deptRow ? `Department Assigned: ${deptRow.name}` : 'Department Assignment Cleared',
        message: deptRow
          ? `Your Field Engineer profile is now assigned to ${deptRow.name}${
              trimmedJurisdiction ? ` (${trimmedJurisdiction})` : ''
            }.`
          : 'Your department assignment has been updated to Unassigned by Government Administration.',
        type: 'info',
      });

      await logAudit({
        user: req.profile,
        action: 'FIELD_ENGINEER_DEPARTMENT_UPDATED',
        entityType: 'profile',
        entityId: existing.id,
        previousValue: { department_id: existing.department_id },
        newValue: { department_id: targetDeptId, department_name: deptRow?.name || null, assigned_jurisdiction: trimmedJurisdiction },
      });

      return sendSuccess(res, deptRow ? `Department updated to ${deptRow.name}` : 'Department cleared', {
        engineer: { ...updated, department: deptRow || updated?.department || null },
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/admin/engineers/:id/availability',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { availability_status } = req.body;
      if (!['available', 'busy', 'unavailable'].includes(availability_status)) {
        throw new AppError('availability_status must be available, busy, or unavailable.', 400);
      }

      const { data: existing, error: fetchErr } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, role, account_status')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !existing) throw new AppError('Field engineer not found', 404);
      if (![ROLES.ENGINEER, ROLES.FIELD_INSPECTOR].includes(existing.role)) {
        throw new AppError('Profile is not a field engineer or inspector.', 400);
      }
      if (existing.account_status !== 'active' && availability_status === 'available') {
        throw new AppError('Blocked engineers cannot be marked available until unblocked.', 400);
      }

      const { error: updErr } = await supabaseAdmin
        .from('profiles')
        .update({ availability_status })
        .eq('id', req.params.id);

      if (updErr && !isMissingSchemaError(updErr)) {
        throw updErr;
      }

      await logAudit({
        user: req.profile,
        action: 'FIELD_ENGINEER_AVAILABILITY_UPDATED',
        entityType: 'profile',
        entityId: req.params.id,
        newValue: { availability_status },
      });

      return sendSuccess(res, `Availability updated to ${availability_status}`, {
        engineer_id: req.params.id,
        availability_status,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/admin/engineers/:id/block',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const { block, reason } = req.body;
      const shouldBlock = Boolean(block);
      if (shouldBlock && (!reason || String(reason).trim().length < 5)) {
        throw new AppError('A reason (min 5 characters) is required when blocking a field engineer.', 400);
      }

      const { data: existing } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, role, account_status')
        .eq('id', req.params.id)
        .single();

      if (!existing) throw new AppError('Field engineer not found', 404);

      const now = new Date().toISOString();
      const fullUpdates = shouldBlock
        ? {
            account_status: 'suspended',
            block_reason: String(reason).trim(),
            blocked_at: now,
            availability_status: 'unavailable',
          }
        : {
            account_status: 'active',
            block_reason: null,
            blocked_at: null,
            availability_status: 'available',
          };

      let { data: updated, error } = await supabaseAdmin
        .from('profiles')
        .update(fullUpdates)
        .eq('id', req.params.id)
        .select('*')
        .single();

      if (error && isMissingSchemaError(error)) {
        const retry = await supabaseAdmin
          .from('profiles')
          .update({ account_status: shouldBlock ? 'suspended' : 'active' })
          .eq('id', req.params.id)
          .select('*')
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      // Cancel unstarted/pending assignments when blocking while preserving all inspection history
      if (shouldBlock) {
        try {
          await supabaseAdmin
            .from('field_verification_requests')
            .update({
              status: 'cancelled',
              government_decision_reason: `Engineer blocked: ${String(reason).trim()}`,
              reviewed_by: req.profile.id,
              reviewed_at: now,
            })
            .eq('engineer_id', req.params.id)
            .in('status', ['pending', 'assigned']);
        } catch {
          // Graceful no-op if field_verification_requests table is not yet initialized
        }
      }

      await logAudit({
        user: req.profile,
        action: shouldBlock ? 'FIELD_ENGINEER_BLOCKED' : 'FIELD_ENGINEER_REACTIVATED',
        entityType: 'profile',
        entityId: req.params.id,
        previousValue: { account_status: existing.account_status },
        newValue: {
          account_status: updated.account_status,
          block_reason: shouldBlock ? String(reason).trim() : null,
          acted_by: req.profile.id,
          acted_at: now,
        },
        reason: shouldBlock ? String(reason).trim() : reason || 'Reactivated by administrator',
      });

      return sendSuccess(
        res,
        shouldBlock ? 'Field engineer blocked' : 'Field engineer reactivated',
        {
          engineer: {
            ...updated,
            block_reason: shouldBlock ? String(reason).trim() : null,
            blocked_at: shouldBlock ? now : null,
          },
        }
      );
    } catch (err) {
      return next(err);
    }
  }
);

// ============================================================================
// REWARD CONFIGURATIONS (Public read, Admin update)
// ============================================================================
router.get('/rewards/config', async (req, res, next) => {
  try {
    if (!supabaseAdmin) return sendSuccess(res, 'Reward config', { rules: [] });
    const { data, error } = await supabaseAdmin
      .from('reward_configurations')
      .select('*')
      .order('points', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Reward rules retrieved', { rules: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/rewards/config/:id', authenticate, authorize(ROLES.GOVERNMENT_ADMIN), async (req, res, next) => {
  try {
    const { points, is_active } = req.body;
    const updates = {};
    if (points !== undefined) updates.points = Number(points);
    if (is_active !== undefined) updates.is_active = Boolean(is_active);
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('reward_configurations')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (error) throw error;
    return sendSuccess(res, 'Reward rule updated', { rule: data });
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
// ANALYTICS OVERVIEW (Computed from persisted DB records with active filters)
// ============================================================================
router.get('/analytics/overview', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const filters = {
      start_date: req.query.start_date || '',
      end_date: req.query.end_date || '',
      fiscal_year: req.query.fiscal_year || '',
      department_id: req.query.department_id || '',
      category_id: req.query.category_id || '',
      jurisdiction_id: req.query.jurisdiction_id || '',
      locality: req.query.locality || '',
      status: req.query.status || '',
      severity: req.query.severity || '',
    };

    const [
      { data: issues },
      { data: reports },
      { data: workOrders },
      { data: categories },
      { data: departments },
      { data: jurisdictions },
      { data: highways },
      { data: budgets },
      { data: teams },
    ] = await Promise.all([
      supabaseAdmin
        .from('master_issues')
        .select('*, category:issue_categories(id, name, slug), department:departments(id, name, code)'),
      supabaseAdmin
        .from('reports')
        .select('id, master_issue_id, reporter_id, category_id, severity_observation, locality, ward, status, verification_status, created_at'),
      supabaseAdmin
        .from('work_orders')
        .select('id, work_order_code, master_issue_id, department_id, title, status, estimated_cost, approved_budget, actual_cost, target_completion_date, created_at'),
      supabaseAdmin.from('issue_categories').select('id, name, slug').eq('is_active', true).order('display_order'),
      supabaseAdmin.from('departments').select('id, name, code').order('name'),
      supabaseAdmin.from('jurisdictions').select('id, name, code, authority_name, jurisdiction_type, center_lat, center_lng, boundary_geojson').order('code'),
      supabaseAdmin.from('highway_corridors').select('id, corridor_code, official_name, maintaining_authority, alignment_geojson, ownership_certainty'),
      supabaseAdmin.from('budgets').select('*, department:departments(id, name, code)'),
      supabaseAdmin.from('maintenance_teams').select('id, status'),
    ]);

    let expenditures = [];
    let hasExpenditureLedgerTable = true;
    try {
      const { data: expRows, error: expErr } = await supabaseAdmin
        .from('maintenance_expenditures')
        .select('*')
        .order('expenditure_date', { ascending: false });
      if (expErr) {
        hasExpenditureLedgerTable = false;
      } else {
        expenditures = expRows || [];
      }
    } catch {
      hasExpenditureLedgerTable = false;
    }

    const issueList = issues || [];
    const woList = workOrders || [];

    const analytics = buildInfrastructureAnalytics({
      issues: issueList,
      reports: reports || [],
      workOrders: woList,
      categories: categories || [],
      departments: departments || [],
      jurisdictions: jurisdictions || [],
      budgets: budgets || [],
      expenditures,
      hasExpenditureLedgerTable,
      filters,
    });

    // Preserve legacy summary keys for GovDashboard.jsx alongside new analytics summary fields
    const summary = {
      ...analytics.summary,
      total_master_issues: analytics.summary.consolidated_incidents,
      total_reports: analytics.summary.total_citizen_submissions,
      pending_community_verification: issueList.filter((i) => i.status === 'community_verification').length,
      community_verified_issues: issueList.filter((i) => i.verification_status === 'community_verified').length,
      verified_issues: analytics.summary.verified_incidents,
      unverified_issues: issueList.filter((i) => i.verification_status === 'unverified').length,
      urgent_issues: issueList.filter(
        (i) => i.status !== 'community_verification' && (i.is_emergency || i.priority_level === 'critical')
      ).length,
      awaiting_inspection: issueList.filter((i) =>
        ['under_analysis', 'awaiting_verification'].includes(i.status)
      ).length,
      pending_work_orders: woList.filter((w) => ['awaiting_approval', 'work_order_created', 'assigned'].includes(w.status)).length,
      ongoing_repairs: woList.filter((w) => w.status === 'in_progress').length,
      awaiting_gov_approval: woList.filter((w) =>
        ['awaiting_government_approval', 'awaiting_repair_verification', 'work_submitted'].includes(w.status)
      ).length,
      completed_repairs: analytics.summary.resolved_incidents,
      reopened_issues: issueList.filter((i) => i.status === 'reopened' || (i.reopened_count || 0) > 0).length,
      available_teams: (teams || []).filter((t) => t.status === 'available').length,
    };

    return sendSuccess(res, 'Analytics overview retrieved', {
      ...analytics,
      summary,
      filters_applied: filters,
      reference: {
        departments: departments || [],
        categories: categories || [],
        jurisdictions: jurisdictions || [],
        highways: highways || [],
      },
    });
  } catch (err) {
    return next(err);
  }
});

// ============================================================================
// BUDGET ALLOCATIONS & VERIFIED EXPENDITURE LEDGER
// ============================================================================
router.post('/budgets', authenticate, authorize(ROLES.GOVERNMENT_ADMIN), async (req, res, next) => {
  try {
    const parsed = upsertBudgetSchema.parse(req.body);
    let payload = {
      department_id: parsed.department_id,
      jurisdiction_id: parsed.jurisdiction_id || null,
      fiscal_year: parsed.fiscal_year,
      allocated_amount: parsed.allocated_amount,
      managed_by: req.profile.id,
    };

    let { data, error } = await supabaseAdmin
      .from('budgets')
      .upsert(payload, { onConflict: 'department_id,fiscal_year' })
      .select('*, department:departments(id, name, code)')
      .single();

    if (error && error.code === '42703') {
      const retry = await supabaseAdmin
        .from('budgets')
        .upsert(
          {
            department_id: parsed.department_id,
            jurisdiction_id: parsed.jurisdiction_id || null,
            fiscal_year: parsed.fiscal_year,
            allocated_amount: parsed.allocated_amount,
          },
          { onConflict: 'department_id,fiscal_year' }
        )
        .select('*, department:departments(id, name, code)')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;

    await logAudit({
      user: req.profile,
      action: 'BUDGET_ALLOCATION_UPSERTED',
      entityType: 'budget',
      entityId: data.id,
      newValue: {
        department_id: parsed.department_id,
        fiscal_year: parsed.fiscal_year,
        allocated_amount: parsed.allocated_amount,
      },
    });

    return sendSuccess(res, 'Budget allocation saved', { budget: data }, 201);
  } catch (err) {
    return next(err);
  }
});

router.get('/expenditures', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('maintenance_expenditures')
      .select(`
        *,
        department:departments(id, name, code),
        category:issue_categories(id, name, slug),
        work_order:work_orders(id, work_order_code, title, approved_budget)
      `)
      .order('expenditure_date', { ascending: false });

    if (error) {
      if (error.code === '42P01') {
        return sendSuccess(res, 'Expenditure ledger not yet initialized', {
          expenditures: [],
          has_expenditure_ledger_table: false,
        });
      }
      throw error;
    }

    return sendSuccess(res, 'Maintenance expenditures retrieved', {
      expenditures: data || [],
      has_expenditure_ledger_table: true,
    });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/expenditures',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = createExpenditureSchema.parse(req.body);

      const { data: budget } = await supabaseAdmin
        .from('budgets')
        .select('id, department_id, fiscal_year')
        .eq('id', parsed.budget_id)
        .single();

      if (!budget) throw new AppError('Referenced budget allocation not found', 404);

      const { data: entry, error } = await supabaseAdmin
        .from('maintenance_expenditures')
        .insert({
          budget_id: parsed.budget_id,
          department_id: parsed.department_id,
          work_order_id: parsed.work_order_id || null,
          master_issue_id: parsed.master_issue_id || null,
          category_id: parsed.category_id || null,
          fiscal_year: parsed.fiscal_year || budget.fiscal_year,
          approval_status: 'pending_approval',
          approved_amount: parsed.approved_amount,
          paid_amount: 0,
          payment_reference: parsed.payment_reference || null,
          expenditure_date: parsed.expenditure_date || new Date().toISOString().slice(0, 10),
          description: parsed.description,
          recorded_by: req.profile.id,
        })
        .select('*')
        .single();

      if (error) throw error;

      await logAudit({
        user: req.profile,
        action: 'EXPENDITURE_ENTRY_RECORDED',
        entityType: 'maintenance_expenditure',
        entityId: entry.id,
        relatedIssueId: parsed.master_issue_id || null,
        newValue: {
          voucher_code: entry.voucher_code,
          approved_amount: entry.approved_amount,
          approval_status: 'pending_approval',
        },
        reason: parsed.description,
      });

      return sendSuccess(res, 'Expenditure voucher recorded (pending approval)', { expenditure: entry }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/expenditures/:id/review',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = reviewExpenditureSchema.parse(req.body);
      const { data: existing, error: fetchErr } = await supabaseAdmin
        .from('maintenance_expenditures')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !existing) throw new AppError('Expenditure entry not found', 404);

      const now = new Date().toISOString();
      let updates;
      if (parsed.action === 'approve') {
        updates = {
          approval_status: 'approved',
          approved_by: req.profile.id,
          approved_at: now,
        };
      } else if (parsed.action === 'mark_paid') {
        const paidAmt = parsed.paid_amount ?? existing.approved_amount;
        if (paidAmt > Number(existing.approved_amount) && Number(existing.approved_amount) > 0) {
          throw new AppError('Paid amount cannot exceed approved expenditure amount.', 400);
        }
        updates = {
          approval_status: 'paid',
          paid_amount: paidAmt,
          payment_reference: parsed.payment_reference || existing.payment_reference,
          approved_by: existing.approved_by || req.profile.id,
          approved_at: existing.approved_at || now,
          paid_at: now,
        };
      } else {
        updates = {
          approval_status: 'rejected',
          approved_by: req.profile.id,
          approved_at: now,
        };
      }

      const { data: updated, error } = await supabaseAdmin
        .from('maintenance_expenditures')
        .update(updates)
        .eq('id', existing.id)
        .select('*')
        .single();

      if (error) throw error;

      // Sync budgets.approved_amount and spent_amount from verified ledger entries
      const { data: ledgerRows } = await supabaseAdmin
        .from('maintenance_expenditures')
        .select('approval_status, approved_amount, paid_amount')
        .eq('budget_id', existing.budget_id);

      if (ledgerRows) {
        const totalApp = ledgerRows
          .filter((r) => ['approved', 'paid'].includes(r.approval_status))
          .reduce((s, r) => s + Number(r.approved_amount || 0), 0);
        const totalPaid = ledgerRows
          .filter((r) => r.approval_status === 'paid')
          .reduce((s, r) => s + Number(r.paid_amount || 0), 0);
        await supabaseAdmin
          .from('budgets')
          .update({ approved_amount: totalApp, spent_amount: totalPaid })
          .eq('id', existing.budget_id);
      }

      await logAudit({
        user: req.profile,
        action: `EXPENDITURE_${parsed.action.toUpperCase()}`,
        entityType: 'maintenance_expenditure',
        entityId: updated.id,
        relatedIssueId: updated.master_issue_id || null,
        previousValue: { approval_status: existing.approval_status, paid_amount: existing.paid_amount },
        newValue: { approval_status: updated.approval_status, paid_amount: updated.paid_amount },
        reason: parsed.notes || null,
      });

      return sendSuccess(res, `Expenditure ${parsed.action.replace('_', ' ')} recorded`, { expenditure: updated });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
