import test from 'node:test';
import assert from 'node:assert/strict';
import { haversineDistanceMeters, textSimilarity } from '../src/utils/geo.js';
import { analyzeEvidence } from '../src/services/aiEvidenceService.js';
import { generateRepairSchedulePlan } from '../src/services/intelligenceEngine.js';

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
