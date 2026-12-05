import { v4 as uuidv4 } from 'uuid';
import { supabaseAdmin } from '../config/supabase.js';

export const FVR_AUDIT_ENTITY_TYPE = 'field_verification_request';
const CLOSED_STATUSES = new Set(['approved', 'completed', 'rejected', 'cancelled']);

export function isMissingFvrTableError(err) {
  return ['42P01', 'PGRST205'].includes(err?.code);
}

function buildRequestCode() {
  const suffix = String(Date.now()).slice(-4);
  return `INS-F${suffix}`;
}

/**
 * Reconstructs persisted verification request records stored in public.audit_logs
 * when public.field_verification_requests has not been migrated yet.
 */
export async function listFallbackVerificationRequests(
  db = supabaseAdmin,
  { masterIssueId = null, engineerId = null, teamLeaderId = null, includeClosed = true } = {}
) {
  const client = db || supabaseAdmin;
  let query = client
    .from('audit_logs')
    .select('*')
    .eq('entity_type', FVR_AUDIT_ENTITY_TYPE)
    .order('created_at', { ascending: true })
    .limit(500);

  if (masterIssueId) {
    query = query.eq('related_issue_id', masterIssueId);
  }

  const { data: logs, error } = await query;
  if (error || !Array.isArray(logs)) return [];

  const byId = new Map();
  for (const row of logs) {
    if (!row?.entity_id) continue;
    const prev = byId.get(row.entity_id) || { id: row.entity_id, created_at: row.created_at };
    const nextVal = row.new_value && typeof row.new_value === 'object' ? row.new_value : {};
    byId.set(row.entity_id, {
      ...prev,
      ...nextVal,
      id: row.entity_id,
      master_issue_id: nextVal.master_issue_id || prev.master_issue_id || row.related_issue_id || null,
      updated_at: row.created_at || prev.updated_at,
    });
  }

  let list = Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );

  if (!includeClosed) {
    list = list.filter((r) => !CLOSED_STATUSES.has(r.status));
  }
  if (engineerId) {
    list = list.filter((r) => r.engineer_id === engineerId);
  }
  if (teamLeaderId) {
    list = list.filter(
      (r) =>
        r.team_leader_id === teamLeaderId ||
        (Array.isArray(r.assigned_worker_ids) && r.assigned_worker_ids.includes(teamLeaderId))
    );
  }

  return list;
}

export async function getFallbackVerificationRequestById(db = supabaseAdmin, requestId) {
  const all = await listFallbackVerificationRequests(db, { includeClosed: true });
  return all.find((r) => r.id === requestId) || null;
}

export async function enrichFallbackVerificationRequests(db = supabaseAdmin, requests = []) {
  if (!Array.isArray(requests) || requests.length === 0) return [];
  const client = db || supabaseAdmin;

  const issueIds = [...new Set(requests.map((r) => r.master_issue_id).filter(Boolean))];
  const profileIds = [
    ...new Set(requests.flatMap((r) => [r.engineer_id, r.team_leader_id, r.requested_by]).filter(Boolean)),
  ];
  const teamIds = [...new Set(requests.map((r) => r.team_id).filter(Boolean))];

  const [issuesRes, profilesRes, teamsRes, inspRes] = await Promise.all([
    issueIds.length > 0
      ? client
          .from('master_issues')
          .select(
            'id, issue_code, title, description, locality, address, ward, latitude, longitude, status, priority_level, first_reported_at, category:issue_categories(id, name, slug), department:departments(id, name, code), jurisdiction:jurisdictions(id, name, authority_name), media:report_media(id, public_url, media_type)'
          )
          .in('id', issueIds)
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    profileIds.length > 0
      ? client
          .from('profiles')
          .select('id, full_name, email, phone, role, locality, account_status, department:departments(id, name, code)')
          .in('id', profileIds)
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    teamIds.length > 0
      ? client
          .from('maintenance_teams')
          .select('id, name, base_locality')
          .in('id', teamIds)
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    issueIds.length > 0
      ? client
          .from('inspections')
          .select('*')
          .in('master_issue_id', issueIds)
          .order('created_at', { ascending: false })
          .then((r) => (r.error ? { data: [] } : r))
          .catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
  ]);

  const issueById = new Map((issuesRes.data || []).map((i) => [i.id, i]));
  const profileById = new Map((profilesRes.data || []).map((p) => [p.id, p]));
  const teamById = new Map((teamsRes.data || []).map((t) => [t.id, t]));
  const inspList = inspRes.data || [];

  return requests.map((r) => ({
    ...r,
    master_issue: r.master_issue || issueById.get(r.master_issue_id) || null,
    engineer: r.engineer || profileById.get(r.engineer_id) || null,
    team_leader: r.team_leader || profileById.get(r.team_leader_id) || null,
    team: r.team || teamById.get(r.team_id) || null,
    inspection:
      r.inspection ||
      inspList.find((ins) => ins.id === r.inspection_id || ins.verification_request_id === r.id) ||
      null,
  }));
}

export async function createFallbackVerificationRequest(
  db = supabaseAdmin,
  actorProfile,
  payload,
  actionName = 'FIELD_VERIFICATION_REQUESTED'
) {
  const client = db || supabaseAdmin;
  const now = new Date().toISOString();
  const id = uuidv4();
  const record = {
    id,
    request_code: buildRequestCode(),
    master_issue_id: payload.master_issue_id,
    requested_by: payload.requested_by || actorProfile?.id || null,
    engineer_id: payload.engineer_id || null,
    assignment_kind: payload.assignment_kind || 'verification',
    team_id: payload.team_id || null,
    team_leader_id: payload.team_leader_id || null,
    required_workers: payload.required_workers || 1,
    assigned_worker_ids: payload.assigned_worker_ids || [],
    requested_info_details: payload.requested_info_details || null,
    reason: payload.reason || payload.requested_info_details || 'Field inspection required',
    instructions: payload.instructions || null,
    deadline: payload.deadline || null,
    status: payload.status || 'assigned',
    progress_percent: 0,
    recommendation_snapshot: payload.recommendation_snapshot || {},
    created_at: now,
    updated_at: now,
    storage_mode: 'audit_ledger_fallback',
  };

  const { error } = await client.from('audit_logs').insert({
    user_id: actorProfile?.id || null,
    user_email: actorProfile?.email || 'system',
    user_role: actorProfile?.role || 'department_officer',
    action: actionName,
    entity_type: FVR_AUDIT_ENTITY_TYPE,
    entity_id: id,
    related_issue_id: payload.master_issue_id,
    previous_value: null,
    new_value: record,
    reason: payload.audit_reason || record.reason,
  });

  if (error) throw error;
  return record;
}

export async function updateFallbackVerificationRequest(
  db = supabaseAdmin,
  requestId,
  updates,
  actorProfile,
  actionName = 'FIELD_VERIFICATION_UPDATED',
  reason = null
) {
  const client = db || supabaseAdmin;
  const existing = await getFallbackVerificationRequestById(client, requestId);
  if (!existing) return null;

  const updated = {
    ...existing,
    ...updates,
    updated_at: new Date().toISOString(),
    storage_mode: 'audit_ledger_fallback',
  };

  const { error } = await client.from('audit_logs').insert({
    user_id: actorProfile?.id || null,
    user_email: actorProfile?.email || 'system',
    user_role: actorProfile?.role || 'system',
    action: actionName,
    entity_type: FVR_AUDIT_ENTITY_TYPE,
    entity_id: requestId,
    related_issue_id: existing.master_issue_id,
    previous_value: { status: existing.status, engineer_id: existing.engineer_id },
    new_value: updated,
    reason: reason || updates?.government_decision_reason || null,
  });

  if (error) throw error;
  return updated;
}
