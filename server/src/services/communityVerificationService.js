import { supabaseAdmin } from '../config/supabase.js';
import { haversineDistanceMeters } from '../utils/geo.js';

export const COMMUNITY_VERIFICATION_RADIUS_METERS = 1000;
export const LOCATION_FRESHNESS_HOURS = 24;
export const REQUIRED_COMMUNITY_APPROVALS = 2;

/**
 * Checks whether a captured GPS timestamp is still within the freshness window.
 */
export function isLocationFresh(capturedAt, now = new Date(), maxAgeHours = LOCATION_FRESHNESS_HOURS) {
  if (!capturedAt) return false;
  const capturedMs = new Date(capturedAt).getTime();
  if (Number.isNaN(capturedMs)) return false;
  const ageMs = now.getTime() - capturedMs;
  return ageMs >= 0 && ageMs <= maxAgeHours * 60 * 60 * 1000;
}

/**
 * Pure eligibility check for unit testing and fallback filtering.
 */
export function isCitizenEligibleForVerification({
  profile,
  location,
  issueLat,
  issueLng,
  reporterId,
  existingRequestUserIds = new Set(),
  radiusMeters = COMMUNITY_VERIFICATION_RADIUS_METERS,
  now = new Date(),
}) {
  if (!profile || profile.role !== 'citizen' || profile.account_status !== 'active') {
    return { eligible: false, reason: 'inactive_or_non_citizen' };
  }
  if (reporterId && profile.id === reporterId) {
    return { eligible: false, reason: 'original_reporter' };
  }
  if (existingRequestUserIds.has(profile.id)) {
    return { eligible: false, reason: 'duplicate_request' };
  }
  if (!location || location.permission_status !== 'granted') {
    return { eligible: false, reason: 'location_unavailable' };
  }
  if (!isLocationFresh(location.captured_at, now)) {
    return { eligible: false, reason: 'location_expired' };
  }
  const distanceMeters = haversineDistanceMeters(issueLat, issueLng, location.latitude, location.longitude);
  if (Number.isNaN(distanceMeters) || distanceMeters > radiusMeters) {
    return { eligible: false, reason: 'outside_radius', distanceMeters };
  }
  return { eligible: true, distanceMeters };
}

function anonymizeId(id) {
  return id ? `${String(id).slice(0, 8)}...` : 'unknown';
}

/**
 * Finds eligible active citizens within 1,000m using PostGIS RPC (with bounding-box + Haversine fallback)
 * and creates deduplicated verification requests & in-app notifications.
 */
export async function findAndNotifyNearbyCitizens({
  masterIssue,
  report,
  categoryName,
  reporterId,
}) {
  if (!supabaseAdmin || !masterIssue) return { notifiedCount: 0, eligibleCount: 0 };

  let eligibleCitizens = [];
  const exclusionLog = [];

  const { data: rpcRows, error: rpcErr } = await supabaseAdmin.rpc('find_nearby_eligible_citizens', {
    p_lat: masterIssue.latitude,
    p_lng: masterIssue.longitude,
    p_radius_meters: COMMUNITY_VERIFICATION_RADIUS_METERS,
    p_reporter_id: reporterId,
    p_max_age_hours: LOCATION_FRESHNESS_HOURS,
  });

  if (rpcErr) {
    console.warn('[CommunityVerification] find_nearby_eligible_citizens RPC error:', {
      code: rpcErr.code,
      message: rpcErr.message,
    });
  }

  if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0) {
    eligibleCitizens = rpcRows;
  } else {
    // Fallback & diagnostic inspection: evaluates citizen_locations via Haversine
    // and records exact exclusion reasons (without logging coordinates).
    const { data: candidates, error: candErr } = await supabaseAdmin
      .from('citizen_locations')
      .select('user_id, latitude, longitude, captured_at, permission_status, profile:profiles(id, role, account_status)');

    if (candErr) {
      console.error('[CommunityVerification] citizen_locations query failed:', {
        code: candErr.code,
        message: candErr.message,
      });
    }

    for (const row of candidates || []) {
      const check = isCitizenEligibleForVerification({
        profile: row.profile,
        location: row,
        issueLat: masterIssue.latitude,
        issueLng: masterIssue.longitude,
        reporterId,
      });
      if (check.eligible) {
        eligibleCitizens.push({
          user_id: row.user_id,
          distance_meters: check.distanceMeters,
          captured_at: row.captured_at,
        });
      } else {
        exclusionLog.push({
          citizen: anonymizeId(row.user_id),
          reason: check.reason,
        });
      }
    }
  }

  console.info('[CommunityVerification] Nearby citizen discovery:', {
    masterIssueId: anonymizeId(masterIssue.id),
    eligibleCount: eligibleCitizens.length,
    eligibleCitizenIds: eligibleCitizens.map((c) => anonymizeId(c.user_id)),
    excluded: exclusionLog,
  });

  if (!eligibleCitizens.length) {
    return { notifiedCount: 0, eligibleCount: 0, requestsCreated: 0 };
  }

  // Deduplicate against any existing requests for this master issue
  const { data: existingReqs } = await supabaseAdmin
    .from('community_verification_requests')
    .select('citizen_user_id')
    .eq('master_issue_id', masterIssue.id);

  const alreadyRequested = new Set((existingReqs || []).map((r) => r.citizen_user_id));
  const freshTargets = [];
  for (const c of eligibleCitizens) {
    if (!c.user_id || c.user_id === reporterId) continue;
    if (alreadyRequested.has(c.user_id)) {
      exclusionLog.push({ citizen: anonymizeId(c.user_id), reason: 'duplicate_request' });
      continue;
    }
    freshTargets.push(c);
  }

  if (!freshTargets.length) {
    console.info('[CommunityVerification] All eligible citizens already have requests:', {
      masterIssueId: anonymizeId(masterIssue.id),
      excluded: exclusionLog,
    });
    return { notifiedCount: 0, eligibleCount: eligibleCitizens.length, requestsCreated: 0 };
  }

  const requestRows = freshTargets.map((c) => ({
    master_issue_id: masterIssue.id,
    report_id: report.id,
    citizen_user_id: c.user_id,
    distance_meters: Math.round(Number(c.distance_meters || 0)),
    status: 'pending',
  }));

  const { data: insertedReqs, error: reqErr } = await supabaseAdmin
    .from('community_verification_requests')
    .upsert(requestRows, { onConflict: 'master_issue_id,citizen_user_id', ignoreDuplicates: true })
    .select('id');

  if (reqErr) {
    console.error('[CommunityVerification] Failed creating verification requests:', {
      code: reqErr.code,
      message: reqErr.message,
    });
  }

  const localityLabel = masterIssue.locality || 'your area';

  // Check existing notifications for this issue to prevent duplicates regardless of type fallback
  const { data: existingNotifs } = await supabaseAdmin
    .from('notifications')
    .select('user_id')
    .eq('related_issue_id', masterIssue.id)
    .in('type', ['community_verification_request', 'verification']);

  const alreadyNotifiedUsers = new Set((existingNotifs || []).map((n) => n.user_id));

  const notificationRows = freshTargets
    .filter((c) => !alreadyNotifiedUsers.has(c.user_id))
    .map((c) => ({
      user_id: c.user_id,
      title: 'Community Verification Required',
      message: 'A nearby citizen has reported an infrastructure issue. Please review and verify it.',
      type: 'community_verification_request',
      related_issue_id: masterIssue.id,
      related_report_id: report.id,
      metadata: {
        kind: 'community_verification_request',
        master_issue_id: masterIssue.id,
        report_id: report.id,
        distance_meters: Math.round(Number(c.distance_meters || 0)),
        locality: localityLabel,
        action_url: `/citizen/community-verification?issue=${masterIssue.id}`,
      },
    }));

  let notificationsCreated = 0;
  for (const n of notificationRows) {
    let { error: nErr } = await supabaseAdmin.from('notifications').insert(n);
    if (nErr && nErr.code === '23514') {
      // Fallback if notifications_type_check hasn't been updated to include 'community_verification_request'
      const retry = await supabaseAdmin.from('notifications').insert({ ...n, type: 'verification' });
      nErr = retry.error;
    }
    if (!nErr) {
      notificationsCreated += 1;
    } else if (nErr.code !== '23505') {
      console.warn('[CommunityVerification] Notification insert warning:', {
        code: nErr.code,
        message: nErr.message,
        user: anonymizeId(n.user_id),
      });
    }
  }

  const requestsCreated = insertedReqs?.length ?? freshTargets.length;
  console.info('[CommunityVerification] Dispatch summary:', {
    masterIssueId: anonymizeId(masterIssue.id),
    eligibleCount: eligibleCitizens.length,
    requestsCreated,
    notificationsCreated,
  });

  return {
    notifiedCount: notificationsCreated,
    eligibleCount: eligibleCitizens.length,
    requestsCreated,
  };
}

/**
 * Notifies the original reporter and active Government officials once
 * a report reaches 2 community approvals and is forwarded to Government.
 */
export async function notifyGovernmentAndReporterOnForwarding({ masterIssueId }) {
  if (!supabaseAdmin || !masterIssueId) return;

  const { data: issue } = await supabaseAdmin
    .from('master_issues')
    .select('id, issue_code, title, locality, primary_reporter_id')
    .eq('id', masterIssueId)
    .single();

  if (!issue) return;

  // 1. Notify original reporter (without exposing voter identities or coordinates)
  if (issue.primary_reporter_id) {
    const reporterNotif = {
      user_id: issue.primary_reporter_id,
      title: `Report ${issue.issue_code} Community Verified`,
      message: 'Your infrastructure report has been verified by nearby citizens and forwarded to the Government Department.',
      type: 'community_verified',
      related_issue_id: issue.id,
      metadata: {
        kind: 'community_verified',
        issue_code: issue.issue_code,
        action_url: '/citizen/my-reports',
      },
    };
    const { error: rErr } = await supabaseAdmin.from('notifications').insert(reporterNotif);
    if (rErr && rErr.code === '23514') {
      await supabaseAdmin.from('notifications').insert({ ...reporterNotif, type: 'verification' });
    }
  }

  // 2. Notify active Government Admins & Department Officers (deduplicated by partial unique index)
  const { data: govOfficials } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .in('role', ['government_admin', 'department_officer'])
    .eq('account_status', 'active');

  for (const official of govOfficials || []) {
    const govNotif = {
      user_id: official.id,
      title: `Community Verified Report: ${issue.issue_code}`,
      message: `${issue.title} (${issue.locality || 'Mangalore'}) received 2+ citizen confirmations and is ready for Government review.`,
      type: 'government_forwarded',
      related_issue_id: issue.id,
      metadata: {
        kind: 'government_forwarded',
        issue_code: issue.issue_code,
        action_url: '/gov',
      },
    };
    let { error: gErr } = await supabaseAdmin.from('notifications').insert(govNotif);
    if (gErr && gErr.code === '23514') {
      const retry = await supabaseAdmin.from('notifications').insert({ ...govNotif, type: 'verification' });
      gErr = retry.error;
    }
    if (gErr && gErr.code !== '23505') {
      console.warn('[CommunityVerification] Gov notification warning:', gErr.message);
    }
  }
}
