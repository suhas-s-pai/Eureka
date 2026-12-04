import { useEffect, useState } from 'react';
import { Search, Eye, X, ChevronLeft, ChevronRight } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { PriorityBadge, StatusBadge, DemoBadge } from '../../components/StatusBadge';

export default function IssueManagementPage() {
  const toast = useToast();
  const [issues, setIssues] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);

  const loadIssues = (page = 1) => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: '15' });
    if (search.trim()) params.append('search', search.trim());
    if (statusFilter) params.append('status', statusFilter);

    api
      .get(`/issues?${params.toString()}`)
      .then((res) => {
        setIssues(res.data.data.issues || []);
        setPagination(res.data.data.pagination || { page: 1, totalPages: 1, total: 0 });
      })
      .catch((err) => toast.error(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadIssues(1);
  }, [statusFilter]);

  const openDetail = async (id) => {
    try {
      const { data } = await api.get(`/issues/${id}`);
      setDetail(data.data);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <GovShell
      title="Infrastructure Issue Management"
      subtitle="Consolidated Master Issues, supporting evidence, and maintenance status"
    >
      <div className="space-y-4">
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadIssues(1);
            }}
            className="flex flex-1 items-center gap-2"
          >
            <div className="relative max-w-sm flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-stone-400" />
              <input
                type="text"
                className="input-field pl-9"
                placeholder="Search KD-code, title, or locality..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-secondary">
              Search
            </button>
          </form>

          <select
            className="input-field w-auto"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Verified/Incoming Statuses</option>
            <option value="under_analysis">Community Verified / Under Analysis</option>
            <option value="awaiting_verification">Awaiting Verification</option>
            <option value="verified">Verified</option>
            <option value="prioritised">Prioritised</option>
            <option value="work_order_created">Work Order Created</option>
            <option value="in_progress">In Progress</option>
            <option value="awaiting_repair_verification">Awaiting Repair Verification</option>
            <option value="resolved">Resolved</option>
            <option value="reopened">Reopened</option>
            <option value="community_verification">Pending Community Verification</option>
          </select>
        </div>

        <div className="card overflow-hidden">
          {/* Mobile Card View */}
          <div className="divide-y divide-stone-100 md:hidden">
            {loading ? (
              <p className="px-4 py-8 text-center text-sm text-stone-500">Loading master issues...</p>
            ) : issues.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-stone-500">No matching master issues found.</p>
            ) : (
              issues.map((i) => (
                <div key={i.id} className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-forest-800">{i.issue_code}</span>
                      {i.is_demo_data && <DemoBadge />}
                    </div>
                    <PriorityBadge level={i.priority_level} isEmergency={i.is_emergency} />
                  </div>
                  <p className="text-sm font-semibold text-charcoal">{i.title}</p>
                  <p className="text-xs text-stone-500">
                    {i.category?.name} • {i.locality || 'Mangalore'} • {i.report_count} report(s)
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-charcoal">Risk {i.risk_score}</span>
                      <StatusBadge status={i.status} />
                    </div>
                    <button
                      type="button"
                      onClick={() => openDetail(i.id)}
                      className="inline-flex items-center gap-1 rounded border border-stone-200 px-3 py-1.5 text-xs font-medium hover:bg-stone-100"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Open
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs font-semibold uppercase text-stone-600">
                <tr>
                  <th className="px-4 py-3">Issue ID</th>
                  <th className="px-4 py-3">Category &amp; Title</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Risk</th>
                  <th className="px-4 py-3">Conf.</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Dept</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Reports</th>
                  <th className="px-4 py-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-stone-500">
                      Loading master issues...
                    </td>
                  </tr>
                ) : issues.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-stone-500">
                      No matching master issues found.
                    </td>
                  </tr>
                ) : (
                  issues.map((i) => (
                    <tr key={i.id} className="hover:bg-stone-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-forest-800">
                        {i.issue_code}
                        {i.is_demo_data && <div className="mt-1"><DemoBadge /></div>}
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <p className="truncate font-medium text-charcoal">{i.title}</p>
                        <p className="text-xs text-stone-500">{i.category?.name}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-stone-600">{i.locality || 'Mangalore'}</td>
                      <td className="px-4 py-3 font-mono text-xs font-bold text-charcoal">{i.risk_score}</td>
                      <td className="px-4 py-3 font-mono text-xs text-stone-600">{i.evidence_confidence}%</td>
                      <td className="px-4 py-3">
                        <PriorityBadge level={i.priority_level} isEmergency={i.is_emergency} />
                      </td>
                      <td className="px-4 py-3 text-xs text-stone-600">{i.department?.code || '—'}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={i.status} />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{i.report_count}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openDetail(i.id)}
                          className="inline-flex items-center gap-1 rounded border border-stone-200 px-2.5 py-1 text-xs font-medium hover:bg-stone-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Open
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-stone-200 bg-stone-50 px-4 py-3 text-xs text-stone-600">
            <span>Total: {pagination.total} Master Issues</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => loadIssues(pagination.page - 1)}
                className="btn-secondary px-2 py-1 text-xs"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span>
                Page {pagination.page} of {Math.max(1, pagination.totalPages)}
              </span>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => loadIssues(pagination.page + 1)}
                className="btn-secondary px-2 py-1 text-xs"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Issue Detail Modal */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 p-4">
          <div className="card max-h-[88vh] w-full max-w-3xl overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-forest-800">{detail.issue.issue_code}</span>
                  <PriorityBadge level={detail.issue.priority_level} isEmergency={detail.issue.is_emergency} />
                  <StatusBadge status={detail.issue.status} />
                </div>
                <h3 className="mt-1 text-lg font-bold text-charcoal">{detail.issue.title}</h3>
              </div>
              <button type="button" onClick={() => setDetail(null)}>
                <X className="h-5 w-5 text-stone-400" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              <p className="text-stone-700">{detail.issue.description}</p>
              <div className="grid gap-3 rounded-lg border border-emerald-800/60 bg-[#071c12] p-3 text-xs sm:grid-cols-3">
                <div><strong>Department:</strong> {detail.issue.department?.name || 'Unassigned'}</div>
                <div><strong>Jurisdiction:</strong> {detail.issue.jurisdiction?.name || '—'}</div>
                <div><strong>Risk / Confidence:</strong> {detail.issue.risk_score} / {detail.issue.evidence_confidence}%</div>
                <div><strong>Address:</strong> {detail.issue.address || detail.issue.locality || 'Mangalore'}</div>
                <div><strong>Coordinates:</strong> {detail.issue.latitude}, {detail.issue.longitude}</div>
                <div><strong>GPS Accuracy:</strong> {detail.issue.gps_accuracy_meters != null ? `±${detail.issue.gps_accuracy_meters}m` : '—'}</div>
                <div><strong>Reported At:</strong> {new Date(detail.issue.first_reported_at).toLocaleString()}</div>
              </div>

              {detail.issue.media?.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase text-emerald-300/75">
                    Submitted Evidence Photographs ({detail.issue.media.length})
                  </h4>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {detail.issue.media.map((m) => (
                      <img key={m.id} src={m.public_url} alt={m.file_name} className="h-28 w-full rounded-lg object-cover" />
                    ))}
                  </div>
                </div>
              )}

              {detail.linked_reports?.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase text-stone-500">
                    Consolidated Reports ({detail.linked_reports.length})
                  </h4>
                  <div className="space-y-2">
                    {detail.linked_reports.map((lr) => (
                      <div key={lr.id} className="rounded border border-stone-200 p-2.5 text-xs">
                        <span className="font-mono font-semibold text-forest-800">{lr.report?.report_code}</span>
                        <span className="ml-2 rounded bg-stone-100 px-1.5 py-0.5 capitalize">{lr.link_type}</span>
                        <p className="mt-1 text-stone-700">{lr.report?.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {detail.evidence_analysis?.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase text-stone-500">
                    AI Evidence Analysis Adapter Logs
                  </h4>
                  {detail.evidence_analysis.map((ea) => (
                    <div key={ea.id} className="rounded border border-stone-200 bg-forest-50/40 p-3 text-xs">
                      <p className="font-semibold capitalize">{ea.outcome.replace(/_/g, ' ')} ({ea.provider})</p>
                      <p className="mt-0.5 text-stone-700">{ea.summary}</p>
                      <p className="mt-1 text-[11px] text-stone-500">{ea.disclaimer}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </GovShell>
  );
}
