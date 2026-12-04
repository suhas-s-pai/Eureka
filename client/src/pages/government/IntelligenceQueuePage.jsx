import { useEffect, useState } from 'react';
import { BrainCircuit, RefreshCw, SlidersHorizontal, ShieldAlert, X } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { PriorityBadge, StatusBadge, DemoBadge } from '../../components/StatusBadge';

export default function IntelligenceQueuePage() {
  const toast = useToast();
  const { profile } = useAuth();
  const [queue, setQueue] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [filters, setFilters] = useState({ department_id: '', category_id: '', priority_level: '' });
  const [loading, setLoading] = useState(true);
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideForm, setOverrideForm] = useState({
    risk_score: 85,
    priority_level: 'high',
    recommended_action: 'priority_repair',
    reason: '',
  });

  const canOverride = ['government_admin', 'department_officer'].includes(profile?.role);

  const loadQueue = () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (filters.department_id) params.append('department_id', filters.department_id);
    if (filters.category_id) params.append('category_id', filters.category_id);
    if (filters.priority_level) params.append('priority_level', filters.priority_level);

    api
      .get(`/intelligence/queue?${params.toString()}`)
      .then((res) => setQueue(res.data.data.queue || []))
      .catch((err) => toast.error(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    Promise.all([api.get('/reference/departments'), api.get('/reference/categories')]).then(
      ([dRes, cRes]) => {
        setDepartments(dRes.data.data.departments || []);
        setCategories(cRes.data.data.categories || []);
      }
    );
  }, []);

  useEffect(() => {
    loadQueue();
  }, [filters]);

  const handleRecalculate = async (issueId) => {
    try {
      await api.post(`/intelligence/recalculate/${issueId}`);
      toast.success('Risk & confidence recalculated');
      loadQueue();
    } catch (err) {
      toast.error(err.message);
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

  return (
    <GovShell
      title="Infrastructure Intelligence & Explainable Priority Queue"
      subtitle="Automatic category-specific risk scoring, separated evidence confidence, and emergency escalation"
    >
      <div className="space-y-6">
        {/* Filters */}
        <div className="card flex flex-wrap items-center gap-3 p-4">
          <SlidersHorizontal className="h-4 w-4 text-forest-800" />
          <select
            className="input-field w-auto"
            value={filters.department_id}
            onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value }))}
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <select
            className="input-field w-auto"
            value={filters.category_id}
            onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select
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
          <p className="text-sm text-stone-500">Computing explainable priority queue...</p>
        ) : queue.length === 0 ? (
          <div className="card p-8 text-center text-sm text-stone-500">No active issues match your filters.</div>
        ) : (
          <div className="space-y-4">
            {queue.map((item, index) => {
              const breakdown = item.latest_assessment?.calculation_breakdown || {};
              const reasons = item.latest_assessment?.explanation_reasons || [];
              return (
                <div
                  key={item.id}
                  className={`card p-5 ${item.is_emergency ? 'border-l-4 border-l-red-600' : ''}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-forest-950 px-2 py-0.5 font-mono text-xs font-bold text-white">
                          Rank #{index + 1}
                        </span>
                        <span className="font-mono text-xs font-bold text-forest-800">{item.issue_code}</span>
                        {item.is_demo_data && <DemoBadge />}
                        <PriorityBadge level={item.priority_level} isEmergency={item.is_emergency} />
                        <StatusBadge status={item.status} />
                      </div>
                      <h3 className="text-base font-bold text-charcoal">{item.title}</h3>
                      <p className="text-xs text-stone-600">
                        {item.category?.name} • {item.locality || 'Mangalore'} ({item.ward || 'MCC'}) • Dept:{' '}
                        <strong>{item.department?.name || 'Unassigned'}</strong> • {item.report_count} report(s)
                      </p>
                    </div>

                    <div className="flex items-center gap-5">
                      <div className="w-28">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[11px] uppercase text-stone-500">Risk</span>
                          <span className="font-mono text-lg font-bold text-forest-900">{item.risk_score}</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                          <div
                            className={`h-full rounded-full ${
                              item.is_emergency || item.risk_score >= 85
                                ? 'bg-red-600'
                                : item.risk_score >= 65
                                ? 'bg-amber-500'
                                : 'bg-forest-700'
                            }`}
                            style={{ width: `${Math.min(100, Number(item.risk_score))}%` }}
                          />
                        </div>
                      </div>
                      <div className="w-28">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[11px] uppercase text-stone-500">Confidence</span>
                          <span className="font-mono text-base font-semibold text-charcoal">
                            {item.evidence_confidence}%
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                          <div
                            className="h-full rounded-full bg-sky-600"
                            style={{ width: `${Math.min(100, Number(item.evidence_confidence))}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Explainability Breakdown */}
                  <div className="mt-4 grid gap-4 rounded-lg border border-stone-200 bg-stone-50 p-3.5 lg:grid-cols-2">
                    <div>
                      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-charcoal">
                        <BrainCircuit className="h-3.5 w-3.5 text-forest-800" />
                        Why This Ranking? (Recommended: {item.recommended_action.replace(/_/g, ' ')})
                      </p>
                      {reasons.length > 0 ? (
                        <ul className="list-inside list-disc space-y-0.5 text-xs text-stone-700">
                          {reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-stone-500">Baseline weighted calculation applied.</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {Object.entries(breakdown).map(([k, v]) => (
                        <div key={k} className="rounded border border-stone-200 bg-white px-2.5 py-1 text-xs">
                          <span className="capitalize text-stone-500">{k}: </span>
                          <span className="font-mono font-semibold text-charcoal">{String(v)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => handleRecalculate(item.id)}
                      className="btn-secondary py-1.5 text-xs"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Recalculate
                    </button>
                    {canOverride && (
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
                        className="btn-secondary py-1.5 text-xs text-amber-800"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Authorized Override
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Override Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 p-4">
          <div className="card w-full max-w-md p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-charcoal">
                Override Priority: {overrideTarget.issue_code}
              </h3>
              <button type="button" onClick={() => setOverrideTarget(null)}>
                <X className="h-5 w-5 text-stone-400" />
              </button>
            </div>
            <form onSubmit={submitOverride} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Updated Risk Score (0-100)</label>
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
                <label className="mb-1 block text-xs font-medium text-stone-600">Priority Level</label>
                <select
                  className="input-field"
                  value={overrideForm.priority_level}
                  onChange={(e) => setOverrideForm((f) => ({ ...f, priority_level: e.target.value }))}
                >
                  <option value="emergency">Emergency</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Mandatory Audit Reason *</label>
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
                <button type="button" onClick={() => setOverrideTarget(null)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save Override &amp; Audit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </GovShell>
  );
}
