import test from 'node:test';
import assert from 'node:assert/strict';
import { haversineDistanceMeters, textSimilarity } from '../src/utils/geo.js';
import { analyzeEvidence } from '../src/services/aiEvidenceService.js';
import { generateRepairSchedulePlan, evaluateIssueIntelligence } from '../src/services/intelligenceEngine.js';
import { validateWorkOrderTransition } from '../src/services/workflowGuards.js';

test('haversineDistanceMeters computes plausible Mangalore distances', () => {
  // Hampankatta to Kadri (~2.2 km)
  const d = haversineDistanceMeters(12.8698, 74.8430, 12.8856, 74.8560);
  assert.ok(d > 1800 && d < 2800, `Expected ~2.2km, got ${d}`);
});

test('textSimilarity scores identical descriptions higher than unrelated ones', () => {
  const simSame = textSimilarity('Deep pothole near Hampankatta signal', 'Deep pothole near Hampankatta signal');
  const simDiff = textSimilarity('Deep pothole near Hampankatta signal', 'Broken streetlight at Surathkal beach');
  assert.equal(simSame, 1);
  assert.ok(simDiff < 0.25);
});

test('analyzeEvidence returns clearly labelled demo mode when no AI key is configured', async () => {
  const result = await analyzeEvidence({
    categorySlug: 'roads-potholes',
    categoryName: 'Roads and potholes',
    description: 'Large crater in carriageway near school crossing.',
    severityObservation: 'high',
    mediaCount: 1,
    mediaFiles: [{ size: 45000 }],
  });
  assert.equal(result.is_demo_mode, true);
  assert.equal(result.outcome, 'consistent');
  assert.ok(result.disclaimer.includes('preliminary estimate'));
});

test('generateRepairSchedulePlan never suppresses emergency issues even with zero budget', () => {
  const plan = generateRepairSchedulePlan({
    issues: [
      {
        id: '1',
        issue_code: 'KD-1002',
        title: 'Exposed live wire',
        locality: 'Kadri',
        department_id: 'dept-elec',
        risk_score: 96,
        priority_level: 'emergency',
        is_emergency: true,
        status: 'awaiting_approval',
      },
      {
        id: '2',
        issue_code: 'KD-1001',
        title: 'Pothole',
        locality: 'Hampankatta',
        department_id: 'dept-roads',
        risk_score: 88,
        priority_level: 'critical',
        is_emergency: false,
        status: 'prioritised',
      },
    ],
    teams: [{ id: 't1', status: 'available', active_jobs_count: 0, capacity_jobs: 3 }],
    budgets: [{ department_id: 'dept-elec', remaining_amount: 0 }],
  });

  assert.equal(plan.emergency_escalations.length, 1);
  assert.equal(plan.emergency_escalations[0].issue_code, 'KD-1002');
  assert.equal(plan.recommended_priority_repairs.length, 1);
});

test('evaluateIssueIntelligence uses category-specific factors and explicitly records unknown measurements', () => {
  const result = evaluateIssueIntelligence({
    id: 'm-1',
    title: 'Deep crater near school bus stop',
    description: 'Two wheelers skidding daily outside primary school gate.',
    locality: 'Hampankatta',
    category: { slug: 'roads-potholes', name: 'Roads and potholes' },
    reports: [
      {
        id: 'r-1',
        reporter_id: 'u-1',
        severity_observation: 'high',
        description: 'Two wheelers skidding daily',
      },
    ],
    media: [],
    inspections: [],
    reopened_count: 0,
    first_reported_at: new Date().toISOString(),
  });

  assert.ok(result.risk_score >= 45 && result.risk_score <= 100);
  assert.ok(result.evidence_confidence >= 0 && result.evidence_confidence < 55);
  assert.ok(Array.isArray(result.unknown_factors) && result.unknown_factors.length >= 2);
  assert.ok(result.unknown_factors.every((f) => f.status === 'unknown'));
  assert.ok(result.unknown_factors.some((f) => f.factor === 'pothole_dimensions'));
  assert.equal(result.recommended_action, 'urgent_verification');
  assert.equal(result.calculation_breakdown.category_profile, 'Potholes & Road Damage');
});

test('evaluateIssueIntelligence separates high risk from low confidence and detects emergency triggers', () => {
  const lowConfElectrical = evaluateIssueIntelligence({
    id: 'm-2',
    title: 'Collapsed streetlight pole near transformer junction',
    description: 'Live exposed wire sparking near rainwater puddle.',
    locality: 'Kadri',
    category: { slug: 'electrical-hazards', name: 'Electrical hazards' },
    reports: [
      { id: 'r-2', reporter_id: 'u-2', severity_observation: 'critical', is_accident_prone: true },
    ],
    media: [],
    inspections: [],
    first_reported_at: new Date().toISOString(),
  });

  // Unverified single-report with no photos still records triggers, keeps evidence_confidence low, and demands urgent verification instead of blind dispatch
  assert.ok(lowConfElectrical.emergency_triggers.length >= 1);
  assert.ok(lowConfElectrical.risk_score > lowConfElectrical.evidence_confidence);
  assert.equal(lowConfElectrical.recommended_action, 'urgent_verification');

  const verifiedEmergency = evaluateIssueIntelligence({
    id: 'm-2b',
    title: 'Collapsed streetlight pole near transformer junction',
    description: 'Live exposed wire sparking near rainwater puddle.',
    locality: 'Kadri',
    category: { slug: 'electrical-hazards', name: 'Electrical hazards' },
    reports: [
      { id: 'r-2a', reporter_id: 'u-2', severity_observation: 'critical', is_accident_prone: true },
      { id: 'r-2b', reporter_id: 'u-3', severity_observation: 'critical' },
    ],
    media: [{ id: 'med-1' }],
    inspections: [{ id: 'ins-1', verification_result: 'verified' }],
    first_reported_at: new Date().toISOString(),
  });
  assert.equal(verifiedEmergency.is_emergency, true);
  assert.equal(verifiedEmergency.priority_level, 'emergency');
  assert.equal(verifiedEmergency.recommended_action, 'immediate_safety_escalation');

  const verifiedDrainage = evaluateIssueIntelligence({
    id: 'm-3',
    title: 'Flooded stormwater drain blocking ambulance lane',
    description: 'Severe waterlogging outside hospital emergency entrance.',
    locality: 'Kankanady',
    category: { slug: 'drainage-blockages', name: 'Drainage blockages' },
    reports: [
      { id: 'r-3a', reporter_id: 'u-1', severity_observation: 'high' },
      { id: 'r-3b', reporter_id: 'u-2', severity_observation: 'high' },
    ],
    media: [{ id: 'med-2' }, { id: 'med-3' }],
    inspections: [{ id: 'ins-2', verification_result: 'verified' }],
    first_reported_at: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
  });

  assert.ok(verifiedDrainage.evidence_confidence >= 60);
  assert.equal(verifiedDrainage.calculation_breakdown.category_profile, 'Drainage Blockage & Sanitation Risk');
  assert.ok(verifiedDrainage.unknown_factors.some((f) => f.factor === 'live_rainfall_telemetry' && f.status === 'unknown'));
  assert.ok(['priority_repair', 'immediate_safety_escalation'].includes(verifiedDrainage.recommended_action));
});

test('validateWorkOrderTransition enforces legal work order lifecycle states', () => {
  assert.equal(validateWorkOrderTransition('awaiting_approval', 'work_order_created'), true);
  assert.equal(validateWorkOrderTransition('work_order_created', 'assigned'), true);
  assert.equal(validateWorkOrderTransition('assigned', 'in_progress'), true);
  assert.equal(validateWorkOrderTransition('in_progress', 'awaiting_government_approval'), true);
  assert.equal(validateWorkOrderTransition('awaiting_government_approval', 'resolved'), true);
  assert.equal(validateWorkOrderTransition('awaiting_government_approval', 'rejected'), true);

  assert.throws(
    () => validateWorkOrderTransition('awaiting_approval', 'resolved'),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => validateWorkOrderTransition('resolved', 'in_progress'),
    (err) => err.statusCode === 400
  );
});
