import express from 'express';
import { authenticate, authorize, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { citizenLocationSchema, communityVoteSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import {
  COMMUNITY_VERIFICATION_RADIUS_METERS,
  LOCATION_FRESHNESS_HOURS,
  isLocationFresh,
  notifyGovernmentAndReporterOnForwarding,
  syncEligibleVerificationRequestsForCitizen,
} from '../services/communityVerificationService.js';
import { createAndDispatchNotification } from '../services/notificationService.js';
import { notifyRoleUsers } from '../services/workflowGuards.js';
import { withStaffAssignmentLock } from '../services/staffRecommendationService.js';
import { haversineDistanceMeters } from '../utils/geo.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

// 1. Get current citizen's GPS location status (never exposes other users' locations)
router.get('/location', authenticate, async (req, res, next) => {
  try {
    let db = req.dbClient || supabaseAdmin;
    let { data: loc, error } = await db
      .from('citizen_locations')
      .select('id, user_id, latitude, longitude, accuracy_meters, permission_status, captured_at, updated_at')
      .eq('user_id', req.profile.id)
      .maybeSingle();

    if (error && error.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      const retry = await db
        .from('citizen_locations')
        .select('id, user_id, latitude, longitude, accuracy_meters, permission_status, captured_at, updated_at')
        .eq('user_id', req.profile.id)
        .maybeSingle();
      loc = retry.data;
      error = retry.error;
    }

    if (error) throw error;

    const fresh = loc && loc.permission_status === 'granted' && isLocationFresh(loc.captured_at);
    const expiresAt = loc?.captured_at
      ? new Date(new Date(loc.captured_at).getTime() + LOCATION_FRESHNESS_HOURS * 3600 * 1000).toISOString()
      : null;

    return sendSuccess(res, 'Location status retrieved', {
      location: loc
        ? {
            latitude: loc.latitude,
            longitude: loc.longitude,
            accuracy_meters: loc.accuracy_meters,
            permission_status: loc.permission_status,
            captured_at: loc.captured_at,
            updated_at: loc.updated_at,
          }
        : null,
      is_available: Boolean(loc && loc.permission_status === 'granted'),
      is_fresh: Boolean(fresh),
      needs_update: !fresh,
      freshness_hours: LOCATION_FRESHNESS_HOURS,
      expires_at: expiresAt,
    });
  } catch (err) {
    return next(err);
  }
});

// 2. Register or refresh current citizen's GPS location
router.put('/location', authenticate, authorize(ROLES.CITIZEN), async (req, res, next) => {
  try {
    if (req.profile.account_status !== 'active') {
      throw new AppError('Only active citizen accounts can register GPS locations.', 403);
    }

    const parsed = citizenLocationSchema.parse(req.body);
    if (parsed.permission_status !== 'granted') {
      throw new AppError('Location permission is required to receive nearby verification requests.', 400);
    }

    const capturedAt = parsed.captured_at ? new Date(parsed.captured_at).toISOString() : new Date().toISOString();

    let db = req.dbClient || supabaseAdmin;
    let { data: saved, error } = await db
      .from('citizen_locations')
      .upsert(
        {
          user_id: req.profile.id,
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          accuracy_meters: parsed.accuracy_meters ?? null,
          permission_status: 'granted',
          captured_at: capturedAt,
        },
        { onConflict: 'user_id' }
      )
      .select('id, user_id, latitude, longitude, accuracy_meters, permission_status, captured_at, updated_at')
      .single();

    if (error && error.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      const retry = await db
        .from('citizen_locations')
        .upsert(
          {
            user_id: req.profile.id,
            latitude: parsed.latitude,
            longitude: parsed.longitude,
            accuracy_meters: parsed.accuracy_meters ?? null,
            permission_status: 'granted',
            captured_at: capturedAt,
          },
          { onConflict: 'user_id' }
        )
        .select('id, user_id, latitude, longitude, accuracy_meters, permission_status, captured_at, updated_at')
        .single();
      saved = retry.data;
      error = retry.error;
    }

    if (error) throw error;

    console.info('[CommunityVerification] Citizen location updated:', {
      citizen: `${req.profile.id.slice(0, 8)}...`,
      accuracyMeters: saved.accuracy_meters,
    });

    await syncEligibleVerificationRequestsForCitizen(req.profile.id, {
      notifyNewMatches: true,
    }).catch(() => {});

    return sendSuccess(res, 'Your GPS location has been updated.', {
      location: saved,
      is_available: true,
      is_fresh: true,
      needs_update: false,
    });
  } catch (err) {
    return next(err);
  }
});

// 3. List community verification requests assigned to the authenticated citizen
router.get('/requests', authenticate, authorize(ROLES.CITIZEN), async (req, res, next) => {
  try {
    await syncEligibleVerificationRequestsForCitizen(req.profile.id, {
      notifyNewMatches: true,
    }).catch(() => {});

    const { data: requests, error } = await supabaseAdmin
      .from('community_verification_requests')
      .select(`
        id,
        master_issue_id,
        report_id,
        distance_meters,
        status,
        created_at,
        responded_at,
        master_issue:master_issues(
          id,
          issue_code,
          title,
          description,
          locality,
          address,
          status,
          verification_status,
          community_approval_count,
          community_rejection_count,
          community_verification_started_at,
          community_verified_at,
          created_at,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        )
      `)
      .eq('citizen_user_id', req.profile.id)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const dedupedRequests = [];
    const seenIssueIds = new Set();
    for (const r of requests || []) {
      if (!r?.master_issue_id || seenIssueIds.has(r.master_issue_id)) continue;
      seenIssueIds.add(r.master_issue_id);
      dedupedRequests.push(r);
    }

    const issueIds = dedupedRequests.map((r) => r.master_issue_id);
    let votesByIssue = new Map();
    if (issueIds.length) {
      const { data: myVotes } = await supabaseAdmin
        .from('community_verification_votes')
        .select('master_issue_id, decision, created_at')
        .eq('voter_user_id', req.profile.id)
        .in('master_issue_id', issueIds);
      votesByIssue = new Map((myVotes || []).map((v) => [v.master_issue_id, v]));
    }

    const enriched = dedupedRequests.map((r) => ({
      ...r,
      my_vote: votesByIssue.get(r.master_issue_id) || null,
    }));

    return sendSuccess(res, 'Community verification requests retrieved', {
      requests: enriched,
      radius_meters: COMMUNITY_VERIFICATION_RADIUS_METERS,
    });
  } catch (err) {
    return next(err);
  }
});

async function executeLocationMatchedVote({ masterIssueId, voterUserId, decision }) {
  return withStaffAssignmentLock([`cv_vote:${masterIssueId}`], async () => {
    const { data: voter } = await supabaseAdmin
      .from('profiles')
      .select('id, role, account_status')
      .eq('id', voterUserId)
      .maybeSingle();

    if (!voter || voter.role !== 'citizen' || voter.account_status !== 'active') {
      throw new AppError('Only active citizens may submit community verification votes.', 403);
    }

    const { data: issue } = await supabaseAdmin
      .from('master_issues')
      .select('*')
      .eq('id', masterIssueId)
      .maybeSingle();

    if (!issue) {
      throw new AppError('Infrastructure report not found.', 404);
    }

    const { data: linkedReports } = await supabaseAdmin
      .from('reports')
      .select('reporter_id')
      .eq('master_issue_id', masterIssueId);

    const isOwnReport =
      issue.primary_reporter_id === voterUserId ||
      (linkedReports || []).some((r) => r.reporter_id === voterUserId);
    if (isOwnReport) {
      throw new AppError('You cannot verify your own infrastructure report.', 403);
    }

    const { data: existingVote } = await supabaseAdmin
      .from('community_verification_votes')
      .select('id')
      .eq('master_issue_id', masterIssueId)
      .eq('voter_user_id', voterUserId)
      .maybeSingle();
    if (existingVote) {
      throw new AppError('You have already submitted your decision for this report.', 409);
    }

    const issueLat = Number(issue.latitude);
    const issueLng = Number(issue.longitude);
    let matchedDist = null;
    let hasAnyLocation = false;
    let hasExpiredGps = false;

    const { data: gpsLoc } = await supabaseAdmin
      .from('citizen_locations')
      .select('latitude, longitude, permission_status, captured_at')
      .eq('user_id', voterUserId)
      .maybeSingle();

    if (gpsLoc && gpsLoc.permission_status === 'granted') {
      hasAnyLocation = true;
      if (isLocationFresh(gpsLoc.captured_at)) {
        const d = haversineDistanceMeters(issueLat, issueLng, Number(gpsLoc.latitude), Number(gpsLoc.longitude));
        if (Number.isFinite(d) && d <= COMMUNITY_VERIFICATION_RADIUS_METERS) {
          matchedDist = d;
        }
      } else {
        hasExpiredGps = true;
      }
    }

    if (matchedDist == null) {
      const { data: followedLocs } = await supabaseAdmin
        .from('followed_locations')
        .select('latitude, longitude, radius_meters, notify_new_issues')
        .eq('user_id', voterUserId);

      if ((followedLocs || []).length > 0) hasAnyLocation = true;

      for (const fl of followedLocs || []) {
        if (fl.notify_new_issues === false) continue;
        const rawRadius = Number(fl.radius_meters ?? COMMUNITY_VERIFICATION_RADIUS_METERS);
        if (!Number.isFinite(rawRadius) || rawRadius <= 0) continue;
        const effRadius = Math.min(rawRadius, COMMUNITY_VERIFICATION_RADIUS_METERS);
        const d = haversineDistanceMeters(issueLat, issueLng, Number(fl.latitude), Number(fl.longitude));
        if (Number.isFinite(d) && d <= effRadius && (matchedDist == null || d < matchedDist)) {
          matchedDist = d;
        }
      }
    }

    if (matchedDist == null) {
      if (!hasAnyLocation) {
        throw new AppError('Please update your GPS location before submitting a verification vote.', 403);
      }
      if (hasExpiredGps) {
        throw new AppError('Please update your GPS location before submitting a verification vote.', 403);
      }
      throw new AppError('You must be within 1 km of the reported issue to verify it.', 403);
    }

    const { data: insertedVote, error: voteErr } = await supabaseAdmin
      .from('community_verification_votes')
      .insert({
        master_issue_id: masterIssueId,
        voter_user_id: voterUserId,
        decision,
        distance_meters: matchedDist,
      })
      .select('id')
      .single();

    if (voteErr) {
      if (voteErr.code === '23505') {
        throw new AppError('You have already submitted your decision for this report.', 409);
      }
      throw voteErr;
    }

    await supabaseAdmin
      .from('community_verification_requests')
      .update({
        status: decision === 'APPROVE' ? 'approved' : 'rejected',
        responded_at: new Date().toISOString(),
      })
      .eq('master_issue_id', masterIssueId)
      .eq('citizen_user_id', voterUserId);

    const { data: allVotes } = await supabaseAdmin
      .from('community_verification_votes')
      .select('decision')
      .eq('master_issue_id', masterIssueId);

    const approvals = (allVotes || []).filter((v) => v.decision === 'APPROVE').length;
    const rejections = (allVotes || []).filter((v) => v.decision === 'REJECT').length;

    let nextStatus = issue.status;
    let nextVerif = issue.verification_status;
    let justForwarded = false;
    const nowIso = new Date().toISOString();

    if (approvals >= 2 && !issue.forwarded_to_government_at && issue.status === 'community_verification') {
      nextStatus = 'under_analysis';
      nextVerif = 'community_verified';
      justForwarded = true;

      await supabaseAdmin
        .from('master_issues')
        .update({
          community_approval_count: approvals,
          community_rejection_count: rejections,
          status: nextStatus,
          verification_status: nextVerif,
          community_verified_at: nowIso,
          forwarded_to_government_at: nowIso,
        })
        .eq('id', masterIssueId);

      await supabaseAdmin
        .from('reports')
        .update({
          community_approval_count: approvals,
          community_rejection_count: rejections,
          status: nextStatus,
          verification_status: 'verified',
          community_verified_at: nowIso,
          forwarded_to_government_at: nowIso,
        })
        .eq('master_issue_id', masterIssueId);
    } else {
      await supabaseAdmin
        .from('master_issues')
        .update({
          community_approval_count: approvals,
          community_rejection_count: rejections,
        })
        .eq('id', masterIssueId);

      await supabaseAdmin
        .from('reports')
        .update({
          community_approval_count: approvals,
          community_rejection_count: rejections,
        })
        .eq('master_issue_id', masterIssueId);
    }

    return {
      vote_id: insertedVote.id,
      decision,
      approval_count: approvals,
      rejection_count: rejections,
      issue_status: nextStatus,
      verification_status: nextVerif,
      just_forwarded: justForwarded,
      distance_meters: matchedDist,
    };
  });
}

// 4. Submit APPROVE or REJECT vote (atomic, concurrency-safe PostgreSQL RPC with followed-location support)
router.post('/requests/:masterIssueId/vote', authenticate, authorize(ROLES.CITIZEN), async (req, res, next) => {
  try {
    const parsed = communityVoteSchema.parse(req.body);
    const { masterIssueId } = req.params;

    const { data: rows, error } = await supabaseAdmin.rpc('submit_community_verification_vote', {
      p_master_issue_id: masterIssueId,
      p_voter_user_id: req.profile.id,
      p_decision: parsed.decision,
      p_radius_meters: COMMUNITY_VERIFICATION_RADIUS_METERS,
      p_max_age_hours: LOCATION_FRESHNESS_HOURS,
    });

    let result = Array.isArray(rows) ? rows[0] : rows;

    if (error) {
      const msg = error.message || '';
      const isLocOrMissingRpc =
        ['42883', 'PGRST202'].includes(error.code) ||
        msg.includes('OUTSIDE_RADIUS') ||
        msg.includes('LOCATION_REQUIRED') ||
        msg.includes('LOCATION_EXPIRED');

      if (isLocOrMissingRpc) {
        result = await executeLocationMatchedVote({
          masterIssueId,
          voterUserId: req.profile.id,
          decision: parsed.decision,
        });
      } else {
        if (msg.includes('SELF_VOTE_FORBIDDEN')) {
          throw new AppError('You cannot verify your own infrastructure report.', 403);
        }
        if (msg.includes('DUPLICATE_VOTE')) {
          throw new AppError('You have already submitted your decision for this report.', 409);
        }
        if (msg.includes('INELIGIBLE_VOTER')) {
          throw new AppError('Only active citizens may submit community verification votes.', 403);
        }
        if (msg.includes('ISSUE_NOT_FOUND')) {
          throw new AppError('Infrastructure report not found.', 404);
        }
        throw error;
      }
    }

    if (result?.just_forwarded) {
      await notifyGovernmentAndReporterOnForwarding({ masterIssueId });
      await assessMasterIssueRisk(masterIssueId);
    } else if (parsed.decision === 'APPROVE') {
      const approvalCount = Number(result?.approval_count || 1);
      const { data: issueRow } = await supabaseAdmin
        .from('master_issues')
        .select('id, issue_code, title, locality, primary_reporter_id')
        .eq('id', masterIssueId)
        .maybeSingle();

      if (issueRow) {
        if (issueRow.primary_reporter_id) {
          await createAndDispatchNotification(
            supabaseAdmin,
            {
              user_id: issueRow.primary_reporter_id,
              title: `Confirmation ${approvalCount}/2 Received (${issueRow.issue_code})`,
              message: `A nearby citizen confirmed your report "${issueRow.title}" (${approvalCount}/2 confirmations toward government review).`,
              type: 'verification',
              related_issue_id: masterIssueId,
              event_key: `cv_progress_${approvalCount}_${masterIssueId}`,
              metadata: { action_url: '/citizen/my-reports', approval_count: approvalCount },
            },
            { fallbackType: 'verification', dedupeByIssueAndTitle: true }
          );
        }

        await notifyRoleUsers(supabaseAdmin, ['government_admin', 'department_officer'], {
          title: `Community Confirmation ${approvalCount}/2 (${issueRow.issue_code})`,
          message: `${issueRow.title} (${issueRow.locality || 'Mangalore'}) received citizen confirmation ${approvalCount}/2.`,
          type: 'verification',
          relatedIssueId: masterIssueId,
          metadata: { action_url: `/gov/issues?issue=${masterIssueId}`, approval_count: approvalCount },
        });
      }
    }

    await logAudit({
      user: req.profile,
      action: `COMMUNITY_VERIFICATION_${parsed.decision}`,
      entityType: 'community_verification_vote',
      entityId: result?.vote_id || null,
      relatedIssueId: masterIssueId,
      newValue: {
        decision: parsed.decision,
        approval_count: result?.approval_count,
        rejection_count: result?.rejection_count,
        just_forwarded: Boolean(result?.just_forwarded),
      },
    });

    return sendSuccess(
      res,
      parsed.decision === 'APPROVE'
        ? 'Your confirmation has been recorded.'
        : 'Your rejection has been recorded.',
      { vote: result },
      201
    );
  } catch (err) {
    return next(err);
  }
});

// 5. Fetch verification counts/status for a master issue
router.get('/issues/:masterIssueId/status', authenticate, async (req, res, next) => {
  try {
    const { data: issue, error } = await supabaseAdmin
      .from('master_issues')
      .select(
        'id, issue_code, status, verification_status, community_approval_count, community_rejection_count, community_verification_started_at, community_verified_at, forwarded_to_government_at'
      )
      .eq('id', req.params.masterIssueId)
      .single();

    if (error || !issue) throw new AppError('Issue not found', 404);
    return sendSuccess(res, 'Verification status retrieved', { issue });
  } catch (err) {
    return next(err);
  }
});

export default router;
