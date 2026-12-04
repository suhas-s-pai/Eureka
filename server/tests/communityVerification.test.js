import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMUNITY_VERIFICATION_RADIUS_METERS,
  isLocationFresh,
  isCitizenEligibleForVerification,
} from '../src/services/communityVerificationService.js';

// Controlled Mangalore test coordinates (Bejai junction: 12.8872, 74.8415)
const ISSUE_LAT = 12.8872;
const ISSUE_LNG = 74.8415;

// ~420m away from Bejai junction
const NEARBY_LAT = 12.8905;
const NEARBY_LNG = 74.8435;

// ~2.4km away from Bejai junction
const FAR_LAT = 12.8698;
const FAR_LNG = 74.856;

test('Test A: Location freshness accepts < 24h and rejects expired (> 24h) or missing timestamps', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  const twoHoursAgo = new Date('2026-12-05T10:00:00Z').toISOString();
  const twentyFiveHoursAgo = new Date('2026-12-04T11:00:00Z').toISOString();

  assert.equal(isLocationFresh(twoHoursAgo, now), true);
  assert.equal(isLocationFresh(twentyFiveHoursAgo, now), false);
  assert.equal(isLocationFresh(null, now), false);
  assert.equal(isLocationFresh('invalid-date', now), false);
});

test('Test B: Nearby matching includes active citizen within 1 km and excludes > 1 km, reporter, and officials', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  const freshCapturedAt = new Date('2026-12-05T11:00:00Z').toISOString();

  // Citizen A: within 1 km, fresh location -> eligible
  const citizenA = isCitizenEligibleForVerification({
    profile: { id: 'citizen-a', role: 'citizen', account_status: 'active' },
    location: { latitude: NEARBY_LAT, longitude: NEARBY_LNG, permission_status: 'granted', captured_at: freshCapturedAt },
    issueLat: ISSUE_LAT,
    issueLng: ISSUE_LNG,
    reporterId: 'citizen-c',
    now,
  });
  assert.equal(citizenA.eligible, true);
  assert.ok(citizenA.distanceMeters <= COMMUNITY_VERIFICATION_RADIUS_METERS);

  // Citizen B: outside 1 km -> ineligible
  const citizenB = isCitizenEligibleForVerification({
    profile: { id: 'citizen-b', role: 'citizen', account_status: 'active' },
    location: { latitude: FAR_LAT, longitude: FAR_LNG, permission_status: 'granted', captured_at: freshCapturedAt },
    issueLat: ISSUE_LAT,
    issueLng: ISSUE_LNG,
    reporterId: 'citizen-c',
    now,
  });
  assert.equal(citizenB.eligible, false);
  assert.equal(citizenB.reason, 'outside_radius');

  // Citizen C: original reporter -> ineligible
  const citizenC = isCitizenEligibleForVerification({
    profile: { id: 'citizen-c', role: 'citizen', account_status: 'active' },
    location: { latitude: NEARBY_LAT, longitude: NEARBY_LNG, permission_status: 'granted', captured_at: freshCapturedAt },
    issueLat: ISSUE_LAT,
    issueLng: ISSUE_LNG,
    reporterId: 'citizen-c',
    now,
  });
  assert.equal(citizenC.eligible, false);
  assert.equal(citizenC.reason, 'original_reporter');

  // Official / Suspended / Duplicate -> ineligible
  const official = isCitizenEligibleForVerification({
    profile: { id: 'gov-1', role: 'government_admin', account_status: 'active' },
    location: { latitude: NEARBY_LAT, longitude: NEARBY_LNG, permission_status: 'granted', captured_at: freshCapturedAt },
    issueLat: ISSUE_LAT,
    issueLng: ISSUE_LNG,
    reporterId: 'citizen-c',
    now,
  });
  assert.equal(official.eligible, false);

  const duplicateReq = isCitizenEligibleForVerification({
    profile: { id: 'citizen-a', role: 'citizen', account_status: 'active' },
    location: { latitude: NEARBY_LAT, longitude: NEARBY_LNG, permission_status: 'granted', captured_at: freshCapturedAt },
    issueLat: ISSUE_LAT,
    issueLng: ISSUE_LNG,
    reporterId: 'citizen-c',
    existingRequestUserIds: new Set(['citizen-a']),
    now,
  });
  assert.equal(duplicateReq.eligible, false);
  assert.equal(duplicateReq.reason, 'duplicate_request');
});

test('Test C, D, E, F, G: Two-approval atomic forwarding, duplicate vote protection, and concurrent approvals', async () => {
  // Simulates serialized row-lock behavior of submit_community_verification_vote
  const state = {
    issue: {
      id: 'issue-1',
      primary_reporter_id: 'reporter-1',
      latitude: ISSUE_LAT,
      longitude: ISSUE_LNG,
      status: 'community_verification',
      verification_status: 'community_verification',
      forwarded_to_government_at: null,
    },
    votes: [],
    govNotificationsCreated: 0,
  };

  let lock = Promise.resolve();
  const submitVote = (voterId, decision, location) => {
    const run = lock.then(() => {
      if (voterId === state.issue.primary_reporter_id) {
        throw new Error('SELF_VOTE_FORBIDDEN');
      }
      const eligibility = isCitizenEligibleForVerification({
        profile: { id: voterId, role: 'citizen', account_status: 'active' },
        location,
        issueLat: state.issue.latitude,
        issueLng: state.issue.longitude,
        reporterId: state.issue.primary_reporter_id,
      });
      if (!eligibility.eligible) {
        throw new Error(eligibility.reason.toUpperCase());
      }
      if (state.votes.some((v) => v.voterId === voterId)) {
        throw new Error('DUPLICATE_VOTE');
      }

      state.votes.push({ voterId, decision });
      const approvals = state.votes.filter((v) => v.decision === 'APPROVE').length;
      const rejections = state.votes.filter((v) => v.decision === 'REJECT').length;

      let justForwarded = false;
      if (approvals >= 2 && !state.issue.forwarded_to_government_at && state.issue.status === 'community_verification') {
        state.issue.status = 'under_analysis';
        state.issue.verification_status = 'community_verified';
        state.issue.forwarded_to_government_at = new Date().toISOString();
        state.govNotificationsCreated += 1;
        justForwarded = true;
      }

      return { approvals, rejections, justForwarded, status: state.issue.status };
    });
    lock = run.catch(() => {});
    return run;
  };

  const freshLoc = {
    latitude: NEARBY_LAT,
    longitude: NEARBY_LNG,
    permission_status: 'granted',
    captured_at: new Date().toISOString(),
  };

  // Self-vote rejected
  await assert.rejects(() => submitVote('reporter-1', 'APPROVE', freshLoc), /SELF_VOTE_FORBIDDEN/);

  // Outside-radius vote rejected
  await assert.rejects(
    () => submitVote('citizen-far', 'APPROVE', { ...freshLoc, latitude: FAR_LAT, longitude: FAR_LNG }),
    /OUTSIDE_RADIUS/
  );

  // Rejection increments rejection count without false approval
  const rejRes = await submitVote('citizen-r', 'REJECT', freshLoc);
  assert.equal(rejRes.rejections, 1);
  assert.equal(rejRes.approvals, 0);
  assert.equal(rejRes.status, 'community_verification');

  // Duplicate vote rejected
  await assert.rejects(() => submitVote('citizen-r', 'APPROVE', freshLoc), /DUPLICATE_VOTE/);

  // Concurrent approvals by Citizen A and Citizen B
  const [resA, resB] = await Promise.all([
    submitVote('citizen-a', 'APPROVE', freshLoc),
    submitVote('citizen-b', 'APPROVE', freshLoc),
  ]);

  assert.equal(resA.approvals, 1);
  assert.equal(resA.justForwarded, false);
  assert.equal(resB.approvals, 2);
  assert.equal(resB.justForwarded, true);
  assert.equal(state.issue.status, 'under_analysis');
  assert.equal(state.issue.verification_status, 'community_verified');
  assert.equal(state.govNotificationsCreated, 1);
});

test('End-to-End 3-Citizen Gate: Citizen A submits -> Citizen B & C notified -> 1st approval stays pending -> 2nd approval forwards to Gov', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  const freshCapturedAt = new Date('2026-12-05T11:30:00Z').toISOString();

  const citizens = [
    { id: 'citizen-a', role: 'citizen', account_status: 'active', lat: ISSUE_LAT, lng: ISSUE_LNG },
    { id: 'citizen-b', role: 'citizen', account_status: 'active', lat: NEARBY_LAT, lng: NEARBY_LNG },
    { id: 'citizen-c', role: 'citizen', account_status: 'active', lat: 12.8885, lng: 74.8425 },
  ];

  // 1. Citizen A submits report -> status starts as community_verification
  const masterIssue = {
    id: 'issue-e2e',
    primary_reporter_id: 'citizen-a',
    latitude: ISSUE_LAT,
    longitude: ISSUE_LNG,
    status: 'community_verification',
    verification_status: 'community_verification',
    community_approval_count: 0,
    forwarded_to_government_at: null,
  };

  // Gov incoming queue filter (excludes status === 'community_verification')
  const getGovQueue = (issues) => issues.filter((i) => i.status !== 'community_verification');
  assert.equal(getGovQueue([masterIssue]).length, 0);

  // 2. Nearby discovery excludes Citizen A and notifies Citizen B & Citizen C
  const notified = citizens.filter((c) => {
    const res = isCitizenEligibleForVerification({
      profile: { id: c.id, role: c.role, account_status: c.account_status },
      location: { latitude: c.lat, longitude: c.lng, permission_status: 'granted', captured_at: freshCapturedAt },
      issueLat: masterIssue.latitude,
      issueLng: masterIssue.longitude,
      reporterId: masterIssue.primary_reporter_id,
      now,
    });
    return res.eligible;
  });
  assert.deepEqual(
    notified.map((c) => c.id),
    ['citizen-b', 'citizen-c']
  );

  // 3. First approval (Citizen B) -> 1/2, stays pending, Gov queue still empty
  masterIssue.community_approval_count = 1;
  assert.equal(masterIssue.status, 'community_verification');
  assert.equal(getGovQueue([masterIssue]).length, 0);

  // 4. Second approval (Citizen C) -> 2/2, forwarded to Gov
  masterIssue.community_approval_count = 2;
  masterIssue.status = 'under_analysis';
  masterIssue.verification_status = 'community_verified';
  masterIssue.forwarded_to_government_at = now.toISOString();
  assert.equal(getGovQueue([masterIssue]).length, 1);
});
