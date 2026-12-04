import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, Eye, X } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';

export default function WorkOrdersPage() {
  const toast = useToast();
  const [workOrders, setWorkOrders] = useState([]);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [decision, setDecision] = useState('approved_resolved');
  const [observations, setObservations] = useState('');

  const loadAll = () => {
    api.get('/work-orders').then((res) => setWorkOrders(res.data.data.work_orders || []));
  };

  useEffect(loadAll, []);

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/work-orders/${reviewTarget.id}/verify`, {
        verification_status: decision,
        observations,
      });
      toast.success(
        decision === 'approved_resolved'
          ? 'Completion approved! Issue resolved, citizen notified & reward credited.'
          : 'Completion rejected and returned to maintenance team.'
      );
      setReviewTarget(null);
      setObservations('');
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const pendingApprovals = workOrders.filter((w) =>
    ['awaiting_government_approval', 'awaiting_repair_verification', 'work_submitted'].includes(w.status)
  );

  return (
    <GovShell
      title="Work Orders & Government Completion Approval"
      subtitle="Review submitted before/after evidence, approve completed repairs, or reject & reopen"
    >
      <div className="space-y-6">
        {/* Pending Government Approvals */}
        {pendingApprovals.length > 0 && (
          <div className="card border-amber-500/60 p-5">
            <h3 className="mb-3 text-sm font-bold text-amber-300">
              Pending Government Completion Approvals ({pendingApprovals.length})
            </h3>
            <div className="space-y-3">
              {pendingApprovals.map((wo) => (
                <div
                  key={wo.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-800 bg-[#071c12] p-4"
                >
                  <div>
                    <span className="font-mono text-xs font-bold text-emerald-400">
                      {wo.work_order_code} • {wo.master_issue?.issue_code}
                    </span>
                    <p className="text-sm font-semibold text-white">{wo.title}</p>
                    <p className="text-xs text-emerald-200/75">
                      Team: {wo.assignments?.[0]?.team?.name || 'Assigned Team'} • Locality: {wo.master_issue?.locality}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReviewTarget(wo);
                      setDecision('approved_resolved');
                    }}
                    className="btn-primary text-xs"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Review Completion Proof
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* All Work Orders Table */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                <tr>
                  <th className="px-4 py-3">Work Order ID</th>
                  <th className="px-4 py-3">Issue ID</th>
                  <th className="px-4 py-3">Work Description</th>
                  <th className="px-4 py-3">Assigned Team</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-900/50">
                {workOrders.map((wo) => (
                  <tr key={wo.id} className="hover:bg-emerald-900/20">
                    <td className="px-4 py-3 font-mono font-bold text-emerald-400">{wo.work_order_code}</td>
                    <td className="px-4 py-3 font-mono">{wo.master_issue?.issue_code}</td>
                    <td className="max-w-xs px-4 py-3">
                      <p className="truncate font-semibold text-white">{wo.title}</p>
                      <p className="truncate text-emerald-200/70">{wo.master_issue?.locality}</p>
                    </td>
                    <td className="px-4 py-3">{wo.assignments?.[0]?.team?.name || '—'}</td>
                    <td className="px-4 py-3 font-mono">{wo.target_completion_date || '—'}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={wo.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTarget(wo);
                          setDecision('approved_resolved');
                        }}
                        className="rounded border border-emerald-700 px-2.5 py-1 text-xs font-medium text-emerald-100 hover:bg-emerald-900"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Government Completion Review Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleReviewSubmit} className="card max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">
                  {reviewTarget.work_order_code} • {reviewTarget.master_issue?.issue_code}
                </span>
                <h3 className="text-lg font-bold text-white">Government Completion Verification</h3>
              </div>
              <button type="button" onClick={() => setReviewTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            {(() => {
              const latestProgress = (reviewTarget.progress || []).sort(
                (a, b) => new Date(b.created_at) - new Date(a.created_at)
              )[0];
              const citizenPhoto = reviewTarget.master_issue?.media?.find((m) => m.media_type === 'evidence')?.public_url;
              const beforePhoto = latestProgress?.before_media_urls?.[0];
              const duringPhoto = latestProgress?.during_media_urls?.[0];
              const afterPhoto = latestProgress?.after_media_urls?.[0];

              return (
                <div className="space-y-3 rounded-lg border border-emerald-800/70 bg-[#071c12] p-4 text-xs">
                  <p className="font-semibold text-white">{reviewTarget.title}</p>
                  <p className="text-emerald-200/80">
                    Worker Notes: {latestProgress?.status_note || 'No completion notes submitted yet.'}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="mb-1 text-[11px] text-emerald-300/75">Original Citizen Photo</p>
                      {citizenPhoto ? (
                        <img src={citizenPhoto} alt="Citizen" className="h-28 w-full rounded object-cover" />
                      ) : (
                        <div className="flex h-28 items-center justify-center rounded bg-emerald-950 text-emerald-500">None</div>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-[11px] text-emerald-300/75">Before Repair Photo</p>
                      {beforePhoto ? (
                        <img src={beforePhoto} alt="Before" className="h-28 w-full rounded object-cover" />
                      ) : (
                        <div className="flex h-28 items-center justify-center rounded bg-emerald-950 text-emerald-500">None</div>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-[11px] text-emerald-300/75">During Repair Photo</p>
                      {duringPhoto ? (
                        <img src={duringPhoto} alt="During" className="h-28 w-full rounded object-cover" />
                      ) : (
                        <div className="flex h-28 items-center justify-center rounded bg-emerald-950 text-emerald-500">None</div>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-[11px] text-emerald-300/75">After Completion Photo</p>
                      {afterPhoto ? (
                        <img src={afterPhoto} alt="After" className="h-28 w-full rounded object-cover" />
                      ) : (
                        <div className="flex h-28 items-center justify-center rounded bg-emerald-950 text-emerald-500">None</div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Decision *</label>
              <select
                className="input-field"
                value={decision}
                onChange={(e) => setDecision(e.target.value)}
              >
                <option value="approved_resolved">Approve Completion → Resolve Issue &amp; Award Citizen Points</option>
                <option value="rejected_reopen">Reject Completion → Return to Team / Reopen</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                Verification Observations / Rejection Reason *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                placeholder="Enter inspection approval remarks or rejection reason..."
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReviewTarget(null)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="submit"
                className={decision === 'approved_resolved' ? 'btn-primary' : 'btn-danger'}
              >
                {decision === 'approved_resolved' ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Approve &amp; Resolve
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4" />
                    Reject &amp; Reopen
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
