import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import {
  inspectionSchema,
  inspectionDecisionSchema,
  teamLeaderWorkersSchema,
  teamLeaderProgressSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';
import {
  checkAndHandleActiveAssignments,
  releaseAssignmentCapacitySafe,
  syncLinkedReportsStatus,
  notifyLinkedCitizens,
  notifyTeamMembers,
} from '../services/workflowGuards.js';
import {
  loadRecommendationsForIssue,
  withStaffAssignmentLock,
} from '../services/staffRecommendationService.js';
import { createAndDispatchNotification } from '../services/notificationService.js';
import {
  isMissingFvrTableError,
  listFallbackVerificationRequests,
  getFallbackVerificationRequestById,
  enrichFallbackVerificationRequests,
  createFallbackVerificationRequest,
  updateFallbackVerificationRequest,
} from '../services/verificationRequestStore.js';

const router = express.Router();

function isMissingSchemaError(err) {
  return ['42P01', 'PGRST205', 'PGRST200', '42703', 'PGRST204'].includes(err?.code);
}

async function incrementEngineerAssignmentCount(engineerId) {
  try {
    const { data: pRow } = await supabaseAdmin
      .from('profiles')
      .select('id, active_assignments_count')
      .eq('id', engineerId)
      .single();
    if (pRow) {
      await supabaseAdmin
        .from('profiles')
        .update({ active_assignments_count: Number(pRow.active_assignments_count || 0) + 1 })
        .eq('id', engineerId);
    }
  } catch {
    // Graceful no-op when migration 014 active_assignments_count column is absent
  }
}

async function resolveEngineerAvailability(engineerId) {
  let { data: eng, error: engErr } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name, role, account_status, availability_status')
    .eq('id', engineerId)
    .single();

  if (engErr && (engErr.code === '42703' || engErr.code === 'PGRST204')) {
    const retry = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, role, account_status')
      .eq('id', engineerId)
      .single();
    eng = retry.data;
    engErr = retry.error;
  }

  if (engErr || !eng) return { engineer: null, availability: null };

  let availability = eng.availability_status || null;
  if (!availability) {
    const { data: availAudit } = await supabaseAdmin
      .from('audit_logs')
      .select('new_value')
      .eq('entity_id', engineerId)
      .eq('action', 'FIELD_ENGINEER_AVAILABILITY_UPDATED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    availability = availAudit?.new_value?.availability_status || 'available';
  }
  return { engineer: eng, availability };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(allowed.includes(file.mimetype) ? null : new AppError('Only JPEG, PNG, WEBP allowed', 400), allowed.includes(file.mimetype));
  },
});

// List inspections (Engineers see ONLY own; Gov Admins/Officers/Auditors see all)
router.get('/', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const db = req.dbClient || supabaseAdmin;
    const runSelect = (includeReqJoin) => {
      let query = db
        .from('inspections')
        .select(
          includeReqJoin
            ? `
              *,
              master_issue:master_issues(
                id, issue_code, title, description, locality, status, risk_score, latitude, longitude, address,
                category:issue_categories(id, name, slug),
                media:report_media(id, public_url, media_type)
              ),
              inspector:profiles!inspections_inspector_id_fkey(id, full_name, email, role),
              verification_request:field_verification_requests!inspections_verification_request_id_fkey(id, request_code, reason, instructions, status)
            `
            : `
              *,
              master_issue:master_issues(
                id, issue_code, title, description, locality, status, risk_score, latitude, longitude, address,
                category:issue_categories(id, name, slug),
                media:report_media(id, public_url, media_type)
              ),
              inspector:profiles!inspections_inspector_id_fkey(id, full_name, email, role)
            `
        )
        .order('inspected_at', { ascending: false })
        .limit(100);

      if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
        query = query.eq('inspector_id', req.profile.id);
      }
      return query;
    };

    let { data, error } = await runSelect(true);
    if (error && isMissingSchemaError(error)) {
      const retry = await runSelect(false);
      data = retry.data;
      error = retry.error;
    }
    if (error) throw error;

    const list = data || [];
    const inspIds = list.map((i) => i.id).filter(Boolean);
    const historyByInsp = {};
    if (inspIds.length > 0) {
      const { data: reviewAudits } = await supabaseAdmin
        .from('audit_logs')
        .select('*')
        .in('entity_id', inspIds)
        .in('action', [
          'INSPECTION_APPROVED',
          'INSPECTION_REJECTED',
          'INSPECTION_INFO_REQUESTED',
          'INSPECTION_REINSPECTION_REQUESTED',
        ])
        .order('created_at', { ascending: false });

      for (const a of reviewAudits || []) {
        if (!historyByInsp[a.entity_id]) historyByInsp[a.entity_id] = [];
        historyByInsp[a.entity_id].push(a);
      }
    }

    const enriched = list.map((ins) => {
      const history = historyByInsp[ins.id] || [];
      const latestAction = history[0]?.action;
      const derivedReviewStatus =
        ins.government_review_status ||
        (latestAction === 'INSPECTION_APPROVED'
          ? 'approved'
          : latestAction === 'INSPECTION_REJECTED'
          ? 'rejected'
          : latestAction === 'INSPECTION_INFO_REQUESTED'
          ? 'needs_info'
          : 'pending_verification');

      return {
        ...ins,
        government_review_status: derivedReviewStatus,
        government_rejection_reason:
          ins.government_rejection_reason ||
          (derivedReviewStatus === 'rejected' || derivedReviewStatus === 'needs_info'
            ? history[0]?.reason || null
            : null),
        review_history: history,
      };
    });

    return sendSuccess(res, 'Inspections retrieved', { inspections: enriched });
  } catch (err) {
    return next(err);
  }
});

// List Field Verification Requests (Engineer sees ONLY own; Team Leader sees ONLY own team tasks; Admin/Officer sees all)
router.get('/requests', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const db = req.dbClient || supabaseAdmin;
    let query = db
      .from('field_verification_requests')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, address, ward, latitude, longitude, status, priority_level, first_reported_at,
          department:departments(id, name, code),
          jurisdiction:jurisdictions(id, name, authority_name),
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        ),
        engineer:profiles!field_verification_requests_engineer_id_fkey(id, full_name, email, account_status),
        team_leader:profiles!field_verification_requests_team_leader_id_fkey(id, full_name, email, account_status),
        team:maintenance_teams!field_verification_requests_team_id_fkey(id, name, team_type, service_area, base_locality),
        inspection:inspections!field_verification_requests_inspection_id_fkey(*)
      `)
      .order('created_at', { ascending: false });

    if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
      query = query.eq('engineer_id', req.profile.id);
    } else if ([ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR].includes(req.profile.role)) {
      if (typeof query.or === 'function') {
        query = query.or(
          `team_leader_id.eq.${req.profile.id},assigned_worker_ids.cs.{${req.profile.id}}`
        );
      }
    }

    let { data, error } = await query;

    // Fallback query if migration 014 foreign keys aren't in schema cache yet
    if (error && ['42703', 'PGRST200', 'PGRST204'].includes(error.code)) {
      let fbQuery = db
        .from('field_verification_requests')
        .select(`
          *,
          master_issue:master_issues(
            id, issue_code, title, description, locality, address, latitude, longitude, status, priority_level, first_reported_at,
            category:issue_categories(id, name, slug),
            media:report_media(id, public_url, media_type)
          ),
          engineer:profiles!field_verification_requests_engineer_id_fkey(id, full_name, email, account_status),
          inspection:inspections!field_verification_requests_inspection_id_fkey(*)
        `)
        .order('created_at', { ascending: false });

      if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
        fbQuery = fbQuery.eq('engineer_id', req.profile.id);
      } else if ([ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR].includes(req.profile.role)) {
        fbQuery = fbQuery.eq('team_leader_id', req.profile.id);
      }

      const retry = await fbQuery;
      data = retry.data;
      error = retry.error;
    }

    if (error && ['42703', 'PGRST200', 'PGRST204'].includes(error.code)) {
      let baseQuery = db
        .from('field_verification_requests')
        .select('*')
        .order('created_at', { ascending: false });

      if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
        baseQuery = baseQuery.eq('engineer_id', req.profile.id);
      } else if ([ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR].includes(req.profile.role)) {
        baseQuery = baseQuery.eq('team_leader_id', req.profile.id);
      }

      const retryBase = await baseQuery;
      data = retryBase.data;
      error = retryBase.error;
    }

    if (error && isMissingSchemaError(error)) {
      const fbFilters = { includeClosed: true };
      if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
        fbFilters.engineerId = req.profile.id;
      } else if ([ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR].includes(req.profile.role)) {
        fbFilters.teamLeaderId = req.profile.id;
      }
      const fallbackRaw = await listFallbackVerificationRequests(supabaseAdmin, fbFilters);
      const fallbackRequests = await enrichFallbackVerificationRequests(supabaseAdmin, fallbackRaw);
      return sendSuccess(res, 'Verification requests retrieved (audit-ledger fallback active)', {
        requests: fallbackRequests,
        schema_ready: false,
        storage_mode: 'audit_ledger_fallback',
        warning:
          'Field verification requests are persisted in audit_logs fallback until supabase/migrations/016_repair_field_verification_and_staff_workflow.sql is run.',
      });
    }
    if (error) throw error;

    // Enforce defense-in-depth authorization scope for crew workers & team leaders (also covers mock/fallback drivers)
    if ([ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR].includes(req.profile.role)) {
      const uid = req.profile.id;
      data = (data || []).filter(
        (t) =>
          t.team_leader_id === uid ||
          (Array.isArray(t.assigned_worker_ids) && t.assigned_worker_ids.includes(uid))
      );
    }
    return sendSuccess(res, 'Verification requests retrieved', {
      requests: data || [],
      schema_ready: true,
    });
  } catch (err) {
    return next(err);
  }
});

// Government Admin/Officer creates Field Engineer Verification / Inspection Request
router.post(
  '/requests',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const {
        master_issue_id,
        engineer_id,
        department_id,
        reason,
        instructions,
        deadline,
        execution_path,
        allow_reassignment = false,
        reassignment_reason = '',
      } = req.body;
      if (!master_issue_id || !engineer_id || !reason || String(reason).trim().length < 3) {
        throw new AppError('master_issue_id, engineer_id, and reason (min 3 characters) are required', 400);
      }

      const trimmedReason = String(reason).trim();
      const trimmedInstructions = instructions ? String(instructions).trim() : null;
      const targetDeptOverride = department_id ? String(department_id).trim() : null;

      const outcome = await withStaffAssignmentLock([`issue:${master_issue_id}`, `eng:${engineer_id}`], async () => {
        const [{ engineer: resolvedEng, availability }, recs] = await Promise.all([
          resolveEngineerAvailability(engineer_id),
          loadRecommendationsForIssue(master_issue_id, { departmentId: targetDeptOverride || null }),
        ]);

        const issue = recs.issue;
        const workflowB = recs.workflow_b_field_engineers;
        const candidate = [...workflowB.eligible, ...workflowB.ineligible].find(
          (c) => c.engineer_id === engineer_id
        );

        const eng =
          resolvedEng ||
          (candidate ? { id: candidate.engineer_id, full_name: candidate.full_name, account_status: 'active' } : null);
        if (!eng) throw new AppError('Field engineer not found', 404);
        if (eng.account_status !== 'active') {
          throw new AppError(`Cannot assign: engineer account is ${eng.account_status}`, 400);
        }
        if (availability === 'unavailable') {
          throw new AppError(`Cannot assign: ${eng.full_name} is marked Unavailable.`, 400);
        }
        if (availability === 'busy' && !allow_reassignment) {
          throw new AppError(`Cannot assign: ${eng.full_name} is currently Busy with active inspections.`, 409);
        }

        if (candidate && !candidate.eligible) {
          const onlyConflictInel =
            allow_reassignment &&
            candidate.failure_reasons.every((r) => r.includes('capacity') || r.includes('Availability'));
          if (!onlyConflictInel) {
            const isCap = candidate.failure_reasons.some(
              (r) => r.includes('capacity') || r.includes('Availability')
            );
            throw new AppError(
              `Cannot assign Field Engineer: ${candidate.failure_reasons.join('; ')}`,
              isCap ? 409 : 400
            );
          }
        }

        const dupResult = await checkAndHandleActiveAssignments({
          db: supabaseAdmin,
          masterIssueId: master_issue_id,
          allowReassignment: Boolean(allow_reassignment),
          reassignmentReason: reassignment_reason,
        });

        if (targetDeptOverride && targetDeptOverride !== issue.department_id) {
          await supabaseAdmin
            .from('master_issues')
            .update({ department_id: targetDeptOverride })
            .eq('id', master_issue_id);
        }

        let reqRow = null;
        let { data: insertedReq, error: insErr } = await supabaseAdmin
          .from('field_verification_requests')
          .insert({
            master_issue_id,
            requested_by: req.profile.id,
            engineer_id,
            assignment_kind: 'verification',
            reason: trimmedReason,
            instructions: trimmedInstructions,
            deadline: deadline || null,
            status: 'assigned',
            capacity_reserved: true,
            capacity_released_at: null,
          })
          .select('*')
          .single();

        // Fallback if migration 014 columns (assignment_kind, capacity_reserved) aren't in schema cache yet
        if (insErr && ['42703', 'PGRST204'].includes(insErr.code)) {
          const retry = await supabaseAdmin
            .from('field_verification_requests')
            .insert({
              master_issue_id,
              requested_by: req.profile.id,
              engineer_id,
              reason: trimmedReason,
              instructions: trimmedInstructions,
              deadline: deadline || null,
              status: 'assigned',
            })
            .select('*')
            .single();
          insertedReq = retry.data;
          insErr = retry.error;
        }

        if (insErr && isMissingFvrTableError(insErr)) {
          reqRow = await createFallbackVerificationRequest(
            supabaseAdmin,
            req.profile,
            {
              master_issue_id,
              requested_by: req.profile.id,
              engineer_id,
              assignment_kind: 'verification',
              reason: trimmedReason,
              instructions: trimmedInstructions,
              deadline: deadline || null,
              status: 'assigned',
              audit_reason: reassignment_reason || trimmedReason,
            },
            dupResult.hasConflicts ? 'FIELD_ENGINEER_REASSIGNED' : 'FIELD_VERIFICATION_REQUESTED'
          );
          insErr = null;
        } else {
          if (insErr) throw insErr;
          reqRow = insertedReq;
        }

        await incrementEngineerAssignmentCount(engineer_id);

        const isPotholePath = execution_path === 'field_engineer' || issue.category?.slug === 'roads-potholes';
        const nextIssueStatus = isPotholePath ? 'inspection_assigned' : 'awaiting_verification';

        const issueUpdatePayload = {
          status: nextIssueStatus,
          ...(targetDeptOverride && targetDeptOverride !== issue.department_id
            ? { department_id: targetDeptOverride }
            : {}),
          ...(isPotholePath
            ? {
                execution_path: 'field_engineer',
                execution_path_selected_by: req.profile.id,
                execution_path_selected_at: new Date().toISOString(),
              }
            : {}),
        };

        const { error: updErr } = await supabaseAdmin
          .from('master_issues')
          .update(issueUpdatePayload)
          .eq('id', master_issue_id);

        if (updErr && ['23514', '42703', 'PGRST204'].includes(updErr.code)) {
          await supabaseAdmin
            .from('master_issues')
            .update({ status: 'awaiting_verification' })
            .eq('id', master_issue_id);
        }

        await syncLinkedReportsStatus(supabaseAdmin, master_issue_id, { status: nextIssueStatus });

        await createAndDispatchNotification(supabaseAdmin, {
          user_id: engineer_id,
          title: `New Inspection Task Assigned (${reqRow.request_code || 'INS'})`,
          message: `You have been assigned to inspect ${issue.issue_code} (${issue.title}). Reason: ${trimmedReason}`,
          type: 'verification',
          related_issue_id: master_issue_id,
          metadata: {
            action_url: reqRow?.id ? `/engineer?request=${reqRow.id}` : '/engineer',
            assignment_id: reqRow?.id || null,
          },
        });

        await notifyLinkedCitizens(supabaseAdmin, master_issue_id, {
          title: `Field Engineer Assigned (${issue.issue_code})`,
          message: `Field engineer ${eng.full_name} has been assigned to inspect your reported issue on site.`,
          type: 'verification',
        });

        await logAudit({
          user: req.profile,
          action: dupResult.hasConflicts ? 'FIELD_ENGINEER_REASSIGNED' : 'FIELD_VERIFICATION_REQUESTED',
          entityType: 'field_verification_request',
          entityId: reqRow.id,
          relatedIssueId: master_issue_id,
          newValue: {
            engineer_id,
            engineer_name: eng.full_name,
            deadline,
            execution_path: isPotholePath ? 'field_engineer' : 'standard',
            superseded: dupResult.conflicts,
          },
          reason: reassignment_reason || trimmedReason,
        });

        return { reqRow };
      });

      return sendSuccess(res, 'Field engineer inspection assignment sent', { request: outcome.reqRow }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

// Field Engineer starts an assigned inspection task
router.post(
  '/requests/:id/start',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.ENGINEER),
  async (req, res, next) => {
    try {
      const db = req.dbClient || supabaseAdmin;
      const { data: nativeTask, error: fetchErr } = await db
        .from('field_verification_requests')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr && isMissingFvrTableError(fetchErr)) {
        const fbTask = await getFallbackVerificationRequestById(supabaseAdmin, req.params.id);
        if (!fbTask) throw new AppError('Inspection task not found', 404);
        if (fbTask.engineer_id !== req.profile.id) {
          throw new AppError('Access denied: this inspection task is not assigned to you.', 403);
        }
        const fbUpdated = await updateFallbackVerificationRequest(
          supabaseAdmin,
          fbTask.id,
          { status: 'in_progress', started_at: fbTask.started_at || new Date().toISOString() },
          req.profile,
          'VERIFICATION_REQUEST_IN_PROGRESS',
          'Field Engineer started inspection'
        );
        return sendSuccess(res, 'Inspection started', { request: fbUpdated });
      }

      const task = nativeTask;
      if (fetchErr || !task) throw new AppError('Inspection task not found', 404);
      if (task.engineer_id !== req.profile.id) {
        throw new AppError('Access denied: this inspection task is not assigned to you.', 403);
      }

      const { data: updated, error } = await db
        .from('field_verification_requests')
        .update({
          status: 'in_progress',
          started_at: task.started_at || new Date().toISOString(),
        })
        .eq('id', task.id)
        .select('*')
        .single();

      if (error) throw error;
      return sendSuccess(res, 'Inspection started', { request: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Update Verification Request status (Accepted, Rejected, Cancelled) & Reassign
router.patch(
  '/requests/:id/status',
  authenticate,
  authorize(...OFFICIAL_ROLES),
  async (req, res, next) => {
    try {
      const { status, reason } = req.body;
      const allowedStatuses = ['accepted', 'in_progress', 'rejected', 'cancelled'];
      if (!allowedStatuses.includes(status)) {
        throw new AppError(`Invalid status transition. Allowed: ${allowedStatuses.join(', ')}`, 400);
      }

      const { data: nativeTask, error: fetchErr } = await supabaseAdmin
        .from('field_verification_requests')
        .select('*')
        .eq('id', req.params.id)
        .single();

      const useFallback = Boolean(fetchErr && isMissingFvrTableError(fetchErr));
      const task = useFallback ? await getFallbackVerificationRequestById(supabaseAdmin, req.params.id) : nativeTask;
      if ((!useFallback && fetchErr) || !task) throw new AppError('Verification request not found', 404);

      const isEngRole = [ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role);
      if (isEngRole && task.engineer_id !== req.profile.id) {
        throw new AppError('Access denied to another engineer verification request.', 403);
      }
      if (status === 'cancelled' && isEngRole) {
        throw new AppError('Only Government Admin or Department Officers can cancel a verification request.', 403);
      }
      if (['rejected', 'cancelled'].includes(status) && (!reason || String(reason).trim().length < 5)) {
        throw new AppError('A reason (min 5 characters) is required when rejecting or cancelling.', 400);
      }

      const now = new Date().toISOString();
      let updated = null;
      if (useFallback) {
        updated = await updateFallbackVerificationRequest(
          supabaseAdmin,
          task.id,
          {
            status,
            government_decision_reason: reason ? String(reason).trim() : task.government_decision_reason,
            reviewed_by: !isEngRole ? req.profile.id : task.reviewed_by,
            reviewed_at: !isEngRole ? now : task.reviewed_at,
          },
          req.profile,
          `VERIFICATION_REQUEST_${status.toUpperCase()}`,
          reason || null
        );
      } else {
        const resUpd = await supabaseAdmin
          .from('field_verification_requests')
          .update({
            status,
            government_decision_reason: reason ? String(reason).trim() : task.government_decision_reason,
            reviewed_by: !isEngRole ? req.profile.id : task.reviewed_by,
            reviewed_at: !isEngRole ? now : task.reviewed_at,
          })
          .eq('id', task.id)
          .select('*')
          .single();
        if (resUpd.error) throw resUpd.error;
        updated = resUpd.data;
        if (['rejected', 'cancelled'].includes(status)) {
          await releaseAssignmentCapacitySafe(supabaseAdmin, task.id);
        }
      }

      await logAudit({
        user: req.profile,
        action: `VERIFICATION_REQUEST_${status.toUpperCase()}`,
        entityType: 'field_verification_request',
        entityId: task.id,
        relatedIssueId: task.master_issue_id,
        previousValue: { status: task.status },
        newValue: { status },
        reason: reason || null,
      });

      return sendSuccess(res, `Verification request marked ${status}`, { request: updated });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/requests/:id/reassign',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { engineer_id, reason } = req.body;
      if (!engineer_id || !reason || String(reason).trim().length < 5) {
        throw new AppError('engineer_id and reassignment reason (min 5 chars) are required.', 400);
      }

      const { engineer: eng, availability } = await resolveEngineerAvailability(engineer_id);
      if (!eng) throw new AppError('Target engineer not found', 404);
      if (eng.account_status !== 'active') {
        throw new AppError(`Cannot reassign: engineer account is ${eng.account_status}`, 400);
      }
      if (availability === 'unavailable' || availability === 'busy') {
        throw new AppError(`Cannot reassign: ${eng.full_name} is currently ${availability}.`, 409);
      }

      const { data: task, error: fetchErr } = await supabaseAdmin
        .from('field_verification_requests')
        .select('*')
        .eq('id', req.params.id)
        .single();
      if (fetchErr || !task) throw new AppError('Verification request not found', 404);

      const { data: updated, error } = await supabaseAdmin
        .from('field_verification_requests')
        .update({
          engineer_id,
          status: 'assigned',
          government_decision_reason: `Reassigned: ${String(reason).trim()}`,
          reviewed_by: req.profile.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', task.id)
        .select('*')
        .single();

      if (error) throw error;

      await createAndDispatchNotification(supabaseAdmin, {
        user_id: engineer_id,
        title: `Inspection Reassigned (${task.request_code || 'INS'})`,
        message: `You have been assigned this inspection task. Reason: ${String(reason).trim()}`,
        type: 'verification',
        related_issue_id: task.master_issue_id,
        metadata: {
          action_url: task?.id ? `/engineer?request=${task.id}` : '/engineer',
        },
      });

      await logAudit({
        user: req.profile,
        action: 'VERIFICATION_REQUEST_REASSIGNED',
        entityType: 'field_verification_request',
        entityId: task.id,
        relatedIssueId: task.master_issue_id,
        previousValue: { engineer_id: task.engineer_id, status: task.status },
        newValue: { engineer_id, status: 'assigned' },
        reason: String(reason).trim(),
      });

      return sendSuccess(res, `Verification request reassigned to ${eng.full_name}`, { request: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Team Leader manages assigned verification workers on an active verification task
router.patch(
  '/requests/:id/workers',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = teamLeaderWorkersSchema.parse(req.body);
      const { data: task, error: fErr } = await supabaseAdmin
        .from('field_verification_requests')
        .select('*')
        .eq('id', req.params.id)
        .single();
      if (fErr || !task) throw new AppError('Verification task not found', 404);

      const isGov = [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER].includes(req.profile.role);
      if (!isGov && task.team_leader_id !== req.profile.id) {
        throw new AppError('Access denied: only the assigned Team Leader can manage workers for this task.', 403);
      }

      if (task.team_id) {
        const { data: members } = await supabaseAdmin
          .from('team_members')
          .select('user_id, status')
          .eq('team_id', task.team_id);
        const eligibleIds = new Set(
          (members || [])
            .filter((m) => !['committed', 'on_leave', 'blocked'].includes(m.status))
            .map((m) => m.user_id)
        );
        const invalid = parsed.assigned_worker_ids.filter((wid) => !eligibleIds.has(wid));
        if (invalid.length > 0) {
          throw new AppError('One or more selected workers are unavailable or do not belong to the assigned team.', 400);
        }
      }

      const requiredCount = Number(task.required_workers || 1);
      if (parsed.assigned_worker_ids.length < requiredCount) {
        throw new AppError(
          `Cannot assign fewer than the required worker count (${requiredCount}).`,
          400
        );
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('field_verification_requests')
        .update({ assigned_worker_ids: parsed.assigned_worker_ids })
        .eq('id', task.id)
        .select('*')
        .single();
      if (updErr) throw updErr;

      await logAudit({
        user: req.profile,
        action: 'TEAM_VERIFICATION_WORKERS_UPDATED',
        entityType: 'field_verification_request',
        entityId: task.id,
        relatedIssueId: task.master_issue_id,
        previousValue: { assigned_worker_ids: task.assigned_worker_ids || [] },
        newValue: { assigned_worker_ids: parsed.assigned_worker_ids },
        reason: parsed.notes || 'Team leader coordinated verification workers',
      });

      return sendSuccess(res, 'Verification workers updated', { request: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Team Leader updates verification progress & submits site findings/photos/GPS
router.patch(
  '/requests/:id/team-progress',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  upload.array('images', 5),
  async (req, res, next) => {
    try {
      const parsed = teamLeaderProgressSchema.parse(req.body);
      const files = req.files || [];

      const { data: task, error: fErr } = await supabaseAdmin
        .from('field_verification_requests')
        .select('*, master_issue:master_issues(id, issue_code, title)')
        .eq('id', req.params.id)
        .single();
      if (fErr || !task) throw new AppError('Verification task not found', 404);

      const isGov = [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER].includes(req.profile.role);
      if (!isGov && task.team_leader_id !== req.profile.id) {
        throw new AppError('Access denied: only the assigned Team Leader can update verification progress.', 403);
      }

      const mediaUrls = Array.isArray(task.findings_media_urls) ? [...task.findings_media_urls] : [];
      for (const file of files) {
        const ext = file.originalname.split('.').pop() || 'jpg';
        const storagePath = `verification-findings/${task.master_issue_id}/${uuidv4()}.${ext}`;
        const { error: upErr } = await supabaseAdmin.storage
          .from('kudla360-evidence')
          .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });
        if (!upErr) {
          const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
          mediaUrls.push(pub.publicUrl);
        }
      }

      const isSubmitted = parsed.status === 'findings_submitted';
      const now = new Date().toISOString();
      const nextProgress = isSubmitted ? 100 : parsed.progress_percent ?? (parsed.status === 'in_progress' ? 50 : 20);

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('field_verification_requests')
        .update({
          status: parsed.status,
          progress_percent: nextProgress,
          started_at: task.started_at || now,
          findings_summary: parsed.findings_summary,
          findings_media_urls: mediaUrls,
          findings_latitude: parsed.latitude ?? task.findings_latitude ?? null,
          findings_longitude: parsed.longitude ?? task.findings_longitude ?? null,
          findings_gps_accuracy: parsed.gps_accuracy_meters ?? task.findings_gps_accuracy ?? null,
          ...(isSubmitted ? { findings_submitted_at: now, findings_submitted_by: req.profile.id, submitted_at: now } : {}),
        })
        .eq('id', task.id)
        .select('*')
        .single();
      if (updErr) throw updErr;

      if (isSubmitted) {
        await releaseAssignmentCapacitySafe(supabaseAdmin, task.id);
        await supabaseAdmin
          .from('master_issues')
          .update({ status: 'inspection_submitted' })
          .eq('id', task.master_issue_id);
        await syncLinkedReportsStatus(supabaseAdmin, task.master_issue_id, { status: 'inspection_submitted' });

        const { data: admins } = await supabaseAdmin
          .from('profiles')
          .select('id')
          .in('role', [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER])
          .eq('account_status', 'active');
        for (const adm of admins || []) {
          await createAndDispatchNotification(supabaseAdmin, {
            user_id: adm.id,
            title: `Verification Findings Submitted (${task.master_issue?.issue_code || 'Issue'})`,
            message: `Team Leader ${req.profile.full_name} submitted verification findings: ${parsed.findings_summary}`,
            type: 'verification',
            related_issue_id: task.master_issue_id,
            metadata: { action_url: `/gov/issues?issue=${task.master_issue_id}`, assignment_id: task.id },
          });
        }
      }

      await logAudit({
        user: req.profile,
        action: isSubmitted ? 'TEAM_VERIFICATION_FINDINGS_SUBMITTED' : 'TEAM_VERIFICATION_PROGRESS_UPDATED',
        entityType: 'field_verification_request',
        entityId: task.id,
        relatedIssueId: task.master_issue_id,
        previousValue: { status: task.status, progress_percent: task.progress_percent },
        newValue: { status: parsed.status, progress_percent: nextProgress, photos_count: mediaUrls.length },
        reason: parsed.findings_summary,
      });

      return sendSuccess(
        res,
        isSubmitted ? 'Verification findings submitted for government review' : 'Verification progress updated',
        { request: updated }
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Field Engineer submits inspection report (Pending Government Verification)
router.post(
  '/',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  upload.array('images', 5),
  async (req, res, next) => {
    try {
      const parsed = inspectionSchema.parse(req.body);
      const files = req.files || [];
      const db = req.dbClient || supabaseAdmin;

      if (parsed.verification_request_id && [ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
        const { data: task, error: taskErr } = await db
          .from('field_verification_requests')
          .select('id, engineer_id')
          .eq('id', parsed.verification_request_id)
          .single();
        const resolvedTask =
          taskErr && isMissingFvrTableError(taskErr)
            ? await getFallbackVerificationRequestById(supabaseAdmin, parsed.verification_request_id)
            : task;
        if (!resolvedTask || resolvedTask.engineer_id !== req.profile.id) {
          throw new AppError('Access denied: cannot submit inspection for another engineer task.', 403);
        }
      }

      const { data: issue } = await db
        .from('master_issues')
        .select('id, status, verification_status, issue_code')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      // Upload captured inspection photos to kudla360-evidence
      const storageClient = req.accessToken ? createUserClient(req.accessToken) : supabaseAdmin;
      const mediaUrls = [];
      for (const file of files) {
        const ext = file.originalname.split('.').pop() || 'jpg';
        const storagePath = `inspections/${parsed.master_issue_id}/${uuidv4()}.${ext}`;
        let { error: upErr } = await supabaseAdmin.storage
          .from('kudla360-evidence')
          .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

        if (upErr && storageClient) {
          const retryUp = await storageClient.storage
            .from('kudla360-evidence')
            .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });
          upErr = retryUp.error;
        }

        if (!upErr) {
          const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
          mediaUrls.push(pub.publicUrl);
          await db.from('report_media').insert({
            master_issue_id: parsed.master_issue_id,
            storage_path: storagePath,
            public_url: pub.publicUrl,
            file_name: file.originalname,
            mime_type: file.mimetype,
            file_size_bytes: file.size,
            media_type: 'inspection',
            uploaded_by: req.profile.id,
          });
        }
      }

      const outcome = parsed.inspection_outcome || (parsed.verification_result === 'rejected' ? 'issue_not_found' : 'issue_confirmed');
      const verificationResult =
        parsed.verification_result || (outcome === 'issue_confirmed' ? 'verified' : 'rejected');

      // Field Engineer cannot approve their own inspection — always pending_verification
      let { data: inspection, error } = await db
        .from('inspections')
        .insert({
          master_issue_id: parsed.master_issue_id,
          verification_request_id: parsed.verification_request_id || null,
          inspector_id: req.profile.id,
          inspector_role: req.profile.role,
          inspection_type: parsed.inspection_type,
          physical_observations: parsed.physical_observations,
          technical_notes: parsed.technical_notes || null,
          recommended_method: parsed.recommended_method || null,
          safety_concerns: parsed.safety_concerns || null,
          damage_measurements: parsed.damage_measurements || {},
          estimated_repair_cost: parsed.estimated_repair_cost ?? null,
          estimated_duration_hours: parsed.estimated_duration_hours ?? null,
          verification_result: verificationResult,
          inspection_outcome: outcome,
          actual_latitude: parsed.actual_latitude ?? null,
          actual_longitude: parsed.actual_longitude ?? null,
          gps_accuracy_meters: parsed.gps_accuracy_meters ?? null,
          location_captured_at: parsed.location_captured_at || new Date().toISOString(),
          reverse_geocoded_address: parsed.reverse_geocoded_address || null,
          government_review_status: 'pending_verification',
          media_urls: mediaUrls,
        })
        .select('*')
        .single();

      if (error && ['42703', 'PGRST204'].includes(error.code)) {
        const retry = await db
          .from('inspections')
          .insert({
            master_issue_id: parsed.master_issue_id,
            inspector_id: req.profile.id,
            inspector_role: req.profile.role,
            inspection_type: parsed.inspection_type,
            physical_observations: parsed.physical_observations,
            technical_notes: parsed.technical_notes || null,
            recommended_method: parsed.recommended_method || null,
            estimated_repair_cost: parsed.estimated_repair_cost ?? null,
            estimated_duration_hours: parsed.estimated_duration_hours ?? null,
            verification_result: verificationResult,
            media_urls: mediaUrls,
          })
          .select('*')
          .single();
        inspection = retry.data;
        error = retry.error;
      }

      if (error) throw error;

      // Update task status to report_submitted (native table or audit-ledger fallback)
      if (parsed.verification_request_id) {
        const { error: fvUpdErr } = await db
          .from('field_verification_requests')
          .update({
            status: 'report_submitted',
            submitted_at: new Date().toISOString(),
            inspection_id: inspection.id,
          })
          .eq('id', parsed.verification_request_id);
        if (fvUpdErr && isMissingFvrTableError(fvUpdErr)) {
          await updateFallbackVerificationRequest(
            supabaseAdmin,
            parsed.verification_request_id,
            {
              status: 'report_submitted',
              submitted_at: new Date().toISOString(),
              inspection_id: inspection.id,
              inspection,
            },
            req.profile,
            'VERIFICATION_REQUEST_REPORT_SUBMITTED',
            parsed.physical_observations
          );
        }
      }

      let nextPostSubmitStatus = 'inspection_submitted';
      const { error: issueUpdErr } = await supabaseAdmin
        .from('master_issues')
        .update({ status: nextPostSubmitStatus })
        .eq('id', parsed.master_issue_id);
      if (issueUpdErr && ['23514', '42703', 'PGRST204'].includes(issueUpdErr.code)) {
        nextPostSubmitStatus = 'awaiting_verification';
        await supabaseAdmin
          .from('master_issues')
          .update({ status: nextPostSubmitStatus })
          .eq('id', parsed.master_issue_id);
      }
      await syncLinkedReportsStatus(supabaseAdmin, parsed.master_issue_id, { status: nextPostSubmitStatus });

      // Notify Government Admins
      const { data: admins } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .in('role', [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER])
        .eq('account_status', 'active');

      for (const adm of admins || []) {
        await createAndDispatchNotification(supabaseAdmin, {
          user_id: adm.id,
          title: `Inspection Report Submitted (${issue.issue_code})`,
          message: `${req.profile.full_name} submitted inspection findings (${outcome.replace(/_/g, ' ')}). Pending Government Verification.`,
          type: 'verification',
          related_issue_id: parsed.master_issue_id,
          metadata: {
            action_url: `/gov/issues?issue=${parsed.master_issue_id}`,
            verification_request_id: parsed.verification_request_id || null,
            inspection_id: inspection.id,
          },
        });
      }

      await logAudit({
        user: req.profile,
        action: 'INSPECTION_REPORT_SUBMITTED',
        entityType: 'inspection',
        entityId: inspection.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: {
          inspection_outcome: outcome,
          photos_count: mediaUrls.length,
          government_review_status: 'pending_verification',
        },
        reason: parsed.physical_observations,
      });

      return sendSuccess(
        res,
        'Inspection report submitted — Pending Government Verification',
        { inspection },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Government Admin/Officer Approves, Rejects, or Requests More Info on a submitted Inspection Report
router.patch(
  '/:id/review',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { action, rejection_reason, notes } = req.body;
      const reasonText = (rejection_reason || notes || '').trim();
      if (!['approve', 'reject', 'needs_info'].includes(action)) {
        throw new AppError('Invalid action. Must be approve, reject, or needs_info.', 400);
      }

      if (['reject', 'needs_info'].includes(action) && reasonText.length < 5) {
        throw new AppError('Please provide a reason or feedback (minimum 5 characters).', 400);
      }

      const { data: inspection, error: fetchErr } = await supabaseAdmin
        .from('inspections')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !inspection) throw new AppError('Inspection report not found', 404);

      const isApproved = action === 'approve';
      const isNeedsInfo = action === 'needs_info';
      const now = new Date().toISOString();

      let { data: updatedInsp, error: updErr } = await supabaseAdmin
        .from('inspections')
        .update({
          government_review_status: isApproved ? 'approved' : isNeedsInfo ? 'needs_info' : 'rejected',
          government_rejection_reason: isApproved ? null : reasonText,
          verification_result: isApproved ? 'verified' : isNeedsInfo ? 'needs_more_evidence' : 'rejected',
          reviewed_by: req.profile.id,
          reviewed_at: now,
        })
        .eq('id', inspection.id)
        .select('*')
        .single();

      if (updErr && isMissingSchemaError(updErr)) {
        const retry = await supabaseAdmin
          .from('inspections')
          .update({
            verification_result: isApproved ? 'verified' : isNeedsInfo ? 'needs_more_evidence' : 'rejected',
          })
          .eq('id', inspection.id)
          .select('*')
          .single();
        updatedInsp = retry.data;
        updErr = retry.error;
      }

      if (updErr) throw updErr;

      if (inspection.verification_request_id) {
        try {
          if (isApproved || action === 'reject') {
            await releaseAssignmentCapacitySafe(supabaseAdmin, inspection.verification_request_id);
          }
          const { error: fvRevErr } = await supabaseAdmin
            .from('field_verification_requests')
            .update({
              status: isApproved ? 'approved' : isNeedsInfo ? 'in_progress' : 'rejected',
              government_decision_reason: isApproved ? 'Approved by Government Administration' : reasonText,
              reviewed_by: req.profile.id,
              reviewed_at: now,
            })
            .eq('id', inspection.verification_request_id);
          if (fvRevErr && isMissingFvrTableError(fvRevErr)) {
            await updateFallbackVerificationRequest(
              supabaseAdmin,
              inspection.verification_request_id,
              {
                status: isApproved ? 'approved' : isNeedsInfo ? 'in_progress' : 'rejected',
                government_decision_reason: isApproved ? 'Approved by Government Administration' : reasonText,
                reviewed_by: req.profile.id,
                reviewed_at: now,
              },
              req.profile,
              `VERIFICATION_REQUEST_${isApproved ? 'APPROVED' : isNeedsInfo ? 'IN_PROGRESS' : 'REJECTED'}`,
              reasonText
            );
          }
        } catch {
          // Graceful no-op if unmigrated
        }
      } else {
        // Sync fallback requests linked by master_issue_id + engineer_id when inspections lacked verification_request_id column
        try {
          const fbForEng = await listFallbackVerificationRequests(supabaseAdmin, {
            masterIssueId: inspection.master_issue_id,
            engineerId: inspection.inspector_id,
            includeClosed: false,
          });
          for (const vr of fbForEng) {
            await updateFallbackVerificationRequest(
              supabaseAdmin,
              vr.id,
              {
                status: isApproved ? 'approved' : isNeedsInfo ? 'in_progress' : 'rejected',
                government_decision_reason: isApproved ? 'Approved by Government Administration' : reasonText,
                reviewed_by: req.profile.id,
                reviewed_at: now,
                inspection_id: inspection.id,
              },
              req.profile,
              `VERIFICATION_REQUEST_${isApproved ? 'APPROVED' : isNeedsInfo ? 'IN_PROGRESS' : 'REJECTED'}`,
              reasonText
            );
          }
        } catch {
          // Graceful no-op
        }
      }

      // Note: Inspection approval verifies the complaint (status: 'verified'), never marks it repaired ('resolved')
      if (isApproved) {
        const isConfirmed =
          inspection.inspection_outcome !== 'issue_not_found' && inspection.verification_result !== 'rejected';
        await supabaseAdmin
          .from('master_issues')
          .update(
            isConfirmed
              ? { verification_status: 'field_verified', status: 'verified' }
              : { verification_status: 'rejected', status: 'rejected_with_reason' }
          )
          .eq('id', inspection.master_issue_id);

        await assessMasterIssueRisk(inspection.master_issue_id);
      } else if (isNeedsInfo) {
        await supabaseAdmin
          .from('master_issues')
          .update({ status: 'awaiting_verification', verification_status: 'urgent_verification_needed' })
          .eq('id', inspection.master_issue_id);
      }

      await createAndDispatchNotification(supabaseAdmin, {
        user_id: inspection.inspector_id,
        title: isApproved
          ? 'Inspection Report Approved'
          : isNeedsInfo
          ? 'Additional Inspection Details Requested'
          : 'Inspection Report Rejected',
        message: isApproved
          ? 'Your inspection findings have been approved by the Government Administration.'
          : reasonText,
        type: 'verification',
        related_issue_id: inspection.master_issue_id,
        metadata: {
          action_url: inspection.verification_request_id
            ? `/engineer?request=${inspection.verification_request_id}`
            : '/engineer',
        },
      });

      await logAudit({
        user: req.profile,
        action: isApproved
          ? 'INSPECTION_APPROVED'
          : isNeedsInfo
          ? 'INSPECTION_INFO_REQUESTED'
          : 'INSPECTION_REJECTED',
        entityType: 'inspection',
        entityId: inspection.id,
        relatedIssueId: inspection.master_issue_id,
        newValue: {
          government_review_status: isApproved ? 'approved' : isNeedsInfo ? 'needs_info' : 'rejected',
        },
        reason: isApproved ? notes || 'Approved by government' : reasonText,
      });

      return sendSuccess(
        res,
        isApproved
          ? 'Inspection approved and issue verified'
          : isNeedsInfo
          ? 'Requested additional information on inspection report'
          : 'Inspection rejected',
        {
          inspection: {
            ...updatedInsp,
            government_review_status: isApproved ? 'approved' : isNeedsInfo ? 'needs_info' : 'rejected',
            government_rejection_reason: isApproved ? null : reasonText,
          },
        }
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Government Official makes post-inspection resolution decision:
// 1. arrange_government_crew (creates work order & assigns government crew)
// 2. hire_external_team (approves inspection & transitions to external repair team selection/request)
// 3. request_reinspection (returns for another inspection or additional information)
router.post(
  '/:id/decision',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = inspectionDecisionSchema.parse(req.body);
      const { data: inspection, error: fetchErr } = await supabaseAdmin
        .from('inspections')
        .select('*, master_issue:master_issues(id, issue_code, title, description, department_id)')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !inspection) throw new AppError('Inspection report not found', 404);
      const issue = inspection.master_issue;
      const now = new Date().toISOString();

      if (parsed.decision === 'request_reinspection') {
        if (!parsed.notes || parsed.notes.trim().length < 5) {
          throw new AppError('Please explain what additional inspection or information is required (min 5 characters).', 400);
        }

        await supabaseAdmin
          .from('inspections')
          .update({
            government_review_status: 'rejected',
            government_rejection_reason: parsed.notes.trim(),
            government_decision: 'request_reinspection',
            government_decision_notes: parsed.notes.trim(),
            government_decided_by: req.profile.id,
            government_decided_at: now,
            reviewed_by: req.profile.id,
            reviewed_at: now,
          })
          .eq('id', inspection.id);

        if (parsed.reassign_engineer_id && parsed.reassign_engineer_id !== inspection.inspector_id) {
          if (inspection.verification_request_id) {
            await supabaseAdmin
              .from('field_verification_requests')
              .update({
                status: 'cancelled',
                government_decision_reason: `Reassigned for further inspection: ${parsed.notes.trim()}`,
                reviewed_by: req.profile.id,
                reviewed_at: now,
              })
              .eq('id', inspection.verification_request_id);
          }

          await supabaseAdmin.from('field_verification_requests').insert({
            master_issue_id: inspection.master_issue_id,
            requested_by: req.profile.id,
            engineer_id: parsed.reassign_engineer_id,
            reason: `Follow-up inspection requested: ${parsed.notes.trim()}`,
            instructions: parsed.instructions || parsed.notes.trim(),
            status: 'assigned',
          });

          await supabaseAdmin.from('notifications').insert({
            user_id: parsed.reassign_engineer_id,
            title: `Follow-up Inspection Assigned (${issue.issue_code})`,
            message: parsed.notes.trim(),
            type: 'verification',
            related_issue_id: inspection.master_issue_id,
          });
        } else {
          if (inspection.verification_request_id) {
            await supabaseAdmin
              .from('field_verification_requests')
              .update({
                status: 'rejected',
                government_decision_reason: parsed.notes.trim(),
                reviewed_by: req.profile.id,
                reviewed_at: now,
              })
              .eq('id', inspection.verification_request_id);
          }

          await supabaseAdmin.from('notifications').insert({
            user_id: inspection.inspector_id,
            title: `Additional Inspection Requested (${issue.issue_code})`,
            message: parsed.notes.trim(),
            type: 'verification',
            related_issue_id: inspection.master_issue_id,
          });
        }

        await supabaseAdmin
          .from('master_issues')
          .update({ status: 'inspection_assigned' })
          .eq('id', inspection.master_issue_id);
        await syncLinkedReportsStatus(supabaseAdmin, inspection.master_issue_id, { status: 'inspection_assigned' });

        await logAudit({
          user: req.profile,
          action: 'INSPECTION_REINSPECTION_REQUESTED',
          entityType: 'inspection',
          entityId: inspection.id,
          relatedIssueId: inspection.master_issue_id,
          newValue: { decision: 'request_reinspection', reassign_engineer_id: parsed.reassign_engineer_id || null },
          reason: parsed.notes.trim(),
        });

        return sendSuccess(res, 'Follow-up inspection / additional information requested', {
          decision: 'request_reinspection',
        });
      }

      // Otherwise: Inspection approved, authorize repair via Government Crew or External Team
      await supabaseAdmin
        .from('inspections')
        .update({
          government_review_status: 'approved',
          government_decision: parsed.decision,
          government_decision_notes: parsed.notes?.trim() || null,
          government_decided_by: req.profile.id,
          government_decided_at: now,
          reviewed_by: req.profile.id,
          reviewed_at: now,
        })
        .eq('id', inspection.id);

      if (inspection.verification_request_id) {
        await supabaseAdmin
          .from('field_verification_requests')
          .update({
            status: 'approved',
            government_decision_reason: parsed.notes?.trim() || `Approved (${parsed.decision.replace(/_/g, ' ')})`,
            reviewed_by: req.profile.id,
            reviewed_at: now,
          })
          .eq('id', inspection.verification_request_id);
      }

      await assessMasterIssueRisk(inspection.master_issue_id);

      if (parsed.decision === 'hire_external_team') {
        await supabaseAdmin
          .from('master_issues')
          .update({
            verification_status: 'field_verified',
            status: 'verified',
            execution_path: 'hire_repair_team',
          })
          .eq('id', inspection.master_issue_id);
        await syncLinkedReportsStatus(supabaseAdmin, inspection.master_issue_id, { status: 'verified' });

        await logAudit({
          user: req.profile,
          action: 'INSPECTION_DECISION_HIRE_EXTERNAL_TEAM',
          entityType: 'inspection',
          entityId: inspection.id,
          relatedIssueId: inspection.master_issue_id,
          newValue: { decision: 'hire_external_team' },
          reason: parsed.notes?.trim() || 'Authorized external repair team procurement post-inspection',
        });

        return sendSuccess(res, 'Technical inspection approved. Ready to select an approved external repair team.', {
          decision: 'hire_external_team',
        });
      }

      // decision === 'arrange_government_crew' -> Authorize repair & create Work Order
      const { data: budget } = await supabaseAdmin
        .from('budgets')
        .select('id')
        .eq('department_id', issue.department_id)
        .maybeSingle();

      const estimatedCost = parsed.estimated_cost ?? inspection.estimated_repair_cost ?? 25000;
      const woStatus = parsed.team_id ? 'assigned' : 'work_order_created';

      const { data: wo, error: woErr } = await supabaseAdmin
        .from('work_orders')
        .insert({
          master_issue_id: inspection.master_issue_id,
          department_id: issue.department_id,
          budget_id: budget?.id || null,
          inspection_id: inspection.id,
          assignment_mode: 'government_crew',
          created_by: req.profile.id,
          approved_by: req.profile.id,
          title: `Repair (${inspection.recommended_method || 'Engineer Recommended'}): ${issue.title}`,
          work_description:
            parsed.instructions ||
            [inspection.recommended_method, inspection.physical_observations].filter(Boolean).join(' — '),
          instructions: parsed.instructions || parsed.notes || inspection.technical_notes || null,
          required_equipment: parsed.required_equipment || null,
          estimated_cost: Number(estimatedCost),
          approved_budget: Number(estimatedCost),
          status: woStatus,
          start_date: now.slice(0, 10),
          target_completion_date: parsed.target_completion_date || null,
        })
        .select('*')
        .single();

      if (woErr) throw woErr;

      if (parsed.team_id) {
        await supabaseAdmin.from('work_order_assignments').insert({
          work_order_id: wo.id,
          team_id: parsed.team_id,
          assigned_by: req.profile.id,
          notes: parsed.notes || parsed.instructions || inspection.recommended_method,
        });

        await notifyTeamMembers(supabaseAdmin, parsed.team_id, {
          title: `Government Repair Crew Assigned: ${wo.work_order_code}`,
          message: `${issue.issue_code}: ${inspection.recommended_method || issue.title}.`,
          type: 'repair',
          relatedIssueId: inspection.master_issue_id,
        });
      }

      await supabaseAdmin
        .from('master_issues')
        .update({
          verification_status: 'field_verified',
          execution_path: 'government_crew',
          status: woStatus,
        })
        .eq('id', inspection.master_issue_id);
      await syncLinkedReportsStatus(supabaseAdmin, inspection.master_issue_id, { status: woStatus });

      await notifyLinkedCitizens(supabaseAdmin, inspection.master_issue_id, {
        title: `Repair Work Order Created (${issue.issue_code})`,
        message: `Following field inspection, government authorized repair work order ${wo.work_order_code}.`,
        type: 'repair',
      });

      await logAudit({
        user: req.profile,
        action: 'INSPECTION_DECISION_GOVERNMENT_CREW_WORK_ORDER',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: inspection.master_issue_id,
        newValue: {
          inspection_id: inspection.id,
          work_order_code: wo.work_order_code,
          team_id: parsed.team_id || null,
          estimated_cost: estimatedCost,
        },
        reason: parsed.notes?.trim() || 'Authorized government repair crew based on technical inspection report',
      });

      return sendSuccess(
        res,
        'Technical inspection approved and government repair work order created',
        { decision: 'arrange_government_crew', work_order: wo },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
