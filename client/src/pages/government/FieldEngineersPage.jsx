import { useEffect, useState } from 'react';
import {
  ShieldBan,
  CheckCircle2,
  ClipboardList,
  X,
  MapPin,
  Camera,
  FileCheck2,
  XCircle,
  Clock,
  UserPlus,
  Search,
  Eye,
  HelpCircle,
  RefreshCw,
} from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { PriorityBadge, StatusBadge } from '../../components/StatusBadge';
import { useRealtimeRefresh } from '../../contexts/RealtimeContext';

const REVIEW_BADGE = {
  pending_verification: 'bg-amber-900/70 text-amber-300 border-amber-700/60',
  approved: 'bg-emerald-900/80 text-emerald-300 border-emerald-700/60',
  needs_info: 'bg-sky-900/80 text-sky-300 border-sky-700/60',
  rejected: 'bg-rose-900/80 text-rose-300 border-rose-700/60',
};

const AVAILABILITY_STYLES = {
  available: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  busy: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  unavailable: 'bg-stone-500/20 text-stone-300 border-stone-500/40',
};

export default function FieldEngineersPage() {
  const toast = useToast();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'government_admin';

  const [engineers, setEngineers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [reqSchemaReady, setReqSchemaReady] = useState(true);
  const [reqSchemaWarning, setReqSchemaWarning] = useState('');
  const [inspections, setInspections] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [jurisdictions, setJurisdictions] = useState([]);
  const [approvedApplications, setApprovedApplications] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters for Engineers Table
  const [filters, setFilters] = useState({
    search: '',
    department_id: '',
    jurisdiction: '',
    availability: '',
    status: '',
  });

  // Modals
  const [blockTarget, setBlockTarget] = useState(null);
  const [blockReason, setBlockReason] = useState('');
  const [engineerDetail, setEngineerDetail] = useState(null);
  const [editDeptId, setEditDeptId] = useState('');
  const [editJurisdiction, setEditJurisdiction] = useState('');
  const [savingDept, setSavingDept] = useState(false);
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provisionForm, setProvisionForm] = useState({
    mode: 'application',
    application_id: '',
    full_name: '',
    email: '',
    password: '',
    phone: '',
    role: 'engineer',
    department_id: '',
    assigned_jurisdiction: '',
    availability_status: 'available',
    account_status: 'active',
  });

  // Verification Request Reassign / Cancel
  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignForm, setReassignForm] = useState({ engineer_id: '', reason: '' });

  // Inspection Review Modal
  const [inspReviewModal, setInspReviewModal] = useState(null); // { ins, action: 'approve'|'reject'|'needs_info' }
  const [inspReviewReason, setInspReviewReason] = useState('');
  const [inspDetail, setInspDetail] = useState(null);
  const [reviewingId, setReviewingId] = useState(null);

  const load = (silent = false) => {
    if (!silent) setLoading(true);
    Promise.all([
      api.get('/admin/engineers').catch(() => ({ data: { data: { engineers: [] } } })),
      api.get('/inspections/requests').catch(() => ({ data: { data: { requests: [], schema_ready: true } } })),
      api.get('/inspections').catch(() => ({ data: { data: { inspections: [] } } })),
      api.get('/reference/departments').catch(() => ({ data: { data: { departments: [] } } })),
      api.get('/reference/jurisdictions').catch(() => ({ data: { data: { jurisdictions: [] } } })),
      api.get('/field-engineer-applications').catch(() => ({ data: { data: { applications: [] } } })),
    ])
      .then(([eRes, rRes, iRes, dRes, jRes, appRes]) => {
        setEngineers(eRes.data.data.engineers || []);
        setRequests(rRes.data.data.requests || []);
        setReqSchemaReady(rRes.data.data.schema_ready !== false);
        setReqSchemaWarning(rRes.data.data.warning || '');
        setInspections(iRes.data.data.inspections || []);
        setDepartments(dRes.data.data.departments || []);
        setJurisdictions(jRes.data.data.jurisdictions || []);
        const apps = (appRes.data.data.applications || []).filter((a) => a.status === 'APPROVED');
        setApprovedApplications(apps);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    load(false);
  }, []);

  useRealtimeRefresh(
    ['field_verification_requests', 'inspections', 'audit_logs', 'master_issues'],
    () => load(true),
    [],
    { debounceMs: 350 }
  );

  const filteredEngineers = engineers.filter((eng) => {
    const q = filters.search.trim().toLowerCase();
    if (
      q &&
      !`${eng.full_name} ${eng.email} ${eng.phone || ''}`.toLowerCase().includes(q)
    ) {
      return false;
    }
    if (filters.department_id && eng.department?.id !== filters.department_id && eng.department_id !== filters.department_id) {
      return false;
    }
    if (
      filters.jurisdiction &&
      !String(eng.assigned_jurisdiction || '').toLowerCase().includes(filters.jurisdiction.toLowerCase())
    ) {
      return false;
    }
    if (filters.availability && eng.availability_status !== filters.availability) {
      return false;
    }
    if (filters.status === 'active' && eng.account_status !== 'active') return false;
    if (filters.status === 'blocked' && eng.account_status === 'active') return false;
    return true;
  });

  const openEngineerDetail = async (eng) => {
    try {
      const res = await api.get(`/admin/engineers/${eng.id}`);
      const detail = res.data.data;
      setEngineerDetail(detail);
      setEditDeptId(detail?.engineer?.department?.id || detail?.engineer?.department_id || '');
      setEditJurisdiction(detail?.engineer?.assigned_jurisdiction || detail?.engineer?.locality || '');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleUpdateEngineerDepartment = async (e) => {
    e.preventDefault();
    if (!engineerDetail?.engineer?.id) return;
    setSavingDept(true);
    try {
      const res = await api.patch(`/admin/engineers/${engineerDetail.engineer.id}/department`, {
        department_id: editDeptId || null,
        assigned_jurisdiction: editJurisdiction.trim() || null,
      });
      toast.success(res.data.message || 'Engineer department updated');
      load();
      await openEngineerDetail(engineerDetail.engineer);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingDept(false);
    }
  };

  const handleAvailabilityChange = async (engId, nextAvail) => {
    try {
      await api.patch(`/admin/engineers/${engId}/availability`, { availability_status: nextAvail });
      toast.success(`Availability updated to ${nextAvail}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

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

  const handleProvisionSubmit = async (e) => {
    e.preventDefault();
    try {
      const payload =
        provisionForm.mode === 'application'
          ? {
              application_id: provisionForm.application_id,
              role: provisionForm.role,
              department_id: provisionForm.department_id || null,
              assigned_jurisdiction: provisionForm.assigned_jurisdiction || null,
              availability_status: provisionForm.availability_status,
              account_status: provisionForm.account_status,
            }
          : {
              full_name: provisionForm.full_name,
              email: provisionForm.email,
              password: provisionForm.password,
              phone: provisionForm.phone || null,
              role: provisionForm.role,
              department_id: provisionForm.department_id || null,
              assigned_jurisdiction: provisionForm.assigned_jurisdiction || null,
              availability_status: provisionForm.availability_status,
              account_status: provisionForm.account_status,
            };

      await api.post('/admin/engineers/provision', payload);
      toast.success('Field engineer provisioned successfully');
      setProvisionOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleReassignSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/inspections/requests/${reassignTarget.id}/reassign`, reassignForm);
      toast.success('Verification request reassigned');
      setReassignTarget(null);
      setReassignForm({ engineer_id: '', reason: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCancelRequest = async (reqItem) => {
    try {
      await api.patch(`/inspections/requests/${reqItem.id}/status`, {
        status: 'cancelled',
        reason: 'Cancelled by Government Administration',
      });
      toast.success('Verification request cancelled');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleInspectionReviewSubmit = async (e) => {
    e.preventDefault();
    const { ins, action } = inspReviewModal;
    if (['reject', 'needs_info'].includes(action) && inspReviewReason.trim().length < 5) {
      return toast.error('Please enter a reason or instructions (minimum 5 characters).');
    }
    setReviewingId(ins.id);
    try {
      await api.patch(`/inspections/${ins.id}/review`, {
        action,
        rejection_reason: inspReviewReason.trim(),
        notes: inspReviewReason.trim(),
      });
      toast.success(
        action === 'approve'
          ? 'Inspection approved and complaint verified.'
          : action === 'needs_info'
          ? 'Requested additional information on inspection.'
          : 'Inspection rejected.'
      );
      setInspReviewModal(null);
      setInspReviewReason('');
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReviewingId(null);
    }
  };

  const availableEngineers = engineers.filter(
    (e) => e.account_status === 'active' && e.availability_status === 'available'
  );

  return (
    <GovShell
      title="Field Engineers & Verification Control"
      subtitle="Provision field engineers, manage availability, monitor verification requests, and review inspection reports"
    >
      <div className="space-y-6">
        {/* Header Controls & Filters */}
        <div className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] max-w-sm flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-emerald-300/60" />
              <input
                type="search"
                className="input-field pl-9"
                placeholder="Search engineer name or email..."
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by department"
                className="input-field w-auto"
                value={filters.department_id}
                onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value }))}
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by jurisdiction"
                className="input-field w-auto"
                value={filters.jurisdiction}
                onChange={(e) => setFilters((f) => ({ ...f, jurisdiction: e.target.value }))}
              >
                <option value="">All Jurisdictions</option>
                {jurisdictions.map((j) => (
                  <option key={j.id} value={j.name}>
                    {j.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by availability"
                className="input-field w-auto"
                value={filters.availability}
                onChange={(e) => setFilters((f) => ({ ...f, availability: e.target.value }))}
              >
                <option value="">All Availability</option>
                <option value="available">Available</option>
                <option value="busy">Busy</option>
                <option value="unavailable">Unavailable</option>
              </select>

              <select
                aria-label="Filter by account status"
                className="input-field w-auto"
                value={filters.status}
                onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
              >
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="blocked">Blocked</option>
              </select>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setProvisionOpen(true)}
                  className="btn-primary text-xs"
                >
                  <UserPlus className="h-4 w-4" />
                  Provision Field Engineer
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 3.1 Registered Field Engineers & Inspectors */}
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-emerald-800/60 px-5 py-3">
            <h3 className="text-sm font-bold text-white">
              Registered Field Engineers &amp; Inspectors ({filteredEngineers.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                <tr>
                  <th className="px-3 py-3">Engineer</th>
                  <th className="px-3 py-3">Role</th>
                  <th className="px-3 py-3">Contact</th>
                  <th className="px-3 py-3">Department</th>
                  <th className="px-3 py-3">Jurisdiction</th>
                  <th className="px-3 py-3 text-center">Assignments</th>
                  <th className="px-3 py-3 text-center">Completed</th>
                  <th className="px-3 py-3 text-center">Pending</th>
                  <th className="px-3 py-3">Availability</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Block Reason</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-900/50">
                {loading ? (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-emerald-200/70">
                      Loading field engineers...
                    </td>
                  </tr>
                ) : filteredEngineers.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-emerald-200/70">
                      No matching field engineers found.
                    </td>
                  </tr>
                ) : (
                  filteredEngineers.map((eng) => {
                    const isBlocked = eng.account_status !== 'active';
                    return (
                      <tr key={eng.id} className="hover:bg-emerald-900/20">
                        <td className="px-3 py-3">
                          <p className="font-semibold text-white">{eng.full_name}</p>
                          {eng.application_code && (
                            <span className="font-mono text-[10px] text-sky-300">
                              {eng.application_code}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 capitalize">{eng.role.replace(/_/g, ' ')}</td>
                        <td className="px-3 py-3">
                          <p className="text-emerald-100">{eng.email}</p>
                          <p className="text-emerald-300/70">{eng.phone || '—'}</p>
                        </td>
                        <td className="px-3 py-3">
                          <span className={eng.department?.name ? 'text-emerald-100' : 'text-amber-300 font-medium'}>
                            {eng.department?.name || 'Unassigned'}
                          </span>
                          {eng.specialization && (
                            <p className="text-[10px] text-emerald-300/70">Spec: {eng.specialization}</p>
                          )}
                        </td>
                        <td className="px-3 py-3">{eng.assigned_jurisdiction || 'Mangalore'}</td>
                        <td className="px-3 py-3 text-center font-mono">{eng.assignments_total}</td>
                        <td className="px-3 py-3 text-center font-mono text-emerald-300">
                          {eng.assignments_completed ?? 0}
                        </td>
                        <td className="px-3 py-3 text-center font-mono text-amber-300">
                          {eng.assignments_pending}
                        </td>
                        <td className="px-3 py-3">
                          <select
                            aria-label={`Availability for ${eng.full_name}`}
                            disabled={isBlocked}
                            value={eng.availability_status || 'available'}
                            onChange={(e) => handleAvailabilityChange(eng.id, e.target.value)}
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${
                              AVAILABILITY_STYLES[eng.availability_status] ||
                              AVAILABILITY_STYLES.unavailable
                            }`}
                          >
                            <option value="available">Available</option>
                            <option value="busy">Busy</option>
                            <option value="unavailable">Unavailable</option>
                          </select>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                              isBlocked
                                ? 'bg-red-500/20 text-red-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {isBlocked ? 'Blocked' : 'Active'}
                          </span>
                        </td>
                        <td className="max-w-[160px] px-3 py-3 text-emerald-200/75">
                          {eng.block_reason || '—'}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEngineerDetail(eng)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-1 text-[11px] text-emerald-100 hover:bg-emerald-900"
                            >
                              <Eye className="h-3 w-3" />
                              Manage
                            </button>
                            {isAdmin &&
                              (isBlocked ? (
                                <button
                                  type="button"
                                  onClick={() => handleReactivate(eng)}
                                  className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-forest-950 hover:bg-emerald-400"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  Unblock
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setBlockTarget(eng)}
                                  className="inline-flex items-center gap-1 rounded bg-red-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                                >
                                  <ShieldBan className="h-3 w-3" />
                                  Block
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 3.4 Field Verification Requests */}
        <div className="card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <ClipboardList className="h-4 w-4 text-emerald-400" />
              Field Verification Requests ({requests.length})
            </h3>
            <span className="text-[11px] text-emerald-200/70">
              Workflow: Pending → Assigned → Accepted → In Progress → Submitted → Reviewed
            </span>
          </div>

          {!reqSchemaReady && reqSchemaWarning && (
            <div className="mb-3 rounded-lg border border-amber-600/60 bg-amber-950/35 p-3 text-xs text-amber-200">
              {reqSchemaWarning}
            </div>
          )}

          {requests.length === 0 ? (
            <p className="text-xs text-emerald-200/70">
              No field verification requests recorded yet. Assign a field engineer from Incoming Reports.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                  <tr>
                    <th className="px-3 py-2.5">Request ID</th>
                    <th className="px-3 py-2.5">Issue ID</th>
                    <th className="px-3 py-2.5">Category &amp; Location</th>
                    <th className="px-3 py-2.5">Priority</th>
                    <th className="px-3 py-2.5">Reason</th>
                    <th className="px-3 py-2.5">Requested</th>
                    <th className="px-3 py-2.5">Assigned Engineer</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-900/50">
                  {requests.map((r) => (
                    <tr key={r.id} className="hover:bg-emerald-900/20">
                      <td className="px-3 py-2.5 font-mono font-bold text-emerald-400">
                        {r.request_code || r.id.slice(0, 8)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-white">
                        {r.master_issue?.issue_code || '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-white">
                          {r.master_issue?.category?.name || 'Infrastructure'}
                        </p>
                        <p className="text-emerald-200/75">{r.master_issue?.locality || 'Mangalore'}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <PriorityBadge level={r.master_issue?.priority_level} />
                      </td>
                      <td className="max-w-xs truncate px-3 py-2.5 text-emerald-100/85">
                        {r.reason}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {new Date(r.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-3 py-2.5">{r.engineer?.full_name || 'Unassigned'}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex gap-1.5">
                          {['pending', 'assigned', 'accepted', 'in_progress', 'rejected'].includes(
                            r.status
                          ) && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setReassignTarget(r);
                                  setReassignForm({ engineer_id: '', reason: '' });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-1 text-[11px] hover:bg-emerald-900"
                              >
                                <RefreshCw className="h-3 w-3" />
                                Reassign
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCancelRequest(r)}
                                className="rounded border border-rose-700/70 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-950"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 3.5 Submitted Field Engineer Inspection Reports */}
        <div className="card p-5">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-white">
            <FileCheck2 className="h-4 w-4 text-emerald-400" />
            Submitted Inspection Reports ({inspections.length})
          </h3>
          {inspections.length === 0 ? (
            <p className="text-xs text-emerald-200/70">
              No field engineer inspection reports submitted yet.
            </p>
          ) : (
            <div className="space-y-4">
              {inspections.map((ins) => {
                const citizenPhoto = ins.master_issue?.media?.[0]?.public_url;
                const engineerPhoto = ins.media_urls?.[0];
                const reviewStatus = ins.government_review_status || 'pending_verification';
                const badgeClass = REVIEW_BADGE[reviewStatus] || REVIEW_BADGE.pending_verification;
                const isPending = ['pending_verification', 'needs_info'].includes(reviewStatus);

                return (
                  <div
                    key={ins.id}
                    className="rounded-xl border border-emerald-800/70 bg-[#071c12] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-900/60 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-emerald-400">
                            {ins.verification_request?.request_code ||
                              ins.master_issue?.issue_code ||
                              `INSP-${ins.id.slice(0, 6)}`}
                          </span>
                          <span className="font-semibold text-white">
                            {ins.master_issue?.title || 'Infrastructure Issue'}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase ${badgeClass}`}
                          >
                            {reviewStatus.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="mt-1 text-emerald-200/80">
                          Inspector:{' '}
                          <strong className="text-white">
                            {ins.inspector?.full_name || ins.inspector?.email || 'Field Engineer'}
                          </strong>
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
                          {ins.inspection_outcome === 'issue_not_found'
                            ? 'Issue Not Found'
                            : 'Issue Confirmed'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspDetail(ins)}
                          className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2.5 py-1 text-[11px] hover:bg-emerald-900"
                        >
                          <Eye className="h-3 w-3" />
                          Details &amp; History
                        </button>
                      </div>
                    </div>

                    {/* Photos Comparison */}
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-emerald-900/60 bg-[#04110b] p-2.5">
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                          <Camera className="h-3.5 w-3.5" /> Original Citizen Photo
                        </p>
                        {citizenPhoto ? (
                          <img
                            src={citizenPhoto}
                            alt="Citizen reported"
                            className="h-40 w-full rounded object-cover"
                          />
                        ) : (
                          <div className="flex h-40 items-center justify-center rounded bg-emerald-950/40 text-emerald-200/50">
                            No citizen photo
                          </div>
                        )}
                      </div>
                      <div className="rounded-lg border border-emerald-900/60 bg-[#04110b] p-2.5">
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                          <Camera className="h-3.5 w-3.5" /> Field Engineer Capture
                        </p>
                        {engineerPhoto ? (
                          <img
                            src={engineerPhoto}
                            alt="Engineer inspection"
                            className="h-40 w-full rounded object-cover"
                          />
                        ) : (
                          <div className="flex h-40 items-center justify-center rounded bg-emerald-950/40 text-emerald-200/50">
                            No engineer photo
                          </div>
                        )}
                      </div>
                    </div>

                    {/* GPS & Observations */}
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-emerald-900/50 bg-[#04110b] p-2.5">
                        <p className="flex items-center gap-1 font-semibold text-emerald-300">
                          <MapPin className="h-3.5 w-3.5" /> Actual Engineer GPS
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-emerald-100">
                          {ins.actual_latitude != null
                            ? `${Number(ins.actual_latitude).toFixed(5)}, ${Number(ins.actual_longitude).toFixed(5)}`
                            : ins.master_issue?.latitude != null
                            ? `${Number(ins.master_issue.latitude).toFixed(5)}, ${Number(ins.master_issue.longitude).toFixed(5)}`
                            : 'No GPS coordinates'}
                        </p>
                        <p className="mt-0.5 text-emerald-200/75">
                          Recommended Action: <strong>{ins.recommended_method || 'Pending assessment'}</strong>
                        </p>
                      </div>
                      <div className="rounded-lg border border-emerald-900/50 bg-[#04110b] p-2.5">
                        <p className="font-semibold text-emerald-300">Inspection Observations</p>
                        <p className="mt-1 whitespace-pre-wrap text-emerald-100">
                          {ins.physical_observations}
                        </p>
                      </div>
                    </div>

                    {ins.government_rejection_reason && (
                      <div className="mt-3 rounded-lg border border-rose-800/70 bg-rose-950/40 p-2.5 text-rose-200">
                        <strong>Review Note:</strong> {ins.government_rejection_reason}
                      </div>
                    )}

                    {isPending && (
                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          disabled={reviewingId === ins.id}
                          onClick={() => {
                            setInspReviewModal({ ins, action: 'needs_info' });
                            setInspReviewReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded border border-sky-600 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-950"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          Request More Info
                        </button>
                        <button
                          type="button"
                          disabled={reviewingId === ins.id}
                          onClick={() => {
                            setInspReviewModal({ ins, action: 'reject' });
                            setInspReviewReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded border border-rose-700 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-950"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject Report
                        </button>
                        <button
                          type="button"
                          disabled={reviewingId === ins.id}
                          onClick={() => {
                            setInspReviewModal({ ins, action: 'approve' });
                            setInspReviewReason('');
                          }}
                          className="btn-primary px-3 py-1.5 text-xs"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve Inspection
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Engineer Details Modal */}
      {engineerDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[88vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-white">
                  {engineerDetail.engineer.full_name}
                </h3>
                <p className="text-emerald-200/75">
                  {engineerDetail.engineer.email} • {engineerDetail.engineer.role}
                </p>
              </div>
              <button type="button" onClick={() => setEngineerDetail(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div className="grid gap-3 rounded-lg border border-emerald-800/60 bg-[#071c12] p-3 sm:grid-cols-2">
              <p>
                <strong>Department:</strong>{' '}
                {engineerDetail.engineer.department?.name || 'Unassigned'}
              </p>
              <p>
                <strong>Jurisdiction:</strong> {engineerDetail.engineer.assigned_jurisdiction}
              </p>
              <p>
                <strong>Specialization / Expertise:</strong>{' '}
                {engineerDetail.engineer.specialization || engineerDetail.engineer.expertise}
              </p>
              <p>
                <strong>Availability:</strong> {engineerDetail.engineer.availability_status}
              </p>
            </div>

            {isAdmin && (
              <form
                onSubmit={handleUpdateEngineerDepartment}
                className="space-y-3 rounded-lg border border-emerald-700/60 bg-[#04110b] p-3.5"
              >
                <p className="font-semibold text-emerald-300">
                  Assign / Synchronize Official Department &amp; Jurisdiction
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Official Department</label>
                    <select
                      className="input-field text-xs"
                      value={editDeptId}
                      onChange={(e) => setEditDeptId(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Assigned Jurisdiction</label>
                    <input
                      type="text"
                      className="input-field text-xs"
                      placeholder="e.g., Hampankatta Ward / Bejai"
                      value={editJurisdiction}
                      onChange={(e) => setEditJurisdiction(e.target.value)}
                    />
                  </div>
                </div>
                <button type="submit" disabled={savingDept} className="btn-primary py-1.5 text-xs">
                  {savingDept ? 'Saving...' : 'Save Department & Jurisdiction'}
                </button>
              </form>
            )}

            <div>
              <h4 className="mb-1.5 font-semibold text-white">
                Assignment History ({engineerDetail.assignments.length})
              </h4>
              {engineerDetail.assignments.length === 0 ? (
                <p className="text-emerald-200/70">No assignments recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {engineerDetail.assignments.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded border border-emerald-900/60 bg-[#071c12] p-2"
                    >
                      <span>
                        <strong className="text-emerald-300">{a.master_issue?.issue_code}</strong>{' '}
                        {a.master_issue?.title}
                      </span>
                      <StatusBadge status={a.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-1.5 font-semibold text-white">
                Submitted Inspection History ({engineerDetail.inspections.length})
              </h4>
              {engineerDetail.inspections.length === 0 ? (
                <p className="text-emerald-200/70">No submitted inspections yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {engineerDetail.inspections.map((ins) => (
                    <div
                      key={ins.id}
                      className="rounded border border-emerald-900/60 bg-[#071c12] p-2"
                    >
                      <div className="flex justify-between">
                        <strong className="text-emerald-300">{ins.master_issue?.issue_code}</strong>
                        <span>{new Date(ins.inspected_at).toLocaleDateString()}</span>
                      </div>
                      <p className="mt-1 text-emerald-100">{ins.physical_observations}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Inspection Details & Review History Modal */}
      {inspDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[88vh] w-full max-w-xl space-y-3 overflow-y-auto p-6 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-white">
                  Inspection Details — {inspDetail.master_issue?.issue_code}
                </h3>
                <p className="text-emerald-200/75">{inspDetail.master_issue?.title}</p>
              </div>
              <button type="button" onClick={() => setInspDetail(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <p>
              <strong>Observations:</strong> {inspDetail.physical_observations}
            </p>
            <p>
              <strong>Recommended Method:</strong> {inspDetail.recommended_method || 'Not specified'}
            </p>
            <p>
              <strong>Technical Notes:</strong> {inspDetail.technical_notes || '—'}
            </p>
            <div>
              <h4 className="mb-1.5 font-semibold text-white">
                Review History ({inspDetail.review_history?.length || 0})
              </h4>
              {inspDetail.review_history?.length > 0 ? (
                <div className="space-y-1.5">
                  {inspDetail.review_history.map((h) => (
                    <div
                      key={h.id}
                      className="rounded border border-emerald-900/60 bg-[#071c12] p-2"
                    >
                      <div className="flex justify-between font-mono text-[11px] text-emerald-300">
                        <span>{h.action}</span>
                        <span>{new Date(h.created_at).toLocaleString()}</span>
                      </div>
                      {h.reason && <p className="mt-0.5 text-emerald-100">{h.reason}</p>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-emerald-200/70">No review actions recorded yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Provision Field Engineer Modal */}
      {provisionOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={handleProvisionSubmit}
            className="card max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto p-6 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Provision Field Engineer</h3>
              <button type="button" onClick={() => setProvisionOpen(false)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setProvisionForm((f) => ({ ...f, mode: 'application' }))}
                className={provisionForm.mode === 'application' ? 'btn-primary' : 'btn-secondary'}
              >
                From Approved Application
              </button>
              <button
                type="button"
                onClick={() => setProvisionForm((f) => ({ ...f, mode: 'new' }))}
                className={provisionForm.mode === 'new' ? 'btn-primary' : 'btn-secondary'}
              >
                Create New Engineer Account
              </button>
            </div>

            {provisionForm.mode === 'application' ? (
              <div>
                <label className="mb-1 block font-medium text-emerald-100">
                  Approved Application *
                </label>
                <select
                  required
                  className="input-field"
                  value={provisionForm.application_id}
                  onChange={(e) =>
                    setProvisionForm((f) => ({ ...f, application_id: e.target.value }))
                  }
                >
                  <option value="">Select approved application...</option>
                  {approvedApplications.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.application_code} — {a.full_name} ({a.service_area})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-emerald-100">Full Name *</label>
                  <input
                    required
                    className="input-field"
                    value={provisionForm.full_name}
                    onChange={(e) =>
                      setProvisionForm((f) => ({ ...f, full_name: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-emerald-100">Email *</label>
                  <input
                    required
                    type="email"
                    className="input-field"
                    value={provisionForm.email}
                    onChange={(e) => setProvisionForm((f) => ({ ...f, email: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-emerald-100">
                    Temporary Password *
                  </label>
                  <input
                    required
                    minLength={8}
                    type="password"
                    className="input-field"
                    value={provisionForm.password}
                    onChange={(e) =>
                      setProvisionForm((f) => ({ ...f, password: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-emerald-100">Phone</label>
                  <input
                    className="input-field"
                    value={provisionForm.phone}
                    onChange={(e) => setProvisionForm((f) => ({ ...f, phone: e.target.value }))}
                  />
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium text-emerald-100">Department</label>
                <select
                  className="input-field"
                  value={provisionForm.department_id}
                  onChange={(e) =>
                    setProvisionForm((f) => ({ ...f, department_id: e.target.value }))
                  }
                >
                  <option value="">Select department...</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-emerald-100">
                  Assigned Jurisdiction
                </label>
                <input
                  className="input-field"
                  placeholder="e.g. Hampankatta / Ward 39"
                  value={provisionForm.assigned_jurisdiction}
                  onChange={(e) =>
                    setProvisionForm((f) => ({ ...f, assigned_jurisdiction: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-emerald-100">
                  Initial Availability
                </label>
                <select
                  className="input-field"
                  value={provisionForm.availability_status}
                  onChange={(e) =>
                    setProvisionForm((f) => ({ ...f, availability_status: e.target.value }))
                  }
                >
                  <option value="available">Available</option>
                  <option value="busy">Busy</option>
                  <option value="unavailable">Unavailable</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-emerald-100">Account Status</label>
                <select
                  className="input-field"
                  value={provisionForm.account_status}
                  onChange={(e) =>
                    setProvisionForm((f) => ({ ...f, account_status: e.target.value }))
                  }
                >
                  <option value="active">Active</option>
                  <option value="deactivated">Inactive</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProvisionOpen(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Provision Engineer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reassign Verification Request Modal */}
      {reassignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleReassignSubmit} className="card w-full max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Reassign Inspection ({reassignTarget.request_code || 'REQ'})
              </h3>
              <button type="button" onClick={() => setReassignTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                Available Engineer *
              </label>
              <select
                required
                className="input-field"
                value={reassignForm.engineer_id}
                onChange={(e) =>
                  setReassignForm((f) => ({ ...f, engineer_id: e.target.value }))
                }
              >
                <option value="">Select available engineer...</option>
                {availableEngineers.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name} ({e.assigned_jurisdiction})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                Reassignment Reason *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                value={reassignForm.reason}
                onChange={(e) => setReassignForm((f) => ({ ...f, reason: e.target.value }))}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignTarget(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Confirm Reassignment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inspection Review Action Modal */}
      {inspReviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={handleInspectionReviewSubmit}
            className="card w-full max-w-md space-y-4 p-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold capitalize text-white">
                {inspReviewModal.action.replace('_', ' ')} Inspection Report
              </h3>
              <button type="button" onClick={() => setInspReviewModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                {['reject', 'needs_info'].includes(inspReviewModal.action)
                  ? 'Mandatory Reason / Follow-up Instructions *'
                  : 'Official Remarks (Optional)'}
              </label>
              <textarea
                rows={3}
                required={['reject', 'needs_info'].includes(inspReviewModal.action)}
                minLength={['reject', 'needs_info'].includes(inspReviewModal.action) ? 5 : 0}
                className="input-field"
                value={inspReviewReason}
                onChange={(e) => setInspReviewReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInspReviewModal(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                className={
                  inspReviewModal.action === 'reject' ? 'btn-danger' : 'btn-primary'
                }
              >
                Submit Review
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Block Engineer Modal */}
      {blockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleBlockSubmit} className="card w-full max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Block Field Engineer: {blockTarget.full_name}
              </h3>
              <button type="button" onClick={() => setBlockTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <p className="text-xs text-emerald-200/80">
              Blocking revokes field verification &amp; assignment eligibility while preserving all historical inspection records.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                Mandatory Block Reason *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                placeholder="State misconduct, missed SLAs, or suspension reason..."
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockTarget(null)}
                className="btn-secondary"
              >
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
