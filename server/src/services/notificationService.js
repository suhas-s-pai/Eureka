import { supabaseAdmin } from '../config/supabase.js';
import { haversineDistanceMeters } from '../utils/geo.js';
import { sendPushForNotification } from './fcmService.js';

const MAX_FREQUENT_LOCATION_RADIUS_METERS = 1000;

function isNotificationAllowedByPrefs(prefs, type) {
  if (!prefs || typeof prefs !== 'object') return true;
  if (type === 'nearby_alert' && prefs.new_issues === false) return false;
  if (['verification', 'community_verification_request', 'community_verified'].includes(type) && prefs.verification === false) {
    return false;
  }
  if (type === 'repair' && prefs.repair_scheduled === false && prefs.repair_completed === false) return false;
  return true;
}

/**
 * Persists a single notification row in Supabase (preserving existing schema & history)
 * and dispatches an accompanying FCM push notification without rolling back on FCM errors.
 */
export async function createAndDispatchNotification(dbClient, payload, options = {}) {
  const db = dbClient || supabaseAdmin;
  if (!db || !payload?.user_id || !payload?.title) return { notification: null, push: null };

  const fallbackType = options.fallbackType || 'info';
  if ((options.dedupeByIssueAndTitle || payload.event_key) && payload.related_issue_id) {
    try {
      const { data: dupRow } = await db
        .from('notifications')
        .select('id')
        .eq('user_id', payload.user_id)
        .eq('related_issue_id', payload.related_issue_id)
        .eq('title', payload.title)
        .limit(1)
        .maybeSingle();
      if (dupRow?.id) {
        return { notification: null, push: { sent: 0, skipped: 1, reason: 'duplicate_notification' } };
      }
    } catch {
      // Proceed to insert if dedupe check fails
    }
  }

  const row = {
    user_id: payload.user_id,
    title: payload.title,
    message: payload.message || '',
    type: payload.type || 'info',
    related_issue_id: payload.related_issue_id || null,
    related_report_id: payload.related_report_id || null,
    ...(payload.event_key ? { event_key: payload.event_key } : {}),
    ...(payload.metadata ? { metadata: payload.metadata } : {}),
  };

  let { data: inserted, error } = await db.from('notifications').insert(row).select('*').single();

  // Fallback if DB CHECK constraint doesn't recognize extended notification types yet
  if (error && error.code === '23514' && row.type !== fallbackType) {
    const retry = await db
      .from('notifications')
      .insert({ ...row, type: fallbackType })
      .select('*')
      .single();
    inserted = retry.data;
    error = retry.error;
  }

  // Fallback if metadata / event_key columns don't exist in older schemas (Postgres 42703 or PostgREST PGRST204)
  if (error && ['42703', 'PGRST204'].includes(error.code) && ('metadata' in row || 'event_key' in row)) {
    const { metadata: _dropMeta, event_key: _dropEventKey, ...withoutExtra } = row;
    const retry = await db.from('notifications').insert(withoutExtra).select('*').single();
    inserted = retry.data;
    error = retry.error;
  }

  // Unique dedupe constraint -> duplicate event; never send duplicate push
  if (error && error.code === '23505') {
    return { notification: null, push: { sent: 0, skipped: 1, reason: 'duplicate_notification' } };
  }

  if (error || !inserted) {
    console.warn('[Notifications] Insert failed:', error?.message || 'unknown error');
    return { notification: null, push: null, error };
  }

  // Dispatch push asynchronously/safely without ever rolling back the persisted notification
  let pushResult = null;
  try {
    pushResult = await sendPushForNotification(
      { ...inserted, metadata: inserted.metadata || payload.metadata || null },
      db
    );
  } catch (err) {
    console.warn('[Notifications] Push dispatch failed cleanly:', err?.message || err);
  }

  return { notification: inserted, push: pushResult };
}

function formatLocationMatchSummary(matches) {
  const ordered = [...matches].sort((a, b) => a.distance - b.distance);
  if (ordered.length === 1) {
    const { loc, distance } = ordered[0];
    const lbl = loc.label || loc.locality || 'saved location';
    return `"${lbl}" (~${distance}m away)`;
  }
  if (ordered.length === 2) {
    return `"${ordered[0].loc.label || ordered[0].loc.locality}" (~${ordered[0].distance}m) and "${
      ordered[1].loc.label || ordered[1].loc.locality
    }" (~${ordered[1].distance}m)`;
  }
  const rest = ordered.length - 2;
  return `"${ordered[0].loc.label || ordered[0].loc.locality}" (~${ordered[0].distance}m), "${
    ordered[1].loc.label || ordered[1].loc.locality
  }" (~${ordered[1].distance}m), and ${rest} more saved place(s)`;
}

function formatShortTitleLocations(matches) {
  const ordered = [...matches].sort((a, b) => a.distance - b.distance);
  const first = ordered[0]?.loc?.label || ordered[0]?.loc?.locality || 'Saved Area';
  if (ordered.length === 1) return first;
  if (ordered.length === 2) {
    const second = ordered[1]?.loc?.label || ordered[1]?.loc?.locality || 'Saved Area';
    return `${first} & ${second}`;
  }
  return `${first} +${ordered.length - 1}`;
}

/**
 * Alerts citizens whose saved frequent locations (followed_locations) are within <= 1,000 m
 * of a new civic infrastructure issue or repair status update.
 * Uses PostGIS RPC `find_followed_locations_within_radius` first with deterministic Haversine fallback.
 * Sends AT MOST ONE notification per citizen per (issue, event_key), listing all matching places.
 */
export async function notifyFollowedLocationCitizens({
  masterIssue,
  report = null,
  reporterId = null,
  categoryName = 'Infrastructure issue',
  eventKind = 'new_issue', // 'new_issue' | 'repair_update'
  repairStatus = null,
  workOrderCode = null,
  statusNote = null,
  excludeUserIds = [],
  dbClient = supabaseAdmin,
}) {
  const db = dbClient || supabaseAdmin;
  if (!db || !masterIssue?.id || masterIssue.latitude == null || masterIssue.longitude == null) {
    return { notifiedCount: 0, matchedUsers: 0 };
  }

  const issueLat = Number(masterIssue.latitude);
  const issueLng = Number(masterIssue.longitude);
  if (!Number.isFinite(issueLat) || !Number.isFinite(issueLng)) {
    return { notifiedCount: 0, matchedUsers: 0 };
  }

  const isRepairEvent = eventKind === 'repair_update';
  const notifType = isRepairEvent ? 'repair' : 'nearby_alert';
  const eventKey = isRepairEvent ? `repair:${repairStatus || 'updated'}` : 'new_issue';
  const excludedSet = new Set((excludeUserIds || []).filter(Boolean));
  if (reporterId) excludedSet.add(reporterId);

  let matchedRows = null;
  let usedPostGis = false;

  // 1. Prefer server-side PostGIS ST_DWithin / ST_Distance query when migration 015 RPC is installed
  if (typeof db.rpc === 'function') {
    try {
      const { data: rpcRows, error: rpcErr } = await db.rpc('find_followed_locations_within_radius', {
        p_latitude: issueLat,
        p_longitude: issueLng,
        p_event_kind: eventKind,
        p_exclude_user_id: reporterId || null,
      });
      if (!rpcErr && Array.isArray(rpcRows)) {
        matchedRows = rpcRows.map((r) => ({
          loc: r,
          distance: Math.round(Number(r.distance_meters || 0)),
          profilePrefs: r.notification_prefs || null,
        }));
        usedPostGis = true;
      } else if (rpcErr && !['42883', 'PGRST202', '42P01'].includes(rpcErr.code)) {
        console.warn('[FollowedLocationAlerts] PostGIS RPC error; falling back to Haversine:', rpcErr.message);
      }
    } catch {
      // Fall through cleanly to Haversine path
    }
  }

  // 2. Fallback Haversine calculation (enforcing strict <= 1,000 m maximum radius & per-location toggles)
  if (!matchedRows) {
    const { data: followedRows, error: flErr } = await db
      .from('followed_locations')
      .select('id, user_id, label, locality, ward, address, latitude, longitude, radius_meters, notify_new_issues, notify_repairs');

    if (flErr) {
      console.warn('[FollowedLocationAlerts] Could not read followed_locations:', flErr.message);
      return { notifiedCount: 0, matchedUsers: 0 };
    }

    matchedRows = [];
    for (const loc of followedRows || []) {
      if (!loc.user_id || excludedSet.has(loc.user_id)) continue;
      if (!isRepairEvent && loc.notify_new_issues === false) continue;
      if (isRepairEvent && loc.notify_repairs === false) continue;

      const rawRadius = Number(loc.radius_meters);
      if (!Number.isFinite(rawRadius) || rawRadius <= 0) continue;
      const effectiveRadius = Math.min(rawRadius, MAX_FREQUENT_LOCATION_RADIUS_METERS);

      const distance = haversineDistanceMeters(issueLat, issueLng, Number(loc.latitude), Number(loc.longitude));
      if (!Number.isFinite(distance) || distance > effectiveRadius) continue;

      matchedRows.push({ loc, distance: Math.round(distance), profilePrefs: null });
    }
  }

  // Group all matching saved locations per citizen so one citizen receives ONE consolidated notification per event
  const matchedByUser = new Map();
  for (const item of matchedRows || []) {
    const uid = item.loc?.user_id;
    if (!uid || excludedSet.has(uid)) continue;
    const arr = matchedByUser.get(uid) || [];
    arr.push(item);
    matchedByUser.set(uid, arr);
  }

  if (matchedByUser.size === 0) {
    return { notifiedCount: 0, matchedUsers: 0, usedPostGis };
  }

  const candidateUserIds = Array.from(matchedByUser.keys());
  const existingTypes = isRepairEvent ? ['repair', 'reward'] : ['nearby_alert', 'info'];
  const [{ data: profiles }, { data: existingNotifs }] = await Promise.all([
    db
      .from('profiles')
      .select('id, role, account_status, notification_prefs')
      .in('id', candidateUserIds)
      .eq('account_status', 'active'),
    db
      .from('notifications')
      .select('user_id, type, event_key, metadata')
      .eq('related_issue_id', masterIssue.id)
      .in('type', existingTypes),
  ]);

  const activeProfiles = new Map((profiles || []).map((p) => [p.id, p]));
  const alreadyNotified = new Set(
    (existingNotifs || [])
      .filter((n) => {
        if (!isRepairEvent) return true;
        const nEventKey = n.event_key || n.metadata?.event_key || null;
        return nEventKey === eventKey || n.type === 'reward';
      })
      .map((n) => n.user_id)
  );

  const repairHeadlineMap = {
    work_order_created: 'Repair Scheduled',
    assigned: 'Repair Team Assigned',
    in_progress: 'Repair In Progress',
    awaiting_repair_verification: 'Repair Work Completed — Pending Review',
    resolved: 'Repair Resolved',
    reopened: 'Repair Reopened',
  };
  const repairHeadline = repairHeadlineMap[repairStatus] || 'Repair Status Updated';

  let notifiedCount = 0;
  for (const userId of candidateUserIds) {
    if (alreadyNotified.has(userId)) continue;
    const prof = activeProfiles.get(userId);
    if (!prof || !isNotificationAllowedByPrefs(prof.notification_prefs, notifType)) continue;

    const matches = matchedByUser.get(userId);
    const ordered = [...matches].sort((a, b) => a.distance - b.distance);
    const nearest = ordered[0];
    const shortLabels = formatShortTitleLocations(ordered);
    const summaryPlaces = formatLocationMatchSummary(ordered);
    const issueLabel = `${masterIssue.issue_code ? `${masterIssue.issue_code}: ` : ''}${
      masterIssue.title || categoryName
    }`;

    const title = isRepairEvent
      ? `${repairHeadline} Near ${shortLabels}`
      : `Civic Alert Near ${shortLabels}`;

    const message = isRepairEvent
      ? `${repairHeadline}${workOrderCode ? ` (${workOrderCode})` : ''} for ${issueLabel}, within ${summaryPlaces}.${
          statusNote ? ` Note: ${statusNote}` : ''
        }`
      : `${categoryName} reported (${issueLabel}) near ${summaryPlaces}.`;

    const actionUrl = `/citizen/nearby?issue=${masterIssue.id}`;
    const { notification } = await createAndDispatchNotification(
      db,
      {
        user_id: userId,
        title,
        message,
        type: notifType,
        related_issue_id: masterIssue.id,
        related_report_id: report?.id || null,
        event_key: eventKey,
        metadata: {
          kind: isRepairEvent ? 'frequent_location_repair_update' : 'nearby_alert',
          event_key: eventKey,
          issue_code: masterIssue.issue_code || null,
          repair_status: repairStatus || null,
          work_order_code: workOrderCode || null,
          followed_location_id: nearest.loc.id,
          distance_meters: nearest.distance,
          matched_locations: ordered.map((m) => ({
            id: m.loc.id,
            label: m.loc.label || m.loc.locality,
            distance_meters: m.distance,
          })),
          action_url: actionUrl,
        },
      },
      { fallbackType: 'info' }
    );

    if (notification) notifiedCount += 1;
  }

  return { notifiedCount, matchedUsers: candidateUserIds.length, usedPostGis };
}

/**
 * Dispatches proximity alerts when an issue's repair lifecycle changes (scheduled, started, completed, resolved, reopened).
 */
export async function notifyFollowedLocationRepairUpdate({
  masterIssueId,
  repairStatus,
  workOrderCode = null,
  statusNote = null,
  actorUserId = null,
  excludeUserIds = [],
  dbClient = supabaseAdmin,
}) {
  const db = dbClient || supabaseAdmin;
  if (!db || !masterIssueId) return { notifiedCount: 0, matchedUsers: 0 };

  try {
    const { data: issue } = await db
      .from('master_issues')
      .select('id, issue_code, title, locality, latitude, longitude, category:issue_categories(name)')
      .eq('id', masterIssueId)
      .maybeSingle();

    if (!issue || issue.latitude == null || issue.longitude == null) {
      return { notifiedCount: 0, matchedUsers: 0 };
    }

    const { data: linkedReports } = await db
      .from('reports')
      .select('reporter_id')
      .eq('master_issue_id', masterIssueId);

    const exclude = new Set((excludeUserIds || []).filter(Boolean));
    if (actorUserId) exclude.add(actorUserId);
    for (const r of linkedReports || []) {
      if (r.reporter_id) exclude.add(r.reporter_id);
    }

    return await notifyFollowedLocationCitizens({
      masterIssue: issue,
      categoryName: issue.category?.name || 'Infrastructure repair',
      eventKind: 'repair_update',
      repairStatus,
      workOrderCode,
      statusNote,
      excludeUserIds: Array.from(exclude),
      dbClient: db,
    });
  } catch (err) {
    console.warn('[FollowedLocationAlerts] Repair update alert failed safely:', err?.message || err);
    return { notifiedCount: 0, matchedUsers: 0 };
  }
}
