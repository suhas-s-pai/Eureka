import { supabaseAdmin } from '../config/supabase.js';

/**
 * Computes consistent citizen submission and independent community confirmation counts
 * for one or more master issues from both `reports` and `community_verification_votes`.
 */
export async function loadIssueConfirmationMap(issueIds = [], dbClient = supabaseAdmin) {
  const result = new Map();
  const ids = [...new Set((issueIds || []).filter(Boolean))];
  if (ids.length === 0 || !dbClient) return result;

  const ensureEntry = (id) => {
    if (!result.has(id)) {
      result.set(id, {
        submissionCount: 0,
        reporters: new Set(),
        approveVoters: new Set(),
        rejectVoters: new Set(),
      });
    }
    return result.get(id);
  };

  try {
    const [reportsRes, votesRes] = await Promise.all([
      dbClient.from('reports').select('master_issue_id, reporter_id').in('master_issue_id', ids),
      dbClient
        .from('community_verification_votes')
        .select('master_issue_id, voter_user_id, decision')
        .in('master_issue_id', ids),
    ]);

    if (!reportsRes.error && Array.isArray(reportsRes.data)) {
      for (const row of reportsRes.data) {
        if (!row?.master_issue_id) continue;
        const entry = ensureEntry(row.master_issue_id);
        entry.submissionCount += 1;
        const repId = typeof row.reporter_id === 'string' ? row.reporter_id.trim() : row.reporter_id;
        if (repId) entry.reporters.add(repId);
      }
    }

    if (!votesRes.error && Array.isArray(votesRes.data)) {
      for (const v of votesRes.data) {
        if (!v?.master_issue_id || !v?.voter_user_id) continue;
        const entry = ensureEntry(v.master_issue_id);
        const voterId = typeof v.voter_user_id === 'string' ? v.voter_user_id.trim() : v.voter_user_id;
        if (!voterId) continue;
        // Never count the original reporter as an independent confirming citizen
        if (entry.reporters.has(voterId)) continue;
        if (v.decision === 'APPROVE') {
          entry.approveVoters.add(voterId);
        } else if (v.decision === 'REJECT') {
          entry.rejectVoters.add(voterId);
        }
      }
    }
  } catch {
    // Graceful fallback: return whatever partial data was collected
  }

  return result;
}

export function buildIssueConfirmationStats(issue, confirmationMap) {
  const entry = confirmationMap?.get(issue.id);
  const distinctReportersCount = entry ? entry.reporters.size : 0;
  const voteApprovals = entry ? entry.approveVoters.size : 0;
  const communityApprovalCount = Math.max(Number(issue.community_approval_count || 0), voteApprovals);
  const communityRejectionCount = Math.max(
    Number(issue.community_rejection_count || 0),
    entry ? entry.rejectVoters.size : 0
  );
  const reportCount = Number(issue.report_count ?? (entry ? entry.submissionCount : 0));

  const eligibleForGovReview =
    issue.status === 'community_verification'
      ? communityApprovalCount >= 2 || distinctReportersCount >= 2
      : issue.status !== 'rejected_with_reason';

  return {
    report_count: reportCount,
    community_approval_count: communityApprovalCount,
    community_rejection_count: communityRejectionCount,
    distinct_citizen_confirmations: distinctReportersCount,
    eligible_for_government_review: eligibleForGovReview,
  };
}
