import { supabaseAdmin } from '../config/supabase.js';
import { haversineDistanceMeters } from '../utils/geo.js';
import { createAndDispatchNotification } from './notificationService.js';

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

function getEffectiveFollowedRadius(loc) {
  const raw = Number(loc?.radius_meters ?? COMMUNITY_VERIFICATION_RADIUS_METERS);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(raw, COMMUNITY_VERIFICATION_RADIUS_METERS);
}

/**
 * Finds eligible active citizens within 1,000m using BOTH:
 * 1. Voluntary fresh GPS (citizen_locations <= 24h, via PostGIS RPC + Haversine fallback)
 * 2. Saved frequent/followed locations (followed_locations, notify_new_issues != false, <= 1,000m cap)
 * Deduplicates per citizen, excludes all linked reporters, and creates verification requests & notifications.
 */
export async function findAndNotifyNearbyCitizens({
  masterIssue,
  report,
  categoryName,
  reporterId,
}) {
  if (!supabaseAdmin || !masterIssue) return { notifiedCount: 0, eligibleCount: 0, notifiedUserIds: [] };

  const issueLat = Number(masterIssue.latitude);
  const issueLng = Number(masterIssue.longitude);
  if (!Number.isFinite(issueLat) || !Number.isFinite(issueLng)) {
    return { notifiedCount: 0, eligibleCount: 0, requestsCreated: 0, notifiedUserIds: [] };
  }

  const candidateByUser = new Map(); // user_id -> { user_id, distance_meters, source, location_label }
  const exclusionLog = [];

  const recordCandidate = (userId, distanceMeters, source, locationLabel = null) => {
    if (!userId) return;
    const dist = Number(distanceMeters);
    if (!Number.isFinite(dist)) return;
    const prev = candidateByUser.get(userId);
    if (!prev || dist < prev.distance_meters) {
      candidateByUser.set(userId, {
        user_id: userId,
        distance_meters: dist,
        source,
        location_label: locationLabel,
      });
    }
  };

  // 1. GPS location discovery (PostGIS RPC + fallback Haversine)
  const { data: rpcRows, error: rpcErr } = await supabaseAdmin.rpc('find_nearby_eligible_citizens', {
    p_lat: issueLat,
    p_lng: issueLng,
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
    for (const r of rpcRows) {
      recordCandidate(r.user_id, r.distance_meters, 'gps');
    }
  } else {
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
        issueLat,
        issueLng,
        reporterId,
      });
      if (check.eligible) {
        recordCandidate(row.user_id, check.distanceMeters, 'gps');
      } else {
        exclusionLog.push({
          citizen: anonymizeId(row.user_id),
          reason: check.reason,
        });
      }
    }
  }

  // 2. Also match active citizens who saved a frequent/followed location within <= 1,000m
  const { data: followedRows, error: followedErr } = await supabaseAdmin
    .from('followed_locations')
    .select('id, user_id, label, locality, latitude, longitude, radius_meters, notify_new_issues');

  if (!followedErr && Array.isArray(followedRows) && followedRows.length > 0) {
    const flUserIds = Array.from(new Set(followedRows.map((f) => f.user_id).filter(Boolean)));
    const { data: flProfiles } =
      flUserIds.length > 0
        ? await supabaseAdmin
            .from('profiles')
            .select('id, role, account_status')
            .in('id', flUserIds)
        : { data: [] };
    const flProfileMap = new Map((flProfiles || []).map((p) => [p.id, p]));

    for (const loc of followedRows) {
      const prof = flProfileMap.get(loc.user_id);
      if (!prof || prof.role !== 'citizen' || prof.account_status !== 'active') continue;
      if (reporterId && loc.user_id === reporterId) continue;
      if (loc.notify_new_issues === false) continue;

      const effRadius = getEffectiveFollowedRadius(loc);
      if (effRadius <= 0) continue;

      const dist = haversineDistanceMeters(issueLat, issueLng, Number(loc.latitude), Number(loc.longitude));
      if (!Number.isFinite(dist) || dist > effRadius) continue;

      recordCandidate(loc.user_id, dist, 'followed_location', loc.label || loc.locality || null);
    }
  }

  // Exclude primary reporter, all linked report reporters, and any existing voters
  const excludedReporters = new Set([reporterId, masterIssue.primary_reporter_id].filter(Boolean));
  const [{ data: linkedReports }, { data: existingReqs }, { data: existingVotes }] = await Promise.all([
    supabaseAdmin.from('reports').select('reporter_id').eq('master_issue_id', masterIssue.id),
    supabaseAdmin
      .from('community_verification_requests')
      .select('citizen_user_id')
      .eq('master_issue_id', masterIssue.id),
    supabaseAdmin
      .from('community_verification_votes')
      .select('voter_user_id')
      .eq('master_issue_id', masterIssue.id),
  ]);

  for (const lr of linkedReports || []) {
    if (lr.reporter_id) excludedReporters.add(lr.reporter_id);
  }
  const alreadyRequested = new Set((existingReqs || []).map((r) => r.citizen_user_id));
  const alreadyVoted = new Set((existingVotes || []).map((v) => v.voter_user_id));

  const eligibleCitizens = [];
  const freshTargets = [];
  for (const cand of candidateByUser.values()) {
    if (excludedReporters.has(cand.user_id)) {
      exclusionLog.push({ citizen: anonymizeId(cand.user_id), reason: 'original_reporter' });
      continue;
    }
    eligibleCitizens.push(cand);
    if (alreadyRequested.has(cand.user_id) || alreadyVoted.has(cand.user_id)) {
      exclusionLog.push({ citizen: anonymizeId(cand.user_id), reason: 'duplicate_request' });
      continue;
    }
    freshTargets.push(cand);
  }

  console.info('[CommunityVerification] Nearby citizen discovery:', {
    masterIssueId: anonymizeId(masterIssue.id),
    eligibleCount: eligibleCitizens.length,
    eligibleCitizenIds: eligibleCitizens.map((c) => anonymizeId(c.user_id)),
    excluded: exclusionLog,
  });

  if (!freshTargets.length) {
    return {
      notifiedCount: 0,
      eligibleCount: eligibleCitizens.length,
      requestsCreated: 0,
      notifiedUserIds: [],
    };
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

  // Fetch notification prefs & existing notifications to respect toggles and prevent duplicates
  const targetIds = freshTargets.map((c) => c.user_id);
  const [{ data: targetProfiles }, { data: existingNotifs }] = await Promise.all([
    supabaseAdmin.from('profiles').select('id, notification_prefs').in('id', targetIds),
    supabaseAdmin
      .from('notifications')
      .select('user_id')
      .eq('related_issue_id', masterIssue.id)
      .in('type', ['community_verification_request', 'verification', 'nearby_alert']),
  ]);

  const prefsMap = new Map((targetProfiles || []).map((p) => [p.id, p.notification_prefs]));
  const alreadyNotifiedUsers = new Set((existingNotifs || []).map((n) => n.user_id));

  const notificationRows = freshTargets
    .filter((c) => {
      if (alreadyNotifiedUsers.has(c.user_id)) return false;
      const prefs = prefsMap.get(c.user_id);
      if (prefs && prefs.verification === false) return false;
      return true;
    })
    .map((c) => {
      const placeNote = c.location_label ? ` near ${c.location_label}` : ` near ${localityLabel}`;
      return {
        user_id: c.user_id,
        title: 'Community Verification Required',
        message: `${categoryName || masterIssue.title || 'An infrastructure issue'} was reported${placeNote} (~${Math.round(
          Number(c.distance_meters || 0)
        )}m). Please review and verify it.`,
        type: 'community_verification_request',
        related_issue_id: masterIssue.id,
        related_report_id: report.id,
        event_key: `cv_request_${masterIssue.id}`,
        metadata: {
          kind: 'community_verification_request',
          master_issue_id: masterIssue.id,
          report_id: report.id,
          distance_meters: Math.round(Number(c.distance_meters || 0)),
          locality: localityLabel,
          source: c.source,
          action_url: `/citizen/community-verification?issue=${masterIssue.id}`,
        },
      };
    });

  let notificationsCreated = 0;
  const notifiedUserIds = [];
  for (const n of notificationRows) {
    const { notification } = await createAndDispatchNotification(supabaseAdmin, n, {
      fallbackType: 'verification',
      dedupeByIssueAndTitle: true,
    });
    if (notification) {
      notificationsCreated += 1;
      notifiedUserIds.push(n.user_id);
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
    notifiedUserIds,
  };
}

/**
 * Synchronizes open community_verification master issues (within 1 km of a citizen's fresh GPS
 * or saved followed locations) into `community_verification_requests` so citizens who enable
 * location or add frequent places after a report is submitted still see and can verify it.
 */
export async function syncEligibleVerificationRequestsForCitizen(
  citizenUserId,
  { notifyNewMatches = true, dbClient = supabaseAdmin } = {}
) {
  const db = dbClient || supabaseAdmin;
  if (!db || !citizenUserId) return { syncedCount: 0, notifiedCount: 0 };

  const { data: profile } = await db
    .from('profiles')
    .select('id, role, account_status, notification_prefs')
    .eq('id', citizenUserId)
    .maybeSingle();

  if (!profile || profile.role !== 'citizen' || profile.account_status !== 'active') {
    return { syncedCount: 0, notifiedCount: 0 };
  }

  const [{ data: gpsLoc }, { data: followedLocs }, { data: openIssues }] = await Promise.all([
    db
      .from('citizen_locations')
      .select('user_id, latitude, longitude, permission_status, captured_at')
      .eq('user_id', citizenUserId)
      .maybeSingle(),
    db
      .from('followed_locations')
      .select('id, label, locality, latitude, longitude, radius_meters, notify_new_issues')
      .eq('user_id', citizenUserId),
    db
      .from('master_issues')
      .select('id, issue_code, title, locality, latitude, longitude, status, primary_reporter_id, category:issue_categories(name)')
      .eq('status', 'community_verification')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  const hasFreshGps =
    gpsLoc && gpsLoc.permission_status === 'granted' && isLocationFresh(gpsLoc.captured_at);
  const activeFollowed = (followedLocs || []).filter(
    (f) => f.notify_new_issues !== false && getEffectiveFollowedRadius(f) > 0
  );

  if ((!hasFreshGps && activeFollowed.length === 0) || !openIssues?.length) {
    return { syncedCount: 0, notifiedCount: 0 };
  }

  const openIssueIds = openIssues.map((i) => i.id);
  const [{ data: ownReports }, { data: existingReqs }, { data: existingVotes }, { data: issueReports }] =
    await Promise.all([
      db.from('reports').select('master_issue_id').eq('reporter_id', citizenUserId).in('master_issue_id', openIssueIds),
      db
        .from('community_verification_requests')
        .select('master_issue_id')
        .eq('citizen_user_id', citizenUserId)
        .in('master_issue_id', openIssueIds),
      db
        .from('community_verification_votes')
        .select('master_issue_id')
        .eq('voter_user_id', citizenUserId)
        .in('master_issue_id', openIssueIds),
      db
        .from('reports')
        .select('id, master_issue_id, created_at')
        .in('master_issue_id', openIssueIds)
        .order('created_at', { ascending: true }),
    ]);

  const ownIssueSet = new Set((ownReports || []).map((r) => r.master_issue_id).filter(Boolean));
  const existingReqSet = new Set((existingReqs || []).map((r) => r.master_issue_id).filter(Boolean));
  const votedSet = new Set((existingVotes || []).map((v) => v.master_issue_id).filter(Boolean));
  const firstReportByIssue = new Map();
  for (const r of issueReports || []) {
    if (r.master_issue_id && !firstReportByIssue.has(r.master_issue_id)) {
      firstReportByIssue.set(r.master_issue_id, r.id);
    }
  }

  const newMatches = [];
  for (const issue of openIssues) {
    if (issue.primary_reporter_id === citizenUserId) continue;
    if (ownIssueSet.has(issue.id) || existingReqSet.has(issue.id) || votedSet.has(issue.id)) continue;
    const lat = Number(issue.latitude);
    const lng = Number(issue.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const reportId = firstReportByIssue.get(issue.id);
    if (!reportId) continue;

    let minDist = Infinity;
    let sourceLabel = null;
    if (hasFreshGps) {
      const d = haversineDistanceMeters(lat, lng, Number(gpsLoc.latitude), Number(gpsLoc.longitude));
      if (Number.isFinite(d) && d <= COMMUNITY_VERIFICATION_RADIUS_METERS && d < minDist) {
        minDist = d;
      }
    }
    for (const fl of activeFollowed) {
      const effRadius = getEffectiveFollowedRadius(fl);
      const d = haversineDistanceMeters(lat, lng, Number(fl.latitude), Number(fl.longitude));
      if (Number.isFinite(d) && d <= effRadius && d < minDist) {
        minDist = d;
        sourceLabel = fl.label || fl.locality || null;
      }
    }

    if (Number.isFinite(minDist)) {
      newMatches.push({
        issue,
        reportId,
        distanceMeters: Math.round(minDist),
        sourceLabel,
      });
    }
  }

  if (newMatches.length === 0) return { syncedCount: 0, notifiedCount: 0 };

  const upsertRows = newMatches.map((m) => ({
    master_issue_id: m.issue.id,
    report_id: m.reportId,
    citizen_user_id: citizenUserId,
    distance_meters: m.distanceMeters,
    status: 'pending',
  }));

  const { data: insertedReqs } = await db
    .from('community_verification_requests')
    .upsert(upsertRows, { onConflict: 'master_issue_id,citizen_user_id', ignoreDuplicates: true })
    .select('id');

  let notifiedCount = 0;
  if (notifyNewMatches && profile.notification_prefs?.verification !== false) {
    const matchedIssueIds = newMatches.map((m) => m.issue.id);
    const { data: existingNotifs } = await db
      .from('notifications')
      .select('related_issue_id')
      .eq('user_id', citizenUserId)
      .in('related_issue_id', matchedIssueIds)
      .in('type', ['community_verification_request', 'verification', 'nearby_alert']);
    const alreadyNotifiedIssueIds = new Set((existingNotifs || []).map((n) => n.related_issue_id));

    for (const m of newMatches) {
      if (alreadyNotifiedIssueIds.has(m.issue.id)) continue;
      const placeNote = m.sourceLabel ? ` near ${m.sourceLabel}` : ` near ${m.issue.locality || 'your area'}`;
      const { notification } = await createAndDispatchNotification(
        db,
        {
          user_id: citizenUserId,
          title: 'Community Verification Required',
          message: `${m.issue.category?.name || m.issue.title || 'An infrastructure issue'} was reported${placeNote} (~${
            m.distanceMeters
          }m). Please review and verify it.`,
          type: 'community_verification_request',
          related_issue_id: m.issue.id,
          related_report_id: m.reportId,
          event_key: `cv_request_${m.issue.id}`,
          metadata: {
            kind: 'community_verification_request',
            master_issue_id: m.issue.id,
            report_id: m.reportId,
            distance_meters: m.distanceMeters,
            action_url: `/citizen/community-verification?issue=${m.issue.id}`,
          },
        },
        { fallbackType: 'verification', dedupeByIssueAndTitle: true }
      );
      if (notification) notifiedCount += 1;
    }
  }

  return {
    syncedCount: insertedReqs?.length ?? newMatches.length,
    notifiedCount,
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
    await createAndDispatchNotification(
      supabaseAdmin,
      {
        user_id: issue.primary_reporter_id,
        title: `Report ${issue.issue_code} Community Verified`,
        message: 'Your infrastructure report has been verified by nearby citizens and forwarded to the Government Department.',
        type: 'community_verified',
        related_issue_id: issue.id,
        event_key: `cv_forwarded_${issue.id}`,
        metadata: {
          kind: 'community_verified',
          issue_code: issue.issue_code,
          action_url: '/citizen/my-reports',
        },
      },
      { fallbackType: 'verification', dedupeByIssueAndTitle: true }
    );
  }

  // 2. Notify active Government Admins & Department Officers (deduplicated)
  const { data: govOfficials } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .in('role', ['government_admin', 'department_officer'])
    .eq('account_status', 'active');

  for (const official of govOfficials || []) {
    await createAndDispatchNotification(
      supabaseAdmin,
      {
        user_id: official.id,
        title: `Community Verified Report: ${issue.issue_code}`,
        message: `${issue.title} (${issue.locality || 'Mangalore'}) received 2+ citizen confirmations and is ready for Government review.`,
        type: 'government_forwarded',
        related_issue_id: issue.id,
        event_key: `cv_forwarded_${issue.id}`,
        metadata: {
          kind: 'government_forwarded',
          issue_code: issue.issue_code,
          action_url: `/gov/issues?issue=${issue.id}`,
        },
      },
      { fallbackType: 'verification', dedupeByIssueAndTitle: true }
    );
  }
}
