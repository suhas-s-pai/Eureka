const ACTIVE_WO_STATUSES = [
  'awaiting_approval',
  'work_order_created',
  'assigned',
  'accepted',
  'in_progress',
  'work_submitted',
  'repair_completed',
  'verification_pending',
  'awaiting_repair_verification',
  'awaiting_government_approval',
];

const WO_IN_PROGRESS_STATUSES = [
  'assigned',
  'accepted',
  'in_progress',
  'work_submitted',
  'repair_completed',
  'verification_pending',
  'awaiting_repair_verification',
  'awaiting_government_approval',
];

const ISSUE_PENDING_STATUSES = [
  'report_submitted',
  'under_analysis',
  'awaiting_verification',
  'prioritised',
  'awaiting_approval',
];

const ISSUE_UNDER_REPAIR_STATUSES = [
  'repair_requested',
  'quotation_submitted',
  'quotation_approved',
  'inspection_assigned',
  'inspection_submitted',
  'work_order_created',
  'assigned',
  'in_progress',
  'repair_completed',
  'awaiting_repair_verification',
];

const ISSUE_AWAITING_REVIEW_STATUSES = [
  'report_submitted',
  'under_analysis',
  'awaiting_verification',
];

function toDateOnly(isoOrDate) {
  if (!isoOrDate) return null;
  const s = String(isoOrDate);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function toMonthKey(isoOrDate) {
  const d = toDateOnly(isoOrDate);
  return d ? d.slice(0, 7) : null;
}

function inDateRange(isoOrDate, startDate, endDate) {
  const d = toDateOnly(isoOrDate);
  if (!d) return false;
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

function calcAvgResolutionDays(issues) {
  const resolved = issues.filter((i) => i.status === 'resolved' && i.resolved_at && (i.first_reported_at || i.created_at));
  if (!resolved.length) return null;
  const totalDays = resolved.reduce((sum, i) => {
    const start = new Date(i.first_reported_at || i.created_at).getTime();
    const end = new Date(i.resolved_at).getTime();
    return sum + Math.max(0, (end - start) / 86400000);
  }, 0);
  return Number((totalDays / resolved.length).toFixed(1));
}

function isIssueVerifiedRecord(issue) {
  return ['official_verified', 'field_verified'].includes(issue.verification_status) || issue.status === 'verified';
}

export function buildInfrastructureAnalytics({
  issues = [],
  reports = [],
  workOrders = [],
  categories = [],
  departments = [],
  jurisdictions = [],
  budgets = [],
  expenditures = [],
  hasExpenditureLedgerTable = true,
  filters = {},
  now = new Date(),
}) {
  const {
    start_date = '',
    end_date = '',
    fiscal_year = '',
    department_id = '',
    category_id = '',
    jurisdiction_id = '',
    locality = '',
    status = '',
    severity = '',
  } = filters;

  const todayISO = now.toISOString().slice(0, 10);

  // Map distinct citizen reporters per consolidated master_issue from actual reports
  const distinctReportersByIssue = new Map();
  for (const r of reports) {
    if (!r.master_issue_id || !r.reporter_id) continue;
    if (!distinctReportersByIssue.has(r.master_issue_id)) {
      distinctReportersByIssue.set(r.master_issue_id, new Set());
    }
    distinctReportersByIssue.get(r.master_issue_id).add(r.reporter_id);
  }

  const jurisdictionById = new Map(jurisdictions.map((j) => [j.id, j]));
  const departmentById = new Map(departments.map((d) => [d.id, d]));
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  const localityLower = locality ? locality.trim().toLowerCase() : '';

  const issueMatchesLocality = (issue) => {
    if (jurisdiction_id && issue.jurisdiction_id !== jurisdiction_id) return false;
    if (!localityLower) return true;
    const j = jurisdictionById.get(issue.jurisdiction_id);
    const candidates = [issue.locality, issue.ward, j?.name, j?.code]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase());
    return candidates.some((c) => c.includes(localityLower));
  };

  // 1. Filter Consolidated Master Issues
  const filteredIssues = issues.filter((issue) => {
    if ((start_date || end_date) && !inDateRange(issue.first_reported_at || issue.created_at, start_date, end_date)) {
      return false;
    }
    if (department_id && issue.department_id !== department_id) return false;
    if (category_id && issue.category_id !== category_id) return false;
    if (!issueMatchesLocality(issue)) return false;
    if (status && issue.status !== status) return false;
    if (severity) {
      if (severity === 'emergency') {
        if (!issue.is_emergency && issue.priority_level !== 'emergency') return false;
      } else if (issue.priority_level !== severity) {
        return false;
      }
    }
    return true;
  });

  const filteredIssueIds = new Set(filteredIssues.map((i) => i.id));
  const issueById = new Map(issues.map((i) => [i.id, i]));
  const hasIssueLevelFilter = Boolean(department_id || jurisdiction_id || localityLower || status || severity);

  // 2. Filter Individual Citizen Submissions (reports)
  const filteredReports = reports.filter((r) => {
    if ((start_date || end_date) && !inDateRange(r.created_at, start_date, end_date)) return false;
    if (category_id && r.category_id !== category_id) return false;
    if (hasIssueLevelFilter) {
      if (!r.master_issue_id || !filteredIssueIds.has(r.master_issue_id)) return false;
    }
    return true;
  });

  // 3. Filter Work Orders
  const filteredWorkOrders = workOrders.filter((wo) => {
    const linkedIssue = issueById.get(wo.master_issue_id);
    if (department_id && wo.department_id !== department_id) return false;
    if (category_id && linkedIssue?.category_id !== category_id) return false;
    if (jurisdiction_id && linkedIssue?.jurisdiction_id !== jurisdiction_id) return false;
    if (localityLower && (!linkedIssue || !issueMatchesLocality(linkedIssue))) return false;
    if (status && linkedIssue?.status !== status) return false;
    if (severity && linkedIssue) {
      if (severity === 'emergency') {
        if (!linkedIssue.is_emergency && linkedIssue.priority_level !== 'emergency') return false;
      } else if (linkedIssue.priority_level !== severity) {
        return false;
      }
    }
    if ((start_date || end_date) && !inDateRange(wo.created_at, start_date, end_date)) return false;
    return true;
  });

  // 4. Summary Metrics (honoring >= 2 distinct citizen report confirmation rule)
  const confirmedIssues = filteredIssues.filter(
    (i) => (distinctReportersByIssue.get(i.id)?.size || 0) >= 2
  );
  const belowThresholdIssues = filteredIssues.filter(
    (i) => (distinctReportersByIssue.get(i.id)?.size || 0) < 2
  );

  const overdueWorkOrders = filteredWorkOrders.filter(
    (wo) =>
      ACTIVE_WO_STATUSES.includes(wo.status) &&
      wo.target_completion_date &&
      toDateOnly(wo.target_completion_date) < todayISO
  );

  const awaitingReviewAll = filteredIssues.filter((i) => ISSUE_AWAITING_REVIEW_STATUSES.includes(i.status));
  const awaitingReviewEligible = awaitingReviewAll.filter(
    (i) => (distinctReportersByIssue.get(i.id)?.size || 0) >= 2
  );

  const summary = {
    total_citizen_submissions: filteredReports.length,
    consolidated_incidents: filteredIssues.length,
    confirmed_eligible_incidents: confirmedIssues.length,
    below_confirmation_threshold: belowThresholdIssues.length,
    awaiting_government_review: awaitingReviewEligible.length,
    awaiting_review_total: awaitingReviewAll.length,
    verified_incidents: filteredIssues.filter(isIssueVerifiedRecord).length,
    active_work_orders: filteredWorkOrders.filter((w) => ACTIVE_WO_STATUSES.includes(w.status)).length,
    resolved_incidents: filteredIssues.filter((i) => i.status === 'resolved').length,
    overdue_maintenance_cases: overdueWorkOrders.length,
    avg_resolution_days: calcAvgResolutionDays(filteredIssues) ?? 0,
    has_demo_records: filteredIssues.some((i) => i.is_demo_data),
    confirmation_rule_min_distinct_citizens: 2,
  };

  // 5. Category-Wise Infrastructure Analytics ("Issues by Category")
  const activeCategories = categories.length
    ? categories
    : Array.from(
        new Map(
          filteredIssues
            .filter((i) => i.category)
            .map((i) => [i.category.id, i.category])
        ).values()
      );

  const categoryBreakdown = activeCategories
    .filter((c) => !category_id || c.id === category_id)
    .map((cat) => {
      const catReports = filteredReports.filter((r) => r.category_id === cat.id);
      const catIssues = filteredIssues.filter((i) => i.category_id === cat.id);
      const pending = catIssues.filter((i) => ISSUE_PENDING_STATUSES.includes(i.status)).length;
      const verified = catIssues.filter(isIssueVerifiedRecord).length;
      const underRepair = catIssues.filter((i) => ISSUE_UNDER_REPAIR_STATUSES.includes(i.status)).length;
      const resolved = catIssues.filter((i) => i.status === 'resolved').length;
      const rejected = catIssues.filter(
        (i) => i.status === 'rejected_with_reason' || i.verification_status === 'rejected'
      ).length;
      const resolutionRate = catIssues.length > 0 ? Number(((resolved / catIssues.length) * 100).toFixed(1)) : 0;

      return {
        category_id: cat.id,
        category: cat.name,
        slug: cat.slug,
        total_submissions: catReports.length,
        consolidated_incidents: catIssues.length,
        pending,
        verified,
        under_repair: underRepair,
        resolved,
        rejected,
        resolution_rate: resolutionRate,
      };
    });

  // Monthly reporting trends (Citizen submissions vs Consolidated incidents vs Resolved)
  const monthlyMap = new Map();
  const ensureMonth = (m) => {
    if (!m) return null;
    if (!monthlyMap.has(m)) {
      monthlyMap.set(m, { month: m, citizen_submissions: 0, consolidated_incidents: 0, resolved_incidents: 0 });
    }
    return monthlyMap.get(m);
  };
  for (const r of filteredReports) {
    const row = ensureMonth(toMonthKey(r.created_at));
    if (row) row.citizen_submissions += 1;
  }
  for (const i of filteredIssues) {
    const row = ensureMonth(toMonthKey(i.first_reported_at || i.created_at));
    if (row) row.consolidated_incidents += 1;
    if (i.status === 'resolved' && i.resolved_at) {
      const resRow = ensureMonth(toMonthKey(i.resolved_at));
      if (resRow) resRow.resolved_incidents += 1;
    }
  }
  const monthlyReportingTrends = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  // 6. Locality & Ward Analysis
  const localityGroups = new Map();
  for (const issue of filteredIssues) {
    const j = jurisdictionById.get(issue.jurisdiction_id);
    const key = j ? `jur:${j.id}` : `loc:${issue.ward || issue.locality || 'Unspecified'}`;
    if (!localityGroups.has(key)) {
      localityGroups.set(key, {
        locality_key: key,
        jurisdiction_id: j?.id || null,
        name: j?.name || issue.locality || issue.ward || 'Unspecified',
        code: j?.code || issue.ward || '—',
        authority_name: j?.authority_name || 'Unverified / Pending Routing',
        center_lat: j?.center_lat ?? issue.latitude ?? null,
        center_lng: j?.center_lng ?? issue.longitude ?? null,
        issues: [],
      });
    }
    localityGroups.get(key).issues.push(issue);
  }

  const localityBreakdown = Array.from(localityGroups.values())
    .map((grp) => {
      const list = grp.issues;
      const pending = list.filter((i) => ISSUE_PENDING_STATUSES.includes(i.status)).length;
      const inProgress = list.filter((i) => ISSUE_UNDER_REPAIR_STATUSES.includes(i.status)).length;
      const resolved = list.filter((i) => i.status === 'resolved').length;
      const verified = list.filter(isIssueVerifiedRecord).length;
      const highSeverity = list.filter(
        (i) => i.is_emergency || ['emergency', 'critical', 'high'].includes(i.priority_level)
      ).length;
      const catCounts = {};
      for (const i of list) {
        const cname = i.category?.name || categoryById.get(i.category_id)?.name || 'Uncategorized';
        catCounts[cname] = (catCounts[cname] || 0) + 1;
      }
      const categoryList = Object.entries(catCounts)
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count);

      return {
        locality_key: grp.locality_key,
        jurisdiction_id: grp.jurisdiction_id,
        name: grp.name,
        code: grp.code,
        authority_name: grp.authority_name,
        center_lat: grp.center_lat,
        center_lng: grp.center_lng,
        total_incidents: list.length,
        pending,
        verified,
        in_progress: inProgress,
        resolved,
        high_severity: highSeverity,
        avg_resolution_days: calcAvgResolutionDays(list),
        categories: categoryList,
        incident_items: list.map((i) => ({
          id: i.id,
          issue_code: i.issue_code,
          title: i.title,
          status: i.status,
          priority_level: i.priority_level,
          is_emergency: i.is_emergency,
          category_name: i.category?.name || categoryById.get(i.category_id)?.name || 'Uncategorized',
          risk_score: i.risk_score,
          first_reported_at: i.first_reported_at || i.created_at,
        })),
      };
    })
    .sort((a, b) => b.total_incidents - a.total_incidents || b.high_severity - a.high_severity);

  // 7. Department Performance (strictly from confirmed department_id on master_issues & work_orders)
  const activeDepartments = departments.filter((d) => !department_id || d.id === department_id);
  const departmentPerformance = activeDepartments.map((dept) => {
    const deptIssues = filteredIssues.filter((i) => i.department_id === dept.id);
    const deptWOs = filteredWorkOrders.filter((w) => w.department_id === dept.id);
    const pending = deptIssues.filter((i) => ISSUE_PENDING_STATUSES.includes(i.status)).length;
    const verified = deptIssues.filter(isIssueVerifiedRecord).length;
    const woInProgress = deptWOs.filter((w) => WO_IN_PROGRESS_STATUSES.includes(w.status)).length;
    const resolved = deptIssues.filter((i) => i.status === 'resolved').length;
    const overdue = deptWOs.filter(
      (w) =>
        ACTIVE_WO_STATUSES.includes(w.status) &&
        w.target_completion_date &&
        toDateOnly(w.target_completion_date) < todayISO
    ).length;
    const resolutionRate = deptIssues.length > 0 ? Number(((resolved / deptIssues.length) * 100).toFixed(1)) : 0;

    return {
      department_id: dept.id,
      name: dept.name,
      code: dept.code,
      total_assigned_incidents: deptIssues.length,
      pending,
      verified,
      work_orders_issued: deptWOs.length,
      work_orders_in_progress: woInProgress,
      resolved,
      overdue,
      avg_resolution_days: calcAvgResolutionDays(deptIssues),
      resolution_rate: resolutionRate,
    };
  });

  // Monthly department performance trend
  const deptMonthlyMap = new Map();
  const ensureDeptMonth = (m) => {
    if (!m) return null;
    if (!deptMonthlyMap.has(m)) {
      deptMonthlyMap.set(m, { month: m, assigned_incidents: 0, work_orders_issued: 0, resolved_incidents: 0 });
    }
    return deptMonthlyMap.get(m);
  };
  for (const i of filteredIssues) {
    if (!i.department_id) continue;
    const r = ensureDeptMonth(toMonthKey(i.first_reported_at || i.created_at));
    if (r) r.assigned_incidents += 1;
    if (i.status === 'resolved' && i.resolved_at) {
      const rr = ensureDeptMonth(toMonthKey(i.resolved_at));
      if (rr) rr.resolved_incidents += 1;
    }
  }
  for (const wo of filteredWorkOrders) {
    if (!wo.department_id) continue;
    const r = ensureDeptMonth(toMonthKey(wo.created_at));
    if (r) r.work_orders_issued += 1;
  }
  const monthlyDepartmentTrends = Array.from(deptMonthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  const overdueCasesList = overdueWorkOrders.map((wo) => {
    const dueMs = new Date(toDateOnly(wo.target_completion_date)).getTime();
    const todayMs = new Date(todayISO).getTime();
    const daysOverdue = Math.max(1, Math.round((todayMs - dueMs) / 86400000));
    const linkedIssue = issueById.get(wo.master_issue_id);
    const dept = departmentById.get(wo.department_id);
    return {
      id: wo.id,
      work_order_code: wo.work_order_code,
      issue_code: linkedIssue?.issue_code || '—',
      title: wo.title,
      department_name: dept?.name || 'Unassigned',
      target_completion_date: wo.target_completion_date,
      days_overdue: daysOverdue,
      status: wo.status,
    };
  });

  // 8. Budget Utilization & Verified Expenditure Ledger
  const availableFiscalYears = Array.from(
    new Set([
      ...budgets.map((b) => b.fiscal_year).filter(Boolean),
      ...expenditures.map((e) => e.fiscal_year).filter(Boolean),
    ])
  ).sort().reverse();

  const filteredBudgets = budgets.filter((b) => {
    if (fiscal_year && fiscal_year !== 'all' && b.fiscal_year !== fiscal_year) return false;
    if (department_id && b.department_id !== department_id) return false;
    return true;
  });

  const filteredExpenditures = expenditures.filter((e) => {
    if (fiscal_year && fiscal_year !== 'all' && e.fiscal_year !== fiscal_year) return false;
    if (department_id && e.department_id !== department_id) return false;
    if (category_id && e.category_id !== category_id) return false;
    if ((start_date || end_date) && !inDateRange(e.expenditure_date || e.created_at, start_date, end_date)) {
      return false;
    }
    return true;
  });

  // Financial rules: ONLY approved/paid records count toward approved_expenditure; ONLY paid records count toward actual_expenditure.
  const approvedEntries = filteredExpenditures.filter((e) => ['approved', 'paid'].includes(e.approval_status));
  const paidEntries = filteredExpenditures.filter((e) => e.approval_status === 'paid');

  const totalAllocatedBudget = Number(
    filteredBudgets.reduce((s, b) => s + Number(b.allocated_amount || 0), 0).toFixed(2)
  );
  const totalApprovedExpenditure = Number(
    approvedEntries.reduce((s, e) => s + Number(e.approved_amount || 0), 0).toFixed(2)
  );
  const totalActualExpenditure = Number(
    paidEntries.reduce((s, e) => s + Number(e.paid_amount || 0), 0).toFixed(2)
  );
  const remainingBudget = Number((totalAllocatedBudget - totalActualExpenditure).toFixed(2));
  const budgetUtilizationPercent =
    totalAllocatedBudget > 0 ? Number(((totalActualExpenditure / totalAllocatedBudget) * 100).toFixed(2)) : 0;

  // Department-wise budget & expenditure
  const deptBudgetMap = new Map();
  for (const b of filteredBudgets) {
    const dept = departmentById.get(b.department_id);
    const key = `${b.department_id}:${b.fiscal_year}`;
    if (!deptBudgetMap.has(key)) {
      deptBudgetMap.set(key, {
        department_id: b.department_id,
        department: dept?.name || 'Department',
        code: dept?.code || '—',
        fiscal_year: b.fiscal_year,
        allocated_budget: 0,
        approved_expenditure: 0,
        actual_expenditure: 0,
      });
    }
    deptBudgetMap.get(key).allocated_budget += Number(b.allocated_amount || 0);
  }
  for (const e of approvedEntries) {
    const dept = departmentById.get(e.department_id);
    const fy = e.fiscal_year || '2026-27';
    const key = `${e.department_id}:${fy}`;
    if (!deptBudgetMap.has(key)) {
      deptBudgetMap.set(key, {
        department_id: e.department_id,
        department: dept?.name || 'Department',
        code: dept?.code || '—',
        fiscal_year: fy,
        allocated_budget: 0,
        approved_expenditure: 0,
        actual_expenditure: 0,
      });
    }
    deptBudgetMap.get(key).approved_expenditure += Number(e.approved_amount || 0);
    if (e.approval_status === 'paid') {
      deptBudgetMap.get(key).actual_expenditure += Number(e.paid_amount || 0);
    }
  }
  const departmentBudgetBreakdown = Array.from(deptBudgetMap.values()).map((row) => {
    const remaining = Number((row.allocated_budget - row.actual_expenditure).toFixed(2));
    const util =
      row.allocated_budget > 0
        ? Number(((row.actual_expenditure / row.allocated_budget) * 100).toFixed(2))
        : 0;
    return {
      ...row,
      allocated_budget: Number(row.allocated_budget.toFixed(2)),
      approved_expenditure: Number(row.approved_expenditure.toFixed(2)),
      actual_expenditure: Number(row.actual_expenditure.toFixed(2)),
      remaining_budget: remaining,
      utilization_percent: util,
    };
  });

  // Category-wise maintenance expenditure
  const catExpMap = new Map();
  for (const e of approvedEntries) {
    const linkedIssue = issueById.get(e.master_issue_id);
    const catId = e.category_id || linkedIssue?.category_id || 'uncategorized';
    const catName = categoryById.get(catId)?.name || 'Uncategorized';
    if (!catExpMap.has(catId)) {
      catExpMap.set(catId, {
        category_id: catId,
        category: catName,
        approved_expenditure: 0,
        actual_expenditure: 0,
        entries_count: 0,
      });
    }
    const row = catExpMap.get(catId);
    row.approved_expenditure += Number(e.approved_amount || 0);
    if (e.approval_status === 'paid') row.actual_expenditure += Number(e.paid_amount || 0);
    row.entries_count += 1;
  }
  const categoryExpenditure = Array.from(catExpMap.values()).map((r) => ({
    ...r,
    approved_expenditure: Number(r.approved_expenditure.toFixed(2)),
    actual_expenditure: Number(r.actual_expenditure.toFixed(2)),
  }));

  // Monthly expenditure trends
  const expMonthMap = new Map();
  for (const e of approvedEntries) {
    const m = toMonthKey(e.expenditure_date || e.created_at);
    if (!m) continue;
    if (!expMonthMap.has(m)) {
      expMonthMap.set(m, { month: m, approved_expenditure: 0, actual_expenditure: 0 });
    }
    const row = expMonthMap.get(m);
    row.approved_expenditure += Number(e.approved_amount || 0);
    if (e.approval_status === 'paid') row.actual_expenditure += Number(e.paid_amount || 0);
  }
  const monthlyExpenditureTrends = Array.from(expMonthMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  // Work-order-wise expenditure (explicitly separating recorded expenditure from proposed/authorized WO amounts)
  const expByWo = new Map();
  for (const e of filteredExpenditures) {
    if (!e.work_order_id) continue;
    if (!expByWo.has(e.work_order_id)) {
      expByWo.set(e.work_order_id, { approved: 0, actual: 0, entries: 0 });
    }
    const rec = expByWo.get(e.work_order_id);
    if (['approved', 'paid'].includes(e.approval_status)) {
      rec.approved += Number(e.approved_amount || 0);
      rec.entries += 1;
    }
    if (e.approval_status === 'paid') {
      rec.actual += Number(e.paid_amount || 0);
    }
  }
  const workOrderExpenditures = filteredWorkOrders
    .filter((wo) => expByWo.has(wo.id) || Number(wo.approved_budget || wo.estimated_cost || 0) > 0)
    .map((wo) => {
      const rec = expByWo.get(wo.id) || { approved: 0, actual: 0, entries: 0 };
      const linkedIssue = issueById.get(wo.master_issue_id);
      const dept = departmentById.get(wo.department_id);
      return {
        work_order_id: wo.id,
        work_order_code: wo.work_order_code,
        issue_code: linkedIssue?.issue_code || '—',
        title: wo.title,
        department: dept?.name || 'Unassigned',
        category: categoryById.get(linkedIssue?.category_id)?.name || '—',
        status: wo.status,
        proposed_or_budgeted_amount: Number(wo.approved_budget ?? wo.estimated_cost ?? 0),
        approved_expenditure: Number(rec.approved.toFixed(2)),
        actual_expenditure: Number(rec.actual.toFixed(2)),
        ledger_entries_count: rec.entries,
      };
    });

  let budgetLimitationNotice = null;
  if (!hasExpenditureLedgerTable) {
    budgetLimitationNotice =
      'The maintenance_expenditures ledger table is not yet initialized (run migration 011). Proposed work-order estimates and quotations are excluded from actual expenditure.';
  } else if (filteredBudgets.length === 0 && filteredExpenditures.length === 0) {
    budgetLimitationNotice =
      'No budget allocations or recorded expenditure entries match the current filters. Quotations and proposed work-order amounts are excluded.';
  } else if (paidEntries.length === 0) {
    budgetLimitationNotice =
      'Budget allocations exist, but no paid expenditure/payment records are recorded yet in maintenance_expenditures. Quotations and work-order estimates are not counted as actual expenditure.';
  }

  return {
    summary,
    // Keep backwards-compatible keys used by GovDashboard.jsx while exposing full rich analytics
    category_distribution: categoryBreakdown.map((c) => ({ name: c.category, count: c.consolidated_incidents })),
    locality_distribution: localityBreakdown.map((l) => ({ name: l.name, count: l.total_incidents })),
    priority_distribution: ['emergency', 'critical', 'high', 'medium', 'low'].map((lvl) => ({
      name: lvl,
      count: filteredIssues.filter((i) => (lvl === 'emergency' ? i.is_emergency || i.priority_level === 'emergency' : i.priority_level === lvl)).length,
    })),
    category_breakdown: categoryBreakdown,
    monthly_reporting_trends: monthlyReportingTrends,
    locality_breakdown: localityBreakdown,
    department_performance: departmentPerformance,
    monthly_department_trends: monthlyDepartmentTrends,
    overdue_cases: overdueCasesList,
    budget_summary: {
      total_allocated_budget: totalAllocatedBudget,
      approved_expenditure: totalApprovedExpenditure,
      actual_expenditure: totalActualExpenditure,
      remaining_budget: remainingBudget,
      budget_utilization_percent: budgetUtilizationPercent,
      available_fiscal_years: availableFiscalYears,
      recorded_expenditure_entries: filteredExpenditures.length,
      paid_expenditure_entries: paidEntries.length,
      has_expenditure_ledger_table: hasExpenditureLedgerTable,
      limitation_notice: budgetLimitationNotice,
    },
    budget_utilization: departmentBudgetBreakdown.map((d) => ({
      ...d,
      allocated: d.allocated_budget,
      spent: d.actual_expenditure,
      remaining: d.remaining_budget,
    })),
    category_expenditure: categoryExpenditure,
    monthly_expenditure_trends: monthlyExpenditureTrends,
    work_order_expenditures: workOrderExpenditures,
    expenditure_entries: filteredExpenditures,
    filtered_issues_map: filteredIssues.map((i) => ({
      id: i.id,
      issue_code: i.issue_code,
      title: i.title,
      status: i.status,
      priority_level: i.priority_level,
      is_emergency: i.is_emergency,
      latitude: i.latitude,
      longitude: i.longitude,
      locality: i.locality,
      ward: i.ward,
      jurisdiction_id: i.jurisdiction_id,
      risk_score: i.risk_score,
      routing_requires_review: i.routing_requires_review,
    })),
  };
}
