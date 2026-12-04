import { useEffect, useState } from 'react';
import { ShieldBan, CheckCircle2, ClipboardList, X } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

export default function FieldEngineersPage() {
  const toast = useToast();
  const [engineers, setEngineers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [blockTarget, setBlockTarget] = useState(null);
  const [blockReason, setBlockReason] = useState('');

  const load = () => {
    api.get('/admin/engineers').then((res) => setEngineers(res.data.data.engineers || []));
    api.get('/inspections/requests').then((res) => setRequests(res.data.data.requests || []));
  };

  useEffect(load, []);

  const handleBlockSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.patch(`/admin/engineers/${blockTarget.id}/block`, {
        block: true,
        reason: blockReason,
      });
      toast.success(`${blockTarget.full_name} has been blocked`);
      setBlockTarget(null);
      setBlockReason('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleReactivate = async (eng) => {
    try {
      await api.patch(`/admin/engineers/${eng.id}/block`, {
        block: false,
        reason: 'Reactivated by Government Administrator',
      });
      toast.success(`${eng.full_name} reactivated`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <GovShell
      title="Field Engineers & Verification Control"
      subtitle="Manage field engineer availability, verification requests, and account blocking"
    >
      <div className="space-y-6">
        <div className="card overflow-hidden">
          <div className="border-b border-emerald-800/60 px-5 py-3">
            <h3 className="text-sm font-bold text-white">Registered Field Engineers &amp; Inspectors</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                <tr>
                  <th className="px-4 py-3">Engineer</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Assignments</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Block Reason</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-900/50">
                {engineers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-emerald-200/70">
                      No field engineers provisioned yet. Provision them in Users &amp; Access.
                    </td>
                  </tr>
                ) : (
                  engineers.map((eng) => {
                    const isBlocked = eng.account_status !== 'active';
                    return (
                      <tr key={eng.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-white">{eng.full_name}</p>
                          <p className="text-emerald-200/70">{eng.email}</p>
                        </td>
                        <td className="px-4 py-3 capitalize">{eng.role.replace(/_/g, ' ')}</td>
                        <td className="px-4 py-3 font-mono">
                          {eng.assignments_pending} pending / {eng.assignments_total} total
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                              isBlocked ? 'bg-red-500/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {isBlocked ? 'Blocked' : 'Active'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-emerald-200/75">{eng.block_reason || '—'}</td>
                        <td className="px-4 py-3 text-right">
                          {isBlocked ? (
                            <button
                              type="button"
                              onClick={() => handleReactivate(eng)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500 px-3 py-1 text-xs font-semibold text-forest-950 hover:bg-emerald-400"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Reactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setBlockTarget(eng)}
                              className="inline-flex items-center gap-1 rounded bg-red-600/90 px-3 py-1 text-xs font-semibold text-white hover:bg-red-500"
                            >
                              <ShieldBan className="h-3.5 w-3.5" />
                              Block Engineer
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Verification Requests History */}
        <div className="card p-5">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-white">
            <ClipboardList className="h-4 w-4 text-emerald-400" />
            Field Verification Requests ({requests.length})
          </h3>
          <div className="space-y-3">
            {requests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-800/60 bg-[#071c12] p-3.5 text-xs">
                <div>
                  <span className="font-mono font-bold text-emerald-400">{r.master_issue?.issue_code}</span>
                  <span className="ml-2 font-semibold text-white">{r.master_issue?.title}</span>
                  <p className="mt-1 text-emerald-200/75">
                    Assigned to: <strong>{r.engineer?.full_name}</strong> • Reason: {r.reason}
                  </p>
                </div>
                <span className="rounded-full bg-emerald-900 px-2.5 py-0.5 font-semibold uppercase text-emerald-300">
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {blockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleBlockSubmit} className="card w-full max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Block Field Engineer: {blockTarget.full_name}</h3>
              <button type="button" onClick={() => setBlockTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <p className="text-xs text-emerald-200/80">
              Blocking suspends access without deleting historical inspection records.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Reason for Blocking *</label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                placeholder="e.g., Inactive for 30 days or verification discrepancy..."
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBlockTarget(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-danger">
                Confirm Block
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
