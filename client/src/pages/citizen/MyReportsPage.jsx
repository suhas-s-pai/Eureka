import { useEffect, useState } from 'react';
import { Eye, X } from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { useRealtimeRefresh } from '../../contexts/RealtimeContext';
import { PriorityBadge, StatusBadge } from '../../components/StatusBadge';

export default function MyReportsPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);

  const openReportDetail = async (report) => {
    setSelected(report);
    try {
      const { data } = await api.get(`/reports/${report.id}`);
      if (data?.data?.report) {
        setSelected(data.data.report);
      }
    } catch {
      // Keep list preview if detailed fetch fails
    }
  };

  const loadMyReports = (silent = false) => {
    if (!silent) setLoading(true);
    api
      .get('/reports/my')
      .then((res) => setReports(res.data.data.reports || []))
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    loadMyReports(false);
  }, []);

  useRealtimeRefresh(
    ['reports', 'master_issues', 'community_verification_votes', 'notifications'],
    () => loadMyReports(true),
    [],
    { debounceMs: 300 }
  );

  return (
    <CitizenShell title="My Submitted Reports" subtitle="Track status, priority, and linked Master Issues">
      <div className="card overflow-hidden">
        {/* Mobile Card View */}
        <div className="divide-y divide-stone-100 md:hidden">
          {loading ? (
            <p className="px-4 py-8 text-center text-sm text-stone-500">Loading your reports...</p>
          ) : reports.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-stone-500">
              You have not submitted any infrastructure reports yet.
            </p>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-forest-800">{r.report_code}</span>
                  <StatusBadge status={r.master_issue?.status || r.status} />
                </div>
                <p className="text-sm font-semibold text-charcoal">{r.category?.name}</p>
                <p className="text-xs text-stone-500">
                  {r.locality || r.address || 'Mangalore'} • {new Date(r.created_at).toLocaleDateString()}
                </p>
                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-stone-600">{r.master_issue?.issue_code || '—'}</span>
                    <PriorityBadge level={r.master_issue?.priority_level} />
                  </div>
                  <button
                    type="button"
                    onClick={() => openReportDetail(r)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-charcoal hover:bg-stone-100"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View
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
                <th className="px-4 py-3">Report ID</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Master Issue</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-stone-500">
                    Loading your reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-stone-500">
                    You have not submitted any infrastructure reports yet.
                  </td>
                </tr>
              ) : (
                reports.map((r) => (
                  <tr key={r.id} className="hover:bg-stone-50">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-forest-800">{r.report_code}</td>
                    <td className="px-4 py-3 font-medium text-charcoal">{r.category?.name}</td>
                    <td className="px-4 py-3 text-stone-600">{r.locality || r.address || 'Mangalore'}</td>
                    <td className="px-4 py-3 text-xs text-stone-500">
                      {new Date(r.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{r.master_issue?.issue_code || '—'}</td>
                    <td className="px-4 py-3">
                      <PriorityBadge level={r.master_issue?.priority_level} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.master_issue?.status || r.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openReportDetail(r)}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-medium text-charcoal hover:bg-stone-100"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[88vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-semibold text-emerald-400">{selected.report_code}</span>
                <h3 className="text-lg font-bold text-white">{selected.title || selected.category?.name}</h3>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="text-emerald-300 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Live Track Status Timeline */}
            {(() => {
              const st = selected.master_issue?.status || selected.status;
              const stages = [
                { key: 'report_submitted', label: 'Report Submitted' },
                { key: 'community_verification', label: 'Awaiting 2nd Citizen Confirmation' },
                { key: 'under_analysis', label: 'Forwarded to Government Review' },
                { key: 'verified', label: 'Verified by Government Official' },
                { key: 'assignment', label: 'Repair Team / Field Engineer Assigned' },
                { key: 'in_progress', label: 'Repair Work In Progress' },
                { key: 'awaiting_repair_verification', label: 'Completion Proof Submitted' },
                { key: 'resolved', label: 'Government Approved & Resolved' },
              ];
              const stageMap = {
                report_submitted: 0,
                community_verification: 1,
                under_analysis: 2,
                awaiting_verification: 2,
                verified: 3,
                prioritised: 3,
                repair_requested: 4,
                quotation_submitted: 4,
                quotation_approved: 4,
                inspection_assigned: 4,
                inspection_submitted: 4,
                work_order_created: 4,
                assigned: 4,
                in_progress: 5,
                repair_completed: 6,
                awaiting_repair_verification: 6,
                resolved: 7,
              };
              const activeIdx = stageMap[st] ?? 1;
              return (
                <div className="mt-4 space-y-3">
                  {(st === 'community_verification' || !selected.master_issue_id) && (
                    <div className="rounded-lg border border-amber-500/50 bg-amber-950/40 p-3 text-xs text-amber-200">
                      Your report is recorded and visible here. Kudla Nirmaan requires confirmation from at least <strong>2 distinct citizens</strong> for the same incident before forwarding it to the government queue.
                    </div>
                  )}
                  <div className="rounded-lg border border-emerald-800/70 bg-[#071c12] p-3.5">
                    <p className="mb-2 text-xs font-bold uppercase text-emerald-400">Live Status Timeline</p>
                    <div className="space-y-1.5 text-xs">
                      {stages.map((s, i) => (
                        <div key={s.key} className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              i <= activeIdx ? 'bg-emerald-400' : 'bg-emerald-900'
                            }`}
                          />
                          <span className={i <= activeIdx ? 'font-semibold text-white' : 'text-emerald-200/45'}>
                            {s.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="mt-4 space-y-3 text-sm text-emerald-100/85">
              <p><strong>Location:</strong> {selected.address || selected.locality || 'Mangalore'}</p>
              <p><strong>Description:</strong> {selected.description}</p>
              <p><strong>Linked Master Issue:</strong> {selected.master_issue?.issue_code || 'Pending'} (Risk: {selected.master_issue?.risk_score ?? '—'}/100)</p>
              {selected.media?.length > 0 && (
                <div>
                  <p className="mb-2 font-semibold text-white">Uploaded Photographs:</p>
                  <div className="grid grid-cols-2 gap-2">
                    {selected.media.map((m) => (
                      <img key={m.id} src={m.public_url} alt={m.file_name} className="h-32 w-full rounded-lg object-cover" />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </CitizenShell>
  );
}
