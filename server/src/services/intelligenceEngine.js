import { supabaseAdmin } from '../config/supabase.js';
import { createAndDispatchNotification } from './notificationService.js';

const DEFAULT_WEIGHTS = {
  severity: 0.25,
  safety: 0.25,
  exposure: 0.15,
  impact: 0.15,
  duration: 0.10,
  context: 0.10,
};

const CATEGORY_PROFILES = {
  'roads-potholes': {
    label: 'Potholes & Road Damage',
    baseImpact: 72,
    weights: { severity: 0.26, safety: 0.28, exposure: 0.16, impact: 0.14, duration: 0.06, context: 0.10 },
  },
  'damaged-footpaths': {
    label: 'Road Cracks & Damaged Footpaths',
    baseImpact: 62,
    weights: { severity: 0.24, safety: 0.24, exposure: 0.18, impact: 0.14, duration: 0.10, context: 0.10 },
  },
  'streetlight-failures': {
    label: 'Streetlight & Night Safety Failures',
    baseImpact: 68,
    weights: { severity: 0.20, safety: 0.30, exposure: 0.18, impact: 0.12, duration: 0.10, context: 0.10 },
  },
  'water-pipeline-leakage': {
    label: 'Water Leakage & Pipeline Damage',
    baseImpact: 80,
    weights: { severity: 0.25, safety: 0.20, exposure: 0.15, impact: 0.24, duration: 0.08, context: 0.08 },
  },
  'water-supply-disruptions': {
    label: 'Drinking Water Supply Disruption',
    baseImpact: 76,
    weights: { severity: 0.22, safety: 0.16, exposure: 0.20, impact: 0.26, duration: 0.10, context: 0.06 },
  },
  'drainage-blockages': {
    label: 'Drainage Blockage & Sanitation Risk',
    baseImpact: 78,
    weights: { severity: 0.24, safety: 0.22, exposure: 0.16, impact: 0.22, duration: 0.08, context: 0.08 },
  },
  'waterlogging-flooding': {
    label: 'Urban Flooding & Waterlogging',
    baseImpact: 84,
    weights: { severity: 0.26, safety: 0.28, exposure: 0.16, impact: 0.18, duration: 0.04, context: 0.08 },
  },
  'garbage-overflow': {
    label: 'Overflowing Garbage & Sanitation',
    baseImpact: 65,
    weights: { severity: 0.22, safety: 0.18, exposure: 0.18, impact: 0.20, duration: 0.14, context: 0.08 },
  },
  'electrical-hazards': {
    label: 'Electrical & Live Line Hazards',
    baseImpact: 92,
    weights: { severity: 0.24, safety: 0.36, exposure: 0.12, impact: 0.16, duration: 0.04, context: 0.08 },
  },
  'traffic-signal-failures': {
    label: 'Traffic Signal Failures',
    baseImpact: 86,
    weights: { severity: 0.24, safety: 0.34, exposure: 0.16, impact: 0.14, duration: 0.04, context: 0.08 },
  },
  'damaged-bridges': {
    label: 'Bridge & Structural Damage',
    baseImpact: 94,
    weights: { severity: 0.26, safety: 0.34, exposure: 0.12, impact: 0.18, duration: 0.04, context: 0.06 },
  },
  'fallen-trees': {
    label: 'Fallen Trees & Road Obstruction',
    baseImpact: 85,
    weights: { severity: 0.24, safety: 0.32, exposure: 0.16, impact: 0.16, duration: 0.04, context: 0.08 },
  },
};

const EMERGENCY_CATEGORIES = new Set([
  'electrical-hazards',
  'damaged-bridges',
  'fallen-trees',
  'traffic-signal-failures',
]);

function inferEffectiveSlug(slug, titleAndDesc) {
  if (/traffic\s*signal|signal\s*(out|failure|not\s*working)/i.test(titleAndDesc)) {
    return 'traffic-signal-failures';
  }
  return slug || 'other-infrastructure';
}

/**
 * Pure, explainable category-specific evaluation engine.
 * Separates Infrastructure Risk (0-100) from Evidence Confidence (0-100)
 * and marks missing domain measurements explicitly as 'unknown'.
 */
export function evaluateIssueIntelligence(issue, weightOverrides = null) {
  const rawSlug = issue?.category?.slug || 'other-infrastructure';
  const combinedText = `${issue?.title || ''} ${issue?.address || ''} ${issue?.description || ''} ${
    (issue?.reports || []).map((r) => `${r.description || ''} ${r.traffic_exposure_note || ''}`).join(' ')
  }`;
  const lowerText = combinedText.toLowerCase();
  const slug = inferEffectiveSlug(rawSlug, lowerText);
  const profile = CATEGORY_PROFILES[slug] || {
    label: issue?.category?.name || 'Civic Infrastructure',
    baseImpact: 58,
    weights: DEFAULT_WEIGHTS,
  };

  const weights = weightOverrides ? { ...profile.weights, ...weightOverrides } : { ...profile.weights };
  const reports = issue?.reports || [];
  const validations = issue?.validations || [];
  const inspections = issue?.inspections || [];
  const evidenceList = issue?.evidence || [];
  const mediaList = issue?.media || [];

  const distinctCitizenIds = new Set(
    reports.map((r) => r.reporter_id).filter((id) => (typeof id === 'string' ? id.trim().length > 0 : Boolean(id)))
  );
  const distinctConfirmations = distinctCitizenIds.size;

  const unknownFactors = [];

  // 1. Severity score (0-100) from reported severity + category keywords
  const severityMap = { critical: 94, high: 78, moderate: 55, low: 30 };
  const maxSeverity = reports.reduce((max, r) => {
    const val = severityMap[r.severity_observation] || 50;
    return Math.max(max, val);
  }, reports.length ? 50 : 52);

  // Category-specific hazard modifiers & unknown measurement detection
  let categoryHazardBonus = 0;
  const domainObservations = [];

  if (slug === 'roads-potholes' || slug === 'damaged-footpaths') {
    const hasMeasurements = inspections.some(
      (i) => i.damage_measurements && Object.keys(i.damage_measurements).length > 0
    );
    if (!hasMeasurements) {
      unknownFactors.push({
        factor: 'pothole_dimensions',
        status: 'unknown',
        note: 'Exact size and depth unknown (no field inspection measurements yet)',
      });
    } else {
      categoryHazardBonus += 8;
      domainObservations.push('Field damage measurements recorded');
    }
    const hasTrafficNote =
      reports.some((r) => Boolean(r.traffic_exposure_note)) ||
      /highway|nh-|arterial|junction|main road|bus|circle|signal/.test(lowerText);
    if (!hasTrafficNote) {
      unknownFactors.push({
        factor: 'traffic_volume',
        status: 'unknown',
        note: 'Road traffic class/volume unknown',
      });
    } else {
      categoryHazardBonus += 8;
      domainObservations.push('Located along high-traffic or arterial road');
    }
  } else if (slug === 'streetlight-failures') {
    if (!/\b\d+\s*(lights?|poles?|lamps?)|multiple|stretch|entire/i.test(lowerText)) {
      unknownFactors.push({
        factor: 'affected_light_count',
        status: 'unknown',
        note: 'Exact count of failed streetlights unknown',
      });
    } else {
      categoryHazardBonus += 8;
      domainObservations.push('Multiple streetlights or road stretch affected');
    }
    if (/dark|pedestrian|crime|highway|junction|crossing/.test(lowerText)) {
      categoryHazardBonus += 8;
      domainObservations.push('Night-time pedestrian and traffic safety concern');
    }
  } else if (slug === 'water-pipeline-leakage' || slug === 'water-supply-disruptions') {
    if (/burst|flood|gushing|no water|drinking water|contamination/.test(lowerText)) {
      categoryHazardBonus += 12;
      domainObservations.push('Active pipeline burst or drinking-water supply impact');
    }
    if (!inspections.length) {
      unknownFactors.push({
        factor: 'flow_loss_pressure',
        status: 'unknown',
        note: 'Pipe diameter and water-loss rate unknown pending inspection',
      });
    }
  } else if (slug === 'drainage-blockages' || slug === 'waterlogging-flooding') {
    if (/overflow|flood|submerged|stagnant|sewage|residential|house|mosquit/.test(lowerText)) {
      categoryHazardBonus += 12;
      domainObservations.push('Flooding or sewage sanitation impact near habitation');
    }
    unknownFactors.push({
      factor: 'live_rainfall_telemetry',
      status: 'unknown',
      note: 'Real-time rainfall intensity telemetry unavailable',
    });
  } else if (slug === 'garbage-overflow') {
    if (/rotting|smell|school|hospital|residential|market|stray/.test(lowerText)) {
      categoryHazardBonus += 10;
      domainObservations.push('Sanitation and public-health hazard near active zone');
    }
  }

  // 2. Safety exposure (0-100)
  const hasAccidentProne = reports.some((r) => r.is_accident_prone);
  let safetyScore = maxSeverity * 0.7 + categoryHazardBonus;
  if (EMERGENCY_CATEGORIES.has(slug)) safetyScore += 24;
  if (hasAccidentProne) safetyScore += 18;
  if (/blocking|collapse|live wire|sparking|flooding/.test(lowerText)) safetyScore += 12;
  safetyScore = Math.min(100, Math.round(safetyScore));

  // 3. Public & independent confirmation exposure (0-100)
  const confirmCount = validations.filter((v) => v.vote_type === 'confirm').length;
  const flagCount = validations.filter((v) => v.vote_type === 'flag').length;
  const independentCount = Math.max(distinctConfirmations, 0);
  const volumeBoost = Math.min(35, independentCount * 12 + Math.max(0, (issue?.report_count || 1) - independentCount) * 2);
  const exposureScore = Math.min(100, 32 + volumeBoost + Math.min(20, confirmCount * 5));

  // 4. Category infrastructure impact (0-100)
  const impactScore = Math.min(100, profile.baseImpact + Math.min(12, categoryHazardBonus));

  // 5. Unresolved duration (0-100)
  const ageDays = Math.max(
    0,
    (Date.now() - new Date(issue?.first_reported_at || issue?.created_at || Date.now()).getTime()) /
      (1000 * 60 * 60 * 24)
  );
  const durationScore = Math.min(100, Math.round(20 + ageDays * 6));

  // 6. Location context sensitivity (0-100)
  let contextScore = 50;
  const isSensitiveCorridor = /school|hospital|college|wenlock|junction|circle|bus|market|nh-66|highway|rail|ambulance/.test(
    lowerText
  );
  if (isSensitiveCorridor) {
    contextScore = 92;
  }

  const breakdown = {
    category_profile: profile.label,
    severity: Math.round(maxSeverity),
    safety: Math.round(safetyScore),
    exposure: Math.round(exposureScore),
    impact: Math.round(impactScore),
    duration: Math.round(durationScore),
    context: Math.round(contextScore),
    distinct_citizen_confirmations: distinctConfirmations,
    total_reports: issue?.report_count || reports.length || 1,
    unknown_factors: unknownFactors,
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

  // Separate Evidence Confidence Score (0-100)
  const hasFieldVerified = inspections.some(
    (i) => i.verification_result === 'verified' || i.inspection_outcome === 'issue_confirmed'
  );
  const hasFieldRejected = inspections.some(
    (i) => i.verification_result === 'rejected' || i.inspection_outcome === 'issue_not_found'
  );
  const avgAiConsistency = evidenceList.length
    ? evidenceList.reduce((acc, e) => acc + Number(e.category_consistency_score || 50), 0) / evidenceList.length
    : null;
  const avgImageQuality = evidenceList.length
    ? evidenceList.reduce((acc, e) => acc + Number(e.image_quality_score || 50), 0) / evidenceList.length
    : null;

  let evidenceConfidence = 28;
  // Distinct citizen confirmations boost confidence; repeat same-user reports do not
  evidenceConfidence += Math.min(28, distinctConfirmations * 12);
  evidenceConfidence += Math.min(14, mediaList.length * 7);
  evidenceConfidence += Math.min(12, confirmCount * 4);
  evidenceConfidence -= Math.min(20, flagCount * 8);

  if (avgAiConsistency != null) {
    evidenceConfidence += (avgAiConsistency - 50) * 0.25;
  }
  if (avgImageQuality != null && avgImageQuality >= 65) {
    evidenceConfidence += 5;
  }

  const gpsAccuracyValues = [
    issue?.gps_accuracy_meters,
    ...reports.map((r) => r.gps_accuracy_meters),
  ].filter((v) => v != null && Number.isFinite(Number(v)));
  const validCoords =
    issue?.latitude != null &&
    issue?.longitude != null &&
    Number(issue.latitude) >= -90 &&
    Number(issue.latitude) <= 90;

  if (validCoords) {
    evidenceConfidence += 5;
  }
  if (gpsAccuracyValues.length > 0) {
    const bestGps = Math.min(...gpsAccuracyValues.map(Number));
    if (bestGps <= 30) evidenceConfidence += 6;
    else if (bestGps > 150) evidenceConfidence -= 6;
  } else {
    unknownFactors.push({
      factor: 'gps_accuracy_meters',
      status: 'unknown',
      note: 'GPS precision radius unavailable',
    });
  }

  if (reports.some((r) => r.evidence_capture_method === 'live_camera')) {
    evidenceConfidence += 5;
  }
  if (hasFieldVerified) evidenceConfidence += 25;
  if (hasFieldRejected) evidenceConfidence -= 25;

  evidenceConfidence = Number(Math.max(10, Math.min(100, evidenceConfidence)).toFixed(2));
  breakdown.evidence_confidence_factors = {
    distinct_citizen_confirmations: distinctConfirmations,
    supporting_media_count: mediaList.length,
    gps_accuracy_best_meters: gpsAccuracyValues.length > 0 ? Math.min(...gpsAccuracyValues.map(Number)) : 'unknown',
    field_verified: hasFieldVerified,
  };

  // Emergency Escalation Detection (distinguished from high risk + low confidence)
  const emergencyTriggers = [];
  if (issue?.is_emergency) {
    emergencyTriggers.push(issue.emergency_reason || 'Previously flagged or manually escalated as emergency');
  }
  if (EMERGENCY_CATEGORIES.has(slug) && (maxSeverity >= 78 || hasAccidentProne || /live wire|sparking|collapse|signal/.test(lowerText))) {
    emergencyTriggers.push(`Safety-critical ${profile.label} hazard detected`);
  }
  if (isSensitiveCorridor && maxSeverity >= 78 && (hasAccidentProne || /flood|blocking|electrical|signal/.test(lowerText))) {
    emergencyTriggers.push('High-severity hazard near sensitive school/hospital/arterial junction');
  }
  if (slug === 'waterlogging-flooding' && maxSeverity >= 90) {
    emergencyTriggers.push('Severe residential or road flooding emergency');
  }
  if (inspections.some((i) => i.verification_result === 'emergency_escalated')) {
    emergencyTriggers.push('Field Engineer escalated on-site hazard as emergency');
  }

  const verifiedOrSupported = hasFieldVerified || distinctConfirmations >= 2 || mediaList.length > 0;
  const detectedEmergency = emergencyTriggers.length > 0 && (verifiedOrSupported || Boolean(issue?.is_emergency));
  const isEmergency = Boolean(issue?.is_emergency) || detectedEmergency;

  // Priority Level & Recommended Action (never treat low-confidence unverified reports as automatic emergency repairs)
  let priorityLevel = 'medium';
  let recommendedAction = 'scheduled_maintenance';

  if (isEmergency) {
    priorityLevel = 'emergency';
    recommendedAction = evidenceConfidence < 50 && !hasFieldVerified ? 'urgent_verification' : 'immediate_safety_escalation';
  } else if (riskScore >= 82) {
    priorityLevel = 'critical';
    recommendedAction = evidenceConfidence < 55 && !hasFieldVerified ? 'urgent_verification' : 'priority_repair';
  } else if (riskScore >= 65) {
    priorityLevel = 'high';
    recommendedAction = evidenceConfidence < 55 && !hasFieldVerified ? 'urgent_verification' : 'priority_repair';
  } else if (riskScore >= 42) {
    priorityLevel = 'medium';
    recommendedAction = evidenceConfidence < 40 ? 'request_additional_evidence' : 'scheduled_maintenance';
  } else {
    priorityLevel = 'low';
    recommendedAction = 'routine_monitoring';
  }

  // Human-readable Explanation
  const reasons = [];
  const headlineLabel = `${priorityLevel.charAt(0).toUpperCase() + priorityLevel.slice(1)} Priority`;
  const summaryParts = [profile.label];
  if (isSensitiveCorridor) summaryParts.push('near a sensitive corridor or major road');
  if (distinctConfirmations >= 2) summaryParts.push(`confirmed by ${distinctConfirmations} independent citizens`);
  if (mediaList.length > 0) summaryParts.push('with supporting photographic evidence');
  if (hasAccidentProne) summaryParts.push('and potential accident risk');
  reasons.push(`${headlineLabel} — ${summaryParts.join(', ')}.`);

  for (const obs of domainObservations) {
    reasons.push(obs);
  }
  for (const trig of emergencyTriggers) {
    reasons.push(`Emergency trigger: ${trig}`);
  }
  if (ageDays >= 3) {
    reasons.push(`Unresolved for ${Math.floor(ageDays)} day(s)`);
  }
  if (evidenceConfidence < 55 && riskScore >= 65 && !hasFieldVerified) {
    reasons.push(
      `High infrastructure risk (${riskScore}/100) with moderate/low evidence confidence (${evidenceConfidence}%) — requires field or official verification before dispatch`
    );
  }
  if (unknownFactors.length > 0) {
    reasons.push(`Unavailable data marked unknown: ${unknownFactors.map((u) => u.factor.replace(/_/g, ' ')).join(', ')}`);
  }

  return {
    risk_score: riskScore,
    evidence_confidence: evidenceConfidence,
    priority_level: priorityLevel,
    recommended_action: recommendedAction,
    is_emergency: isEmergency,
    emergency_reason: emergencyTriggers[0] || issue?.emergency_reason || null,
    emergency_triggers: emergencyTriggers,
    calculation_breakdown: breakdown,
    explanation_reasons: reasons,
    unknown_factors: unknownFactors,
  };
}

/**
 * Category-specific heuristic evaluation + transparent weighted Risk Score (0-100)
 * + separate Evidence Confidence (0-100) + Emergency Escalation persistence.
 */
export async function assessMasterIssueRisk(masterIssueId) {
  if (!supabaseAdmin) return null;

  const { data: issue, error } = await supabaseAdmin
    .from('master_issues')
    .select(`
      *,
      category:issue_categories(id, slug, name, emergency_capable),
      reports:reports(id, reporter_id, severity_observation, reporter_role, is_accident_prone, traffic_exposure_note, gps_accuracy_meters, evidence_capture_method, description, created_at),
      media:report_media(id, media_type, public_url),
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

  let weightOverrides = null;
  if (activeConfig?.scoring_criteria?.length) {
    weightOverrides = {};
    for (const c of activeConfig.scoring_criteria) {
      if (DEFAULT_WEIGHTS[c.criterion_key] !== undefined) {
        weightOverrides[c.criterion_key] = Number(c.weight);
      }
    }
  }

  const result = evaluateIssueIntelligence(issue, weightOverrides);

  // Persist updated scores on master_issues and insert risk_assessments snapshot
  await supabaseAdmin
    .from('master_issues')
    .update({
      risk_score: result.risk_score,
      evidence_confidence: result.evidence_confidence,
      priority_level: result.priority_level,
      recommended_action: result.recommended_action,
      is_emergency: result.is_emergency,
      emergency_reason: result.emergency_reason,
    })
    .eq('id', masterIssueId);

  await supabaseAdmin.from('risk_assessments').insert({
    master_issue_id: masterIssueId,
    config_id: activeConfig?.id || null,
    scoring_version: activeConfig?.version || 'CATEGORY-INTEL-v2.0',
    risk_score: result.risk_score,
    evidence_confidence: result.evidence_confidence,
    priority_level: result.priority_level,
    recommended_action: result.recommended_action,
    is_emergency: result.is_emergency,
    calculation_breakdown: result.calculation_breakdown,
    explanation_reasons: result.explanation_reasons,
  });

  // Notify officials automatically when a newly detected emergency occurs
  if (result.is_emergency && !issue.is_emergency) {
    try {
      const { data: officials } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .in('role', ['government_admin', 'department_officer'])
        .eq('account_status', 'active');
      for (const off of officials || []) {
        await createAndDispatchNotification(supabaseAdmin, {
          user_id: off.id,
          title: `Emergency Escalation: ${issue.issue_code}`,
          message: result.emergency_reason || `${issue.title} flagged for immediate government attention.`,
          type: 'emergency',
          related_issue_id: masterIssueId,
          metadata: { action_url: '/gov/intelligence' },
        });
      }
    } catch {
      // Secondary notification must not fail risk assessment
    }
  }

  return result;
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
