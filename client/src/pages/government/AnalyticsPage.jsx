import { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  SlidersHorizontal,
  RotateCcw,
  Download,
  FileSpreadsheet,
  MapPin,
  Building2,
  IndianRupee,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  ShieldCheck,
  Wrench,
  Plus,
} from 'lucide-react';
import GovShell from './GovShell';
import JurisdictionMap from '../../components/JurisdictionMap';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { DemoBadge, PriorityBadge, StatusBadge } from '../../components/StatusBadge';

const CHART_PALETTE = [
  '#10b981',
  '#3b82f6',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#14b8a6',
];

const TOOLTIP_STYLE = {
  backgroundColor: '#071c12',
  borderColor: '#065f46',
  color: '#f0fdf4',
  fontSize: 12,
};

const INITIAL_FILTERS = {
  start_date: '',
  end_date: '',
  fiscal_year: 'all',
  department_id: '',
  category_id: '',
  jurisdiction_id: '',
  locality: '',
  status: '',
  severity: '',
};

function formatCurrency(val) {
  return `₹${Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function escapeCsv(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function AnalyticsPage() {
  const toast = useToast();
  const { profile } = useAuth();
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedLocalityKey, setSelectedLocalityKey] = useState('');

  // Optional expenditure entry modal (for government_admin / department_officer)
  const [showExpModal, setShowExpModal] = useState(false);
  const [budgetsList, setBudgetsList] = useState([]);
  const [workOrdersList, setWorkOrdersList] = useState([]);
  const [expForm, setExpForm] = useState({
    budget_id: '',
    department_id: '',
    work_order_id: '',
    category_id: '',
    fiscal_year: '2026-27',
    approved_amount: '',
    expenditure_date: new Date().toISOString().slice(0, 10),
    payment_reference: '',
    description: '',
  });

  const canManageBudgets = ['government_admin', 'department_officer'].includes(profile?.role);

  const loadAnalytics = (activeFilters = filters) => {
    setLoading(true);
    const params = new URLSearchParams();
    Object.entries(activeFilters).forEach(([k, v]) => {
      if (v && v !== 'all') params.append(k, v);
      if (k === 'fiscal_year' && v === 'all') params.append('fiscal_year', 'all');
    });

    api
      .get(`/analytics/overview?${params.toString()}`)
      .then((res) => {
        const payload = res.data.data;
        setData(payload);
        if (payload?.locality_breakdown?.length > 0) {
          setSelectedLocalityKey((prev) =>
            payload.locality_breakdown.some((l) => l.locality_key === prev)
              ? prev
              : payload.locality_breakdown[0].locality_key
          );
        } else {
          setSelectedLocalityKey('');
        }
      })
      .catch((err) => toast.error(err.message || 'Failed to load analytics'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAnalytics(filters);
  }, [filters]);

  const openExpenditureModal = async () => {
    try {
      const [bRes, wRes] = await Promise.all([api.get('/budgets'), api.get('/work-orders')]);
      const bs = bRes.data.data.budgets || [];
      setBudgetsList(bs);
      setWorkOrdersList(wRes.data.data.work_orders || []);
      if (bs[0]) {
        setExpForm((f) => ({
          ...f,
          budget_id: bs[0].id,
          department_id: bs[0].department_id,
          fiscal_year: bs[0].fiscal_year,
        }));
      }
      setShowExpModal(true);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitExpenditure = async (e) => {
    e.preventDefault();
    try {
      await api.post('/expenditures', {
        ...expForm,
        work_order_id: expForm.work_order_id || null,
        category_id: expForm.category_id || null,
        approved_amount: Number(expForm.approved_amount),
      });
      toast.success('Expenditure voucher recorded (pending official approval).');
      setShowExpModal(false);
      loadAnalytics(filters);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleExpenditureAction = async (id, action, entry) => {
    try {
      await api.patch(`/expenditures/${id}/review`, {
        action,
        paid_amount: action === 'mark_paid' ? Number(entry.approved_amount) : undefined,
      });
      toast.success(`Expenditure ${action.replace('_', ' ')} recorded.`);
      loadAnalytics(filters);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const resetFilters = () => {
    setFilters(INITIAL_FILTERS);
  };

  const exportFilteredCsv = () => {
    if (!data) return;
    const lines = [];
    lines.push('Kudla Nirmaan — Infrastructure & Maintenance Analytics Export');
    lines.push(`Exported At,${new Date().toISOString()}`);
    lines.push(`Active Filters,${escapeCsv(JSON.stringify(filters))}`);
    lines.push('');

    lines.push('SUMMARY METRICS');
    lines.push('Metric,Value');
    Object.entries(data.summary || {}).forEach(([k, v]) => {
      lines.push(`${escapeCsv(k)},${escapeCsv(v)}`);
    });
    lines.push('');

    lines.push('CATEGORY BREAKDOWN');
    lines.push('Category,Total Submissions,Consolidated Incidents,Pending,Verified,Under Repair,Resolved,Rejected,Resolution Rate %');
    (data.category_breakdown || []).forEach((c) => {
      lines.push(
        [
          escapeCsv(c.category),
          c.total_submissions,
          c.consolidated_incidents,
          c.pending,
          c.verified,
          c.under_repair,
          c.resolved,
          c.rejected,
          c.resolution_rate,
        ].join(',')
      );
    });
    lines.push('');

    lines.push('LOCALITY & WARD BREAKDOWN');
    lines.push('Ward/Locality,Code,Authority,Total Incidents,Pending,In Progress,Resolved,High Severity,Avg Resolution Days');
    (data.locality_breakdown || []).forEach((l) => {
      lines.push(
        [
          escapeCsv(l.name),
          escapeCsv(l.code),
          escapeCsv(l.authority_name),
          l.total_incidents,
          l.pending,
          l.in_progress,
          l.resolved,
          l.high_severity,
          l.avg_resolution_days ?? 'N/A',
        ].join(',')
      );
    });
    lines.push('');

    lines.push('DEPARTMENT PERFORMANCE');
    lines.push('Department,Assigned,Pending,Verified,Work Orders Issued,In Progress,Resolved,Overdue,Avg Resolution Days,Resolution Rate %');
    (data.department_performance || []).forEach((d) => {
      lines.push(
        [
          escapeCsv(d.name),
          d.total_assigned_incidents,
          d.pending,
          d.verified,
          d.work_orders_issued,
          d.work_orders_in_progress,
          d.resolved,
          d.overdue,
          d.avg_resolution_days ?? 'N/A',
          d.resolution_rate,
        ].join(',')
      );
    });
    lines.push('');

    lines.push('BUDGET & EXPENDITURE UTILIZATION');
    lines.push('Department,Fiscal Year,Allocated Budget,Approved Expenditure,Actual Expenditure,Remaining Budget,Utilization %');
    (data.budget_utilization || []).forEach((b) => {
      lines.push(
        [
          escapeCsv(b.department),
          escapeCsv(b.fiscal_year),
          b.allocated_budget,
          b.approved_expenditure,
          b.actual_expenditure,
          b.remaining_budget,
          b.utilization_percent,
        ].join(',')
      );
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kudla-nirmaan-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary || {};
  const bs = data?.budget_summary || {};
  const ref = data?.reference || { departments: [], categories: [], jurisdictions: [], highways: [] };

  const selectedLocality = useMemo(
    () => (data?.locality_breakdown || []).find((l) => l.locality_key === selectedLocalityKey) || null,
    [data?.locality_breakdown, selectedLocalityKey]
  );

  const nonZeroCategoryDist = useMemo(
    () => (data?.category_breakdown || []).filter((c) => c.consolidated_incidents > 0),
    [data?.category_breakdown]
  );

  return (
    <GovShell
      title="Infrastructure & Maintenance Analytics"
      subtitle="Data-driven insights into civic infrastructure complaints, departmental performance and maintenance expenditure."
      incomingCount={s.awaiting_inspection || 0}
    >
      <div className="space-y-6">
        {s.has_demo_records && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/35 px-4 py-2 text-xs text-amber-200">
            <DemoBadge />
            <span>Analytics are computed from live database records, including clearly marked demonstration items.</span>
          </div>
        )}

        {/* COMMON FILTER BAR */}
        <section aria-label="Analytics Filters" className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
              <SlidersHorizontal className="h-4 w-4" />
              Analytics Filters
            </h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={resetFilters} className="btn-secondary py-1.5 text-xs">
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Filters
              </button>
              <button
                type="button"
                disabled={!data}
                onClick={exportFilteredCsv}
                className="btn-primary py-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                Export Filtered CSV
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-8">
            <div>
              <label htmlFor="flt-start" className="mb-1 block text-[11px] text-emerald-200/80">Start Date</label>
              <input
                id="flt-start"
                type="date"
                className="input-field text-xs"
                value={filters.start_date}
                onChange={(e) => setFilters((f) => ({ ...f, start_date: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="flt-end" className="mb-1 block text-[11px] text-emerald-200/80">End Date</label>
              <input
                id="flt-end"
                type="date"
                className="input-field text-xs"
                value={filters.end_date}
                onChange={(e) => setFilters((f) => ({ ...f, end_date: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="flt-fy" className="mb-1 block text-[11px] text-emerald-200/80">Financial Year</label>
              <select
                id="flt-fy"
                className="input-field text-xs"
                value={filters.fiscal_year}
                onChange={(e) => setFilters((f) => ({ ...f, fiscal_year: e.target.value }))}
              >
                <option value="all">All Years</option>
                {(bs.available_fiscal_years?.length ? bs.available_fiscal_years : ['2026-27']).map((fy) => (
                  <option key={fy} value={fy}>{fy}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="flt-dept" className="mb-1 block text-[11px] text-emerald-200/80">Department</label>
              <select
                id="flt-dept"
                className="input-field text-xs"
                value={filters.department_id}
                onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value }))}
              >
                <option value="">All Departments</option>
                {ref.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="flt-cat" className="mb-1 block text-[11px] text-emerald-200/80">Category</label>
              <select
                id="flt-cat"
                className="input-field text-xs"
                value={filters.category_id}
                onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))}
              >
                <option value="">All Categories</option>
                {ref.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="flt-ward" className="mb-1 block text-[11px] text-emerald-200/80">Ward / Jurisdiction</label>
              <select
                id="flt-ward"
                className="input-field text-xs"
                value={filters.jurisdiction_id}
                onChange={(e) => setFilters((f) => ({ ...f, jurisdiction_id: e.target.value }))}
              >
                <option value="">All Wards</option>
                {ref.jurisdictions.map((j) => (
                  <option key={j.id} value={j.id}>{j.code} — {j.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="flt-status" className="mb-1 block text-[11px] text-emerald-200/80">Status</label>
              <select
                id="flt-status"
                className="input-field text-xs"
                value={filters.status}
                onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
              >
                <option value="">All Statuses</option>
                <option value="under_analysis">Under Analysis</option>
                <option value="awaiting_verification">Awaiting Verification</option>
                <option value="verified">Verified</option>
                <option value="prioritised">Prioritised</option>
                <option value="repair_requested">Repair Requested</option>
                <option value="quotation_submitted">Quotation Submitted</option>
                <option value="inspection_assigned">Inspection Assigned</option>
                <option value="inspection_submitted">Inspection Submitted</option>
                <option value="work_order_created">Work Order Created</option>
                <option value="assigned">Assigned</option>
                <option value="in_progress">In Progress</option>
                <option value="awaiting_repair_verification">Awaiting Repair Verification</option>
                <option value="resolved">Resolved</option>
                <option value="reopened">Reopened</option>
              </select>
            </div>
            <div>
              <label htmlFor="flt-sev" className="mb-1 block text-[11px] text-emerald-200/80">Severity</label>
              <select
                id="flt-sev"
                className="input-field text-xs"
                value={filters.severity}
                onChange={(e) => setFilters((f) => ({ ...f, severity: e.target.value }))}
              >
                <option value="">All Severities</option>
                <option value="emergency">Emergency</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>
        </section>

        {/* 1. ANALYTICS DASHBOARD OVERVIEW SUMMARY METRICS */}
        <section aria-label="Overview Summary Metrics" className="space-y-2">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            <div className="card p-4">
              <div className="flex items-center justify-between text-emerald-300/80">
                <span className="text-[11px] font-semibold uppercase">Citizen Submissions</span>
                <FileSpreadsheet className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.total_citizen_submissions ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-emerald-200/70">Individual reports submitted</p>
            </div>

            <div className="card p-4">
              <div className="flex items-center justify-between text-sky-300">
                <span className="text-[11px] font-semibold uppercase">Consolidated Incidents</span>
                <Layers className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.consolidated_incidents ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-emerald-200/70">
                {s.confirmed_eligible_incidents ?? 0} confirmed (≥2 citizens)
              </p>
            </div>

            <div className="card p-4">
              <div className="flex items-center justify-between text-amber-300">
                <span className="text-[11px] font-semibold uppercase">Awaiting Gov Review</span>
                <Clock className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.awaiting_government_review ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-emerald-200/70">
                Eligible (≥2 distinct) • {s.awaiting_review_total ?? 0} total queued
              </p>
            </div>

            <div className="card p-4">
              <div className="flex items-center justify-between text-emerald-400">
                <span className="text-[11px] font-semibold uppercase">Verified Incidents</span>
                <ShieldCheck className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.verified_incidents ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-emerald-200/70">Official or field verified</p>
            </div>

            <div className="card p-4">
              <div className="flex items-center justify-between text-cyan-300">
                <span className="text-[11px] font-semibold uppercase">Active Work Orders</span>
                <Wrench className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.active_work_orders ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-emerald-200/70">Issued / in repair</p>
            </div>

            <div className="card p-4">
              <div className="flex items-center justify-between text-emerald-300">
                <span className="text-[11px] font-semibold uppercase">Resolved Incidents</span>
                <CheckCircle2 className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.resolved_incidents ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-emerald-200/70">Avg {s.avg_resolution_days ?? 0} days</p>
            </div>

            <div className="card border-red-500/40 p-4">
              <div className="flex items-center justify-between text-red-400">
                <span className="text-[11px] font-semibold uppercase">Overdue Cases</span>
                <AlertTriangle className="h-4 w-4" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-red-300">
                {loading ? '—' : s.overdue_maintenance_cases ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-red-200/70">Past target completion date</p>
            </div>
          </div>
          <p className="text-[11px] text-emerald-200/75">
            Confirmation Rule: Kudla Nirmaan requires a minimum of <strong>2 distinct citizen reports</strong> before a consolidated incident is counted as eligible for government forwarding; duplicate submissions for the same consolidated incident are never counted as separate government incidents.
          </p>
        </section>

        {/* 2. CATEGORY-WISE INFRASTRUCTURE ANALYTICS */}
        <section aria-label="Issues by Category" className="space-y-4">
          <h2 className="text-base font-bold text-white">Issues by Category</h2>
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="card p-5 lg:col-span-7">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Incidents by Category (Consolidated vs Status)
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.category_breakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#a7f3d0' }} interval={0} angle={-18} textAnchor="end" height={60} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="consolidated_incidents" name="Consolidated" fill="#3b82f6" />
                    <Bar dataKey="pending" name="Pending" fill="#f59e0b" />
                    <Bar dataKey="under_repair" name="Under Repair" fill="#06b6d4" />
                    <Bar dataKey="resolved" name="Resolved" fill="#10b981" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card p-5 lg:col-span-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Category Distribution (Consolidated Incidents)
              </h3>
              {nonZeroCategoryDist.length === 0 ? (
                <p className="py-20 text-center text-xs text-emerald-200/60">No incidents match active filters.</p>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={nonZeroCategoryDist}
                        dataKey="consolidated_incidents"
                        nameKey="category"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={88}
                        paddingAngle={2}
                      >
                        {nonZeroCategoryDist.map((_c, idx) => (
                          <Cell key={idx} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          <div className="card p-5">
            <h3 className="mb-3 text-sm font-semibold text-emerald-200">
              Monthly Reporting Trends (Citizen Submissions vs Consolidated Incidents vs Resolved)
            </h3>
            {(data?.monthly_reporting_trends || []).length === 0 ? (
              <p className="py-12 text-center text-xs text-emerald-200/60">No dated reporting records in selected range.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data?.monthly_reporting_trends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="citizen_submissions" name="Citizen Submissions" stroke="#f59e0b" strokeWidth={2} />
                    <Line type="monotone" dataKey="consolidated_incidents" name="Consolidated Incidents" stroke="#3b82f6" strokeWidth={2} />
                    <Line type="monotone" dataKey="resolved_incidents" name="Resolved" stroke="#10b981" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>

        {/* 3. LOCALITY & WARD ANALYSIS */}
        <section aria-label="Locality & Ward Analysis" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <MapPin className="h-4 w-4 text-emerald-400" />
              Locality &amp; Ward Analysis
            </h2>
            <select
              aria-label="Select locality for breakdown"
              className="input-field w-auto text-xs"
              value={selectedLocalityKey}
              onChange={(e) => setSelectedLocalityKey(e.target.value)}
            >
              {(data?.locality_breakdown || []).map((l) => (
                <option key={l.locality_key} value={l.locality_key}>
                  {l.code !== '—' ? `${l.code} — ` : ''}{l.name} ({l.total_incidents})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="card p-4 lg:col-span-7">
              <h3 className="mb-2 text-sm font-semibold text-emerald-200">
                Jurisdiction &amp; Incident Map (Existing Wards, Highways &amp; GPS Markers)
              </h3>
              <JurisdictionMap
                jurisdictions={ref.jurisdictions || []}
                highways={ref.highways || []}
                issues={data?.filtered_issues_map || []}
                selectedId={selectedLocality?.jurisdiction_id || null}
                flyTo={
                  selectedLocality?.center_lat && selectedLocality?.center_lng
                    ? [selectedLocality.center_lat, selectedLocality.center_lng]
                    : null
                }
                onSelectJurisdiction={(jurId) => {
                  const found = (data?.locality_breakdown || []).find((l) => l.jurisdiction_id === jurId);
                  if (found) setSelectedLocalityKey(found.locality_key);
                }}
                heightClass="h-80"
              />
            </div>

            <div className="card p-5 lg:col-span-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Pending vs Resolved by Locality (Most Affected)
              </h3>
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(data?.locality_breakdown || []).slice(0, 8)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#a7f3d0' }} interval={0} angle={-18} textAnchor="end" height={60} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="pending" name="Pending" fill="#f59e0b" />
                    <Bar dataKey="in_progress" name="In Progress" fill="#3b82f6" />
                    <Bar dataKey="resolved" name="Resolved" fill="#10b981" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {selectedLocality && (
            <div className="card space-y-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-800/60 pb-3">
                <div>
                  <span className="font-mono text-xs font-bold text-emerald-400">{selectedLocality.code}</span>
                  <h3 className="text-base font-bold text-white">{selectedLocality.name}</h3>
                  <p className="text-xs text-emerald-200/75">Authority: {selectedLocality.authority_name}</p>
                </div>
                <div className="flex flex-wrap gap-3 text-xs">
                  <div className="rounded-lg border border-emerald-800 bg-[#071c12] px-3 py-1.5">
                    Total: <strong className="text-white">{selectedLocality.total_incidents}</strong>
                  </div>
                  <div className="rounded-lg border border-emerald-800 bg-[#071c12] px-3 py-1.5">
                    High Severity: <strong className="text-red-300">{selectedLocality.high_severity}</strong>
                  </div>
                  <div className="rounded-lg border border-emerald-800 bg-[#071c12] px-3 py-1.5">
                    Avg Resolution:{' '}
                    <strong className="text-emerald-300">
                      {selectedLocality.avg_resolution_days != null ? `${selectedLocality.avg_resolution_days} days` : 'N/A'}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-12">
                <div className="lg:col-span-4">
                  <p className="mb-2 text-xs font-semibold uppercase text-emerald-300">Categories in This Ward</p>
                  <div className="space-y-1.5 text-xs">
                    {selectedLocality.categories.map((c) => (
                      <div key={c.category} className="flex items-center justify-between rounded bg-[#071c12] px-3 py-1.5">
                        <span className="text-emerald-100">{c.category}</span>
                        <span className="font-mono font-bold text-emerald-300">{c.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="lg:col-span-8">
                  <p className="mb-2 text-xs font-semibold uppercase text-emerald-300">
                    Incidents in {selectedLocality.name} ({selectedLocality.incident_items.length})
                  </p>
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1 text-xs">
                    {selectedLocality.incident_items.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-900/60 bg-[#071c12] px-3 py-2"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-emerald-400">{item.issue_code}</span>
                          <span className="ml-2 font-semibold text-white">{item.title}</span>
                          <p className="text-[11px] text-emerald-200/70">{item.category_name}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <PriorityBadge level={item.priority_level} isEmergency={item.is_emergency} />
                          <StatusBadge status={item.status} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 4. DEPARTMENT PERFORMANCE ANALYTICS */}
        <section aria-label="Department Performance" className="space-y-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <Building2 className="h-4 w-4 text-emerald-400" />
            Department Performance
          </h2>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="card p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Department-Wise Comparison (Assigned, In Progress, Resolved, Overdue)
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.department_performance || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="code" tick={{ fontSize: 10, fill: '#a7f3d0' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="total_assigned_incidents" name="Assigned" fill="#3b82f6" />
                    <Bar dataKey="work_orders_in_progress" name="WO In Progress" fill="#f59e0b" />
                    <Bar dataKey="resolved" name="Resolved" fill="#10b981" />
                    <Bar dataKey="overdue" name="Overdue" fill="#ef4444" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Department Resolution Rate (%)
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.department_performance || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="code" tick={{ fontSize: 10, fill: '#a7f3d0' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#a7f3d0' }} unit="%" />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="resolution_rate" name="Resolution Rate %" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Monthly Department Performance Trend
              </h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data?.monthly_department_trends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="assigned_incidents" name="Assigned Incidents" stroke="#3b82f6" strokeWidth={2} />
                    <Line type="monotone" dataKey="work_orders_issued" name="Work Orders Issued" stroke="#f59e0b" strokeWidth={2} />
                    <Line type="monotone" dataKey="resolved_incidents" name="Resolved" stroke="#10b981" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Department Workload Distribution (Assigned vs Work Orders Issued)
              </h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.department_performance || []} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <YAxis type="category" dataKey="code" width={95} tick={{ fontSize: 10, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="pending" name="Pending Incidents" stackId="a" fill="#f59e0b" />
                    <Bar dataKey="work_orders_issued" name="Work Orders Issued" stackId="a" fill="#06b6d4" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Overdue Incident Summary */}
          <div className="card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-red-300">
              <AlertTriangle className="h-4 w-4" />
              Overdue Maintenance Summary ({(data?.overdue_cases || []).length})
            </h3>
            {(data?.overdue_cases || []).length === 0 ? (
              <p className="text-xs text-emerald-200/70">No overdue active work orders match the current filters.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                    <tr>
                      <th className="px-3 py-2">Work Order</th>
                      <th className="px-3 py-2">Issue</th>
                      <th className="px-3 py-2">Department</th>
                      <th className="px-3 py-2">Due Date</th>
                      <th className="px-3 py-2">Days Overdue</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-emerald-900/50">
                    {data.overdue_cases.map((o) => (
                      <tr key={o.id}>
                        <td className="px-3 py-2 font-mono font-bold text-emerald-400">{o.work_order_code}</td>
                        <td className="px-3 py-2">{o.issue_code} — {o.title}</td>
                        <td className="px-3 py-2">{o.department_name}</td>
                        <td className="px-3 py-2 font-mono">{o.target_completion_date}</td>
                        <td className="px-3 py-2 font-mono font-bold text-red-400">{o.days_overdue}d</td>
                        <td className="px-3 py-2"><StatusBadge status={o.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* 5. MAINTENANCE BUDGET & EXPENDITURE */}
        <section aria-label="Maintenance Budget & Expenditure" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <IndianRupee className="h-4 w-4 text-emerald-400" />
              Maintenance Budget &amp; Expenditure
            </h2>
            {canManageBudgets && bs.has_expenditure_ledger_table && (
              <button type="button" onClick={openExpenditureModal} className="btn-secondary py-1.5 text-xs">
                <Plus className="h-3.5 w-3.5" />
                Record Expenditure Voucher
              </button>
            )}
          </div>

          {bs.limitation_notice && (
            <div className="rounded-xl border border-amber-500/50 bg-amber-950/30 p-4 text-xs text-amber-200">
              <strong>Financial Data Notice:</strong> {bs.limitation_notice}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="card p-4">
              <span className="text-[11px] font-semibold uppercase text-emerald-300/80">Total Allocated Budget</span>
              <p className="mt-2 font-mono text-xl font-bold text-white">{formatCurrency(bs.total_allocated_budget)}</p>
            </div>
            <div className="card p-4">
              <span className="text-[11px] font-semibold uppercase text-sky-300">Approved Expenditure</span>
              <p className="mt-2 font-mono text-xl font-bold text-white">{formatCurrency(bs.approved_expenditure)}</p>
              <p className="mt-1 text-[10px] text-emerald-200/70">Verified approved vouchers only</p>
            </div>
            <div className="card p-4">
              <span className="text-[11px] font-semibold uppercase text-emerald-400">Actual Expenditure</span>
              <p className="mt-2 font-mono text-xl font-bold text-emerald-300">{formatCurrency(bs.actual_expenditure)}</p>
              <p className="mt-1 text-[10px] text-emerald-200/70">Recorded paid disbursements only</p>
            </div>
            <div className="card p-4">
              <span className="text-[11px] font-semibold uppercase text-amber-300">Remaining Budget</span>
              <p className="mt-2 font-mono text-xl font-bold text-white">{formatCurrency(bs.remaining_budget)}</p>
            </div>
            <div className="card p-4">
              <span className="text-[11px] font-semibold uppercase text-violet-300">Budget Utilization</span>
              <p className="mt-2 font-mono text-xl font-bold text-white">{bs.budget_utilization_percent ?? 0}%</p>
              <p className="mt-1 text-[10px] text-emerald-200/70">(Actual Exp. / Allocated) × 100</p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="card p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Department-Wise Budget Allocation vs Expenditure (INR)
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.budget_utilization || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                    <XAxis dataKey="code" tick={{ fontSize: 10, fill: '#a7f3d0' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="allocated_budget" name="Allocated" fill="#34d399" />
                    <Bar dataKey="approved_expenditure" name="Approved Exp." fill="#3b82f6" />
                    <Bar dataKey="actual_expenditure" name="Actual Paid" fill="#f59e0b" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">
                Monthly Expenditure Trends (INR)
              </h3>
              {(data?.monthly_expenditure_trends || []).length === 0 ? (
                <p className="py-24 text-center text-xs text-emerald-200/60">
                  No approved or paid expenditure entries recorded for the selected filters.
                </p>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data?.monthly_expenditure_trends || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#134e35" />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#a7f3d0' }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line type="monotone" dataKey="approved_expenditure" name="Approved Expenditure" stroke="#3b82f6" strokeWidth={2} />
                      <Line type="monotone" dataKey="actual_expenditure" name="Actual Paid" stroke="#10b981" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Category-wise & Work-Order-wise Expenditure */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="card p-5 lg:col-span-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">Category-Wise Maintenance Expenditure</h3>
              {(data?.category_expenditure || []).length === 0 ? (
                <p className="text-xs text-emerald-200/65">No recorded category expenditures yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {data.category_expenditure.map((ce) => (
                    <div key={ce.category_id} className="flex items-center justify-between rounded bg-[#071c12] px-3 py-2">
                      <span className="font-semibold text-white">{ce.category}</span>
                      <div className="text-right font-mono">
                        <span className="text-emerald-300">{formatCurrency(ce.actual_expenditure)}</span>
                        <span className="ml-2 text-[11px] text-emerald-200/65">
                          (Appr: {formatCurrency(ce.approved_expenditure)})
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card p-5 lg:col-span-7">
              <h3 className="mb-3 text-sm font-semibold text-emerald-200">Work-Order-Wise Expenditure</h3>
              {(data?.work_order_expenditures || []).length === 0 ? (
                <p className="text-xs text-emerald-200/65">No work orders match the active filters.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                      <tr>
                        <th className="px-3 py-2">Work Order</th>
                        <th className="px-3 py-2">Department</th>
                        <th className="px-3 py-2 text-right">Authorized Est. (Not Spent)</th>
                        <th className="px-3 py-2 text-right">Approved Exp.</th>
                        <th className="px-3 py-2 text-right">Actual Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-900/50">
                      {data.work_order_expenditures.map((w) => (
                        <tr key={w.work_order_id}>
                          <td className="px-3 py-2 font-mono font-bold text-emerald-400">
                            {w.work_order_code}
                            <span className="ml-1.5 font-sans font-normal text-emerald-200/75">({w.issue_code})</span>
                          </td>
                          <td className="px-3 py-2">{w.department}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-200/70">
                            {formatCurrency(w.proposed_or_budgeted_amount)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-sky-300">
                            {formatCurrency(w.approved_expenditure)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-emerald-300">
                            {formatCurrency(w.actual_expenditure)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Recorded Expenditure Vouchers (Approval / Payment Controls) */}
          {(data?.expenditure_entries || []).length > 0 && (
            <div className="card overflow-hidden">
              <div className="border-b border-emerald-800/60 px-5 py-3">
                <h3 className="text-sm font-bold text-white">Recorded Expenditure Ledger</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                    <tr>
                      <th className="px-4 py-2.5">Voucher</th>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Approved Amt</th>
                      <th className="px-4 py-2.5 text-right">Paid Amt</th>
                      <th className="px-4 py-2.5">Status</th>
                      {canManageBudgets && <th className="px-4 py-2.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-emerald-900/50">
                    {data.expenditure_entries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-4 py-2.5 font-mono font-bold text-emerald-400">{entry.voucher_code}</td>
                        <td className="px-4 py-2.5 font-mono">{entry.expenditure_date}</td>
                        <td className="px-4 py-2.5 text-white">{entry.description}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{formatCurrency(entry.approved_amount)}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-emerald-300">{formatCurrency(entry.paid_amount)}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={entry.approval_status} /></td>
                        {canManageBudgets && (
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex gap-1.5">
                              {entry.approval_status === 'pending_approval' && (
                                <button
                                  type="button"
                                  onClick={() => handleExpenditureAction(entry.id, 'approve', entry)}
                                  className="rounded bg-sky-500 px-2 py-1 text-[11px] font-semibold text-slate-950"
                                >
                                  Approve
                                </button>
                              )}
                              {['pending_approval', 'approved'].includes(entry.approval_status) && (
                                <button
                                  type="button"
                                  onClick={() => handleExpenditureAction(entry.id, 'mark_paid', entry)}
                                  className="rounded bg-emerald-500 px-2 py-1 text-[11px] font-semibold text-forest-950"
                                >
                                  Mark Paid
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* 7. DETAILED ANALYTICS TABLES */}
        <section aria-label="Detailed Analytics Tables" className="space-y-6">
          <h2 className="text-base font-bold text-white">Detailed Analytics Tables</h2>

          {/* A. Category Breakdown */}
          <div className="card overflow-hidden">
            <div className="border-b border-emerald-800/60 px-5 py-3">
              <h3 className="text-sm font-bold text-white">A. Category Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                  <tr>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Citizen Submissions</th>
                    <th className="px-4 py-3 text-right">Total Incidents</th>
                    <th className="px-4 py-3 text-right">Pending</th>
                    <th className="px-4 py-3 text-right">Verified</th>
                    <th className="px-4 py-3 text-right">In Progress</th>
                    <th className="px-4 py-3 text-right">Resolved</th>
                    <th className="px-4 py-3 text-right">Rejected</th>
                    <th className="px-4 py-3 text-right">Resolution Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-900/50">
                  {(data?.category_breakdown || []).map((c) => (
                    <tr key={c.category_id} className="hover:bg-emerald-900/20">
                      <td className="px-4 py-2.5 font-semibold text-white">{c.category}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{c.total_submissions}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-300">{c.consolidated_incidents}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-amber-300">{c.pending}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{c.verified}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-sky-300">{c.under_repair}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-400">{c.resolved}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-300">{c.rejected}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-white">{c.resolution_rate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* B. Locality Breakdown */}
          <div className="card overflow-hidden">
            <div className="border-b border-emerald-800/60 px-5 py-3">
              <h3 className="text-sm font-bold text-white">B. Locality &amp; Ward Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                  <tr>
                    <th className="px-4 py-3">Ward / Locality</th>
                    <th className="px-4 py-3">Authority</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Pending</th>
                    <th className="px-4 py-3 text-right">In Progress</th>
                    <th className="px-4 py-3 text-right">Resolved</th>
                    <th className="px-4 py-3 text-right">High Severity</th>
                    <th className="px-4 py-3 text-right">Avg Days</th>
                    <th className="px-4 py-3">Top Categories</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-900/50">
                  {(data?.locality_breakdown || []).map((l) => (
                    <tr
                      key={l.locality_key}
                      onClick={() => setSelectedLocalityKey(l.locality_key)}
                      className="cursor-pointer hover:bg-emerald-900/20"
                    >
                      <td className="px-4 py-2.5 font-semibold text-white">
                        {l.code !== '—' ? `${l.code} — ` : ''}{l.name}
                      </td>
                      <td className="px-4 py-2.5 text-emerald-200/80">{l.authority_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-300">{l.total_incidents}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-amber-300">{l.pending}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-sky-300">{l.in_progress}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-400">{l.resolved}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-300">{l.high_severity}</td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {l.avg_resolution_days != null ? `${l.avg_resolution_days}d` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-emerald-100/85">
                        {l.categories.slice(0, 2).map((c) => `${c.category} (${c.count})`).join(', ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* C. Department Performance Breakdown */}
          <div className="card overflow-hidden">
            <div className="border-b border-emerald-800/60 px-5 py-3">
              <h3 className="text-sm font-bold text-white">C. Department Performance Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                  <tr>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3 text-right">Assigned</th>
                    <th className="px-4 py-3 text-right">Pending</th>
                    <th className="px-4 py-3 text-right">Verified</th>
                    <th className="px-4 py-3 text-right">WOs Issued</th>
                    <th className="px-4 py-3 text-right">WOs In Progress</th>
                    <th className="px-4 py-3 text-right">Resolved</th>
                    <th className="px-4 py-3 text-right">Overdue</th>
                    <th className="px-4 py-3 text-right">Avg Days</th>
                    <th className="px-4 py-3 text-right">Resolution Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-900/50">
                  {(data?.department_performance || []).map((d) => (
                    <tr key={d.department_id} className="hover:bg-emerald-900/20">
                      <td className="px-4 py-2.5 font-semibold text-white">
                        {d.name} <span className="font-mono text-[11px] text-emerald-300/70">({d.code})</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-300">{d.total_assigned_incidents}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-amber-300">{d.pending}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{d.verified}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-sky-300">{d.work_orders_issued}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{d.work_orders_in_progress}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-400">{d.resolved}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-400">{d.overdue}</td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {d.avg_resolution_days != null ? `${d.avg_resolution_days}d` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-white">{d.resolution_rate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>

      {/* Record Expenditure Voucher Modal */}
      {showExpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={submitExpenditure} className="card max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto p-6">
            <h3 className="text-base font-bold text-white">Record Verified Maintenance Expenditure</h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Department Budget *</label>
              <select
                required
                className="input-field text-xs"
                value={expForm.budget_id}
                onChange={(e) => {
                  const b = budgetsList.find((x) => x.id === e.target.value);
                  setExpForm((f) => ({
                    ...f,
                    budget_id: e.target.value,
                    department_id: b?.department_id || '',
                    fiscal_year: b?.fiscal_year || '2026-27',
                  }));
                }}
              >
                <option value="">Select department budget...</option>
                {budgetsList.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.department?.name} ({b.fiscal_year}) — Alloc: {formatCurrency(b.allocated_amount)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Linked Work Order (Optional)</label>
              <select
                className="input-field text-xs"
                value={expForm.work_order_id}
                onChange={(e) => setExpForm((f) => ({ ...f, work_order_id: e.target.value }))}
              >
                <option value="">None</option>
                {workOrdersList.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.work_order_code} — {w.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Amount (INR) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  className="input-field text-xs"
                  value={expForm.approved_amount}
                  onChange={(e) => setExpForm((f) => ({ ...f, approved_amount: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Expenditure Date *</label>
                <input
                  type="date"
                  required
                  className="input-field text-xs"
                  value={expForm.expenditure_date}
                  onChange={(e) => setExpForm((f) => ({ ...f, expenditure_date: e.target.value }))}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Payment / Voucher Reference</label>
              <input
                type="text"
                className="input-field text-xs"
                placeholder="e.g., MCC/FIN/2026/0142"
                value={expForm.payment_reference}
                onChange={(e) => setExpForm((f) => ({ ...f, payment_reference: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Description *</label>
              <textarea
                rows={2}
                required
                minLength={5}
                className="input-field text-xs"
                value={expForm.description}
                onChange={(e) => setExpForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowExpModal(false)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Save Voucher (Pending Approval)
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
