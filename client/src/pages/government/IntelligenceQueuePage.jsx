import { useEffect, useState } from 'react';
import {
  BrainCircuit,
  RefreshCw,
  SlidersHorizontal,
  ShieldAlert,
  Siren,
  Eye,
  Search,
  HelpCircle,
  X,
} from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useRealtimeRefresh } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import {
  PriorityBadge,
  StatusBadge,
  ConfirmationEligibilityBadge,
  DemoBadge,
} from '../../components/StatusBadge';

export default function IntelligenceQueuePage() {
  const toast = useToast();
  const { profile } = useAuth();
  const [queue, setQueue] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [jurisdictions, setJurisdictions] = useState([]);
  const [filters, setFilters] = useState({
    department_id: '',
    jurisdiction_id: '',
    category_id: '',
    priority_level: '',
    search: '',
  });
  const [loading, setLoading] = useState(true);
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideForm, setOverrideForm] = useState({
    risk_score: 85,
    priority_level: 'high',
    recommended_action: 'priority_repair',
    reason: '',
  });
  const [escalateTarget, setEscalateTarget] = useState(null);
  const [escalateForm, setEscalateForm] = useState({ action: 'escalate', reason: '' });
  const [detailTarget, setDetailTarget] = useState(null);
  const [detailHistory, setDetailHistory] = useState({ assessments: [], escalation_history: [] });

  const canAct = ['government_admin', 'department_officer'].includes(profile?.role);

  const loadQueue = (silent = false) => {
    if (!silent) setLoading(true);
    const params = new URLSearchParams();
    if (filters.department_id) params.append('department_id', filters.department_id);
    if (filters.jurisdiction_id) params.append('jurisdiction_id', filters.jurisdiction_id);
    if (filters.category_id) params.append('category_id', filters.category_id);
    if (filters.priority_level) params.append('priority_level', filters.priority_level);
    if (filters.search.trim()) params.append('search', filters.search.trim());

    api
      .get(`/intelligence/queue?${params.toString()}`)
      .then((res) => setQueue(res.data.data.queue || []))
      .catch((err) => {
        if (!silent) toast.error(err.message);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    Promise.all([
      api.get('/reference/departments'),
      api.get('/reference/categories'),
      api.get('/reference/jurisdictions').catch(() => ({ data: { data: { jurisdictions: [] } } })),
    ]).then(([dRes, cRes, jRes]) => {
      setDepartments(dRes.data.data.departments || []);
      setCategories(cRes.data.data.categories || []);
      setJurisdictions(jRes.data.data.jurisdictions || []);
    });
  }, []);

  useEffect(() => {
    loadQueue(false);
  }, [filters.department_id, filters.jurisdiction_id, filters.category_id, filters.priority_level]);

  useRealtimeRefresh(
    ['master_issues', 'reports', 'community_verification_votes', 'risk_assessments'],
    () => loadQueue(true),
    [filters.department_id, filters.jurisdiction_id, filters.category_id, filters.priority_level, filters.search],
    { debounceMs: 300 }
  );

  const handleRecalculate = async (issueId) => {
    try {
      await api.post(`/intelligence/recalculate/${issueId}`);
      toast.success('Category-specific risk & evidence confidence recalculated');
      loadQueue();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openDetailsModal = async (item) => {
    setDetailTarget(item);
    setDetailHistory({ assessments: [], escalation_history: [] });
    try {
      const res = await api.get(`/intelligence/history/${item.id}`);
      setDetailHistory(res.data.data || { assessments: [], escalation_history: [] });
    } catch {
      // Keep base factor breakdown viewable
    }
  };

  const submitOverride = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/intelligence/override/${overrideTarget.id}`, overrideForm);
      toast.success('Priority override recorded with audit trail');
      setOverrideTarget(null);
      loadQueue();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitEscalation = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/intelligence/escalate/${escalateTarget.id}`, escalateForm);
      toast.success('Emergency escalation updated with audit history');
      setEscalateTarget(null);
      setEscalateForm({ action: 'escalate', reason: '' });
      loadQueue();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const emergencyCount = queue.filter((q) => q.is_emergency).length;
  const highRiskLowConfCount = queue.filter(
    (q) => Number(q.risk_score) >= 65 && Number(q.evidence_confidence) < 55
  ).length;

  return (
    <GovShell
      title="Infrastructure Intelligence & Explainable Priority Queue"
      subtitle="Category-specific risk scoring, separated evidence confidence, and authorized emergency escalation"
    >
      <div className="space-y-6">
        {/* Top Distinction Summary */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="card p-4">
            <p className="text-xs text-emerald-200/75">Active Ranked Incidents</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">{queue.length}</p>
          </div>
          <div className="card border-red-700/60 p-4">
            <p className="text-xs text-red-300">Active Emergency Escalations</p>
            <p className="mt-1 font-mono text-2xl font-bold text-red-400">{emergencyCount}</p>
          </div>
          <div className="card border-amber-700/60 p-4">
            <p className="text-xs text-amber-300">High Risk / Low Confidence (Needs Verification)</p>
            <p className="mt-1 font-mono text-2xl font-bold text-amber-300">{highRiskLowConfCount}</p>
          </div>
        </div>

        {/* Filters */}
        <div className="card flex flex-wrap items-center gap-3 p-4">
          <SlidersHorizontal className="h-4 w-4 text-emerald-400" />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadQueue();
            }}
            className="flex flex-1 items-center gap-2"
          >
            <div className="relative min-w-[200px] max-w-xs flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-emerald-300/60" />
              <input
                type="search"
                className="input-field pl-9"
                placeholder="Search ID, title, locality..."
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              />
            </div>
            <button type="submit" className="btn-secondary text-xs">
              Filter
            </button>
          </form>

          <select
            aria-label="Filter by department"
            className="input-field w-auto"
            value={filters.department_id}
            onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value }))}
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by jurisdiction"
            className="input-field w-auto"
            value={filters.jurisdiction_id}
            onChange={(e) => setFilters((f) => ({ ...f, jurisdiction_id: e.target.value }))}
          >
            <option value="">All Jurisdictions</option>
            {jurisdictions.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by category"
            className="input-field w-auto"
            value={filters.category_id}
            onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            className="input-field w-auto"
            value={filters.priority_level}
            onChange={(e) => setFilters((f) => ({ ...f, priority_level: e.target.value }))}
          >
            <option value="">All Priorities</option>
            <option value="emergency">Emergency</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>

        {/* Ranked Queue Cards */}
        {loading ? (
          <p className="text-sm text-emerald-200/75">Computing explainable priority queue...</p>
        ) : queue.length === 0 ? (
          <div className="card p-8 text-center text-sm text-emerald-200/75">
            No active issues match your filters.
          </div>
        ) : (
          <div className="space-y-4">
            {queue.map((item, index) => {
              const breakdown = item.latest_assessment?.calculation_breakdown || {};
              const reasons = item.latest_assessment?.explanation_reasons || [];
              const factorEntries = Object.entries(breakdown).filter(
                ([k]) =>
                  ![
                    'unknown_factors',
                    'evidence_confidence_factors',
                    'category_profile',
                    'distinct_citizen_confirmations',
                    'total_reports',
                  ].includes(k)
              );

              return (
                <div
                  key={item.id}
                  className={`card p-5 ${item.is_emergency ? 'border-l-4 border-l-red-500' : ''}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-emerald-900 px-2 py-0.5 font-mono text-xs font-bold text-emerald-200">
                          Rank #{index + 1}
                        </span>
                        <span className="font-mono text-xs font-bold text-emerald-400">
                          {item.issue_code}
                        </span>
                        {item.is_demo_data && <DemoBadge />}
                        <PriorityBadge level={item.priority_level} isEmergency={item.is_emergency} />
                        <StatusBadge status={item.status} />
                        <ConfirmationEligibilityBadge
                          eligible={item.eligible_for_government_review}
                          distinctConfirmations={item.distinct_citizen_confirmations ?? 0}
                        />
                        {item.is_emergency && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-red-400/70 bg-red-500/20 px-2.5 py-0.5 text-[11px] font-bold uppercase text-red-200">
                            <Siren className="h-3 w-3" />
                            Emergency Escalated
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-white">{item.title}</h3>
                      <p className="text-xs text-emerald-200/80">
                        {item.category?.name} • {item.locality || item.address || 'Mangalore'} (
                        {item.jurisdiction?.name || item.ward || 'MCC'}) • Dept:{' '}
                        <strong className="text-white">{item.department?.name || 'Unassigned'}</strong> •{' '}
                        {item.report_count ?? 1} citizen report(s) /{' '}
                        <strong className="text-emerald-300">
                          {item.distinct_citizen_confirmations ?? 0} distinct confirmation(s)
                        </strong>
                      </p>
                      {item.is_emergency && item.emergency_reason && (
                        <p className="text-xs text-red-300">
                          <strong>Escalation Trigger:</strong> {item.emergency_reason}
                        </p>
                      )}
                    </div>

                    {/* Separated Infrastructure Risk vs Evidence Confidence */}
                    <div className="flex flex-wrap items-center gap-5">
                      <div className="w-36">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[11px] uppercase text-emerald-300/75">
                            Infrastructure Risk
                          </span>
                          <span className="font-mono text-lg font-bold text-white">
                            {item.risk_score}
                          </span>
                        </div>
                        <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-emerald-950">
                          <div
                            className={`h-full rounded-full ${
                              item.is_emergency || item.risk_score >= 82
                                ? 'bg-red-500'
                                : item.risk_score >= 65
                                ? 'bg-amber-400'
                                : 'bg-emerald-400'
                            }`}
                            style={{ width: `${Math.min(100, Number(item.risk_score || 0))}%` }}
                          />
                        </div>
                      </div>

                      <div className="w-36">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[11px] uppercase text-sky-300/80">
                            Evidence Confidence
                          </span>
                          <span className="font-mono text-lg font-bold text-sky-300">
                            {item.evidence_confidence}%
                          </span>
                        </div>
                        <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-emerald-950">
                          <div
                            className="h-full rounded-full bg-sky-400"
                            style={{
                              width: `${Math.min(100, Number(item.evidence_confidence || 0))}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Explainability Breakdown */}
                  <div className="mt-4 grid gap-4 rounded-xl border border-emerald-800/60 bg-[#071c12] p-4 lg:grid-cols-2">
                    <div>
                      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                        <BrainCircuit className="h-3.5 w-3.5" />
                        Why This Ranking? (Recommended:{' '}
                        {(item.recommended_action || 'review').replace(/_/g, ' ')})
                      </p>
                      {reasons.length > 0 ? (
                        <ul className="list-inside list-disc space-y-0.5 text-xs text-emerald-100/90">
                          {reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-emerald-200/70">
                          Baseline weighted calculation applied.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {factorEntries.map(([k, v]) => (
                          <div
                            key={k}
                            className="rounded border border-emerald-800/70 bg-[#04110b] px-2.5 py-1 text-xs"
                          >
                            <span className="capitalize text-emerald-300/75">
                              {k.replace(/_/g, ' ')}:{' '}
                            </span>
                            <span className="font-mono font-semibold text-white">
                              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </span>
                          </div>
                        ))}
                      </div>
                      {item.unknown_factors?.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-300/90">
                          <HelpCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Unknown measurements:{' '}
                            {item.unknown_factors
                              .map((u) => u.factor.replace(/_/g, ' '))
                              .join(', ')}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openDetailsModal(item)}
                      className="btn-secondary py-1.5 text-xs"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Scoring Details &amp; History
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRecalculate(item.id)}
                      className="btn-secondary py-1.5 text-xs"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Recalculate
                    </button>
                    {canAct && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEscalateTarget(item);
                            setEscalateForm({
                              action: item.is_emergency ? 'acknowledge' : 'escalate',
                              reason: '',
                            });
                          }}
                          className="btn-secondary py-1.5 text-xs text-red-300"
                        >
                          <Siren className="h-3.5 w-3.5" />
                          {item.is_emergency ? 'Manage Escalation' : 'Manual Escalate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOverrideTarget(item);
                            setOverrideForm({
                              risk_score: item.risk_score,
                              priority_level: item.priority_level,
                              recommended_action: item.recommended_action,
                              reason: '',
                            });
                          }}
                          className="btn-secondary py-1.5 text-xs text-amber-300"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Authorized Override
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Factor Breakdown & Assessment History Modal */}
      {detailTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[88vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono font-bold text-emerald-400">
                  {detailTarget.issue_code} •{' '}
                  {detailTarget.latest_assessment?.calculation_breakdown?.category_profile ||
                    detailTarget.category?.name}
                </span>
                <h3 className="text-base font-bold text-white">{detailTarget.title}</h3>
              </div>
              <button type="button" onClick={() => setDetailTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-800/70 bg-[#071c12] p-3">
                <p className="text-[11px] uppercase text-emerald-300/75">Infrastructure Risk Score</p>
                <p className="mt-1 font-mono text-2xl font-bold text-white">
                  {detailTarget.risk_score}/100
                </p>
              </div>
              <div className="rounded-lg border border-sky-800/70 bg-[#071c12] p-3">
                <p className="text-[11px] uppercase text-sky-300/80">Evidence Confidence Score</p>
                <p className="mt-1 font-mono text-2xl font-bold text-sky-300">
                  {detailTarget.evidence_confidence}%
                </p>
              </div>
            </div>

            {detailTarget.unknown_factors?.length > 0 && (
              <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-3">
                <p className="mb-1 font-semibold text-amber-300">
                  Unavailable / Unknown Domain Information
                </p>
                <ul className="list-inside list-disc space-y-0.5 text-amber-100/90">
                  {detailTarget.unknown_factors.map((u, idx) => (
                    <li key={idx}>
                      <strong>{u.factor.replace(/_/g, ' ')}:</strong> {u.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <h4 className="mb-2 font-semibold text-white">
                Scoring &amp; Escalation History ({detailHistory.assessments.length})
              </h4>
              {detailHistory.assessments.length === 0 ? (
                <p className="text-emerald-200/70">No historical snapshots recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {detailHistory.assessments.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-lg border border-emerald-900/60 bg-[#071c12] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-emerald-300">
                          {a.scoring_version} {a.is_override ? '• MANUAL DECISION' : ''}
                        </span>
                        <span className="text-emerald-200/70">
                          {new Date(a.assessed_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-emerald-100">
                        Risk: <strong>{a.risk_score}</strong> • Confidence:{' '}
                        <strong>{a.evidence_confidence}%</strong> • Priority:{' '}
                        <strong className="uppercase">{a.priority_level}</strong>
                      </p>
                      {a.override_reason && (
                        <p className="mt-1 text-amber-200">Reason: {a.override_reason}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manual Emergency Escalation Modal */}
      {escalateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={submitEscalation} className="card w-full max-w-md space-y-3 p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Emergency Escalation: {escalateTarget.issue_code}
              </h3>
              <button type="button" onClick={() => setEscalateTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Action</label>
              <select
                className="input-field"
                value={escalateForm.action}
                onChange={(e) => setEscalateForm((f) => ({ ...f, action: e.target.value }))}
              >
                <option value="escalate">Escalate to Emergency Hazard</option>
                {escalateTarget.is_emergency && (
                  <>
                    <option value="acknowledge">Acknowledge Active Emergency</option>
                    <option value="clear">Clear Emergency Escalation</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                Mandatory Official Justification *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                placeholder="Document public safety condition or verification decision..."
                value={escalateForm.reason}
                onChange={(e) => setEscalateForm((f) => ({ ...f, reason: e.target.value }))}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEscalateTarget(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn-danger">
                Confirm Escalation Action
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Override Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card w-full max-w-md p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Override Priority: {overrideTarget.issue_code}
              </h3>
              <button type="button" onClick={() => setOverrideTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <form onSubmit={submitOverride} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Updated Risk Score (0-100)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  className="input-field"
                  value={overrideForm.risk_score}
                  onChange={(e) => setOverrideForm((f) => ({ ...f, risk_score: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Priority Level
                </label>
                <select
                  className="input-field"
                  value={overrideForm.priority_level}
                  onChange={(e) =>
                    setOverrideForm((f) => ({ ...f, priority_level: e.target.value }))
                  }
                >
                  <option value="emergency">Emergency</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Recommended Action
                </label>
                <select
                  className="input-field"
                  value={overrideForm.recommended_action}
                  onChange={(e) =>
                    setOverrideForm((f) => ({ ...f, recommended_action: e.target.value }))
                  }
                >
                  <option value="immediate_safety_escalation">Immediate Safety Escalation</option>
                  <option value="urgent_verification">Urgent Verification</option>
                  <option value="priority_repair">Priority Repair</option>
                  <option value="scheduled_maintenance">Scheduled Maintenance</option>
                  <option value="routine_monitoring">Routine Monitoring</option>
                  <option value="request_additional_evidence">Request Additional Evidence</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Mandatory Audit Reason *
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={10}
                  className="input-field"
                  placeholder="Explain engineering or safety justification for overriding the automatic score..."
                  value={overrideForm.reason}
                  onChange={(e) => setOverrideForm((f) => ({ ...f, reason: e.target.value }))}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOverrideTarget(null)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save Override
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </GovShell>
  );
}
