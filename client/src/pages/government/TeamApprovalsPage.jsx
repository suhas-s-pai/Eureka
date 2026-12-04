import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, HelpCircle, ShieldBan, Eye, X, FileText } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

export default function TeamApprovalsPage() {
  const toast = useToast();
  const [applications, setApplications] = useState([]);
  const [summary, setSummary] = useState({ total: 0, pending: 0, approved: 0, rejected: 0 });
  const [selected, setSelected] = useState(null);
  const [actionModal, setActionModal] = useState(null); // { app, action: 'approve'|'reject'|'request_info'|'suspend' }
  const [reasonInput, setReasonInput] = useState('');

  const load = () => {
    api.get('/repair-teams/applications').then((res) => {
      setApplications(res.data.data.applications || []);
      setSummary(res.data.data.summary || { total: 0, pending: 0, approved: 0, rejected: 0 });
    });
  };

  useEffect(load, []);

  const submitReview = async (e) => {
    e.preventDefault();
    const { app, action } = actionModal;
    try {
      await api.patch(`/repair-teams/applications/${app.id}/review`, {
        action,
        feedback: reasonInput,
        rejection_reason: reasonInput,
      });
      toast.success(`Application ${app.application_code} updated (${action})`);
      setActionModal(null);
      setReasonInput('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <GovShell
      title="Repair Team Approvals"
      subtitle="Review citizen applications to register as official KudlaNirmaan maintenance teams"
    >
      <div className="space-y-6">
        {/* KPIs */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card p-4">
            <p className="text-xs text-emerald-200/75">Total Applications</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">{summary.total}</p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-amber-300">Pending Review</p>
            <p className="mt-1 font-mono text-2xl font-bold text-amber-300">{summary.pending}</p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-emerald-400">Approved Teams</p>
            <p className="mt-1 font-mono text-2xl font-bold text-emerald-400">{summary.approved}</p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-red-400">Rejected Applications</p>
            <p className="mt-1 font-mono text-2xl font-bold text-red-400">{summary.rejected}</p>
          </div>
        </div>

        {/* Applications Table */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                <tr>
                  <th className="px-4 py-3">App ID</th>
                  <th className="px-4 py-3">Team &amp; Leader</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Size &amp; Area</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-900/50">
                {applications.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-emerald-200/70">
                      No repair team applications submitted yet.
                    </td>
                  </tr>
                ) : (
                  applications.map((app) => (
                    <tr key={app.id} className="hover:bg-emerald-900/20">
                      <td className="px-4 py-3 font-mono font-bold text-emerald-400">{app.application_code}</td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-white">{app.team_name}</p>
                        <p className="text-emerald-200/75">
                          {app.leader_name} • {app.contact_number}
                        </p>
                      </td>
                      <td className="px-4 py-3">{app.team_category}</td>
                      <td className="px-4 py-3">
                        {app.team_size} members • {app.service_area}
                      </td>
                      <td className="px-4 py-3 font-mono">
                        {new Date(app.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                            app.status === 'APPROVED'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : app.status === 'REJECTED' || app.status === 'SUSPENDED'
                              ? 'bg-red-500/20 text-red-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {app.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelected(app)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-1 text-[11px] hover:bg-emerald-900"
                          >
                            <Eye className="h-3 w-3" />
                            Details
                          </button>
                          {['PENDING', 'UNDER_REVIEW'].includes(app.status) && (
                            <>
                              <button
                                type="button"
                                onClick={() => setActionModal({ app, action: 'approve' })}
                                className="rounded bg-emerald-500 px-2 py-1 text-[11px] font-bold text-forest-950 hover:bg-emerald-400"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => setActionModal({ app, action: 'reject' })}
                                className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                onClick={() => setActionModal({ app, action: 'request_info' })}
                                className="rounded bg-amber-500 px-2 py-1 text-[11px] font-semibold text-forest-950 hover:bg-amber-400"
                              >
                                Request Info
                              </button>
                            </>
                          )}
                          {app.status === 'APPROVED' && (
                            <button
                              type="button"
                              onClick={() => setActionModal({ app, action: 'suspend' })}
                              className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                            >
                              Suspend
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* View Details Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[88vh] w-full max-w-xl space-y-3 overflow-y-auto p-6 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono font-bold text-emerald-400">{selected.application_code}</span>
                <h3 className="text-base font-bold text-white">{selected.team_name}</h3>
              </div>
              <button type="button" onClick={() => setSelected(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <p><strong>Leader:</strong> {selected.leader_name} ({selected.email}, {selected.contact_number})</p>
            <p><strong>Category:</strong> {selected.team_category}</p>
            <p><strong>Service Area:</strong> {selected.service_area} • <strong>Team Size:</strong> {selected.team_size}</p>
            <p><strong>Experience:</strong> {selected.experience}</p>
            <p><strong>Members:</strong> {selected.member_details || 'Not specified'}</p>
            <p><strong>Description:</strong> {selected.description}</p>
            {selected.document_urls?.length > 0 && (
              <div>
                <p className="mb-1 font-semibold text-white">Submitted Documents:</p>
                <div className="flex flex-wrap gap-2">
                  {selected.document_urls.map((d, i) => (
                    <a
                      key={i}
                      href={d.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-[#071c12] px-2.5 py-1 text-emerald-300 hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {d.name}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Review Action Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={submitReview} className="card w-full max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold capitalize text-white">
                {actionModal.action.replace('_', ' ')}: {actionModal.app.team_name}
              </h3>
              <button type="button" onClick={() => setActionModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                {actionModal.action === 'reject' || actionModal.action === 'suspend'
                  ? 'Mandatory Reason *'
                  : 'Feedback / Notes (Optional)'}
              </label>
              <textarea
                rows={3}
                required={actionModal.action === 'reject' || actionModal.action === 'suspend'}
                minLength={actionModal.action === 'reject' || actionModal.action === 'suspend' ? 5 : 0}
                className="input-field"
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActionModal(null)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="submit"
                className={
                  actionModal.action === 'reject' || actionModal.action === 'suspend'
                    ? 'btn-danger'
                    : 'btn-primary'
                }
              >
                {actionModal.action === 'approve' && <CheckCircle2 className="h-4 w-4" />}
                {actionModal.action === 'reject' && <XCircle className="h-4 w-4" />}
                {actionModal.action === 'request_info' && <HelpCircle className="h-4 w-4" />}
                {actionModal.action === 'suspend' && <ShieldBan className="h-4 w-4" />}
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
