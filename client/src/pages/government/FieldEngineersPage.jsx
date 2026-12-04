import { useEffect, useState } from 'react';
import { ShieldBan, CheckCircle2, ClipboardList, X, MapPin, Camera, FileCheck2, XCircle, Clock } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

const REVIEW_BADGE = {
  pending_verification: 'bg-amber-900/70 text-amber-300 border-amber-700/60',
  approved: 'bg-emerald-900/80 text-emerald-300 border-emerald-700/60',
  rejected: 'bg-rose-900/80 text-rose-300 border-rose-700/60',
};

export default function FieldEngineersPage() {
  const toast = useToast();
  const [engineers, setEngineers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [inspections, setInspections] = useState([]);
  const [blockTarget, setBlockTarget] = useState(null);
  const [blockReason, setBlockReason] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [reviewingId, setReviewingId] = useState(null);

  const load = () => {
    api.get('/admin/engineers').then((res) => setEngineers(res.data.data.engineers || []));
    api.get('/inspections/requests').then((res) => setRequests(res.data.data.requests || []));
    api.get('/inspections').then((res) => setInspections(res.data.data.inspections || []));
  };

  const handleReview = async (inspectionId, action, rejectionReason = '') => {
    if (action === 'reject' && rejectionReason.trim().length < 5) {
      toast.error('Please enter a rejection reason (at least 5 characters).');
      return;
    }
    setReviewingId(inspectionId);
    try {
      await api.patch(`/inspections/${inspectionId}/review`, {
        action,
        rejection_reason: action === 'reject' ? rejectionReason.trim() : undefined,
      });
      toast.success(action === 'approve' ? 'Inspection approved.' : 'Inspection rejected.');
      setRejectTarget(null);
      setRejectReason('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to submit review');
    } finally {
      setReviewingId(null);
    }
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

        {/* Submitted Field Engineer Inspection Reports */}
        <div className="card p-5">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-white">
            <FileCheck2 className="h-4 w-4 text-emerald-400" />
            Submitted Inspection Reports ({inspections.length})
          </h3>
          {inspections.length === 0 ? (
            <p className="text-xs text-emerald-200/70">No field engineer inspection reports submitted yet.</p>
          ) : (
            <div className="space-y-4">
              {inspections.map((ins) => {
                const citizenPhoto = ins.master_issue?.media?.[0]?.public_url;
                const engineerPhoto = ins.media_urls?.[0];
                const reviewStatus = ins.government_review_status || 'pending_verification';
                const badgeClass = REVIEW_BADGE[reviewStatus] || REVIEW_BADGE.pending_verification;
                const isPending = reviewStatus === 'pending_verification';

                return (
                  <div key={ins.id} className="rounded-xl border border-emerald-800/70 bg-[#071c12] p-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-900/60 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-emerald-400">
                            {ins.verification_request?.request_code || ins.master_issue?.issue_code || 'INS'}
                          </span>
                          <span className="font-semibold text-white">
                            {ins.master_issue?.title || 'Infrastructure Issue'}
                          </span>
                          <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase ${badgeClass}`}>
                            {reviewStatus.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="mt-1 text-emerald-200/80">
                          Inspector: <strong className="text-white">{ins.inspector?.full_name || ins.inspector?.email || 'Field Engineer'}</strong>
                          {ins.inspected_at && (
                            <span className="ml-2 inline-flex items-center gap-1 text-emerald-300/70">
                              <Clock className="h-3 w-3" />
                              Submitted {new Date(ins.inspected_at).toLocaleString()}
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md px-2.5 py-1 text-[11px] font-bold uppercase ${
                            ins.inspection_outcome === 'issue_not_found'
                              ? 'bg-amber-900/70 text-amber-200'
                              : 'bg-emerald-900/80 text-emerald-200'
                          }`}
                        >
                          {ins.inspection_outcome === 'issue_not_found' ? 'Issue Not Found / Suspected Fake' : 'Issue Confirmed'}
                        </span>
                      </div>
                    </div>

                    {/* Photos Comparison */}
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-emerald-900/60 bg-[#04110b] p-2.5">
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                          <Camera className="h-3.5 w-3.5" /> Original Citizen Photo
                        </p>
                        {citizenPhoto ? (
                          <img src={citizenPhoto} alt="Citizen reported" className="h-40 w-full rounded object-cover" />
                        ) : (
                          <div className="flex h-40 items-center justify-center rounded bg-emerald-950/40 text-emerald-200/50">
                            No citizen photo
                          </div>
                        )}
                      </div>
                      <div className="rounded-lg border border-emerald-900/60 bg-[#04110b] p-2.5">
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                          <Camera className="h-3.5 w-3.5" /> Field Engineer Live Capture
                        </p>
                        {engineerPhoto ? (
                          <img src={engineerPhoto} alt="Engineer inspection" className="h-40 w-full rounded object-cover" />
                        ) : (
                          <div className="flex h-40 items-center justify-center rounded bg-emerald-950/40 text-emerald-200/50">
                            No engineer photo
                          </div>
                        )}
                      </div>
                    </div>

                    {/* GPS & Location Comparison */}
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-emerald-900/50 bg-[#04110b] p-2.5">
                        <p className="flex items-center gap-1 font-semibold text-emerald-300">
                          <MapPin className="h-3.5 w-3.5" /> Reported Location
                        </p>
                        <p className="mt-1 text-emerald-100/90">
                          {ins.master_issue?.address || ins.master_issue?.locality || 'N/A'}
                        </p>
                        {ins.master_issue?.latitude != null && (
                          <p className="mt-0.5 font-mono text-[10px] text-emerald-300/70">
                            {Number(ins.master_issue.latitude).toFixed(5)}, {Number(ins.master_issue.longitude).toFixed(5)}
                          </p>
                        )}
                      </div>
                      <div className="rounded-lg border border-emerald-900/50 bg-[#04110b] p-2.5">
                        <p className="flex items-center gap-1 font-semibold text-emerald-300">
                          <MapPin className="h-3.5 w-3.5" /> Actual Engineer GPS Capture
                        </p>
                        <p className="mt-1 text-emerald-100/90">
                          {ins.reverse_geocoded_address || 'Address unavailable'}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-emerald-300/70">
                          {ins.actual_latitude != null
                            ? `${Number(ins.actual_latitude).toFixed(5)}, ${Number(ins.actual_longitude).toFixed(5)}`
                            : 'No GPS coordinates'}
                          {ins.gps_accuracy_meters != null && ` • ±${Math.round(ins.gps_accuracy_meters)}m`}
                          {ins.location_captured_at && ` • ${new Date(ins.location_captured_at).toLocaleTimeString()}`}
                        </p>
                      </div>
                    </div>

                    {/* Engineer Findings */}
                    <div className="mt-3 rounded-lg border border-emerald-900/50 bg-[#04110b] p-2.5">
                      <p className="font-semibold text-emerald-300">Inspection Findings</p>
                      <p className="mt-1 whitespace-pre-wrap text-emerald-100">{ins.physical_observations}</p>
                    </div>

                    {reviewStatus === 'rejected' && ins.government_rejection_reason && (
                      <div className="mt-3 rounded-lg border border-rose-800/70 bg-rose-950/40 p-2.5 text-rose-200">
                        <strong>Rejection Reason:</strong> {ins.government_rejection_reason}
                      </div>
                    )}

                    {isPending && (
                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          disabled={reviewingId === ins.id}
                          onClick={() => {
                            setRejectTarget(ins);
                            setRejectReason('');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-700/70 bg-rose-950/60 px-3 py-1.5 font-semibold text-rose-200 hover:bg-rose-900/70 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject Inspection
                        </button>
                        <button
                          type="button"
                          disabled={reviewingId === ins.id}
                          onClick={() => handleReview(ins.id, 'approve')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve Inspection
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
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
                  <span className="font-mono font-bold text-emerald-400">{r.request_code || r.master_issue?.issue_code}</span>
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

        {rejectTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-md rounded-2xl border border-emerald-800 bg-[#06180f] p-5 shadow-2xl">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-white">Reject Inspection Report</h4>
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded p-1 text-emerald-300 hover:bg-emerald-900/50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-xs text-emerald-200/75">
                Provide a clear reason for rejecting{' '}
                <strong className="text-white">
                  {rejectTarget.verification_request?.request_code || rejectTarget.master_issue?.issue_code}
                </strong>
                . The Field Engineer will see this reason and can re-submit.
              </p>
              <textarea
                rows={4}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter rejection reason (minimum 5 characters)..."
                className="mt-3 w-full rounded-lg border border-emerald-800 bg-[#04110b] p-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={reviewingId === rejectTarget.id || rejectReason.trim().length < 5}
                  onClick={() => handleReview(rejectTarget.id, 'reject', rejectReason)}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  Confirm Rejection
                </button>
              </div>
            </div>
          </div>
        )}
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
