import { AppError } from '../utils/apiResponse.js';
import { createAndDispatchNotification } from './notificationService.js';
import {
  isMissingFvrTableError,
  listFallbackVerificationRequests,
  updateFallbackVerificationRequest,
} from './verificationRequestStore.js';

export const ACTIVE_REPAIR_REQUEST_STATUSES = [
  'pending_team_response',
  'accepted',
  'quotation_submitted',
  'quotation_approved',
  'work_order_created',
];

export const ACTIVE_VERIFICATION_REQUEST_STATUSES = [
  'pending',
  'assigned',
  'accepted',
  'in_progress',
  'in_review',
  'findings_submitted',
  'report_submitted',
];

export const ACTIVE_WORK_ORDER_STATUSES = [
  'awaiting_approval',
  'work_order_created',
  'assigned',
  'accepted',
  'in_progress',
  'work_submitted',
  'repair_completed',
  'verification_pending',
  'awaiting_repair_verification',
  'awaiting_government_approval',
];

export const VERIFIED_STATUS_VALUES = ['official_verified', 'field_verified'];

export function isPotholeIssue(issue) {
  const slug = String(issue?.category?.slug || '').toLowerCase();
  const name = String(issue?.category?.name || '').toLowerCase();
  return slug === 'roads-potholes' || name.includes('pothole');
}

export function isIssueVerified(issue) {
  if (!issue) return false;
  if (VERIFIED_STATUS_VALUES.includes(issue.verification_status)) return true;
  return [
    'verified',
    'prioritised',
    'repair_requested',
    'quotation_submitted',
    'quotation_approved',
    'inspection_assigned',
    'inspection_submitted',
    'work_order_created',
    'assigned',
    'in_progress',
    'repair_completed',
    'awaiting_repair_verification',
    'resolved',
    'reopened',
  ].includes(issue.status);
}

/**
 * Evaluate whether an issue already has active assignments and enforce duplicate prevention
 * unless explicitly authorized with allowReassignment and a valid reason.
 */
export function evaluateDuplicateAssignment({
  activeRepairRequests = [],
  activeVerificationRequests = [],
  activeWorkOrders = [],
  allowReassignment = false,
  reassignmentReason = '',
}) {
  const conflicts = [];
  for (const r of activeRepairRequests) {
    conflicts.push(`Repair Request ${r.request_code || r.id} (${r.status})`);
  }
  for (const v of activeVerificationRequests) {
    conflicts.push(`Inspection ${v.request_code || v.id} (${v.status})`);
  }
  for (const w of activeWorkOrders) {
    conflicts.push(`Work Order ${w.work_order_code || w.id} (${w.status})`);
  }

  if (conflicts.length === 0) {
    return { hasConflicts: false, conflicts: [] };
  }

  if (!allowReassignment) {
    throw new AppError(
      `Duplicate active assignment prevented. Active assignment already exists: ${conflicts.join('; ')}. Authorize reassignment explicitly if needed.`,
      409
    );
  }

  if (!reassignmentReason || String(reassignmentReason).trim().length < 5) {
    throw new AppError(
      'An authorization reason (minimum 5 characters) is required to override an existing active assignment.',
      400
    );
  }

  return { hasConflicts: true, conflicts };
}

export async function releaseAssignmentCapacitySafe(db, requestId) {
  if (!db || !requestId) return { released: false, rpcUsed: false };

  if (typeof db.rpc === 'function') {
    try {
      const { data, error } = await db.rpc('release_staff_assignment_capacity_atomic', {
        p_request_id: requestId,
      });
      if (!error) {
        const row = Array.isArray(data) ? data[0] : data;
        return { released: Boolean(row?.released), rpcUsed: true };
      }
      if (!['42883', 'PGRST202', '42P01'].includes(error.code)) {
        throw error;
      }
    } catch (err) {
      if (!['42883', 'PGRST202', '42P01'].includes(err?.code)) {
        throw err;
      }
    }
  }

  // Fallback idempotent release when migration 014 RPC is unavailable (or in mock DBs)
  let reqRow = null;
  try {
    const { data } = await db
      .from('field_verification_requests')
      .select('id, engineer_id, team_leader_id, team_id, assigned_worker_ids, capacity_reserved, capacity_released_at')
      .eq('id', requestId)
      .maybeSingle();
    reqRow = data;
  } catch {
    return { released: false, rpcUsed: false };
  }

  if (!reqRow || reqRow.capacity_reserved !== true || reqRow.capacity_released_at) {
    return { released: false, rpcUsed: false };
  }

  const now = new Date().toISOString();
  const { data: claimed, error: claimErr } = await db
    .from('field_verification_requests')
    .update({ capacity_reserved: false, capacity_released_at: now })
    .eq('id', requestId)
    .eq('capacity_reserved', true)
    .select('id')
    .maybeSingle();

  if (claimErr && !['42703', 'PGRST204'].includes(claimErr.code)) {
    throw claimErr;
  }
  if (!claimed && !claimErr) {
    return { released: false, rpcUsed: false };
  }

  const staffId = reqRow.team_leader_id || reqRow.engineer_id;
  if (staffId) {
    const { data: pRow } = await db
      .from('profiles')
      .select('id, active_assignments_count')
      .eq('id', staffId)
      .maybeSingle();
    if (pRow) {
      await db
        .from('profiles')
        .update({ active_assignments_count: Math.max(0, Number(pRow.active_assignments_count || 0) - 1) })
        .eq('id', staffId);
    }
  }

  if (reqRow.team_id) {
    const { data: tRow } = await db
      .from('maintenance_teams')
      .select('id, active_jobs_count')
      .eq('id', reqRow.team_id)
      .maybeSingle();
    if (tRow) {
      await db
        .from('maintenance_teams')
        .update({ active_jobs_count: Math.max(0, Number(tRow.active_jobs_count || 0) - 1) })
        .eq('id', reqRow.team_id);
    }

    if (Array.isArray(reqRow.assigned_worker_ids) && reqRow.assigned_worker_ids.length > 0) {
      await db
        .from('team_members')
        .update({ status: 'active' })
        .eq('team_id', reqRow.team_id)
        .in('user_id', reqRow.assigned_worker_ids)
        .eq('status', 'committed');
    }
  }

  return { released: true, rpcUsed: false };
}

export async function inspectActiveAssignments(db, masterIssueId) {
  let activeRepairRequests = [];
  try {
    const { data } = await db
      .from('repair_requests')
      .select('id, request_code, status')
      .eq('master_issue_id', masterIssueId)
      .in('status', ACTIVE_REPAIR_REQUEST_STATUSES);
    activeRepairRequests = data || [];
  } catch {
    // Graceful fallback if migration 010 table is not yet applied
  }

  let fvrList = [];
  let verificationRequestsSchemaMissing = false;
  const { data: activeVerificationRequests, error: fvErr } = await db
    .from('field_verification_requests')
    .select('id, request_code, status')
    .eq('master_issue_id', masterIssueId)
    .in('status', ACTIVE_VERIFICATION_REQUEST_STATUSES);

  if (fvErr && isMissingFvrTableError(fvErr)) {
    verificationRequestsSchemaMissing = true;
    fvrList = await listFallbackVerificationRequests(db, {
      masterIssueId,
      includeClosed: false,
    });
  } else if (fvErr) {
    throw fvErr;
  } else {
    fvrList = activeVerificationRequests || [];
  }

  const { data: activeWorkOrders, error: woErr } = await db
    .from('work_orders')
    .select('id, work_order_code, status')
    .eq('master_issue_id', masterIssueId)
    .in('status', ACTIVE_WORK_ORDER_STATUSES);

  if (woErr) throw woErr;

  return {
    activeRepairRequests,
    activeVerificationRequests: fvrList,
    activeWorkOrders: activeWorkOrders || [],
    verificationRequestsSchemaMissing,
  };
}

export async function checkAndHandleActiveAssignments({
  db,
  masterIssueId,
  allowReassignment = false,
  reassignmentReason = '',
}) {
  const {
    activeRepairRequests,
    activeVerificationRequests,
    activeWorkOrders,
    verificationRequestsSchemaMissing,
  } = await inspectActiveAssignments(db, masterIssueId);

  const result = evaluateDuplicateAssignment({
    activeRepairRequests,
    activeVerificationRequests,
    activeWorkOrders,
    allowReassignment,
    reassignmentReason,
  });

  if (result.hasConflicts && allowReassignment) {
    if (activeRepairRequests.length > 0) {
      await db
        .from('repair_requests')
        .update({ status: 'cancelled', quotation_review_notes: `Superseded: ${reassignmentReason.trim()}` })
        .in('id', activeRepairRequests.map((r) => r.id));
    }
    if (activeVerificationRequests.length > 0) {
      if (verificationRequestsSchemaMissing) {
        for (const v of activeVerificationRequests) {
          await updateFallbackVerificationRequest(
            db,
            v.id,
            { status: 'cancelled', government_decision_reason: `Superseded: ${reassignmentReason.trim()}` },
            null,
            'VERIFICATION_REQUEST_CANCELLED',
            `Superseded: ${reassignmentReason.trim()}`
          );
        }
      } else {
        for (const v of activeVerificationRequests) {
          await releaseAssignmentCapacitySafe(db, v.id);
        }
        await db
          .from('field_verification_requests')
          .update({ status: 'cancelled', government_decision_reason: `Superseded: ${reassignmentReason.trim()}` })
          .in('id', activeVerificationRequests.map((v) => v.id));
      }
    }
  }

  return { ...result, verificationRequestsSchemaMissing };
}

export async function syncLinkedReportsStatus(db, masterIssueId, updates) {
  if (!db || !masterIssueId) return;
  try {
    await db.from('reports').update(updates).eq('master_issue_id', masterIssueId);
  } catch (err) {
    console.warn('[WorkflowGuards] Failed to sync linked reports:', err?.message);
  }
}

export async function notifyLinkedCitizens(db, masterIssueId, { title, message, type = 'info', metadata = {} }) {
  if (!db || !masterIssueId) return;
  try {
    const { data: linkedReports } = await db
      .from('reports')
      .select('id, reporter_id')
      .eq('master_issue_id', masterIssueId);

    const seen = new Set();
    for (const rpt of linkedReports || []) {
      if (!rpt.reporter_id || seen.has(rpt.reporter_id)) continue;
      seen.add(rpt.reporter_id);
      await createAndDispatchNotification(db, {
        user_id: rpt.reporter_id,
        title,
        message,
        type,
        related_issue_id: masterIssueId,
        related_report_id: rpt.id,
        metadata: metadata && Object.keys(metadata).length > 0 ? metadata : { action_url: '/citizen/my-reports' },
      });
    }
  } catch (err) {
    console.warn('[WorkflowGuards] Citizen notification failed:', err?.message);
  }
}

export async function notifyRoleUsers(db, roles, { title, message, type = 'info', relatedIssueId = null, metadata = null }) {
  if (!db || !roles?.length) return;
  try {
    const { data: users } = await db
      .from('profiles')
      .select('id')
      .in('role', roles)
      .eq('account_status', 'active');

    for (const u of users || []) {
      await createAndDispatchNotification(
        db,
        {
          user_id: u.id,
          title,
          message,
          type,
          related_issue_id: relatedIssueId,
          metadata,
        },
        { dedupeByIssueAndTitle: Boolean(relatedIssueId) }
      );
    }
  } catch (err) {
    console.warn('[WorkflowGuards] Role notification failed:', err?.message);
  }
}

export async function notifyTeamMembers(db, teamId, { title, message, type = 'repair', relatedIssueId = null, metadata = null }) {
  if (!db || !teamId) return;
  try {
    const [{ data: members }, { data: team }] = await Promise.all([
      db.from('team_members').select('user_id').eq('team_id', teamId),
      db.from('maintenance_teams').select('leader_id').eq('id', teamId).maybeSingle(),
    ]);

    const userIds = new Set((members || []).map((m) => m.user_id).filter(Boolean));
    if (team?.leader_id) userIds.add(team.leader_id);

    for (const uid of userIds) {
      await createAndDispatchNotification(db, {
        user_id: uid,
        title,
        message,
        type,
        related_issue_id: relatedIssueId,
        metadata,
      });
    }
  } catch (err) {
    console.warn('[WorkflowGuards] Team notification failed:', err?.message);
  }
}

export async function userBelongsToTeam(db, userId, teamId) {
  if (!db || !userId || !teamId) return false;
  const [{ data: member }, { data: team }] = await Promise.all([
    db.from('team_members').select('id').eq('team_id', teamId).eq('user_id', userId).maybeSingle(),
    db.from('maintenance_teams').select('id, leader_id').eq('id', teamId).maybeSingle(),
  ]);
  return Boolean(member || team?.leader_id === userId);
}

const WORK_ORDER_TRANSITIONS = {
  awaiting_approval: ['work_order_created', 'assigned', 'cancelled', 'rejected'],
  work_order_created: ['assigned', 'in_progress', 'cancelled'],
  assigned: ['in_progress', 'reopened', 'cancelled'],
  in_progress: ['awaiting_government_approval', 'awaiting_repair_verification', 'repair_completed', 'reopened', 'cancelled'],
  awaiting_government_approval: ['approved', 'resolved', 'rejected', 'reopened', 'in_progress'],
  awaiting_repair_verification: ['approved', 'resolved', 'rejected', 'reopened', 'in_progress'],
  repair_completed: ['approved', 'resolved', 'rejected', 'reopened'],
  rejected: ['in_progress', 'reopened', 'assigned', 'awaiting_government_approval', 'awaiting_repair_verification'],
  reopened: ['assigned', 'in_progress', 'awaiting_government_approval', 'awaiting_repair_verification', 'cancelled'],
  approved: ['resolved'],
  resolved: [],
  cancelled: [],
};

export function validateWorkOrderTransition(currentStatus, nextStatus) {
  if (!currentStatus || currentStatus === nextStatus) return true;
  const allowed = WORK_ORDER_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw new AppError(
      `Invalid work-order status transition from "${currentStatus}" to "${nextStatus}".`,
      400
    );
  }
  return true;
}
