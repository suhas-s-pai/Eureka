import { useEffect, useState } from 'react';
import GovShell from './GovShell';
import api from '../../services/api';

export default function AuditLogsPage() {
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    api.get('/audit').then((res) => setLogs(res.data.data.logs || []));
  }, []);

  return (
    <GovShell
      title="Immutable Audit & Transparency Trail"
      subtitle="Read-only record of priority overrides, work orders, inspections, and access changes"
    >
      <div className="card overflow-hidden">
        <div className="divide-y divide-stone-100 md:hidden">
          {logs.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-stone-500">No audit entries recorded yet.</p>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="space-y-1 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-forest-800">{l.action}</span>
                  <span className="font-mono text-[11px] text-stone-500">
                    {new Date(l.created_at).toLocaleDateString()}
                  </span>
                </div>
                <p className="font-medium text-charcoal">
                  {l.user_email} ({l.user_role})
                </p>
                <p className="text-stone-600">{l.reason || '—'}</p>
              </div>
            ))
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-stone-200 bg-stone-50 font-semibold uppercase text-stone-600">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Reason / Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                    No audit entries recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-stone-50">
                    <td className="px-4 py-3 font-mono text-stone-500">
                      {new Date(l.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-charcoal">{l.user_email}</span>
                      <span className="block capitalize text-stone-500">{l.user_role}</span>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-forest-800">{l.action}</td>
                    <td className="px-4 py-3 capitalize">{l.entity_type}</td>
                    <td className="max-w-md px-4 py-3 text-stone-700">{l.reason || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </GovShell>
  );
}
