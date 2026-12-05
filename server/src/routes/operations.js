import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import {
  createWorkOrderSchema,
  assignWorkOrderSchema,
  workProgressSchema,
  repairVerificationSchema,
  createRepairRequestSchema,
  respondRepairRequestSchema,
  submitQuotationSchema,
  reviewQuotationSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';
import {
  isIssueVerified,
  checkAndHandleActiveAssignments,
  syncLinkedReportsStatus,
  notifyLinkedCitizens,
  notifyRoleUsers,
  notifyTeamMembers,
  userBelongsToTeam,
  validateWorkOrderTransition,
  ACTIVE_WORK_ORDER_STATUSES,
  ACTIVE_REPAIR_REQUEST_STATUSES,
} from '../services/workflowGuards.js';
import { createAndDispatchNotification, notifyFollowedLocationRepairUpdate } from '../services/notificationService.js';

function isSchemaMismatch(err) {
  return ['42P01', 'PGRST205', 'PGRST200', '42703', 'PGRST204', '23514'].includes(err?.code);
}

async function assertTeamEligibleForWorkOrder(teamId) {
  if (!teamId) return null;
  const { data: team, error } = await supabaseAdmin
    .from('maintenance_teams')
    .select('*')
    .eq('id', teamId)
    .single();
  if (error || !team) throw new AppError('Assigned maintenance team not found.', 404);
  if (team.is_suspended || team.status === 'on_leave') {
    throw new AppError(`Cannot assign work order: team "${team.name}" is suspended or unavailable.`, 400);
  }
  if (team.approval_status && team.approval_status !== 'approved') {
    throw new AppError(`Cannot assign work order: team "${team.name}" is not approved (${team.approval_status}).`, 400);
  }
  return team;
}

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 6 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(allowed.includes(file.mimetype) ? null : new AppError('Only JPEG, PNG, WEBP allowed', 400), allowed.includes(file.mimetype));
  },
});

async function uploadWorkPhoto(file, workOrderId, kind, userId, masterIssueId) {
  const ext = file.originalname.split('.').pop() || 'jpg';
  const storagePath = `work-orders/${workOrderId}/${kind}-${uuidv4()}.${ext}`;
  const { error } = await supabaseAdmin.storage
    .from('kudla360-evidence')
    .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

  if (error) return null;
  const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);

  const mediaType =
    kind === 'before' ? 'before_repair' : kind === 'during' ? 'during_repair' : 'after_repair';

  await supabaseAdmin.from('report_media').insert({
    master_issue_id: masterIssueId,
    storage_path: storagePath,
    public_url: pub.publicUrl,
    file_name: file.originalname,
    mime_type: file.mimetype,
    file_size_bytes: file.size,
    media_type: mediaType,
    uploaded_by: userId,
  });

  return pub.publicUrl;
}

// ============================================================================
// RESOURCES (Teams, Equipment, Team Members) & BUDGETS
// ============================================================================
router.get('/resources/teams', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { team_type, approved_only } = req.query;
    const schemaWarnings = {
      team_members_available: true,
      repair_requests_available: true,
      skills_available: true,
    };

    let { data, error } = await supabaseAdmin
      .from('maintenance_teams')
      .select(`
        *,
        department:departments(id, name, code),
        skills:team_skills(*),
        members:team_members(id, role_in_team, user:profiles(id, full_name, email, role, account_status))
      `)
      .order('name', { ascending: true });

    // PostgREST returns PGRST200/PGRST205 when team_members (migration 003) or FKs aren't in schema cache
    if (error && isSchemaMismatch(error)) {
      console.warn(
        '[Resources][Teams] Primary join fallback triggered:',
        JSON.stringify({
          correlationId: req.requestId || null,
          route: req.originalUrl,
          operation: 'SELECT maintenance_teams + team_members',
          code: error.code || null,
          message: error.message || null,
          details: error.details || null,
          hint: error.hint || null,
        })
      );

      const retryWithDept = await supabaseAdmin
        .from('maintenance_teams')
        .select('*, department:departments(id, name, code), skills:team_skills(*)')
        .order('name', { ascending: true });

      if (!retryWithDept.error) {
        data = retryWithDept.data;
        error = null;
      } else if (isSchemaMismatch(retryWithDept.error)) {
        schemaWarnings.skills_available = false;
        const retryBase = await supabaseAdmin
          .from('maintenance_teams')
          .select('*, department:departments(id, name, code)')
          .order('name', { ascending: true });

        if (!retryBase.error) {
          data = retryBase.data;
          error = null;
        } else if (isSchemaMismatch(retryBase.error)) {
          const retryPlain = await supabaseAdmin
            .from('maintenance_teams')
            .select('*')
            .order('name', { ascending: true });
          if (retryPlain.error && isSchemaMismatch(retryPlain.error)) {
            console.error(
              '[Resources][Teams] Base maintenance_teams query failed:',
              JSON.stringify({
                correlationId: req.requestId || null,
                route: req.originalUrl,
                operation: 'SELECT maintenance_teams',
                code: retryPlain.error.code || null,
                message: retryPlain.error.message || null,
                details: retryPlain.error.details || null,
                hint: retryPlain.error.hint || null,
              })
            );
            const appErr = new AppError(
              `Maintenance teams schema is missing in database (${retryPlain.error.code}). Apply migrations 001, 003, and 004.`,
              503,
              { code: retryPlain.error.code },
              'SELECT maintenance_teams'
            );
            appErr.pgDetails = retryPlain.error.details || null;
            appErr.hint = retryPlain.error.hint || null;
            throw appErr;
          }
          data = retryPlain.data;
          error = retryPlain.error;
        } else {
          error = retryBase.error;
        }
      } else {
        error = retryWithDept.error;
      }

      // Best-effort separate team_members lookup (preserves member profiles if team_members exists)
      if (!error && Array.isArray(data)) {
        let tmRes = await supabaseAdmin
          .from('team_members')
          .select('id, team_id, user_id, role_in_team, user:profiles(id, full_name, email, role, account_status)');
        if (tmRes.error && isSchemaMismatch(tmRes.error)) {
          tmRes = await supabaseAdmin
            .from('team_members')
            .select('id, team_id, user_id, role_in_team');
        }
        if (tmRes.error) {
          schemaWarnings.team_members_available = false;
          console.warn(
            '[Resources][Teams] Secondary team_members lookup failed:',
            JSON.stringify({
              correlationId: req.requestId || null,
              route: req.originalUrl,
              operation: 'SELECT team_members',
              code: tmRes.error.code || null,
              message: tmRes.error.message || null,
              details: tmRes.error.details || null,
              hint: tmRes.error.hint || null,
            })
          );
        } else {
          const byTeam = {};
          for (const m of tmRes.data || []) {
            if (!byTeam[m.team_id]) byTeam[m.team_id] = [];
            byTeam[m.team_id].push(m);
          }
          data = data.map((t) => ({ ...t, members: t.members || byTeam[t.id] || [] }));
        }
      } else {
        schemaWarnings.team_members_available = false;
      }
    }

    if (error) {
      console.error(
        '[Resources][Teams] Query failure:',
        JSON.stringify({
          correlationId: req.requestId || null,
          route: req.originalUrl,
          operation: 'SELECT maintenance_teams',
          code: error.code || null,
          message: error.message || null,
          details: error.details || null,
          hint: error.hint || null,
        })
      );
      const appErr = new AppError(
        `Failed to query maintenance teams (${error.code || 'DB_ERROR'}).`,
        isSchemaMismatch(error) ? 503 : 500,
        isSchemaMismatch(error) ? { code: error.code } : null,
        'SELECT maintenance_teams'
      );
      appErr.pgDetails = error.details || null;
      appErr.hint = error.hint || null;
      throw appErr;
    }

    // Fetch live active assignments and completed jobs per team cleanly (never throw on optional tables)
    const [woAssignRes, rrRes] = await Promise.all([
      supabaseAdmin
        .from('work_order_assignments')
        .select('team_id, work_order:work_orders(id, status)'),
      supabaseAdmin
        .from('repair_requests')
        .select('team_id, status'),
    ]);

    const activeAssignments = woAssignRes?.error ? [] : woAssignRes?.data || [];
    if (rrRes?.error) {
      schemaWarnings.repair_requests_available = false;
    }
    const repairReqs = rrRes?.error ? [] : rrRes?.data || [];

    const statsByTeam = {};
    for (const a of activeAssignments) {
      if (!a.team_id || !a.work_order) continue;
      if (!statsByTeam[a.team_id]) statsByTeam[a.team_id] = { activeWOs: 0, completedWOs: 0, activeRRs: 0 };
      if (ACTIVE_WORK_ORDER_STATUSES.includes(a.work_order.status)) {
        statsByTeam[a.team_id].activeWOs += 1;
      } else if (['approved', 'resolved', 'completed'].includes(a.work_order.status)) {
        statsByTeam[a.team_id].completedWOs += 1;
      }
    }

    for (const rr of repairReqs) {
      if (!rr.team_id) continue;
      if (!statsByTeam[rr.team_id]) statsByTeam[rr.team_id] = { activeWOs: 0, completedWOs: 0, activeRRs: 0 };
      if (ACTIVE_REPAIR_REQUEST_STATUSES.includes(rr.status)) {
        statsByTeam[rr.team_id].activeRRs += 1;
      }
    }

    let enriched = (data || []).map((t) => {
      const s = statsByTeam[t.id] || { activeWOs: 0, completedWOs: 0, activeRRs: 0 };
      const computedType = t.team_type || (t.leader_id ? 'external' : 'government');
      const computedApproval = t.is_suspended ? 'suspended' : t.approval_status || 'approved';
      const liveWorkload = Math.max(t.active_jobs_count || 0, s.activeWOs + s.activeRRs);
      const completedTotal = Math.max(t.completed_jobs_count || 0, s.completedWOs);
      return {
        ...t,
        members: t.members || [],
        skills: t.skills || [],
        team_type: computedType,
        approval_status: computedApproval,
        expertise:
          t.expertise ||
          (t.skills?.length ? t.skills.map((sk) => sk.skill_name).join(', ') : t.category || 'General Civil & Road Maintenance'),
        active_workload: liveWorkload,
        completed_jobs_count: completedTotal,
        past_performance_score: Number(t.past_performance_score ?? 4.5),
      };
    });

    if (team_type) {
      enriched = enriched.filter((t) => t.team_type === team_type);
    }
    if (approved_only === 'true') {
      enriched = enriched.filter((t) => t.approval_status === 'approved' && !t.is_suspended);
    }

    return sendSuccess(
      res,
      enriched.length === 0 ? 'No maintenance teams found' : 'Maintenance teams retrieved',
      { teams: enriched, schema_warnings: schemaWarnings }
    );
  } catch (err) {
    console.error('[Resources][Teams] Unhandled error:', err?.message || err);
    return next(err);
  }
});

router.post(
  '/resources/teams/:teamId/members',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const { user_id, role_in_team = 'member' } = req.body;
      if (!user_id) throw new AppError('user_id is required', 400);

      const { data, error } = await supabaseAdmin
        .from('team_members')
        .upsert({ team_id: req.params.teamId, user_id, role_in_team }, { onConflict: 'team_id,user_id' })
        .select('*')
        .single();

      if (error) throw error;
      return sendSuccess(res, 'Team member assigned', { member: data }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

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
// REPAIR REQUESTS & QUOTATION WORKFLOW (Option 1: Hire a Repair Team)
// ============================================================================
router.get('/repair-requests', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { master_issue_id, status } = req.query;
    let query = supabaseAdmin
      .from('repair_requests')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, address, latitude, longitude, risk_score, priority_level, is_emergency, status,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        ),
        team:maintenance_teams(id, name, category, expertise, service_area, base_locality, status, contact_phone, team_type, approval_status),
        work_order:work_orders!repair_requests_work_order_id_fkey(id, work_order_code, status)
      `)
      .order('created_at', { ascending: false });

    if (master_issue_id) query = query.eq('master_issue_id', master_issue_id);
    if (status) query = query.eq('status', status);

    const { data, error } = await query;
    if (error) throw error;

    let requests = data || [];
    if (req.profile.role === ROLES.CONTRACTOR) {
      const [{ data: myTeams }, { data: ledTeams }] = await Promise.all([
        supabaseAdmin.from('team_members').select('team_id').eq('user_id', req.profile.id),
        supabaseAdmin.from('maintenance_teams').select('id').eq('leader_id', req.profile.id),
      ]);
      const myTeamIds = new Set([
        ...(myTeams || []).map((t) => t.team_id),
        ...(ledTeams || []).map((t) => t.id),
      ]);
      requests = requests.filter((r) => myTeamIds.has(r.team_id));
    }

    return sendSuccess(res, 'Repair requests retrieved', { repair_requests: requests });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/repair-requests',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const parsed = createRepairRequestSchema.parse(req.body);

      const { data: issue, error: issueErr } = await supabaseAdmin
        .from('master_issues')
        .select('id, issue_code, title, status, verification_status, department_id, category:issue_categories(slug, name)')
        .eq('id', parsed.master_issue_id)
        .single();

      if (issueErr || !issue) throw new AppError('Master issue not found', 404);
      if (!isIssueVerified(issue)) {
        throw new AppError('Verify the complaint before sending a repair request to an external team.', 400);
      }

      const { data: team, error: teamErr } = await supabaseAdmin
        .from('maintenance_teams')
        .select('*')
        .eq('id', parsed.team_id)
        .single();

      if (teamErr || !team) throw new AppError('Repair team not found', 404);
      if (team.is_suspended || team.approval_status === 'suspended' || team.approval_status === 'rejected') {
        throw new AppError(`Cannot assign: repair team "${team.name}" is not approved/active.`, 400);
      }

      const dupResult = await checkAndHandleActiveAssignments({
        db: supabaseAdmin,
        masterIssueId: parsed.master_issue_id,
        allowReassignment: parsed.allow_reassignment,
        reassignmentReason: parsed.reassignment_reason,
      });

      const { data: repairRequest, error } = await supabaseAdmin
        .from('repair_requests')
        .insert({
          master_issue_id: parsed.master_issue_id,
          team_id: parsed.team_id,
          requested_by: req.profile.id,
          scope_notes: parsed.scope_notes,
          priority_note: parsed.priority_note || null,
          target_date: parsed.target_date || null,
          quotation_required: parsed.quotation_required,
          status: 'pending_team_response',
        })
        .select('*')
        .single();

      if (error) throw error;

      const now = new Date().toISOString();
      await supabaseAdmin
        .from('master_issues')
        .update({
          execution_path: 'hire_repair_team',
          execution_path_selected_by: req.profile.id,
          execution_path_selected_at: now,
          status: 'repair_requested',
        })
        .eq('id', parsed.master_issue_id);

      await syncLinkedReportsStatus(supabaseAdmin, parsed.master_issue_id, { status: 'repair_requested' });

      await notifyTeamMembers(supabaseAdmin, parsed.team_id, {
        title: `New Pothole Repair Request: ${repairRequest.request_code}`,
        message: `${issue.issue_code} (${issue.title}) — Please accept or reject the request and submit your quotation.`,
        type: 'repair',
        relatedIssueId: parsed.master_issue_id,
      });

      await notifyLinkedCitizens(supabaseAdmin, parsed.master_issue_id, {
        title: `Repair Team Requested (${issue.issue_code})`,
        message: `Government selected approved repair team "${team.name}" for your reported pothole.`,
        type: 'repair',
      });

      await logAudit({
        user: req.profile,
        action: dupResult.hasConflicts ? 'REPAIR_REQUEST_REASSIGNED' : 'REPAIR_REQUEST_SENT',
        entityType: 'repair_request',
        entityId: repairRequest.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: {
          request_code: repairRequest.request_code,
          team_id: team.id,
          team_name: team.name,
          superseded: dupResult.conflicts,
        },
        reason: parsed.reassignment_reason || parsed.scope_notes,
      });

      return sendSuccess(res, 'Repair request sent to approved repair team', { repair_request: repairRequest }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/repair-requests/:id/respond',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const parsed = respondRepairRequestSchema.parse(req.body);
      const { data: rr, error: fetchErr } = await supabaseAdmin
        .from('repair_requests')
        .select('*, team:maintenance_teams(id, name), master_issue:master_issues(id, issue_code, title)')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !rr) throw new AppError('Repair request not found', 404);
      if (rr.status !== 'pending_team_response') {
        throw new AppError(`Cannot respond to repair request in status "${rr.status}".`, 400);
      }

      if (req.profile.role === ROLES.CONTRACTOR) {
        const belongs = await userBelongsToTeam(supabaseAdmin, req.profile.id, rr.team_id);
        if (!belongs) {
          throw new AppError('Access denied: this repair request is not assigned to your team.', 403);
        }
      }

      if (parsed.decision === 'reject' && (!parsed.note || parsed.note.trim().length < 5)) {
        throw new AppError('Please provide a rejection reason (minimum 5 characters).', 400);
      }

      const isAccepted = parsed.decision === 'accept';
      const nextStatus = isAccepted ? 'accepted' : 'rejected_by_team';

      const { data: updated, error } = await supabaseAdmin
        .from('repair_requests')
        .update({
          status: nextStatus,
          team_responded_by: req.profile.id,
          team_responded_at: new Date().toISOString(),
          team_response_note: parsed.note?.trim() || null,
        })
        .eq('id', rr.id)
        .select('*')
        .single();

      if (error) throw error;

      if (!isAccepted) {
        await supabaseAdmin
          .from('master_issues')
          .update({ status: 'verified' })
          .eq('id', rr.master_issue_id);
        await syncLinkedReportsStatus(supabaseAdmin, rr.master_issue_id, { status: 'verified' });
      }

      await notifyRoleUsers(supabaseAdmin, [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER], {
        title: `Repair Request ${rr.request_code} ${isAccepted ? 'Accepted' : 'Rejected'}`,
        message: `${rr.team?.name || 'Repair Team'} ${isAccepted ? 'accepted' : 'rejected'} ${rr.master_issue?.issue_code}.`,
        type: 'repair',
        relatedIssueId: rr.master_issue_id,
      });

      await logAudit({
        user: req.profile,
        action: isAccepted ? 'REPAIR_REQUEST_ACCEPTED' : 'REPAIR_REQUEST_REJECTED',
        entityType: 'repair_request',
        entityId: rr.id,
        relatedIssueId: rr.master_issue_id,
        newValue: { status: nextStatus, team_id: rr.team_id },
        reason: parsed.note?.trim() || null,
      });

      return sendSuccess(
        res,
        isAccepted ? 'Repair request accepted. Please submit quotation.' : 'Repair request rejected.',
        { repair_request: updated }
      );
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/repair-requests/:id/quotation',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const parsed = submitQuotationSchema.parse(req.body);
      const { data: rr, error: fetchErr } = await supabaseAdmin
        .from('repair_requests')
        .select('*, team:maintenance_teams(id, name), master_issue:master_issues(id, issue_code, title)')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !rr) throw new AppError('Repair request not found', 404);
      if (!['accepted', 'quotation_rejected'].includes(rr.status)) {
        throw new AppError(`Quotation can only be submitted after acceptance (current status: ${rr.status}).`, 400);
      }

      if (req.profile.role === ROLES.CONTRACTOR) {
        const belongs = await userBelongsToTeam(supabaseAdmin, req.profile.id, rr.team_id);
        if (!belongs) {
          throw new AppError('Access denied: this repair request is not assigned to your team.', 403);
        }
      }

      const { data: updated, error } = await supabaseAdmin
        .from('repair_requests')
        .update({
          status: 'quotation_submitted',
          quoted_amount: parsed.quoted_amount,
          estimated_duration_days: parsed.estimated_duration_days,
          proposed_method: parsed.proposed_method,
          materials_breakdown: parsed.materials_breakdown,
          quotation_notes: parsed.quotation_notes || null,
          quotation_submitted_by: req.profile.id,
          quotation_submitted_at: new Date().toISOString(),
        })
        .eq('id', rr.id)
        .select('*')
        .single();

      if (error) throw error;

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'quotation_submitted' })
        .eq('id', rr.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, rr.master_issue_id, { status: 'quotation_submitted' });

      await notifyRoleUsers(supabaseAdmin, [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER], {
        title: `Quotation Submitted: ${rr.request_code}`,
        message: `${rr.team?.name} quoted ₹${Number(parsed.quoted_amount).toLocaleString()} (${parsed.estimated_duration_days} days) for ${rr.master_issue?.issue_code}.`,
        type: 'verification',
        relatedIssueId: rr.master_issue_id,
      });

      await logAudit({
        user: req.profile,
        action: 'REPAIR_QUOTATION_SUBMITTED',
        entityType: 'repair_request',
        entityId: rr.id,
        relatedIssueId: rr.master_issue_id,
        newValue: {
          quoted_amount: parsed.quoted_amount,
          estimated_duration_days: parsed.estimated_duration_days,
          proposed_method: parsed.proposed_method,
        },
        reason: parsed.quotation_notes || null,
      });

      return sendSuccess(res, 'Quotation submitted for government review', { repair_request: updated });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/repair-requests/:id/review-quotation',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = reviewQuotationSchema.parse(req.body);
      const { data: rr, error: fetchErr } = await supabaseAdmin
        .from('repair_requests')
        .select('*, team:maintenance_teams(id, name, leader_id, active_jobs_count), master_issue:master_issues(id, issue_code, title, description, department_id)')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !rr) throw new AppError('Repair request not found', 404);
      if (rr.status !== 'quotation_submitted' && !(rr.status === 'accepted' && !rr.quotation_required)) {
        throw new AppError(`Cannot review quotation when status is "${rr.status}".`, 400);
      }

      const now = new Date().toISOString();
      if (parsed.decision === 'reject') {
        if (!parsed.review_notes || parsed.review_notes.trim().length < 5) {
          throw new AppError('Please provide a quotation rejection reason (minimum 5 characters).', 400);
        }

        const { data: updated, error } = await supabaseAdmin
          .from('repair_requests')
          .update({
            status: 'quotation_rejected',
            quotation_reviewed_by: req.profile.id,
            quotation_reviewed_at: now,
            quotation_review_notes: parsed.review_notes.trim(),
          })
          .eq('id', rr.id)
          .select('*')
          .single();

        if (error) throw error;

        await notifyTeamMembers(supabaseAdmin, rr.team_id, {
          title: `Quotation Rejected: ${rr.request_code}`,
          message: `Government rejected your quotation for ${rr.master_issue?.issue_code}. Notes: ${parsed.review_notes.trim()}`,
          type: 'repair',
          relatedIssueId: rr.master_issue_id,
        });

        await logAudit({
          user: req.profile,
          action: 'REPAIR_QUOTATION_REJECTED',
          entityType: 'repair_request',
          entityId: rr.id,
          relatedIssueId: rr.master_issue_id,
          reason: parsed.review_notes.trim(),
        });

        return sendSuccess(res, 'Quotation rejected and returned to repair team', { repair_request: updated });
      }

      // Approve quotation & create work order
      const issue = rr.master_issue;
      const { data: budget } = await supabaseAdmin
        .from('budgets')
        .select('id')
        .eq('department_id', issue.department_id)
        .maybeSingle();

      const targetDate =
        parsed.target_completion_date ||
        rr.target_date ||
        (rr.estimated_duration_days
          ? new Date(Date.now() + rr.estimated_duration_days * 86400000).toISOString().slice(0, 10)
          : null);

      const { data: wo, error: woErr } = await supabaseAdmin
        .from('work_orders')
        .insert({
          master_issue_id: rr.master_issue_id,
          department_id: issue.department_id,
          budget_id: budget?.id || null,
          repair_request_id: rr.id,
          assignment_mode: 'external_repair_team',
          created_by: req.profile.id,
          approved_by: req.profile.id,
          contractor_id: rr.team?.leader_id || null,
          title: `Pothole Repair: ${issue.title}`,
          work_description: rr.proposed_method || rr.scope_notes || issue.description,
          instructions: [rr.scope_notes, parsed.review_notes].filter(Boolean).join('\nGov Approval Note: '),
          required_equipment: rr.materials_breakdown || null,
          estimated_cost: Number(rr.quoted_amount || 0),
          approved_budget: Number(rr.quoted_amount || 0),
          status: 'assigned',
          start_date: now.slice(0, 10),
          target_completion_date: targetDate,
        })
        .select('*')
        .single();

      if (woErr) throw woErr;

      await supabaseAdmin.from('work_order_assignments').insert({
        work_order_id: wo.id,
        team_id: rr.team_id,
        contractor_id: rr.team?.leader_id || null,
        assigned_by: req.profile.id,
        notes: parsed.review_notes || rr.scope_notes,
      });

      const { data: updatedRr, error: rrUpdErr } = await supabaseAdmin
        .from('repair_requests')
        .update({
          status: 'work_order_created',
          quotation_reviewed_by: req.profile.id,
          quotation_reviewed_at: now,
          quotation_review_notes: parsed.review_notes?.trim() || 'Quotation approved and work order issued.',
          work_order_id: wo.id,
        })
        .eq('id', rr.id)
        .select('*')
        .single();

      if (rrUpdErr) throw rrUpdErr;

      await supabaseAdmin
        .from('maintenance_teams')
        .update({ active_jobs_count: (rr.team?.active_jobs_count || 0) + 1 })
        .eq('id', rr.team_id);

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'assigned' })
        .eq('id', rr.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, rr.master_issue_id, { status: 'assigned' });

      await notifyTeamMembers(supabaseAdmin, rr.team_id, {
        title: `Quotation Approved & Work Order Issued: ${wo.work_order_code}`,
        message: `Your quotation for ${issue.issue_code} was approved. Begin repair and upload before/during/after photos.`,
        type: 'repair',
        relatedIssueId: rr.master_issue_id,
      });

      await notifyLinkedCitizens(supabaseAdmin, rr.master_issue_id, {
        title: `Work Order Issued (${issue.issue_code})`,
        message: `Quotation approved for "${rr.team?.name}". Repair work order ${wo.work_order_code} has been assigned.`,
        type: 'repair',
      });

      await notifyFollowedLocationRepairUpdate({
        masterIssueId: rr.master_issue_id,
        repairStatus: 'assigned',
        workOrderCode: wo.work_order_code,
        statusNote: `Repair team "${rr.team?.name || 'Assigned Team'}" scheduled.`,
        actorUserId: req.profile.id,
      });

      await logAudit({
        user: req.profile,
        action: 'REPAIR_QUOTATION_APPROVED_WORK_ORDER_CREATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: rr.master_issue_id,
        newValue: {
          repair_request_id: rr.id,
          work_order_code: wo.work_order_code,
          approved_budget: wo.approved_budget,
          team_id: rr.team_id,
        },
        reason: parsed.review_notes?.trim() || 'Quotation approved',
      });

      return sendSuccess(
        res,
        'Quotation approved and work order created',
        { repair_request: updatedRr, work_order: wo },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

// ============================================================================
// WORK ORDERS & REPAIR WORKFLOW
// ============================================================================
router.get('/work-orders', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { status, department_id, jurisdiction_id, team_id, category_id, due_before, search } = req.query;

    let query = supabaseAdmin
      .from('work_orders')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, address, latitude, longitude, risk_score, priority_level, is_emergency, status, jurisdiction_id, category_id,
          category:issue_categories(id, name, slug),
          jurisdiction:jurisdictions(id, name, code, authority_name),
          media:report_media(id, public_url, media_type)
        ),
        department:departments(id, name, code),
        assignments:work_order_assignments(*, team:maintenance_teams(id, name, base_locality, contact_phone)),
        progress:work_progress(*),
        verifications:repair_verifications(*)
      `)
      .order('created_at', { ascending: false });

    if (status) query = query.eq('status', status);
    if (department_id) query = query.eq('department_id', department_id);
    if (due_before) query = query.lte('target_completion_date', due_before);

    const { data, error } = await query;
    if (error) throw error;

    let workOrders = data || [];

    // Contractors / Maintenance team members see only work orders assigned to them or their team
    if (req.profile.role === ROLES.CONTRACTOR) {
      const { data: myTeams } = await supabaseAdmin
        .from('team_members')
        .select('team_id')
        .eq('user_id', req.profile.id);
      const myTeamIds = new Set((myTeams || []).map((t) => t.team_id));

      workOrders = workOrders.filter(
        (wo) =>
          wo.contractor_id === req.profile.id ||
          (wo.assignments || []).some((a) => a.contractor_id === req.profile.id || myTeamIds.has(a.team_id))
      );
    }

    if (jurisdiction_id) {
      workOrders = workOrders.filter((wo) => wo.master_issue?.jurisdiction_id === jurisdiction_id);
    }
    if (category_id) {
      workOrders = workOrders.filter((wo) => wo.master_issue?.category_id === category_id);
    }
    if (team_id) {
      workOrders = workOrders.filter((wo) => (wo.assignments || []).some((a) => a.team_id === team_id));
    }
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      workOrders = workOrders.filter(
        (wo) =>
          String(wo.work_order_code || '').toLowerCase().includes(q) ||
          String(wo.master_issue?.issue_code || '').toLowerCase().includes(q) ||
          String(wo.title || '').toLowerCase().includes(q)
      );
    }

    const enriched = workOrders.map((wo) => {
      const latestVer = [...(wo.verifications || [])].sort(
        (a, b) => new Date(b.verified_at) - new Date(a.verified_at)
      )[0];
      return {
        ...wo,
        rejection_reason:
          wo.rejection_reason ||
          (latestVer?.verification_status === 'rejected_reopen' ? latestVer.observations : null),
      };
    });

    return sendSuccess(res, 'Work orders retrieved', { work_orders: enriched });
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
        .select('id, department_id, issue_code, title')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      if (req.body.team_id) {
        await assertTeamEligibleForWorkOrder(req.body.team_id);
      }

      const dupResult = await checkAndHandleActiveAssignments({
        db: supabaseAdmin,
        masterIssueId: parsed.master_issue_id,
        allowReassignment: Boolean(req.body.allow_reassignment),
        reassignmentReason: req.body.reassignment_reason,
      });

      const deptId = parsed.department_id || issue.department_id;
      const { data: budget } = await supabaseAdmin
        .from('budgets')
        .select('id')
        .eq('department_id', deptId)
        .maybeSingle();

      const isDraft = Boolean(req.body.draft);
      const initialWoStatus = isDraft
        ? 'awaiting_approval'
        : req.body.team_id
        ? 'assigned'
        : 'work_order_created';

      let { data: wo, error } = await supabaseAdmin
        .from('work_orders')
        .insert({
          master_issue_id: parsed.master_issue_id,
          department_id: deptId,
          budget_id: budget?.id || null,
          assignment_mode: req.body.assignment_mode || 'standard',
          created_by: req.profile.id,
          approved_by: isDraft ? null : req.profile.id,
          title: parsed.title,
          work_description: parsed.work_description,
          instructions: req.body.instructions || null,
          required_equipment: req.body.required_equipment || null,
          estimated_cost: parsed.estimated_cost,
          approved_budget: parsed.approved_budget ?? parsed.estimated_cost,
          status: initialWoStatus,
          start_date: parsed.start_date || new Date().toISOString().slice(0, 10),
          target_completion_date: parsed.target_completion_date || null,
        })
        .select('*')
        .single();

      if (error && error.code === '42703') {
        const retry = await supabaseAdmin
          .from('work_orders')
          .insert({
            master_issue_id: parsed.master_issue_id,
            department_id: deptId,
            budget_id: budget?.id || null,
            created_by: req.profile.id,
            approved_by: isDraft ? null : req.profile.id,
            title: parsed.title,
            work_description: parsed.work_description,
            estimated_cost: parsed.estimated_cost,
            approved_budget: parsed.approved_budget ?? parsed.estimated_cost,
            status: initialWoStatus,
            start_date: parsed.start_date || new Date().toISOString().slice(0, 10),
            target_completion_date: parsed.target_completion_date || null,
          })
          .select('*')
          .single();
        wo = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      // Optional immediate team assignment from Assign Work modal
      if (req.body.team_id) {
        await supabaseAdmin.from('work_order_assignments').insert({
          work_order_id: wo.id,
          team_id: req.body.team_id,
          contractor_id: req.body.contractor_id || null,
          assigned_by: req.profile.id,
          notes: req.body.instructions || null,
        });

        if (!isDraft) {
          await notifyTeamMembers(supabaseAdmin, req.body.team_id, {
            title: `New Work Order Assigned: ${wo.work_order_code}`,
            message: `${wo.title} (${issue.issue_code}) has been assigned to your team.`,
            type: 'repair',
            relatedIssueId: parsed.master_issue_id,
          });
        }
      }

      const nextIssueStatus = isDraft ? 'awaiting_approval' : initialWoStatus;
      await supabaseAdmin
        .from('master_issues')
        .update({ status: nextIssueStatus })
        .eq('id', parsed.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, parsed.master_issue_id, { status: nextIssueStatus });

      await logAudit({
        user: req.profile,
        action: isDraft ? 'WORK_ORDER_DRAFT_CREATED' : 'WORK_ORDER_CREATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: {
          work_order_code: wo.work_order_code,
          status: wo.status,
          estimated_cost: wo.estimated_cost,
          team_id: req.body.team_id || null,
          superseded: dupResult.conflicts,
        },
        reason: req.body.reassignment_reason || null,
      });

      return sendSuccess(
        res,
        isDraft ? 'Draft work order created (awaiting approval)' : 'Work order created successfully',
        { work_order: wo },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  '/work-orders/:id/status',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const { status, reason } = req.body;
      const { data: wo, error: fetchErr } = await supabaseAdmin
        .from('work_orders')
        .select('*, assignments:work_order_assignments(team_id)')
        .eq('id', req.params.id)
        .single();
      if (fetchErr || !wo) throw new AppError('Work order not found', 404);

      // Map UI lifecycle terms cleanly to DB-valid statuses
      const targetMap = {
        draft: 'awaiting_approval',
        approved: wo.assignments?.length ? 'assigned' : 'work_order_created',
        issued: 'assigned',
        closed: 'resolved',
      };
      const nextStatus = targetMap[status] || status;

      validateWorkOrderTransition(wo.status, nextStatus);

      if (nextStatus === 'cancelled' && (!reason || String(reason).trim().length < 5)) {
        throw new AppError('A cancellation reason (minimum 5 characters) is required.', 400);
      }

      const updates = {
        status: nextStatus,
        ...(nextStatus === 'work_order_created' || nextStatus === 'assigned'
          ? { approved_by: wo.approved_by || req.profile.id }
          : {}),
      };

      const { data: updated, error } = await supabaseAdmin
        .from('work_orders')
        .update(updates)
        .eq('id', wo.id)
        .select('*')
        .single();
      if (error) throw error;

      if (['assigned', 'work_order_created', 'in_progress', 'resolved', 'reopened'].includes(nextStatus)) {
        await supabaseAdmin
          .from('master_issues')
          .update({ status: nextStatus })
          .eq('id', wo.master_issue_id);
        await syncLinkedReportsStatus(supabaseAdmin, wo.master_issue_id, { status: nextStatus });

        await notifyFollowedLocationRepairUpdate({
          masterIssueId: wo.master_issue_id,
          repairStatus: nextStatus,
          workOrderCode: wo.work_order_code,
          statusNote: reason ? String(reason).trim() : null,
          actorUserId: req.profile.id,
        });
      }

      if (nextStatus === 'assigned' && wo.assignments?.[0]?.team_id) {
        await notifyTeamMembers(supabaseAdmin, wo.assignments[0].team_id, {
          title: `Work Order Issued: ${wo.work_order_code}`,
          message: `Work order "${wo.title}" has been approved and issued to your team.`,
          type: 'repair',
          relatedIssueId: wo.master_issue_id,
        });
      }

      await logAudit({
        user: req.profile,
        action: `WORK_ORDER_STATUS_${nextStatus.toUpperCase()}`,
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        previousValue: { status: wo.status },
        newValue: { status: nextStatus },
        reason: reason || null,
      });

      return sendSuccess(res, `Work order updated to ${nextStatus}`, { work_order: updated });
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
      if (parsed.team_id) {
        await assertTeamEligibleForWorkOrder(parsed.team_id);
      }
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

      if (parsed.team_id) {
        const { data: members } = await supabaseAdmin
          .from('team_members')
          .select('user_id')
          .eq('team_id', parsed.team_id);
        for (const m of members || []) {
          await supabaseAdmin.from('notifications').insert({
            user_id: m.user_id,
            title: `Work Order Assigned: ${wo.work_order_code}`,
            message: `${wo.title} is now assigned to your maintenance team.`,
            type: 'repair',
            related_issue_id: wo.master_issue_id,
          });
        }
      }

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

// Worker Start Work
router.post(
  '/work-orders/:id/start',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const { data: wo } = await supabaseAdmin.from('work_orders').select('*').eq('id', req.params.id).single();
      if (!wo) throw new AppError('Work order not found', 404);

      let { data: updated, error } = await supabaseAdmin
        .from('work_orders')
        .update({
          status: 'in_progress',
          started_at: wo.started_at || new Date().toISOString(),
        })
        .eq('id', wo.id)
        .select('*')
        .single();

      if (error && isSchemaMismatch(error)) {
        const retry = await supabaseAdmin
          .from('work_orders')
          .update({ status: 'in_progress' })
          .eq('id', wo.id)
          .select('*')
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'in_progress' })
        .eq('id', wo.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, wo.master_issue_id, { status: 'in_progress' });

      await notifyFollowedLocationRepairUpdate({
        masterIssueId: wo.master_issue_id,
        repairStatus: 'in_progress',
        workOrderCode: wo.work_order_code,
        actorUserId: req.profile.id,
      });

      await logAudit({
        user: req.profile,
        action: 'WORK_STARTED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
      });

      return sendSuccess(res, 'Work started and marked In Progress', { work_order: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Worker Upload Completion Proof (Before + During + After photos to kudla360-evidence)
router.post(
  '/work-orders/:id/submit-completion',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.DEPARTMENT_OFFICER, ROLES.GOVERNMENT_ADMIN),
  upload.fields([
    { name: 'before_image', maxCount: 2 },
    { name: 'during_image', maxCount: 2 },
    { name: 'after_image', maxCount: 2 },
  ]),
  async (req, res, next) => {
    try {
      const { data: wo } = await supabaseAdmin.from('work_orders').select('*').eq('id', req.params.id).single();
      if (!wo) throw new AppError('Work order not found', 404);

      const beforeFiles = req.files?.before_image || [];
      const duringFiles = req.files?.during_image || [];
      const afterFiles = req.files?.after_image || [];

      const beforeUrls = [];
      for (const f of beforeFiles) {
        const u = await uploadWorkPhoto(f, wo.id, 'before', req.profile.id, wo.master_issue_id);
        if (u) beforeUrls.push(u);
      }

      const duringUrls = [];
      for (const f of duringFiles) {
        const u = await uploadWorkPhoto(f, wo.id, 'during', req.profile.id, wo.master_issue_id);
        if (u) duringUrls.push(u);
      }

      const afterUrls = [];
      for (const f of afterFiles) {
        const u = await uploadWorkPhoto(f, wo.id, 'after', req.profile.id, wo.master_issue_id);
        if (u) afterUrls.push(u);
      }

      const statusNote = req.body.completion_description || req.body.remarks || 'Repair work completed and submitted for government approval.';
      const costIncurred = Number(req.body.actual_cost_incurred || 0);

      let { data: progress, error } = await supabaseAdmin
        .from('work_progress')
        .insert({
          work_order_id: wo.id,
          updated_by: req.profile.id,
          progress_percent: 100,
          status_note: statusNote,
          actual_cost_incurred: costIncurred,
          before_media_urls: beforeUrls,
          during_media_urls: duringUrls,
          after_media_urls: afterUrls,
        })
        .select('*')
        .single();

      if (error && error.code === '42703') {
        const retry = await supabaseAdmin
          .from('work_progress')
          .insert({
            work_order_id: wo.id,
            updated_by: req.profile.id,
            progress_percent: 100,
            status_note: statusNote,
            actual_cost_incurred: costIncurred,
            before_media_urls: beforeUrls,
            after_media_urls: afterUrls,
          })
          .select('*')
          .single();
        progress = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      // Never allow workers to mark issue as resolved themselves
      const woCompPayload = {
        status: 'awaiting_government_approval',
        submitted_at: new Date().toISOString(),
        actual_cost: Number(wo.actual_cost || 0) + costIncurred,
        actual_completion_date: req.body.completion_date || new Date().toISOString().slice(0, 10),
      };
      let { error: woCompErr } = await supabaseAdmin
        .from('work_orders')
        .update(woCompPayload)
        .eq('id', wo.id);

      if (woCompErr && isSchemaMismatch(woCompErr)) {
        await supabaseAdmin
          .from('work_orders')
          .update({
            status: 'awaiting_repair_verification',
            actual_cost: Number(wo.actual_cost || 0) + costIncurred,
            actual_completion_date: req.body.completion_date || new Date().toISOString().slice(0, 10),
          })
          .eq('id', wo.id);
      }

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'awaiting_repair_verification' })
        .eq('id', wo.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, wo.master_issue_id, { status: 'awaiting_repair_verification' });

      await notifyRoleUsers(supabaseAdmin, [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER], {
        title: `Completion Submitted: ${wo.work_order_code}`,
        message: `Repair team submitted completion proof for ${wo.title}. Awaiting government verification.`,
        type: 'verification',
        relatedIssueId: wo.master_issue_id,
      });

      await logAudit({
        user: req.profile,
        action: 'REPAIR_SUBMITTED_FOR_APPROVAL',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: {
          before_photos: beforeUrls.length,
          during_photos: duringUrls.length,
          after_photos: afterUrls.length,
        },
        reason: statusNote,
      });

      return sendSuccess(res, 'Completion evidence submitted for government approval', {
        progress,
        before_urls: beforeUrls,
        during_urls: duringUrls,
        after_urls: afterUrls,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/work-orders/:id/progress',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.DEPARTMENT_OFFICER, ROLES.GOVERNMENT_ADMIN),
  upload.fields([
    { name: 'before_image', maxCount: 2 },
    { name: 'during_image', maxCount: 2 },
    { name: 'after_image', maxCount: 2 },
  ]),
  async (req, res, next) => {
    try {
      const bodyPayload = {
        ...req.body,
        mark_completed: req.body.mark_completed === true || req.body.mark_completed === 'true',
        materials_used: Array.isArray(req.body.materials_used)
          ? req.body.materials_used
          : typeof req.body.materials_used === 'string' && req.body.materials_used.trim()
          ? req.body.materials_used.split(',').map((s) => s.trim()).filter(Boolean)
          : [],
      };
      const parsed = workProgressSchema.parse(bodyPayload);
      const { data: wo } = await supabaseAdmin.from('work_orders').select('*').eq('id', req.params.id).single();
      if (!wo) throw new AppError('Work order not found', 404);

      const beforeUrls = [];
      for (const f of req.files?.before_image || []) {
        const u = await uploadWorkPhoto(f, wo.id, 'before', req.profile.id, wo.master_issue_id);
        if (u) beforeUrls.push(u);
      }
      const duringUrls = [];
      for (const f of req.files?.during_image || []) {
        const u = await uploadWorkPhoto(f, wo.id, 'during', req.profile.id, wo.master_issue_id);
        if (u) duringUrls.push(u);
      }
      const afterUrls = [];
      for (const f of req.files?.after_image || []) {
        const u = await uploadWorkPhoto(f, wo.id, 'after', req.profile.id, wo.master_issue_id);
        if (u) afterUrls.push(u);
      }

      let { data: progress, error } = await supabaseAdmin
        .from('work_progress')
        .insert({
          work_order_id: wo.id,
          updated_by: req.profile.id,
          progress_percent: parsed.progress_percent,
          status_note: parsed.status_note,
          materials_used: parsed.materials_used,
          actual_cost_incurred: parsed.actual_cost_incurred,
          before_media_urls: beforeUrls,
          during_media_urls: duringUrls,
          after_media_urls: afterUrls,
        })
        .select('*')
        .single();

      if (error && isSchemaMismatch(error)) {
        const retry = await supabaseAdmin
          .from('work_progress')
          .insert({
            work_order_id: wo.id,
            updated_by: req.profile.id,
            progress_percent: parsed.progress_percent,
            status_note: parsed.status_note,
            materials_used: parsed.materials_used,
            actual_cost_incurred: parsed.actual_cost_incurred,
            before_media_urls: beforeUrls,
            after_media_urls: afterUrls,
          })
          .select('*')
          .single();
        progress = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      const newStatus =
        parsed.mark_completed || parsed.progress_percent === 100
          ? 'awaiting_government_approval'
          : 'in_progress';

      const { error: woProgErr } = await supabaseAdmin
        .from('work_orders')
        .update({
          status: newStatus,
          started_at: wo.started_at || new Date().toISOString(),
          actual_cost: Number(wo.actual_cost || 0) + Number(parsed.actual_cost_incurred || 0),
          actual_completion_date:
            newStatus === 'awaiting_government_approval' ? new Date().toISOString().slice(0, 10) : null,
        })
        .eq('id', wo.id);

      if (woProgErr && isSchemaMismatch(woProgErr)) {
        await supabaseAdmin
          .from('work_orders')
          .update({
            status: newStatus === 'awaiting_government_approval' ? 'awaiting_repair_verification' : 'in_progress',
            actual_cost: Number(wo.actual_cost || 0) + Number(parsed.actual_cost_incurred || 0),
            actual_completion_date:
              newStatus === 'awaiting_government_approval' ? new Date().toISOString().slice(0, 10) : null,
          })
          .eq('id', wo.id);
      }

      const nextIssueStatus =
        newStatus === 'awaiting_government_approval' ? 'awaiting_repair_verification' : 'in_progress';

      await supabaseAdmin
        .from('master_issues')
        .update({ status: nextIssueStatus })
        .eq('id', wo.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, wo.master_issue_id, { status: nextIssueStatus });

      await notifyFollowedLocationRepairUpdate({
        masterIssueId: wo.master_issue_id,
        repairStatus: nextIssueStatus,
        workOrderCode: wo.work_order_code,
        statusNote: parsed.status_note || null,
        actorUserId: req.profile.id,
      });

      await logAudit({
        user: req.profile,
        action: newStatus === 'awaiting_government_approval' ? 'REPAIR_SUBMITTED_FOR_APPROVAL' : 'WORK_PROGRESS_UPDATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: {
          progress_percent: parsed.progress_percent,
          status: newStatus,
          photos: { before: beforeUrls.length, during: duringUrls.length, after: afterUrls.length },
        },
        reason: parsed.status_note,
      });

      return sendSuccess(res, 'Repair progress recorded', { progress, status: newStatus });
    } catch (err) {
      return next(err);
    }
  }
);

// Government Verification & Approval of Completed Work
router.post(
  '/work-orders/:id/verify',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = repairVerificationSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin
        .from('work_orders')
        .select('*, progress:work_progress(*)')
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

      let { error: woVerifyErr } = await supabaseAdmin
        .from('work_orders')
        .update({
          status: isApproved ? 'approved' : 'rejected',
          rejection_reason: isApproved ? null : parsed.observations,
        })
        .eq('id', wo.id);

      if (woVerifyErr && isSchemaMismatch(woVerifyErr)) {
        await supabaseAdmin
          .from('work_orders')
          .update({
            status: isApproved ? 'resolved' : 'reopened',
          })
          .eq('id', wo.id);
      }

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('id, issue_code, title, reopened_count, priority_level, is_emergency, category:issue_categories(slug, name)')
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

      await syncLinkedReportsStatus(supabaseAdmin, wo.master_issue_id, { status: nextStatus });

      await notifyFollowedLocationRepairUpdate({
        masterIssueId: wo.master_issue_id,
        repairStatus: nextStatus,
        workOrderCode: wo.work_order_code,
        statusNote: parsed.observations || null,
        actorUserId: req.profile.id,
      });

      if (isApproved) {
        const { data: woAssigns } = await supabaseAdmin
          .from('work_order_assignments')
          .select('team_id')
          .eq('work_order_id', wo.id);
        for (const a of woAssigns || []) {
          if (!a.team_id) continue;
          const { data: teamRow } = await supabaseAdmin
            .from('maintenance_teams')
            .select('active_jobs_count, completed_jobs_count')
            .eq('id', a.team_id)
            .maybeSingle();
          if (teamRow) {
            await supabaseAdmin
              .from('maintenance_teams')
              .update({
                active_jobs_count: Math.max(0, (teamRow.active_jobs_count || 1) - 1),
                completed_jobs_count: (teamRow.completed_jobs_count || 0) + 1,
              })
              .eq('id', a.team_id);
          }
        }
      }

      // Find latest completion photo URL if available
      const latestProgress = (wo.progress || []).sort(
        (a, b) => new Date(b.created_at) - new Date(a.created_at)
      )[0];
      const completionPhotoUrl = latestProgress?.after_media_urls?.[0] || null;

      if (isApproved) {
        // Determine configurable reward points
        const { data: rewardRules } = await supabaseAdmin
          .from('reward_configurations')
          .select('*')
          .eq('is_active', true);

        const catSlug = issue?.category?.slug;
        const isHighPriority = issue?.is_emergency || ['critical', 'high'].includes(issue?.priority_level);
        const matchingRule =
          (isHighPriority && rewardRules?.find((r) => r.rule_key === 'resolved_high_priority')) ||
          rewardRules?.find((r) => r.category_slug === catSlug) ||
          rewardRules?.find((r) => r.rule_key === 'valid_accepted_report');

        const awardPoints = matchingRule?.points || 50;
        const ruleKey = matchingRule?.rule_key || 'resolved_default';

        // Credit reporting citizens (never twice for the same report & rule)
        const { data: linkedReports } = await supabaseAdmin
          .from('reports')
          .select('id, reporter_id, report_code')
          .eq('master_issue_id', wo.master_issue_id);

        for (const rpt of linkedReports || []) {
          const { data: existingTx } = await supabaseAdmin
            .from('reward_transactions')
            .select('id')
            .eq('user_id', rpt.reporter_id)
            .eq('related_report_id', rpt.id)
            .eq('rule_key', ruleKey)
            .maybeSingle();

          let creditedForCitizen = 0;
          if (!existingTx) {
            const { error: txErr } = await supabaseAdmin.from('reward_transactions').insert({
              user_id: rpt.reporter_id,
              points: awardPoints,
              reason: `Resolved & approved: ${issue?.issue_code} (${rpt.report_code})`,
              related_report_id: rpt.id,
              rule_key: ruleKey,
              transaction_type: 'earned',
            });
            if (!txErr) {
              creditedForCitizen = awardPoints;
              const { data: prof } = await supabaseAdmin
                .from('profiles')
                .select('contribution_points')
                .eq('id', rpt.reporter_id)
                .single();
              await supabaseAdmin
                .from('profiles')
                .update({ contribution_points: (prof?.contribution_points || 0) + awardPoints })
                .eq('id', rpt.reporter_id);
            }
          }

          // Send citizen resolution notification with completion photo, reward details, & FCM push
          await createAndDispatchNotification(supabaseAdmin, {
            user_id: rpt.reporter_id,
            title: `Issue ${issue?.issue_code} Resolved & Verified!`,
            message: `Your reported issue "${issue?.title}" has been repaired and approved by the government.${
              creditedForCitizen > 0 ? ` You earned +${creditedForCitizen} reward points!` : ''
            }`,
            type: 'reward',
            related_issue_id: wo.master_issue_id,
            related_report_id: rpt.id,
            metadata: {
              issue_code: issue?.issue_code,
              work_order_code: wo.work_order_code,
              completion_photo_url: completionPhotoUrl,
              points_awarded: creditedForCitizen,
              observations: parsed.observations,
              action_url: '/citizen/my-reports',
            },
          });
        }
      } else {
        // Notify assigned team/contractor of rejection
        if (wo.contractor_id) {
          await createAndDispatchNotification(supabaseAdmin, {
            user_id: wo.contractor_id,
            title: `Work Order ${wo.work_order_code} Rejected — Action Needed`,
            message: `Government rejected completion: ${parsed.observations}`,
            type: 'repair',
            related_issue_id: wo.master_issue_id,
            metadata: { action_url: '/worker' },
          });
        }
      }

      await logAudit({
        user: req.profile,
        action: isApproved ? 'REPAIR_VERIFIED_RESOLVED' : 'REPAIR_REJECTED_REOPENED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { status: nextStatus, completion_photo_url: completionPhotoUrl },
        reason: parsed.observations,
      });

      return sendSuccess(res, `Repair verification complete: ${nextStatus}`, { verification, status: nextStatus });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
