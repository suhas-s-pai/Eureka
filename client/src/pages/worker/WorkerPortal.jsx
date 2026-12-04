import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Briefcase,
  Clock,
  CheckCircle2,
  MapPin,
  Upload,
  Users,
  HelpCircle,
  Play,
  ExternalLink,
  ClipboardCheck,
  X,
  ArrowRight,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { PriorityBadge, StatusBadge } from '../../components/StatusBadge';

export default function WorkerPortal({ defaultSection = 'dashboard' }) {
  const { profile, approvedTeam } = useAuth();
  const toast = useToast();
  const [workOrders, setWorkOrders] = useState([]);
  const [verificationReqs, setVerificationReqs] = useState([]);
  const [activeTab, setActiveTab] = useState('assigned');
  const [section, setSection] = useState(defaultSection); // 'dashboard' | 'verifications' | 'team'
  const [loading, setLoading] = useState(true);

  // Modals
  const [locationModal, setLocationModal] = useState(null);
  const [uploadModal, setUploadModal] = useState(null);
  const [beforeFile, setBeforeFile] = useState(null);
  const [afterFile, setAfterFile] = useState(null);
  const [completionDesc, setCompletionDesc] = useState('');
  const [materialsUsed, setMaterialsUsed] = useState('');
  const [completionDate, setCompletionDate] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);

  // Field Engineer Verification Submit Modal
  const [verifyModal, setVerifyModal] = useState(null);
  const [verifyObs, setVerifyObs] = useState('');
  const [verifyResult, setVerifyResult] = useState('verified');
  const [verifyPhotos, setVerifyPhotos] = useState([]);

  const isEngineer = ['field_inspector', 'engineer'].includes(profile?.role);

  const loadData = () => {
    setLoading(true);
    Promise.all([
      api.get('/work-orders').catch(() => ({ data: { data: { work_orders: [] } } })),
      api.get('/inspections/requests').catch(() => ({ data: { data: { requests: [] } } })),
    ])
      .then(([woRes, reqRes]) => {
        setWorkOrders(woRes.data.data.work_orders || []);
        setVerificationReqs(reqRes.data.data.requests || []);
      })
      .finally(() => setLoading(false));
  };

  useEffect(loadData, []);

  const assignedCount = workOrders.filter((w) => ['assigned', 'accepted', 'work_order_created'].includes(w.status)).length;
  const inProgressCount = workOrders.filter((w) => w.status === 'in_progress').length;
  const completedCount = workOrders.filter((w) => ['approved', 'resolved'].includes(w.status)).length;
  const pendingApprovalCount = workOrders.filter((w) =>
    ['awaiting_government_approval', 'awaiting_repair_verification', 'work_submitted'].includes(w.status)
  ).length;

  const filteredWOs = workOrders.filter((w) => {
    if (activeTab === 'in_progress') return w.status === 'in_progress';
    if (activeTab === 'completed') return ['approved', 'resolved', 'awaiting_government_approval', 'awaiting_repair_verification'].includes(w.status);
    return true;
  });

  const handleStartWork = async (wo) => {
    try {
      await api.post(`/work-orders/${wo.id}/start`);
      toast.success(`Started work on ${wo.work_order_code}`);
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSubmitCompletion = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append(
        'completion_description',
        materialsUsed ? `${completionDesc}\nMaterials Used: ${materialsUsed}` : completionDesc
      );
      fd.append('completion_date', completionDate);
      if (beforeFile) fd.append('before_image', beforeFile);
      if (afterFile) fd.append('after_image', afterFile);

      await api.post(`/work-orders/${uploadModal.id}/submit-completion`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Completion proof uploaded! Sent for Government approval.');
      setUploadModal(null);
      setBeforeFile(null);
      setAfterFile(null);
      setCompletionDesc('');
      loadData();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitVerification = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('master_issue_id', verifyModal.master_issue_id);
      fd.append('verification_request_id', verifyModal.id);
      fd.append('inspection_type', 'field');
      fd.append('physical_observations', verifyObs);
      fd.append('verification_result', verifyResult);
      for (const f of verifyPhotos) fd.append('images', f);

      await api.post('/inspections', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Field verification report submitted to Government!');
      setVerifyModal(null);
      setVerifyObs('');
      setVerifyPhotos([]);
      loadData();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const navItems = [
    { to: '/worker', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/worker#works', label: 'My Assigned Works', icon: Briefcase },
    ...(isEngineer ? [{ to: '/worker#verify', label: 'Verification Tasks', icon: ClipboardCheck }] : []),
    { to: '/worker#upload', label: 'Upload Work', icon: Upload },
    { to: '/worker#team', label: 'Team', icon: Users },
    { to: '/worker#help', label: 'Help & Support', icon: HelpCircle },
  ];

  return (
    <PortalLayout
      title={isEngineer ? 'Field Engineer & Maintenance Portal' : 'My Assigned Works'}
      subtitle="Work on your assigned issues, update progress and upload completion proof."
      navItems={navItems}
      badgeCounts={{ '/worker#works': assignedCount + inProgressCount }}
    >
      <div className="space-y-6">
        {/* Top Mode Switcher */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSection('dashboard')}
            className={section === 'dashboard' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
          >
            Repair Work Orders ({workOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('team')}
            className={section === 'team' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
          >
            Team Details
          </button>
          {isEngineer && (
            <button
              type="button"
              onClick={() => setSection('verifications')}
              className={section === 'verifications' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
            >
              Field Verification Tasks ({verificationReqs.filter((r) => r.status === 'pending').length} pending)
            </button>
          )}
        </div>

        {section === 'team' ? (
          <div className="card space-y-3 p-6 text-sm">
            <h3 className="text-base font-bold text-white">Approved Repair Team Details</h3>
            {approvedTeam ? (
              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3">
                  <span className="text-emerald-300/70">Team Name</span>
                  <p className="mt-0.5 font-bold text-white">{approvedTeam.name}</p>
                </div>
                <div className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3">
                  <span className="text-emerald-300/70">Category</span>
                  <p className="mt-0.5 font-bold text-white">{approvedTeam.category || 'Infrastructure Maintenance'}</p>
                </div>
                <div className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3">
                  <span className="text-emerald-300/70">Service Area</span>
                  <p className="mt-0.5 font-bold text-white">{approvedTeam.service_area || approvedTeam.base_locality}</p>
                </div>
                <div className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3">
                  <span className="text-emerald-300/70">Job Capacity</span>
                  <p className="mt-0.5 font-bold text-white">{approvedTeam.active_jobs_count} / {approvedTeam.capacity_jobs} active</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-emerald-200/75">
                You are signed in as {profile?.full_name} ({profile?.role?.replace(/_/g, ' ')}).
              </p>
            )}
          </div>
        ) : section === 'verifications' ? (
          <div className="card p-5">
            <h3 className="mb-4 text-base font-bold text-white">Field Engineer Verification Requests</h3>
            {verificationReqs.length === 0 ? (
              <p className="text-sm text-emerald-200/70">No verification requests assigned to you.</p>
            ) : (
              <div className="space-y-3">
                {verificationReqs.map((req) => (
                  <div
                    key={req.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-800/60 bg-[#071c12] p-4"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-emerald-400">
                          {req.master_issue?.issue_code}
                        </span>
                        <span className="rounded bg-emerald-900 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-300">
                          {req.status}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-white">{req.master_issue?.title}</p>
                      <p className="text-xs text-emerald-200/75">
                        Reason: {req.reason} • Location: {req.master_issue?.address || req.master_issue?.locality}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setLocationModal(req.master_issue)}
                        className="btn-secondary py-1.5 text-xs"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        Location &amp; Map
                      </button>
                      {req.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => setVerifyModal(req)}
                          className="btn-primary py-1.5 text-xs"
                        >
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          Submit Inspection
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* 4 Worker KPI Cards matching Reference Image 1 */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="card flex items-center gap-4 p-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
                  <Briefcase className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold text-white">{loading ? '—' : assignedCount}</p>
                  <p className="text-xs text-emerald-200/75">Assigned Works</p>
                </div>
              </div>

              <div className="card flex items-center gap-4 p-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold text-white">{loading ? '—' : inProgressCount}</p>
                  <p className="text-xs text-emerald-200/75">In Progress</p>
                </div>
              </div>

              <div className="card flex items-center gap-4 p-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold text-white">{loading ? '—' : completedCount}</p>
                  <p className="text-xs text-emerald-200/75">Completed</p>
                </div>
              </div>

              <div className="card flex items-center gap-4 p-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/15 text-rose-400">
                  <MapPin className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold text-white">{loading ? '—' : pendingApprovalCount}</p>
                  <p className="text-xs text-emerald-200/75">Verification Pending</p>
                </div>
              </div>
            </div>

            {/* Tabbed Work Orders Table */}
            <div className="card overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 border-b border-emerald-800/60 bg-[#082014] px-4 py-3">
                {[
                  { id: 'assigned', label: `Assigned to Me (${workOrders.length})` },
                  { id: 'in_progress', label: `In Progress (${inProgressCount})` },
                  { id: 'completed', label: `Completed / Submitted (${completedCount + pendingApprovalCount})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      activeTab === t.id
                        ? 'bg-emerald-500 text-forest-950'
                        : 'text-emerald-200/80 hover:bg-emerald-900/50'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                    <tr>
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">Work Details</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3">Priority</th>
                      <th className="px-4 py-3">Due Date</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-emerald-900/50">
                    {filteredWOs.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-emerald-200/70">
                          No work orders in this view.
                        </td>
                      </tr>
                    ) : (
                      filteredWOs.map((wo) => {
                        const thumb = wo.master_issue?.media?.[0]?.public_url;
                        return (
                          <tr key={wo.id} className="hover:bg-emerald-900/20">
                            <td className="px-4 py-3 font-mono font-bold text-emerald-400">
                              {wo.work_order_code}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-3">
                                {thumb ? (
                                  <img src={thumb} alt={wo.work_order_code} className="h-9 w-12 shrink-0 rounded object-cover" />
                                ) : (
                                  <div className="flex h-9 w-12 shrink-0 items-center justify-center rounded bg-emerald-900/60 text-[10px]">
                                    {wo.master_issue?.issue_code}
                                  </div>
                                )}
                                <div>
                                  <p className="font-semibold text-white">{wo.title}</p>
                                  <p className="text-[11px] text-emerald-200/70">{wo.master_issue?.category?.name}</p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setLocationModal(wo.master_issue)}
                                className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
                              >
                                <MapPin className="h-3.5 w-3.5" />
                                {wo.master_issue?.locality || 'View Map'}
                              </button>
                            </td>
                            <td className="px-4 py-3">
                              <PriorityBadge
                                level={wo.master_issue?.priority_level}
                                isEmergency={wo.master_issue?.is_emergency}
                              />
                            </td>
                            <td className="px-4 py-3 font-mono">{wo.target_completion_date || '—'}</td>
                            <td className="px-4 py-3">
                              <StatusBadge status={wo.status} />
                              {wo.rejection_reason && (
                                <p className="mt-1 text-[10px] text-red-400">Rejected: {wo.rejection_reason}</p>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex gap-1.5">
                                {['assigned', 'accepted', 'work_order_created'].includes(wo.status) && (
                                  <button
                                    type="button"
                                    onClick={() => handleStartWork(wo)}
                                    className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-forest-950 hover:bg-emerald-400"
                                  >
                                    <Play className="h-3 w-3" />
                                    Start Work
                                  </button>
                                )}
                                {['in_progress', 'rejected', 'reopened', 'assigned'].includes(wo.status) && (
                                  <button
                                    type="button"
                                    onClick={() => setUploadModal(wo)}
                                    className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-400"
                                  >
                                    <Upload className="h-3 w-3" />
                                    Upload Proof
                                  </button>
                                )}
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

            {/* Work Completion Flow Bar matching Reference Image 1 */}
            <div className="card p-5">
              <p className="mb-4 text-xs font-bold uppercase tracking-wider text-emerald-400">
                Work Completion Flow
              </p>
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                {[
                  { title: 'Receive Work', sub: '(From Government)' },
                  { title: 'Reach Location', sub: '(View on Map)' },
                  { title: 'Do the Work', sub: '(Repair / Clean)' },
                  { title: 'Upload Proof', sub: '(After Completion)' },
                  { title: 'Await Approval', sub: '(By Government)' },
                ].map((step, i, arr) => (
                  <div key={step.title} className="flex items-center gap-3">
                    <div className="rounded-xl border border-emerald-800/70 bg-[#071c12] px-4 py-2.5 text-center">
                      <p className="font-bold text-white">{step.title}</p>
                      <p className="text-[11px] text-emerald-200/70">{step.sub}</p>
                    </div>
                    {i < arr.length - 1 && <ArrowRight className="hidden h-4 w-4 text-emerald-500 sm:block" />}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Location Details & Directions Modal */}
      {locationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">{locationModal.issue_code}</span>
                <h3 className="text-base font-bold text-white">{locationModal.title}</h3>
              </div>
              <button type="button" onClick={() => setLocationModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>
            <p className="text-xs text-emerald-200/80">
              {locationModal.address || locationModal.locality} • Lat: {locationModal.latitude}, Lng: {locationModal.longitude}
            </p>
            <MapPicker
              mode="picker"
              selectedPosition={{ lat: locationModal.latitude, lng: locationModal.longitude }}
              heightClass="h-60"
            />
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${locationModal.latitude},${locationModal.longitude}`}
              target="_blank"
              rel="noreferrer"
              className="btn-primary w-full text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Directions in Google Maps
            </a>
          </div>
        </div>
      )}

      {/* Upload Work Completion Modal */}
      {uploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleSubmitCompletion} className="card max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">{uploadModal.work_order_code}</span>
                <h3 className="text-base font-bold text-white">Upload Work Completion Proof</h3>
              </div>
              <button type="button" onClick={() => setUploadModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Completion Description *</label>
              <textarea
                rows={3}
                required
                className="input-field"
                placeholder="Describe repair materials used and work completed..."
                value={completionDesc}
                onChange={(e) => setCompletionDesc(e.target.value)}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Before Photograph (Optional)</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="input-field text-xs"
                  onChange={(e) => setBeforeFile(e.target.files?.[0] || null)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">After Repair Photograph *</label>
                <input
                  type="file"
                  required
                  accept="image/jpeg,image/png,image/webp"
                  className="input-field text-xs"
                  onChange={(e) => setAfterFile(e.target.files?.[0] || null)}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Materials Used (Optional)</label>
              <input
                type="text"
                className="input-field"
                placeholder="e.g., Cold-mix asphalt 50kg, tack coat"
                value={materialsUsed}
                onChange={(e) => setMaterialsUsed(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Completion Date</label>
              <input
                type="date"
                className="input-field"
                value={completionDate}
                onChange={(e) => setCompletionDate(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUploadModal(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="btn-primary">
                {submitting ? 'Uploading Proof...' : 'Submit for Govt. Approval'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Field Engineer Verification Modal */}
      {verifyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleSubmitVerification} className="card max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">
                  {verifyModal.master_issue?.issue_code}
                </span>
                <h3 className="text-base font-bold text-white">Submit Field Verification Report</h3>
              </div>
              <button type="button" onClick={() => setVerifyModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Verification Result *</label>
              <select
                className="input-field"
                value={verifyResult}
                onChange={(e) => setVerifyResult(e.target.value)}
              >
                <option value="verified">Confirmed — Issue Exists</option>
                <option value="emergency_escalated">Emergency Escalation Needed</option>
                <option value="needs_more_evidence">Needs Additional Evidence</option>
                <option value="rejected">Not Found / False Report</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Inspection Observations *</label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                placeholder="Describe on-site measurements, severity, and recommended priority..."
                value={verifyObs}
                onChange={(e) => setVerifyObs(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Inspection Photographs</label>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="input-field text-xs"
                onChange={(e) => setVerifyPhotos(Array.from(e.target.files || []))}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVerifyModal(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="btn-primary">
                {submitting ? 'Submitting...' : 'Submit Verification'}
              </button>
            </div>
          </form>
        </div>
      )}
    </PortalLayout>
  );
}
