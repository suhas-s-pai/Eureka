import { supabaseAdmin } from '../config/supabase.js';
import { AppError } from '../utils/apiResponse.js';
import { listFallbackVerificationRequests } from './verificationRequestStore.js';
import { ACTIVE_WORK_ORDER_STATUSES, ACTIVE_REPAIR_REQUEST_STATUSES } from './workflowGuards.js';

const ACTIVE_FVR_STATUSES = [
  'pending',
  'assigned',
  'accepted',
  'in_progress',
  'in_review',
  'findings_submitted',
  'report_submitted',
];

// Per-key in-process async mutex to serialize simultaneous assignment checks/writes
const assignmentLocks = new Map();

export async function withStaffAssignmentLock(keys, fn) {
  const uniqueKeys = Array.from(new Set((keys || []).filter(Boolean).map(String))).sort();
  if (uniqueKeys.length === 0) return fn();

  const acquireChain = async (idx) => {
    if (idx >= uniqueKeys.length) return fn();
    const key = uniqueKeys[idx];
    const prev = assignmentLocks.get(key) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate, () => gate);
    assignmentLocks.set(key, tail);

    await prev;
    try {
      return await acquireChain(idx + 1);
    } finally {
      release();
      if (assignmentLocks.get(key) === tail) {
        assignmentLocks.delete(key);
      }
    }
  };

  return acquireChain(0);
}

/**
 * Computes required worker count based on operational category, severity, and emergency flags.
 * Never fabricates capacity — purely states demand required for the field task.
 */
export function computeRequiredWorkerCount(issue, explicitRequiredWorkers = null) {
  if (explicitRequiredWorkers != null && Number.isFinite(Number(explicitRequiredWorkers))) {
    const reqCount = Math.max(1, Math.min(50, Math.round(Number(explicitRequiredWorkers))));
    return {
      required_workers: reqCount,
      basis: `Officer-specified verification crew size (${reqCount} workers)`,
    };
  }

  const slug = String(issue?.category?.slug || '').toLowerCase();
  const priority = String(issue?.priority_level || '').toLowerCase();
  const risk = Number(issue?.risk_score || 0);

  if (issue?.is_emergency || ['damaged-bridges', 'fallen-trees', 'electrical-hazards'].includes(slug)) {
    return {
      required_workers: 5,
      basis: 'Emergency or structural/electrical safety hazard requires 5 certified field personnel',
    };
  }

  if (
    ['roads-potholes', 'water-pipeline-leakage', 'waterlogging-flooding', 'drainage-blockages'].includes(slug) &&
    (priority === 'critical' || priority === 'high' || risk >= 70)
  ) {
    return {
      required_workers: 4,
      basis: 'High-severity civil/pipeline/drainage verification requires 4 workers (traffic safety + inspection)',
    };
  }

  if (['roads-potholes', 'drainage-blockages', 'water-pipeline-leakage', 'waterlogging-flooding'].includes(slug)) {
    return {
      required_workers: 3,
      basis: 'Standard carriageway/drainage field verification requires 3 workers',
    };
  }

  return {
    required_workers: 2,
    basis: 'Standard municipal asset verification requires 2 workers',
  };
}

function normalizeToken(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/\b(ward|zone|pvs|village|area|locality|circle|junction)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const GENERIC_CITY_TOKENS = new Set(['mangalore', 'mangaluru', 'mangalore city', 'mangaluru city']);

function extractIssueLocationTokens(issue) {
  const raw = [
    issue?.jurisdiction?.name,
    issue?.jurisdiction?.code,
    ...(Array.isArray(issue?.jurisdiction?.locality_names) ? issue.jurisdiction.locality_names : []),
    issue?.ward,
    issue?.locality,
  ];
  return Array.from(new Set(raw.map(normalizeToken).filter((t) => t.length >= 2)));
}

function doesJurisdictionCoverIssue({ candidateJurisdictionId, candidateJurisdictionIds, coverageTexts, issue }) {
  if (issue?.jurisdiction_id) {
    if (candidateJurisdictionId && candidateJurisdictionId === issue.jurisdiction_id) return true;
    if (Array.isArray(candidateJurisdictionIds) && candidateJurisdictionIds.includes(issue.jurisdiction_id)) {
      return true;
    }
  }

  const issueTokens = extractIssueLocationTokens(issue);
  const specificIssueTokens = issueTokens.filter((t) => !GENERIC_CITY_TOKENS.has(t));
  const candidateChunks = (coverageTexts || [])
    .flatMap((t) => String(t || '').split(/[,;|•]+/))
    .map(normalizeToken)
    .filter((t) => t.length >= 2);

  if (candidateChunks.some((c) => c === 'all mangalore' || c === 'citywide' || c === 'entire city')) {
    return true;
  }

  if (issueTokens.length === 0) {
    // Only if issue has no jurisdiction/ward/locality at all can generic coverage pass
    return candidateChunks.length > 0;
  }

  // If the issue only specifies city-level text (e.g. "Mangalore") with no ward or jurisdiction_id,
  // allow engineers/teams assigned to any city ward/zone rather than failing ward-vs-city text check.
  if (!issue?.jurisdiction_id && specificIssueTokens.length === 0) {
    return candidateChunks.length > 0;
  }

  const tokensToMatch = specificIssueTokens.length > 0 ? specificIssueTokens : issueTokens;
  for (const cand of candidateChunks) {
    for (const issTok of tokensToMatch) {
      if (cand === issTok || cand.includes(issTok) || issTok.includes(cand)) {
        return true;
      }
    }
  }
  return false;
}

function hasCategorySkillMatch(skillTextList, issue, targetDeptName = '') {
  const catName = normalizeToken(issue?.category?.name);
  const catSlug = normalizeToken(issue?.category?.slug);
  const deptTok = normalizeToken(targetDeptName || issue?.department?.name);
  const combined = skillTextList.map(normalizeToken).filter(Boolean).join(' ');
  if (!combined) return false;
  const keywords = [...catName.split(' '), ...catSlug.split(' '), ...deptTok.split(' ')].filter(
    (w) => w.length >= 4 && w !== 'problems' && w !== 'other'
  );
  return keywords.some((kw) => combined.includes(kw));
}

function isProfileBlockedOrInactive(profile) {
  if (!profile) return true;
  if (profile.account_status && profile.account_status !== 'active') return true;
  if (profile.blocked_at || profile.block_reason) return true;
  return false;
}

/**
 * Pure deterministic evaluator for Workflow A (Team Leader Verification Assignment).
 * Applies hard eligibility checks BEFORE ranking eligible leaders.
 */
export function evaluateTeamLeaderCandidates({
  issue,
  teams = [],
  teamMembers = [],
  profiles = [],
  workOrders = [],
  workOrderAssignments = [],
  repairRequests = [],
  verificationRequests = [],
  teamSkills = [],
  requiredWorkers = null,
}) {
  const reqInfo = computeRequiredWorkerCount(issue, requiredWorkers);
  const requiredCount = reqInfo.required_workers;
  const targetDeptId = issue?.department_id || issue?.category?.default_department_id || null;
  const issueLocationLabel = issue?.jurisdiction?.name || issue?.ward || issue?.locality || 'Unknown location';

  const profileMap = new Map(profiles.map((p) => [p.id, p]));

  // Map active WO ids
  const activeWoIds = new Set(
    workOrders.filter((w) => ACTIVE_WORK_ORDER_STATUSES.includes(w.status)).map((w) => w.id)
  );

  // Compute committed workers & active assignments across active tasks
  const activeWoCountByTeam = new Map();
  for (const a of workOrderAssignments) {
    if (!a.team_id || !activeWoIds.has(a.work_order_id)) continue;
    activeWoCountByTeam.set(a.team_id, (activeWoCountByTeam.get(a.team_id) || 0) + 1);
  }

  const activeRrCountByTeam = new Map();
  for (const rr of repairRequests) {
    if (!rr.team_id || !ACTIVE_REPAIR_REQUEST_STATUSES.includes(rr.status)) continue;
    activeRrCountByTeam.set(rr.team_id, (activeRrCountByTeam.get(rr.team_id) || 0) + 1);
  }

  const activeFvrCountByUser = new Map();
  const activeFvrCountByTeam = new Map();
  const committedWorkerIds = new Set();
  for (const fvr of verificationRequests) {
    if (!ACTIVE_FVR_STATUSES.includes(fvr.status)) continue;
    if (fvr.team_leader_id) {
      activeFvrCountByUser.set(fvr.team_leader_id, (activeFvrCountByUser.get(fvr.team_leader_id) || 0) + 1);
    }
    if (fvr.engineer_id) {
      activeFvrCountByUser.set(fvr.engineer_id, (activeFvrCountByUser.get(fvr.engineer_id) || 0) + 1);
    }
    if (fvr.team_id) {
      activeFvrCountByTeam.set(fvr.team_id, (activeFvrCountByTeam.get(fvr.team_id) || 0) + 1);
    }
    for (const wid of fvr.assigned_worker_ids || []) {
      committedWorkerIds.add(wid);
    }
  }

  const skillsByTeam = new Map();
  for (const sk of teamSkills) {
    if (!sk.team_id) continue;
    const arr = skillsByTeam.get(sk.team_id) || [];
    arr.push(sk);
    skillsByTeam.set(sk.team_id, arr);
  }

  const membersByTeam = new Map();
  for (const m of teamMembers) {
    if (!m.team_id) continue;
    const arr = membersByTeam.get(m.team_id) || [];
    arr.push(m);
    membersByTeam.set(m.team_id, arr);
  }

  const eligible = [];
  const ineligible = [];

  for (const team of teams) {
    const members = membersByTeam.get(team.id) || [];
    const leaderMember = members.find((m) => m.role_in_team === 'leader');
    const leaderId = team.leader_id || team.supervisor_id || leaderMember?.user_id || null;
    const leaderProfile = leaderId ? profileMap.get(leaderId) || team.leader || team.supervisor || null : null;

    const failureReasons = [];

    // 1. Approval & active status
    const teamApproved = !team.approval_status || team.approval_status === 'approved';
    const teamNotSuspended = !team.is_suspended && team.approval_status !== 'suspended';
    if (!teamApproved || !teamNotSuspended) {
      failureReasons.push(
        `Team "${team.name}" is ${team.is_suspended ? 'suspended' : team.approval_status || 'not approved'}`
      );
    }

    if (!leaderProfile) {
      failureReasons.push(`Team "${team.name}" has no assigned active Team Leader profile`);
    } else if (isProfileBlockedOrInactive(leaderProfile)) {
      failureReasons.push(
        `Team leader ${leaderProfile.full_name || ''} is ${leaderProfile.account_status || 'blocked/inactive'}`
      );
    }

    // 2. Department matching (hard check)
    const teamDeptId = team.department_id || leaderProfile?.department_id || null;
    if (targetDeptId) {
      if (!teamDeptId) {
        failureReasons.push('Department mismatch: team/leader has no assigned department');
      } else if (teamDeptId !== targetDeptId) {
        failureReasons.push(`Department mismatch: belongs to ${team.department?.name || 'another department'}`);
      }
    }

    // 3. Jurisdiction coverage (hard check)
    const coversLocation = doesJurisdictionCoverIssue({
      candidateJurisdictionId: team.jurisdiction_id || null,
      candidateJurisdictionIds: leaderProfile?.assigned_jurisdiction_ids || [],
      coverageTexts: [
        team.service_area,
        ...(Array.isArray(team.service_areas) ? team.service_areas : []),
        team.base_locality,
        team.jurisdiction?.name,
        leaderProfile?.assigned_jurisdiction,
        leaderProfile?.locality,
        leaderProfile?.ward,
      ],
      issue,
    });
    if (!coversLocation) {
      failureReasons.push(`Jurisdiction mismatch: does not cover ${issueLocationLabel}`);
    }

    // 4. Availability check (team + leader)
    if (team.status && team.status !== 'available') {
      failureReasons.push(`Team availability is "${team.status}" (must be available)`);
    }
    const leaderAvail = leaderProfile?.availability_status || 'available';
    if (leaderProfile && leaderAvail !== 'available') {
      failureReasons.push(`Team leader availability is "${leaderAvail}" (must be available)`);
    }

    // 5. Real eligible worker count validation (NEVER fabricate missing workforce!)
    const eligibleWorkerProfiles = [];
    let ineligibleWorkersCount = 0;
    for (const m of members) {
      const wp = profileMap.get(m.user_id) || m.user || null;
      const memberDept = m.department_id || wp?.department_id || team.department_id || null;
      const wAvail = wp?.availability_status || 'available';
      const isWorkerBlocked = isProfileBlockedOrInactive(wp);
      const memberStatusBad = m.status && ['committed', 'on_leave', 'blocked'].includes(m.status);
      const deptMismatch = targetDeptId && memberDept && memberDept !== targetDeptId;
      const alreadyCommitted = committedWorkerIds.has(m.user_id);

      if (!isWorkerBlocked && !memberStatusBad && wAvail === 'available' && !deptMismatch && !alreadyCommitted) {
        eligibleWorkerProfiles.push({
          id: wp.id,
          full_name: wp.full_name,
          role: wp.role,
          role_in_team: m.role_in_team || 'member',
        });
      } else {
        ineligibleWorkersCount += 1;
      }
    }
    const availableWorkers = eligibleWorkerProfiles.length;
    if (availableWorkers < requiredCount) {
      failureReasons.push(
        `Insufficient workers: requires ${requiredCount}, has ${availableWorkers} eligible available worker(s)`
      );
    }

    // 6. Capacity & workload validation (team + leader)
    const teamCapacity = Number(team.capacity_jobs ?? 3);
    const activeTeamJobs = Math.max(
      Number(team.active_jobs_count || 0),
      (activeWoCountByTeam.get(team.id) || 0) +
        (activeRrCountByTeam.get(team.id) || 0) +
        (activeFvrCountByTeam.get(team.id) || 0)
    );
    const remainingTeamCapacity = Math.max(0, teamCapacity - activeTeamJobs);

    const leaderMaxCapacity = Number(leaderProfile?.max_active_assignments ?? 5);
    const activeLeaderAssignments = leaderId ? activeFvrCountByUser.get(leaderId) || 0 : 0;
    const remainingLeaderCapacity = Math.max(0, leaderMaxCapacity - activeLeaderAssignments);

    if (remainingTeamCapacity <= 0) {
      failureReasons.push(`Team at capacity (${activeTeamJobs}/${teamCapacity} active jobs)`);
    }
    if (leaderProfile && remainingLeaderCapacity <= 0) {
      failureReasons.push(`Team leader at assignment capacity (${activeLeaderAssignments}/${leaderMaxCapacity})`);
    }

    const teamSkillRows = skillsByTeam.get(team.id) || [];
    const skillMatch = hasCategorySkillMatch(
      [
        team.expertise,
        team.category,
        ...teamSkillRows.map((s) => s.skill_name),
        ...(leaderProfile?.skills || []),
        leaderProfile?.expertise,
      ],
      issue
    );

    const candidateObj = {
      candidate_type: 'team_leader',
      team_id: team.id,
      team_name: team.name,
      team_type: team.team_type || (team.leader_id ? 'external' : 'government'),
      leader_id: leaderId,
      leader_name: leaderProfile?.full_name || 'Unassigned Leader',
      leader_role: leaderProfile?.role || 'contractor',
      department_id: teamDeptId,
      department_name: team.department?.name || 'Unassigned',
      jurisdiction: team.service_area || team.base_locality || leaderProfile?.assigned_jurisdiction || 'Unassigned',
      availability_status: leaderAvail,
      team_status: team.status || 'available',
      active_assignments: Math.max(activeTeamJobs, activeLeaderAssignments),
      max_capacity: Math.min(teamCapacity, leaderMaxCapacity),
      remaining_capacity: Math.min(remainingTeamCapacity, remainingLeaderCapacity),
      available_workers: availableWorkers,
      ineligible_workers: ineligibleWorkersCount,
      required_workers: requiredCount,
      eligible_workers: eligibleWorkerProfiles,
      capacity_status:
        remainingTeamCapacity <= 0 || remainingLeaderCapacity <= 0
          ? 'At Capacity'
          : availableWorkers < requiredCount
          ? 'Insufficient Workers'
          : `${Math.min(remainingTeamCapacity, remainingLeaderCapacity)} slot(s) free`,
      skills_matched: skillMatch,
      completed_jobs_count: Number(team.completed_jobs_count || 0),
      past_performance_score: Number(team.past_performance_score ?? 0),
      eligible: failureReasons.length === 0,
      failure_reasons: failureReasons,
      is_recommended: false,
      recommendation_score: 0,
      recommendation_reasons: [],
    };

    if (failureReasons.length > 0) {
      ineligible.push(candidateObj);
    } else {
      const workloadFactor = (1 - candidateObj.active_assignments / Math.max(1, candidateObj.max_capacity)) * 35;
      const capBonus = Math.min(15, candidateObj.remaining_capacity * 5);
      const surplusWorkers = Math.min(15, (availableWorkers - requiredCount) * 3);
      const skillBonus = skillMatch ? 20 : 0;
      const historyBonus = Math.min(15, candidateObj.completed_jobs_count * 0.5 + candidateObj.past_performance_score * 1.5);
      candidateObj.recommendation_score = Number(
        (workloadFactor + capBonus + surplusWorkers + skillBonus + historyBonus).toFixed(1)
      );

      const reasons = [
        `Department match (${candidateObj.department_name})`,
        `Covers ${issueLocationLabel}`,
        `${availableWorkers} eligible worker(s) available for ${requiredCount} required`,
        `Workload ${candidateObj.active_assignments}/${candidateObj.max_capacity}`,
      ];
      if (skillMatch) reasons.push(`Category skill match for ${issue?.category?.name || 'issue'}`);
      if (candidateObj.completed_jobs_count > 0) {
        reasons.push(`${candidateObj.completed_jobs_count} completed jobs`);
      }
      candidateObj.recommendation_reasons = reasons;
      eligible.push(candidateObj);
    }
  }

  eligible.sort((a, b) => b.recommendation_score - a.recommendation_score);
  if (eligible.length > 0) {
    const topScore = eligible[0].recommendation_score;
    eligible.forEach((cand, idx) => {
      cand.is_recommended = idx === 0 || (idx < 2 && topScore - cand.recommendation_score <= 6);
    });
  }

  return {
    required_workers: requiredCount,
    required_workers_basis: reqInfo.basis,
    recommended: eligible.filter((c) => c.is_recommended),
    eligible,
    ineligible,
    summary: {
      total_evaluated: teams.length,
      eligible_count: eligible.length,
      recommended_count: eligible.filter((c) => c.is_recommended).length,
      ineligible_count: ineligible.length,
      unavailability_breakdown: summarizeFailures(ineligible),
    },
  };
}

/**
 * Pure deterministic evaluator for Workflow B (Field Engineer Additional Information Assignment).
 */
export function evaluateFieldEngineerCandidates({
  issue,
  profiles = [],
  fieldEngineerApps = [],
  verificationRequests = [],
  inspections = [],
  departments = [],
}) {
  const targetDeptId = issue?.department_id || issue?.category?.default_department_id || null;
  const issueLocationLabel = issue?.jurisdiction?.name || issue?.ward || issue?.locality || 'Unknown location';

  const deptNameById = new Map(departments.map((d) => [d.id, d.name]));
  const appByUserId = new Map();
  for (const app of fieldEngineerApps) {
    const uid = app.user_id || app.applicant_user_id;
    if (uid && !appByUserId.has(uid)) appByUserId.set(uid, app);
  }

  const activeByEng = new Map();
  for (const fvr of verificationRequests) {
    if (!ACTIVE_FVR_STATUSES.includes(fvr.status) || !fvr.engineer_id) continue;
    activeByEng.set(fvr.engineer_id, (activeByEng.get(fvr.engineer_id) || 0) + 1);
  }

  const completedByEng = new Map();
  for (const ins of inspections) {
    if (ins.inspector_id && ins.government_review_status === 'approved') {
      completedByEng.set(ins.inspector_id, (completedByEng.get(ins.inspector_id) || 0) + 1);
    }
  }

  const engineerProfiles = profiles.filter((p) => ['engineer', 'field_inspector'].includes(p.role));
  const eligible = [];
  const ineligible = [];

  for (const prof of engineerProfiles) {
    const app = appByUserId.get(prof.id) || null;
    const failureReasons = [];

    if (isProfileBlockedOrInactive(prof)) {
      failureReasons.push(`Engineer account is ${prof.account_status || 'blocked/inactive'}`);
    }
    if (app && app.status && app.status !== 'APPROVED') {
      failureReasons.push(`Engineer application status is ${app.status} (must be APPROVED)`);
    }

    if (targetDeptId) {
      if (!prof.department_id) {
        failureReasons.push('Department mismatch: field engineer has no department assigned');
      } else if (prof.department_id !== targetDeptId) {
        failureReasons.push(
          `Department mismatch: assigned to ${deptNameById.get(prof.department_id) || 'another department'}`
        );
      }
    }

    const coversLocation = doesJurisdictionCoverIssue({
      candidateJurisdictionId: prof.jurisdiction_id || null,
      candidateJurisdictionIds: prof.assigned_jurisdiction_ids || [],
      coverageTexts: [prof.assigned_jurisdiction, prof.locality, prof.ward, app?.service_area],
      issue,
    });
    if (!coversLocation) {
      failureReasons.push(`Jurisdiction mismatch: not authorized for ${issueLocationLabel}`);
    }

    const avail = prof.availability_status || 'available';
    if (avail !== 'available') {
      failureReasons.push(`Availability is "${avail}" (must be available)`);
    }

    const maxCap = Number(prof.max_active_assignments ?? 4);
    const activeCount = activeByEng.get(prof.id) || 0;
    const remainingCapacity = Math.max(0, maxCap - activeCount);
    if (remainingCapacity <= 0) {
      failureReasons.push(`Engineer at assignment capacity (${activeCount}/${maxCap})`);
    }

    const skillMatch = hasCategorySkillMatch(
      [prof.expertise, ...(prof.skills || []), app?.specialization, app?.technical_skills, app?.qualification],
      issue,
      deptNameById.get(targetDeptId) || ''
    );
    const completedInspections = completedByEng.get(prof.id) || 0;

    const cand = {
      candidate_type: 'field_engineer',
      engineer_id: prof.id,
      full_name: prof.full_name,
      role: prof.role,
      department_id: prof.department_id || null,
      department_name: deptNameById.get(prof.department_id) || 'Unassigned',
      jurisdiction: prof.assigned_jurisdiction || app?.service_area || prof.locality || 'Unassigned',
      availability_status: avail,
      active_assignments: activeCount,
      max_capacity: maxCap,
      remaining_capacity: remainingCapacity,
      capacity_status: remainingCapacity <= 0 ? 'At Capacity' : `${remainingCapacity} slot(s) free`,
      expertise: prof.expertise || app?.specialization || 'Field Infrastructure Verification',
      skills_matched: skillMatch,
      completed_inspections: completedInspections,
      eligible: failureReasons.length === 0,
      failure_reasons: failureReasons,
      is_recommended: false,
      recommendation_score: 0,
      recommendation_reasons: [],
    };

    if (failureReasons.length > 0) {
      ineligible.push(cand);
    } else {
      const workloadScore = (1 - activeCount / Math.max(1, maxCap)) * 45;
      const capBonus = Math.min(20, remainingCapacity * 5);
      const skillBonus = skillMatch ? 20 : 0;
      const historyBonus = Math.min(15, completedInspections * 3);
      cand.recommendation_score = Number((workloadScore + capBonus + skillBonus + historyBonus).toFixed(1));

      const reasons = [
        `Department match (${cand.department_name})`,
        `Authorized for ${issueLocationLabel}`,
        `Available • Workload ${activeCount}/${maxCap}`,
      ];
      if (skillMatch) reasons.push(`Category competency: ${cand.expertise}`);
      if (completedInspections > 0) reasons.push(`${completedInspections} completed inspection(s)`);
      cand.recommendation_reasons = reasons;
      eligible.push(cand);
    }
  }

  eligible.sort((a, b) => b.recommendation_score - a.recommendation_score);
  if (eligible.length > 0) {
    const topScore = eligible[0].recommendation_score;
    eligible.forEach((c, idx) => {
      c.is_recommended = idx === 0 || (idx < 2 && topScore - c.recommendation_score <= 6);
    });
  }

  return {
    recommended: eligible.filter((c) => c.is_recommended),
    eligible,
    ineligible,
    summary: {
      total_evaluated: engineerProfiles.length,
      eligible_count: eligible.length,
      recommended_count: eligible.filter((c) => c.is_recommended).length,
      ineligible_count: ineligible.length,
      unavailability_breakdown: summarizeFailures(ineligible),
    },
  };
}

function summarizeFailures(ineligibleList) {
  const counts = {
    department_mismatch: 0,
    jurisdiction_mismatch: 0,
    insufficient_workers: 0,
    at_capacity: 0,
    unavailable_or_blocked: 0,
  };
  for (const item of ineligibleList) {
    const text = item.failure_reasons.join(' | ').toLowerCase();
    if (text.includes('department mismatch')) counts.department_mismatch += 1;
    if (text.includes('jurisdiction mismatch')) counts.jurisdiction_mismatch += 1;
    if (text.includes('insufficient workers')) counts.insufficient_workers += 1;
    if (text.includes('at capacity') || text.includes('at assignment capacity')) counts.at_capacity += 1;
    if (
      text.includes('availability') ||
      text.includes('blocked') ||
      text.includes('inactive') ||
      text.includes('suspended') ||
      text.includes('not approved')
    ) {
      counts.unavailable_or_blocked += 1;
    }
  }
  return counts;
}

/**
 * Loads live Supabase data safely (resilient to partial schemas) and runs recommendation engines
 * for both Workflow A (Team Leader Verification) and Workflow B (Field Engineer Additional Info).
 */
export async function loadRecommendationsForIssue(
  issueId,
  { requiredWorkers = null, departmentId = null, dbClient = supabaseAdmin } = {}
) {
  const db = dbClient || supabaseAdmin;
  if (!db) throw new AppError('Database not configured', 503);

  const { data: issue, error: issueErr } = await db
    .from('master_issues')
    .select(
      `*, category:issue_categories(id, name, slug, default_department_id), department:departments(id, name, code), jurisdiction:jurisdictions(id, name, code, authority_name, locality_names)`
    )
    .eq('id', issueId)
    .single();

  if (issueErr || !issue) throw new AppError('Master issue not found', 404);

  const safeSelect = async (table, selectStr = '*') => {
    const res = await db.from(table).select(selectStr);
    if (res.error) {
      if (['42P01', 'PGRST205', '42703', 'PGRST204', 'PGRST200'].includes(res.error.code)) {
        const retry = await db.from(table).select('*');
        if (!retry.error) return { data: retry.data || [], schemaMissing: false };
        return { data: [], schemaMissing: true };
      }
      return { data: [], schemaMissing: true };
    }
    return { data: res.data || [], schemaMissing: false };
  };

  const [teamsRes, membersRes, profilesRes, woRes, woAssignRes, rrRes, fvrRes, skillsRes, appRes, inspRes, deptRes] =
    await Promise.all([
      safeSelect('maintenance_teams', '*, department:departments(id, name, code), jurisdiction:jurisdictions(id, name)'),
      safeSelect('team_members'),
      safeSelect('profiles'),
      safeSelect('work_orders', 'id, status'),
      safeSelect('work_order_assignments', 'team_id, work_order_id'),
      safeSelect('repair_requests', 'team_id, status'),
      safeSelect('field_verification_requests'),
      safeSelect('team_skills'),
      safeSelect('field_engineer_applications'),
      safeSelect('inspections', 'id, inspector_id, government_review_status'),
      safeSelect('departments', 'id, name, code, is_active'),
    ]);

  let targetDept = issue.department || null;
  if (departmentId) {
    const foundDept = (deptRes.data || []).find((d) => d.id === departmentId && d.is_active !== false);
    if (!foundDept) {
      throw new AppError('Selected department was not found or is inactive', 404);
    }
    targetDept = foundDept;
  } else if (!targetDept && issue.category?.default_department_id) {
    targetDept = (deptRes.data || []).find((d) => d.id === issue.category.default_department_id) || null;
  }

  const effectiveIssue = departmentId
    ? { ...issue, department_id: targetDept.id, department: targetDept }
    : issue;

  const resolvedVerifications = fvrRes.schemaMissing
    ? await listFallbackVerificationRequests(db, { includeClosed: false })
    : fvrRes.data;

  const workflowA = evaluateTeamLeaderCandidates({
    issue: effectiveIssue,
    teams: teamsRes.data,
    teamMembers: membersRes.data,
    profiles: profilesRes.data,
    workOrders: woRes.data,
    workOrderAssignments: woAssignRes.data,
    repairRequests: rrRes.data,
    verificationRequests: resolvedVerifications,
    teamSkills: skillsRes.data,
    requiredWorkers,
  });

  const workflowB = evaluateFieldEngineerCandidates({
    issue: effectiveIssue,
    profiles: profilesRes.data,
    fieldEngineerApps: appRes.data,
    verificationRequests: resolvedVerifications,
    inspections: inspRes.data,
    departments: deptRes.data,
  });

  return {
    issue,
    target_department: targetDept,
    workflow_a_team_leaders: workflowA,
    workflow_b_field_engineers: workflowB,
    schema_warnings: {
      team_members_available: !membersRes.schemaMissing,
      verification_requests_available: !fvrRes.schemaMissing,
    },
  };
}
