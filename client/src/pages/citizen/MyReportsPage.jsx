import { useEffect, useState } from 'react';
import { Eye, X } from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { PriorityBadge, StatusBadge } from '../../components/StatusBadge';

export default function MyReportsPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    api
      .get('/reports/my')
      .then((res) => setReports(res.data.data.reports || []))
      .finally(() => setLoading(false));
  }, []);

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
                    onClick={() => setSelected(r)}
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
                        onClick={() => setSelected(r)}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 p-4">
          <div className="card max-h-[85vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-semibold text-forest-800">{selected.report_code}</span>
                <h3 className="text-lg font-bold text-charcoal">{selected.category?.name}</h3>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="text-stone-400 hover:text-charcoal">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-stone-700">
              <p><strong>Location:</strong> {selected.address || selected.locality || 'Mangalore'}</p>
              <p><strong>Description:</strong> {selected.description}</p>
              <p><strong>Linked Master Issue:</strong> {selected.master_issue?.issue_code || 'Pending'} (Risk: {selected.master_issue?.risk_score ?? '—'}/100)</p>
              <p><strong>Recommended Action:</strong> {(selected.master_issue?.recommended_action || '—').replace(/_/g, ' ')}</p>
              {selected.media?.length > 0 && (
                <div>
                  <p className="mb-2 font-semibold">Uploaded Photographs:</p>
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
