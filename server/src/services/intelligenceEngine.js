import { supabaseAdmin } from '../config/supabase.js';

const DEFAULT_WEIGHTS = {
  severity: 0.25,
  safety: 0.25,
  exposure: 0.15,
  impact: 0.15,
  duration: 0.10,
  context: 0.10,
};

const EMERGENCY_CATEGORIES = new Set([
  'electrical-hazards',
  'damaged-bridges',
  'fallen-trees',
]);

/**
 * Category-specific heuristic evaluation + transparent weighted Risk Score (0-100)
 * + separate Evidence Confidence (0-100) + Emergency Escalation.
 */
export async function assessMasterIssueRisk(masterIssueId) {
  if (!supabaseAdmin) return null;

  const { data: issue, error } = await supabaseAdmin
    .from('master_issues')
    .select(`
      *,
      category:issue_categories(id, slug, name, emergency_capable),
      reports:reports(id, severity_observation, reporter_role, is_accident_prone, traffic_exposure_note, created_at),
      validations:community_validations(id, vote_type),
      inspections:inspections(id, verification_result, inspection_type, physical_observations),
      evidence:evidence_analysis(id, outcome, category_consistency_score, image_quality_score)
    `)
    .eq('id', masterIssueId)
    .single();

  if (error || !issue) return null;

  // Load active scoring configuration if present
  const { data: activeConfig } = await supabaseAdmin
    .from('scoring_configurations')
    .select('id, version, scoring_criteria(criterion_key, weight)')
    .eq('is_active', true)
    .order('effective_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  const weights = { ...DEFAULT_WEIGHTS };
  if (activeConfig?.scoring_criteria?.length) {
    for (const c of activeConfig.scoring_criteria) {
      if (weights[c.criterion_key] !== undefined) {
        weights[c.criterion_key] = Number(c.weight);
      }
    }
  }

  const slug = issue.category?.slug || 'other-infrastructure';
  const reports = issue.reports || [];
  const validations = issue.validations || [];
  const inspections = issue.inspections || [];
  const evidenceList = issue.evidence || [];

  // 1. Severity score (0-100)
  const severityMap = { critical: 95, high: 78, moderate: 55, low: 30 };
  const maxSeverity = reports.reduce((max, r) => {
    const val = severityMap[r.severity_observation] || 50;
    return Math.max(max, val);
  }, 50);

  // 2. Safety exposure (0-100) — category-specific & traffic police input
  const hasTrafficPolice = reports.some((r) => r.reporter_role === 'traffic_police');
  const hasAccidentProne = reports.some((r) => r.is_accident_prone);
  let safetyScore = maxSeverity * 0.7;
  if (EMERGENCY_CATEGORIES.has(slug)) safetyScore += 25;
  if (hasTrafficPolice) safetyScore += 18;
  if (hasAccidentProne) safetyScore += 15;
  safetyScore = Math.min(100, Math.round(safetyScore));

  // 3. Public & traffic exposure (0-100)
  const reportCountBoost = Math.min(35, (issue.report_count || 1) * 7);
  const confirmCount = validations.filter((v) => v.vote_type === 'confirm').length;
  const flagCount = validations.filter((v) => v.vote_type === 'flag').length;
  let exposureScore = Math.min(100, 40 + reportCountBoost + Math.min(20, confirmCount * 5));

  // 4. Infrastructure impact (0-100) — category-specific
  let impactScore = 55;
  if (['water-pipeline-leakage', 'waterlogging-flooding', 'drainage-blockages'].includes(slug)) {
    impactScore = 78;
  } else if (['damaged-bridges', 'electrical-hazards'].includes(slug)) {
    impactScore = 90;
  } else if (['roads-potholes', 'streetlight-failures'].includes(slug)) {
    impactScore = 70;
  }

  // 5. Unresolved duration (0-100)
  const ageDays = Math.max(
    0,
    (Date.now() - new Date(issue.first_reported_at).getTime()) / (1000 * 60 * 60 * 24)
  );
  const durationScore = Math.min(100, Math.round(20 + ageDays * 6));

  // 6. Location context sensitivity (0-100)
  const descText = `${issue.title} ${issue.address || ''} ${issue.description || ''}`.toLowerCase();
  let contextScore = 55;
  if (/school|hospital|college|wenlock|junction|circle|bus|market|nh-66|highway/.test(descText)) {
    contextScore = 90;
  }

  // Weighted Risk Score
  const breakdown = {
    severity: Math.round(maxSeverity),
    safety: Math.round(safetyScore),
    exposure: Math.round(exposureScore),
    impact: Math.round(impactScore),
    duration: Math.round(durationScore),
    context: Math.round(contextScore),
  };

  const riskScore = Number(
    Math.min(
      100,
      breakdown.severity * weights.severity +
        breakdown.safety * weights.safety +
        breakdown.exposure * weights.exposure +
        breakdown.impact * weights.impact +
        breakdown.duration * weights.duration +
        breakdown.context * weights.context
    ).toFixed(2)
  );

  // Separate Evidence Confidence (0-100)
  const hasFieldVerified = inspections.some((i) => i.verification_result === 'verified');
  const avgAiConsistency = evidenceList.length
    ? evidenceList.reduce((acc, e) => acc + Number(e.category_consistency_score || 50), 0) /
      evidenceList.length
    : 45;

  let evidenceConfidence = 35;
  evidenceConfidence += Math.min(25, (issue.report_count || 1) * 5);
  evidenceConfidence += Math.min(15, confirmCount * 5);
  evidenceConfidence -= Math.min(20, flagCount * 8);
  evidenceConfidence += (avgAiConsistency - 50) * 0.3;
  if (hasTrafficPolice) evidenceConfidence += 15;
  if (hasFieldVerified) evidenceConfidence += 25;
  evidenceConfidence = Number(Math.max(10, Math.min(100, evidenceConfidence)).toFixed(2));

  // Emergency Escalation Check
  const isEmergency =
    Boolean(issue.is_emergency) ||
    (issue.category?.emergency_capable &&
      (EMERGENCY_CATEGORIES.has(slug) || maxSeverity >= 90) &&
      (maxSeverity >= 85 || hasTrafficPolice));

  // Priority Level & Recommended Action
  let priorityLevel = 'medium';
  let recommendedAction = 'scheduled_maintenance';

  if (isEmergency) {
    priorityLevel = 'emergency';
    recommendedAction = 'immediate_safety_escalation';
  } else if (riskScore >= 85) {
    priorityLevel = 'critical';
    recommendedAction = evidenceConfidence < 55 ? 'urgent_verification' : 'priority_repair';
  } else if (riskScore >= 70) {
    priorityLevel = 'high';
    recommendedAction = evidenceConfidence < 55 ? 'urgent_verification' : 'priority_repair';
  } else if (riskScore >= 45) {
    priorityLevel = 'medium';
    recommendedAction = evidenceConfidence < 40 ? 'request_additional_evidence' : 'scheduled_maintenance';
  } else {
    priorityLevel = 'low';
    recommendedAction = 'routine_monitoring';
  }

  // Human-readable Explanation
  const reasons = [];
  if (isEmergency) reasons.push(`EMERGENCY ESCALATION: ${issue.category?.name} safety-critical hazard`);
  if (breakdown.severity >= 75) reasons.push(`High visible/reported damage severity (${breakdown.severity}/100)`);
  if (hasTrafficPolice) reasons.push('Corroborated by Traffic Police hazard observation');
  if (hasAccidentProne) reasons.push('Flagged as accident-prone location');
  if ((issue.report_count || 1) > 1) reasons.push(`${issue.report_count} consolidated supporting reports`);
  if (breakdown.context >= 85) reasons.push('Located near sensitive/high-footfall corridor (school, hospital, or arterial junction)');
  if (ageDays >= 3) reasons.push(`Unresolved for ${Math.floor(ageDays)} day(s)`);
  if (evidenceConfidence < 55 && riskScore >= 70) {
    reasons.push(`High potential risk with lower evidence confidence (${evidenceConfidence}%) — triggers urgent verification`);
  }

  // Persist updated scores on master_issues and insert risk_assessments snapshot
  await supabaseAdmin
    .from('master_issues')
    .update({
      risk_score: riskScore,
      evidence_confidence: evidenceConfidence,
      priority_level: priorityLevel,
      recommended_action: recommendedAction,
      is_emergency: isEmergency,
    })
    .eq('id', masterIssueId);

  await supabaseAdmin.from('risk_assessments').insert({
    master_issue_id: masterIssueId,
    config_id: activeConfig?.id || null,
    scoring_version: activeConfig?.version || 'DEMO-WEIGHTS-v1.0',
    risk_score: riskScore,
    evidence_confidence: evidenceConfidence,
    priority_level: priorityLevel,
    recommended_action: recommendedAction,
    is_emergency: isEmergency,
    calculation_breakdown: breakdown,
    explanation_reasons: reasons,
  });

  return {
    risk_score: riskScore,
    evidence_confidence: evidenceConfidence,
    priority_level: priorityLevel,
    recommended_action: recommendedAction,
    is_emergency: isEmergency,
    calculation_breakdown: breakdown,
    explanation_reasons: reasons,
  };
}

/**
 * Rule-based Resource & Budget-Aware Repair Scheduling Recommender.
 * Keeps issue priority separate from repair scheduling.
 * Never suppresses emergency issues due to budget or route efficiency.
 */
export function generateRepairSchedulePlan({ issues = [], teams = [], budgets = [] }) {
  const budgetByDept = new Map(budgets.map((b) => [b.department_id, b]));
  const availableTeams = teams.filter((t) => t.status === 'available' || t.active_jobs_count < t.capacity_jobs);

  const emergencyQueue = [];
  const priorityQueue = [];
  const budgetEscalationNeeded = [];
  const localityClusters = new Map();

  for (const issue of issues) {
    if (['resolved', 'rejected_with_reason'].includes(issue.status)) continue;

    const deptBudget = budgetByDept.get(issue.department_id);
    const estCost = issue.priority_level === 'emergency' ? 65000 : issue.risk_score >= 80 ? 45000 : 25000;
    const hasBudget = !deptBudget || Number(deptBudget.remaining_amount) >= estCost;

    const item = {
      id: issue.id,
      issue_code: issue.issue_code,
      title: issue.title,
      locality: issue.locality || 'Mangalore',
      department_id: issue.department_id,
      risk_score: issue.risk_score,
      priority_level: issue.priority_level,
      is_emergency: issue.is_emergency,
      estimated_cost: estCost,
      estimated_duration_hours: issue.is_emergency ? 6 : 16,
      budget_sufficient: hasBudget,
    };

    if (issue.is_emergency || issue.priority_level === 'emergency') {
      // Never suppress emergency issues for budget or route efficiency
      emergencyQueue.push({
        ...item,
        scheduling_note: 'IMMEDIATE ESCALATION — Bypass route/budget constraints',
      });
    } else {
      priorityQueue.push(item);
      if (!hasBudget) {
        budgetEscalationNeeded.push(item);
      }
    }

    const locKey = issue.locality || 'Other';
    if (!localityClusters.has(locKey)) localityClusters.set(locKey, []);
    localityClusters.get(locKey).push(item);
  }

  const combinedClusters = [];
  for (const [locality, clusterIssues] of localityClusters.entries()) {
    if (clusterIssues.length >= 2) {
      combinedClusters.push({
        locality,
        issue_count: clusterIssues.length,
        issue_codes: clusterIssues.map((i) => i.issue_code),
        note: `Combine ${clusterIssues.length} nearby repairs in ${locality} to optimize crew mobilization`,
      });
    }
  }

  return {
    algorithm: 'rule-based-resource-scheduler-v1',
    disclaimer: 'Transparent rule-based scheduling recommendation; not claimed as globally optimal.',
    available_teams_count: availableTeams.length,
    emergency_escalations: emergencyQueue,
    recommended_priority_repairs: priorityQueue.slice(0, 15),
    nearby_combinable_clusters: combinedClusters,
    budget_escalation_needed: budgetEscalationNeeded,
  };
}
