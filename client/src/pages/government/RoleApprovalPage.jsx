import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  ShieldBan,
  Eye,
  X,
  FileText,
  Wrench,
  HardHat,
  Search,
  AlertTriangle,
} from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

export default function RoleApprovalPage() {
  const toast = useToast();
  const [activeBlock, setActiveBlock] = useState('engineer'); // 'team' | 'engineer'

  const [teamApps, setTeamApps] = useState([]);
  const [teamSummary, setTeamSummary] = useState({ total: 0, pending: 0, approved: 0, rejected: 0 });
  const [teamSchemaReady, setTeamSchemaReady] = useState(true);
  const [teamSchemaWarning, setTeamSchemaWarning] = useState('');

  const [engApps, setEngApps] = useState([]);
  const [engSummary, setEngSummary] = useState({ total: 0, pending: 0, approved: 0, rejected: 0 });
  const [departments, setDepartments] = useState([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedDetail, setSelectedDetail] = useState(null); // { type: 'team'|'engineer', app }
  const [actionModal, setActionModal] = useState(null); // { type: 'team'|'engineer', app, action }
  const [reasonInput, setReasonInput] = useState('');
  const [assignDepartmentId, setAssignDepartmentId] = useState('');

  const load = () => {
    setLoading(true);
    Promise.all([
      api
        .get('/repair-teams/applications')
        .catch(() => ({ data: { data: { applications: [], summary: {}, schema_ready: true } } })),
      api
        .get('/field-engineer-applications')
        .catch(() => ({ data: { data: { applications: [], summary: {} } } })),
      api
        .get('/reference/departments')
        .catch(() => ({ data: { data: { departments: [] } } })),
    ])
      .then(([tRes, eRes, dRes]) => {
        const tData = tRes.data.data || {};
        const eData = eRes.data.data || {};
        setTeamApps(tData.applications || []);
        setTeamSummary(tData.summary || { total: 0, pending: 0, approved: 0, rejected: 0 });
        setTeamSchemaReady(tData.schema_ready !== false);
        setTeamSchemaWarning(tData.warning || '');
        setEngApps(eData.applications || []);
        setEngSummary(eData.summary || { total: 0, pending: 0, approved: 0, rejected: 0 });
        setDepartments(dRes.data.data?.departments || []);

        if ((tData.applications || []).length > 0 && (eData.applications || []).length === 0) {
          setActiveBlock('team');
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const submitReview = async (e) => {
    e.preventDefault();
    const { type, app, action } = actionModal;
    try {
      const endpoint =
        type === 'team'
          ? `/repair-teams/applications/${app.id}/review`
          : `/field-engineer-applications/${app.id}/review`;

      await api.patch(endpoint, {
        action,
        feedback: reasonInput,
        rejection_reason: reasonInput,
        ...(type === 'engineer' && action === 'approve' && assignDepartmentId
          ? { department_id: assignDepartmentId }
          : {}),
      });
      toast.success(`Application ${app.application_code} updated (${action})`);
      setActionModal(null);
      setReasonInput('');
      setAssignDepartmentId('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const filterList = (list, type) =>
    list.filter((app) => {
      if (statusFilter && app.status !== statusFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      const text =
        type === 'team'
          ? `${app.application_code} ${app.team_name} ${app.leader_name} ${app.email} ${app.service_area}`
          : `${app.application_code} ${app.full_name} ${app.email} ${app.specialization} ${app.service_area}`;
      return text.toLowerCase().includes(q);
    });

  const filteredTeams = filterList(teamApps, 'team');
  const filteredEngineers = filterList(engApps, 'engineer');
  const activeSummary = activeBlock === 'team' ? teamSummary : engSummary;

  return (
    <GovShell
      title="Role Approval"
      subtitle="Review and approve citizen applications for Repair Teams and Field Engineers"
    >
      <div className="space-y-6">
        {/* Two Separate Approval Block Switchers with Pending Counts */}
        <div className="grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setActiveBlock('team')}
            className={`card flex items-center justify-between p-5 text-left transition-all ${
              activeBlock === 'team' ? 'border-emerald-400 ring-1 ring-emerald-400' : 'hover:border-emerald-700'
            }`}
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                <Wrench className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Repair Team Requests</h2>
                <p className="text-xs text-emerald-200/75">
                  {teamSummary.total || 0} total • {teamSummary.approved || 0} approved
                </p>
              </div>
            </div>
            <span className="rounded-full bg-amber-500/20 px-3 py-1 font-mono text-xs font-bold text-amber-300">
              {teamSummary.pending || 0} Pending
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBlock('engineer')}
            className={`card flex items-center justify-between p-5 text-left transition-all ${
              activeBlock === 'engineer' ? 'border-sky-400 ring-1 ring-sky-400' : 'hover:border-sky-700'
            }`}
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
                <HardHat className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Field Engineer Requests</h2>
                <p className="text-xs text-emerald-200/75">
                  {engSummary.total || 0} total • {engSummary.approved || 0} approved
                </p>
              </div>
            </div>
            <span className="rounded-full bg-amber-500/20 px-3 py-1 font-mono text-xs font-bold text-amber-300">
              {engSummary.pending || 0} Pending
            </span>
          </button>
        </div>

        {/* Summary KPIs for Active Block */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card p-4">
            <p className="text-xs text-emerald-200/75">Total Applications</p>
            <p className="mt-1 font-mono text-2xl font-bold text-white">{activeSummary.total || 0}</p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-amber-300">Pending Review</p>
            <p className="mt-1 font-mono text-2xl font-bold text-amber-300">
              {activeSummary.pending || 0}
            </p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-emerald-400">Approved</p>
            <p className="mt-1 font-mono text-2xl font-bold text-emerald-400">
              {activeSummary.approved || 0}
            </p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-red-400">Rejected</p>
            <p className="mt-1 font-mono text-2xl font-bold text-red-400">
              {activeSummary.rejected || 0}
            </p>
          </div>
        </div>

        {/* Search & Status Filters */}
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-emerald-300/60" />
            <input
              type="search"
              className="input-field pl-9"
              placeholder="Search application ID, applicant name, service area..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="Filter applications by status"
            className="input-field w-auto"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="UNDER_REVIEW">UNDER REVIEW</option>
            <option value="APPROVED">APPROVED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="SUSPENDED">SUSPENDED</option>
          </select>
        </div>

        {/* Block 1: Repair Team Requests Table */}
        {activeBlock === 'team' && (
          <div className="card overflow-hidden">
            <div className="border-b border-emerald-800/60 bg-[#082014] px-5 py-3">
              <h3 className="text-sm font-bold text-white">Repair Team Requests</h3>
            </div>
            {!teamSchemaReady && teamSchemaWarning && (
              <div className="m-4 flex items-center gap-2 rounded-lg border border-amber-600/60 bg-amber-950/40 p-3 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>{teamSchemaWarning}</span>
              </div>
            )}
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
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-emerald-200/70">
                        Loading...
                      </td>
                    </tr>
                  ) : filteredTeams.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-emerald-200/70">
                        No Repair Team applications found.
                      </td>
                    </tr>
                  ) : (
                    filteredTeams.map((app) => (
                      <tr key={app.id} className="hover:bg-emerald-900/20">
                        <td className="px-4 py-3 font-mono font-bold text-emerald-400">
                          {app.application_code}
                        </td>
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
                              onClick={() => setSelectedDetail({ type: 'team', app })}
                              className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-1 text-[11px] hover:bg-emerald-900"
                            >
                              <Eye className="h-3 w-3" />
                              Details
                            </button>
                            {['PENDING', 'UNDER_REVIEW'].includes(app.status) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActionModal({ type: 'team', app, action: 'approve' })
                                  }
                                  className="rounded bg-emerald-500 px-2 py-1 text-[11px] font-bold text-forest-950 hover:bg-emerald-400"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActionModal({ type: 'team', app, action: 'reject' })
                                  }
                                  className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                                >
                                  Reject
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActionModal({ type: 'team', app, action: 'request_info' })
                                  }
                                  className="rounded bg-amber-500 px-2 py-1 text-[11px] font-semibold text-forest-950 hover:bg-amber-400"
                                >
                                  Request Info
                                </button>
                              </>
                            )}
                            {app.status === 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setActionModal({ type: 'team', app, action: 'suspend' })
                                }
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
        )}

        {/* Block 2: Field Engineer Requests Table */}
        {activeBlock === 'engineer' && (
          <div className="card overflow-hidden">
            <div className="border-b border-emerald-800/60 bg-[#082014] px-5 py-3">
              <h3 className="text-sm font-bold text-white">Field Engineer Requests</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                  <tr>
                    <th className="px-4 py-3">App ID</th>
                    <th className="px-4 py-3">Applicant</th>
                    <th className="px-4 py-3">Qualification &amp; Specialization</th>
                    <th className="px-4 py-3">Exp &amp; Area</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-900/50">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-emerald-200/70">
                        Loading...
                      </td>
                    </tr>
                  ) : filteredEngineers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-emerald-200/70">
                        No Field Engineer applications found.
                      </td>
                    </tr>
                  ) : (
                    filteredEngineers.map((app) => (
                      <tr key={app.id} className="hover:bg-emerald-900/20">
                        <td className="px-4 py-3 font-mono font-bold text-sky-400">
                          {app.application_code}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-white">{app.full_name}</p>
                          <p className="text-emerald-200/75">
                            {app.email} • {app.contact_number}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-white">{app.qualification}</p>
                          <p className="text-emerald-200/75">{app.specialization}</p>
                        </td>
                        <td className="px-4 py-3">
                          {app.years_of_experience} yrs • {app.service_area}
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
                              onClick={() => setSelectedDetail({ type: 'engineer', app })}
                              className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-1 text-[11px] hover:bg-emerald-900"
                            >
                              <Eye className="h-3 w-3" />
                              Details
                            </button>
                            {['PENDING', 'UNDER_REVIEW'].includes(app.status) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const spec = String(app.specialization || '').toLowerCase();
                                    const matched = departments.find((d) => {
                                      const c = `${d.code || ''} ${d.name || ''}`.toLowerCase();
                                      if (/civil|road|struct|highway|pothole|transport/.test(spec)) return c.includes('road');
                                      if (/drain|sewer|storm/.test(spec)) return c.includes('drain');
                                      if (/elect|power|light/.test(spec)) return c.includes('elec');
                                      if (/water|hydraul|pipe/.test(spec)) return c.includes('water');
                                      if (/waste|solid|sanit/.test(spec)) return c.includes('swm') || c.includes('waste');
                                      return false;
                                    });
                                    setAssignDepartmentId(matched?.id || '');
                                    setActionModal({ type: 'engineer', app, action: 'approve' });
                                  }}
                                  className="rounded bg-emerald-500 px-2 py-1 text-[11px] font-bold text-forest-950 hover:bg-emerald-400"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActionModal({ type: 'engineer', app, action: 'reject' })
                                  }
                                  className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                                >
                                  Reject
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActionModal({
                                      type: 'engineer',
                                      app,
                                      action: 'request_info',
                                    })
                                  }
                                  className="rounded bg-amber-500 px-2 py-1 text-[11px] font-semibold text-forest-950 hover:bg-amber-400"
                                >
                                  Request Info
                                </button>
                              </>
                            )}
                            {app.status === 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setActionModal({ type: 'engineer', app, action: 'suspend' })
                                }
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
        )}
      </div>

      {/* View Details Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[88vh] w-full max-w-xl space-y-3 overflow-y-auto p-6 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono font-bold text-emerald-400">
                  {selectedDetail.app.application_code}
                </span>
                <h3 className="text-base font-bold text-white">
                  {selectedDetail.type === 'team'
                    ? selectedDetail.app.team_name
                    : selectedDetail.app.full_name}
                </h3>
              </div>
              <button type="button" onClick={() => setSelectedDetail(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            {selectedDetail.type === 'team' ? (
              <>
                <p>
                  <strong>Leader:</strong> {selectedDetail.app.leader_name} (
                  {selectedDetail.app.email}, {selectedDetail.app.contact_number})
                </p>
                <p>
                  <strong>Category:</strong> {selectedDetail.app.team_category}
                </p>
                <p>
                  <strong>Service Area:</strong> {selectedDetail.app.service_area} •{' '}
                  <strong>Team Size:</strong> {selectedDetail.app.team_size}
                </p>
                <p>
                  <strong>Experience:</strong> {selectedDetail.app.experience}
                </p>
                <p>
                  <strong>Members:</strong> {selectedDetail.app.member_details || 'Not specified'}
                </p>
                <p>
                  <strong>Description &amp; Equipment:</strong> {selectedDetail.app.description}
                </p>
              </>
            ) : (
              <>
                <p>
                  <strong>Applicant:</strong> {selectedDetail.app.full_name} (
                  {selectedDetail.app.email}, {selectedDetail.app.contact_number})
                </p>
                <p>
                  <strong>Qualification:</strong> {selectedDetail.app.qualification}
                </p>
                <p>
                  <strong>Specialization:</strong> {selectedDetail.app.specialization}
                </p>
                <p>
                  <strong>Years of Experience:</strong> {selectedDetail.app.years_of_experience}{' '}
                  years
                </p>
                <p>
                  <strong>License / Reg. No.:</strong>{' '}
                  {selectedDetail.app.license_number || 'Not provided'}
                </p>
                <p>
                  <strong>Service Area:</strong> {selectedDetail.app.service_area}
                </p>
                <p>
                  <strong>Previous Experience:</strong> {selectedDetail.app.previous_experience}
                </p>
                <p>
                  <strong>Technical Skills:</strong> {selectedDetail.app.technical_skills}
                </p>
                <p>
                  <strong>Description:</strong> {selectedDetail.app.description}
                </p>
              </>
            )}

            {selectedDetail.app.government_feedback && (
              <div className="rounded border border-emerald-800 bg-[#071c12] p-2.5 text-emerald-200">
                <strong>Government Feedback:</strong> {selectedDetail.app.government_feedback}
              </div>
            )}

            {selectedDetail.app.document_urls?.length > 0 && (
              <div>
                <p className="mb-1 font-semibold text-white">Supporting Documents:</p>
                <div className="flex flex-wrap gap-2">
                  {selectedDetail.app.document_urls.map((d, i) => (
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
                {actionModal.action.replace('_', ' ')}:{' '}
                {actionModal.type === 'team'
                  ? actionModal.app.team_name
                  : actionModal.app.full_name}
              </h3>
              <button type="button" onClick={() => setActionModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            {actionModal.type === 'engineer' && actionModal.action === 'approve' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Assign Official Department
                </label>
                <select
                  className="input-field"
                  value={assignDepartmentId}
                  onChange={(e) => setAssignDepartmentId(e.target.value)}
                >
                  <option value="">Leave Unassigned (assign later)...</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-emerald-200/70">
                  Sets the engineer&apos;s authoritative department in Supabase across both Government &amp; Field Engineer views.
                </p>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                {['reject', 'suspend', 'request_info'].includes(actionModal.action)
                  ? 'Mandatory Reason / Remarks *'
                  : 'Approval Remarks (Optional)'}
              </label>
              <textarea
                rows={3}
                required={['reject', 'suspend', 'request_info'].includes(actionModal.action)}
                minLength={
                  ['reject', 'suspend', 'request_info'].includes(actionModal.action) ? 5 : 0
                }
                className="input-field"
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="btn-secondary"
              >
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
