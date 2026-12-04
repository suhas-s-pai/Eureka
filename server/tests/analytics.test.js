import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInfrastructureAnalytics } from '../src/services/analyticsService.js';

const sampleCategories = [
  { id: 'cat-pothole', name: 'Roads and potholes', slug: 'roads-potholes' },
  { id: 'cat-drain', name: 'Drainage blockages', slug: 'drainage-blockages' },
  { id: 'cat-light', name: 'Streetlight failures', slug: 'streetlight-failures' },
];

const sampleDepartments = [
  { id: 'dept-roads', name: 'Roads & Public Works', code: 'DEPT-ROADS' },
  { id: 'dept-drain', name: 'Drainage & Sanitation', code: 'DEPT-DRAIN' },
];

const sampleJurisdictions = [
  { id: 'jur-39', name: 'Hampankatta Central Ward', code: 'WARD-39', authority_name: 'Mangaluru City Corporation', center_lat: 12.8698, center_lng: 74.843 },
  { id: 'jur-32', name: 'Kadri North & Mallikatte', code: 'WARD-32', authority_name: 'Mangaluru City Corporation', center_lat: 12.8856, center_lng: 74.856 },
];

test('Analytics separates citizen submissions from consolidated incidents and enforces 2-distinct-citizen threshold', () => {
  const issues = [
    {
      id: 'iss-1',
      issue_code: 'KD-1',
      title: 'Pothole near Hampankatta',
      category_id: 'cat-pothole',
      department_id: 'dept-roads',
      jurisdiction_id: 'jur-39',
      status: 'under_analysis',
      verification_status: 'unverified',
      priority_level: 'high',
      is_emergency: false,
      first_reported_at: '2026-10-05T10:00:00Z',
    },
    {
      id: 'iss-2',
      issue_code: 'KD-2',
      title: 'Drain blockage at Kadri',
      category_id: 'cat-drain',
      department_id: 'dept-drain',
      jurisdiction_id: 'jur-32',
      status: 'under_analysis',
      verification_status: 'unverified',
      priority_level: 'medium',
      is_emergency: false,
      first_reported_at: '2026-10-10T10:00:00Z',
    },
    {
      id: 'iss-3',
      issue_code: 'KD-3',
      title: 'Resolved pothole',
      category_id: 'cat-pothole',
      department_id: 'dept-roads',
      jurisdiction_id: 'jur-39',
      status: 'resolved',
      verification_status: 'field_verified',
      priority_level: 'critical',
      is_emergency: false,
      first_reported_at: '2026-09-01T00:00:00Z',
      resolved_at: '2026-09-06T00:00:00Z',
    },
  ];

  // iss-1 has 2 reports from SAME citizen (should NOT meet >=2 distinct threshold)
  // iss-2 has 2 reports from 2 DISTINCT citizens (DOES meet threshold)
  // iss-3 has 2 reports from 2 DISTINCT citizens and is resolved in 5 days
  const reports = [
    { id: 'r1', master_issue_id: 'iss-1', reporter_id: 'cit-A', category_id: 'cat-pothole', created_at: '2026-10-05T10:00:00Z' },
    { id: 'r2', master_issue_id: 'iss-1', reporter_id: 'cit-A', category_id: 'cat-pothole', created_at: '2026-10-06T10:00:00Z' },
    { id: 'r3', master_issue_id: 'iss-2', reporter_id: 'cit-A', category_id: 'cat-drain', created_at: '2026-10-10T10:00:00Z' },
    { id: 'r4', master_issue_id: 'iss-2', reporter_id: 'cit-B', category_id: 'cat-drain', created_at: '2026-10-11T10:00:00Z' },
    { id: 'r5', master_issue_id: 'iss-3', reporter_id: 'cit-C', category_id: 'cat-pothole', created_at: '2026-09-01T00:00:00Z' },
    { id: 'r6', master_issue_id: 'iss-3', reporter_id: 'cit-D', category_id: 'cat-pothole', created_at: '2026-09-02T00:00:00Z' },
  ];

  const result = buildInfrastructureAnalytics({
    issues,
    reports,
    workOrders: [],
    categories: sampleCategories,
    departments: sampleDepartments,
    jurisdictions: sampleJurisdictions,
    budgets: [],
    expenditures: [],
    now: new Date('2026-11-01T00:00:00Z'),
  });

  assert.equal(result.summary.total_citizen_submissions, 6);
  assert.equal(result.summary.consolidated_incidents, 3);
  assert.equal(result.summary.confirmed_eligible_incidents, 2);
  assert.equal(result.summary.below_confirmation_threshold, 1);
  // Only iss-2 meets >=2 distinct citizens among awaiting_review issues
  assert.equal(result.summary.awaiting_government_review, 1);
  assert.equal(result.summary.awaiting_review_total, 2);
  assert.equal(result.summary.resolved_incidents, 1);
  assert.equal(result.summary.avg_resolution_days, 5);
});

test('Analytics filters update category, locality, department performance, and overdue counts accurately', () => {
  const issues = [
    {
      id: 'iss-1',
      issue_code: 'KD-10',
      title: 'Pothole',
      category_id: 'cat-pothole',
      department_id: 'dept-roads',
      jurisdiction_id: 'jur-39',
      status: 'in_progress',
      verification_status: 'official_verified',
      priority_level: 'high',
      is_emergency: false,
      first_reported_at: '2026-10-01T00:00:00Z',
    },
    {
      id: 'iss-2',
      issue_code: 'KD-11',
      title: 'Drainage',
      category_id: 'cat-drain',
      department_id: null, // unassigned — must NOT be attributed to any department
      jurisdiction_id: 'jur-32',
      status: 'under_analysis',
      verification_status: 'unverified',
      priority_level: 'low',
      is_emergency: false,
      first_reported_at: '2026-10-15T00:00:00Z',
    },
  ];

  const workOrders = [
    {
      id: 'wo-1',
      work_order_code: 'WO-100',
      master_issue_id: 'iss-1',
      department_id: 'dept-roads',
      title: 'Patch pothole',
      status: 'in_progress',
      target_completion_date: '2026-10-20',
      estimated_cost: 50000,
      approved_budget: 50000,
      created_at: '2026-10-05T00:00:00Z',
    },
  ];

  const unfiltered = buildInfrastructureAnalytics({
    issues,
    reports: [],
    workOrders,
    categories: sampleCategories,
    departments: sampleDepartments,
    jurisdictions: sampleJurisdictions,
    now: new Date('2026-11-01T00:00:00Z'),
  });

  const roadsDept = unfiltered.department_performance.find((d) => d.department_id === 'dept-roads');
  const drainDept = unfiltered.department_performance.find((d) => d.department_id === 'dept-drain');
  assert.equal(roadsDept.total_assigned_incidents, 1);
  assert.equal(roadsDept.overdue, 1);
  // iss-2 has null department_id, so Drainage must show 0 assigned incidents
  assert.equal(drainDept.total_assigned_incidents, 0);
  assert.equal(unfiltered.overdue_cases[0].days_overdue, 12);

  // Filter by department_id = dept-drain
  const filtered = buildInfrastructureAnalytics({
    issues,
    reports: [],
    workOrders,
    categories: sampleCategories,
    departments: sampleDepartments,
    jurisdictions: sampleJurisdictions,
    filters: { department_id: 'dept-drain' },
    now: new Date('2026-11-01T00:00:00Z'),
  });
  assert.equal(filtered.summary.consolidated_incidents, 0);
  assert.equal(filtered.summary.overdue_maintenance_cases, 0);
});

test('Financial rules: quotations and proposed/unapproved work-order amounts never count as actual expenditure', () => {
  const budgets = [
    { id: 'b-1', department_id: 'dept-roads', fiscal_year: '2026-27', allocated_amount: 1000000 },
    { id: 'b-2', department_id: 'dept-roads', fiscal_year: '2025-26', allocated_amount: 500000 },
  ];

  const workOrders = [
    {
      id: 'wo-1',
      work_order_code: 'WO-201',
      master_issue_id: 'iss-1',
      department_id: 'dept-roads',
      title: 'Road repair',
      status: 'in_progress',
      estimated_cost: 200000, // proposed amount — NOT expenditure
      approved_budget: 180000, // WO budget — NOT actual expenditure
      created_at: '2026-10-02T00:00:00Z',
    },
  ];

  const expenditures = [
    // Pending approval — must NOT count as approved or actual
    {
      id: 'e-1',
      budget_id: 'b-1',
      department_id: 'dept-roads',
      work_order_id: 'wo-1',
      category_id: 'cat-pothole',
      fiscal_year: '2026-27',
      approval_status: 'pending_approval',
      approved_amount: 75000,
      paid_amount: 0,
      expenditure_date: '2026-10-05',
    },
    // Approved commitment — counts as approved_expenditure, NOT actual_expenditure
    {
      id: 'e-2',
      budget_id: 'b-1',
      department_id: 'dept-roads',
      work_order_id: 'wo-1',
      category_id: 'cat-pothole',
      fiscal_year: '2026-27',
      approval_status: 'approved',
      approved_amount: 50000,
      paid_amount: 0,
      expenditure_date: '2026-10-10',
    },
    // Paid record — counts toward BOTH approved_expenditure and actual_expenditure
    {
      id: 'e-3',
      budget_id: 'b-1',
      department_id: 'dept-roads',
      work_order_id: 'wo-1',
      category_id: 'cat-pothole',
      fiscal_year: '2026-27',
      approval_status: 'paid',
      approved_amount: 100000,
      paid_amount: 100000,
      expenditure_date: '2026-10-15',
    },
    // Rejected — ignored completely
    {
      id: 'e-4',
      budget_id: 'b-1',
      department_id: 'dept-roads',
      work_order_id: 'wo-1',
      category_id: 'cat-pothole',
      fiscal_year: '2026-27',
      approval_status: 'rejected',
      approved_amount: 90000,
      paid_amount: 0,
      expenditure_date: '2026-10-16',
    },
  ];

  const res2627 = buildInfrastructureAnalytics({
    issues: [{ id: 'iss-1', issue_code: 'KD-1', category_id: 'cat-pothole', department_id: 'dept-roads', status: 'in_progress', first_reported_at: '2026-10-01T00:00:00Z' }],
    reports: [],
    workOrders,
    categories: sampleCategories,
    departments: sampleDepartments,
    jurisdictions: sampleJurisdictions,
    budgets,
    expenditures,
    filters: { fiscal_year: '2026-27' },
  });

  assert.equal(res2627.budget_summary.total_allocated_budget, 1000000);
  assert.equal(res2627.budget_summary.approved_expenditure, 150000); // 50k approved + 100k paid
  assert.equal(res2627.budget_summary.actual_expenditure, 100000); // ONLY paid 100k
  assert.equal(res2627.budget_summary.remaining_budget, 900000);
  assert.equal(res2627.budget_summary.budget_utilization_percent, 10); // (100000 / 1000000) * 100
  assert.equal(res2627.category_expenditure[0].actual_expenditure, 100000);
  assert.equal(res2627.work_order_expenditures[0].proposed_or_budgeted_amount, 180000);
  assert.equal(res2627.work_order_expenditures[0].actual_expenditure, 100000);
});
