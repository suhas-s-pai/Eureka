import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Briefcase,
  ClipboardCheck,
  Upload,
  MapPin,
  Camera,
  Play,
  ExternalLink,
  CheckCircle2,
  XCircle,
  RefreshCw,
  RotateCcw,
  Send,
  X,
  Bell,
  Ruler,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useRealtimeRefresh } from '../../contexts/RealtimeContext';

const STATUS_LABELS = {
  pending: { label: 'Pending Acceptance', cls: 'bg-sky-500/20 text-sky-300' },
  assigned: { label: 'Pending Acceptance', cls: 'bg-sky-500/20 text-sky-300' },
  accepted: { label: 'Accepted', cls: 'bg-cyan-500/20 text-cyan-300' },
  in_progress: { label: 'Inspection In Progress', cls: 'bg-amber-500/20 text-amber-300' },
  report_submitted: { label: 'Pending Government Review', cls: 'bg-purple-500/20 text-purple-300' },
  findings_submitted: { label: 'Findings Submitted', cls: 'bg-purple-500/20 text-purple-300' },
  in_review: { label: 'In Government Review', cls: 'bg-purple-500/20 text-purple-300' },
  completed: { label: 'Pending Government Review', cls: 'bg-purple-500/20 text-purple-300' },
  approved: { label: 'Approved', cls: 'bg-emerald-500/20 text-emerald-300' },
  rejected: { label: 'Re-Inspection Requested', cls: 'bg-red-500/20 text-red-300' },
};

export default function FieldEngineerPortal() {
  const { profile, engineerApplication } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tasks, setTasks] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeSection, setActiveSection] = useState('pending'); // 'pending' | 'all' | 'upload'
  const [selectedTask, setSelectedTask] = useState(null);
  const [detailModal, setDetailModal] = useState(null);

  // Inspection Form State
  const [gpsData, setGpsData] = useState(null);
  const [gpsError, setGpsError] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [address, setAddress] = useState('');

  const [camPhase, setCamPhase] = useState('idle'); // 'idle' | 'requesting' | 'open' | 'preview' | 'confirmed' | 'error'
  const [camError, setCamError] = useState(null);
  const [capturedFile, setCapturedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [extraPhotos, setExtraPhotos] = useState([]);

  const [findings, setFindings] = useState('');
  const [measurements, setMeasurements] = useState({
    length_cm: '',
    width_cm: '',
    depth_cm: '',
    affected_area_sqm: '',
    severity_grade: 'high',
  });
  const [safetyConcerns, setSafetyConcerns] = useState('');
  const [recommendedMethod, setRecommendedMethod] = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [technicalNotes, setTechnicalNotes] = useState('');
  const [outcome, setOutcome] = useState('issue_confirmed');
  const [submitting, setSubmitting] = useState(false);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const stopCameraTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const loadTasks = (silent = false) => {
    if (!silent) setLoading(true);
    Promise.all([
      api.get('/inspections/requests'),
      api.get('/notifications').catch(() => ({ data: { data: { notifications: [] } } })),
    ])
      .then(([reqRes, notifRes]) => {
        const fetchedTasks = reqRes.data.data.requests || [];
        setTasks(fetchedTasks);
        setNotifications(notifRes.data.data.notifications || []);

        const deepReqId = searchParams.get('request');
        if (deepReqId) {
          const matched = fetchedTasks.find((t) => t.id === deepReqId);
          if (matched) {
            setDetailModal(matched);
            if (['pending', 'assigned', 'accepted', 'in_progress', 'rejected'].includes(matched.status)) {
              setSelectedTask(matched);
            }
          }
        }
      })
      .catch((err) => {
        if (!silent) toast.error(err.message || 'Could not load assigned inspection tasks');
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    loadTasks(false);
    return () => {
      stopCameraTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, []);

  useRealtimeRefresh(
    ['field_verification_requests', 'inspections', 'audit_logs', 'notifications', 'master_issues'],
    () => loadTasks(true),
    [],
    { debounceMs: 300 }
  );

  useEffect(() => {
    if (camPhase === 'open' && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [camPhase]);

  const resetInspectionForm = () => {
    stopCameraTracks();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setGpsData(null);
    setGpsError(null);
    setAddress('');
    setCamPhase('idle');
    setCamError(null);
    setCapturedFile(null);
    setPreviewUrl(null);
    setExtraPhotos([]);
    setFindings('');
    setMeasurements({ length_cm: '', width_cm: '', depth_cm: '', affected_area_sqm: '', severity_grade: 'high' });
    setSafetyConcerns('');
    setRecommendedMethod('');
    setEstimatedCost('');
    setEstimatedHours('');
    setTechnicalNotes('');
    setOutcome('issue_confirmed');
  };

  const handleAcceptRequest = async (task) => {
    try {
      await api.patch(`/inspections/requests/${task.id}/status`, {
        status: 'accepted',
        note: 'Field Engineer accepted verification request',
      });
      toast.success(`Accepted verification request ${task.request_code || task.master_issue?.issue_code}`);
      loadTasks();
      if (detailModal?.id === task.id) {
        setDetailModal((prev) => (prev ? { ...prev, status: 'accepted' } : prev));
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleStartInspection = async (task) => {
    try {
      if (['pending', 'assigned', 'accepted'].includes(task.status)) {
        await api.post(`/inspections/requests/${task.id}/start`);
        toast.success(`Inspection started for ${task.request_code || task.master_issue?.issue_code}`);
      }
      resetInspectionForm();
      setDetailModal(null);
      setSelectedTask(task);
      setActiveSection('upload');
      loadTasks();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const captureGps = () => {
    setGpsError(null);
    if (!window.isSecureContext) {
      setGpsError('Location capture requires a secure HTTPS connection.');
      return;
    }
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by your browser.');
      return;
    }

    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 0);
        const capturedAt = new Date().toISOString();

        setGpsData({ lat, lng, accuracy, capturedAt });
        setGpsLoading(false);

        try {
          const { data } = await api.get(`/reference/reverse-geocode?lat=${lat}&lng=${lng}`);
          setAddress(data.data.address || `Lat ${lat}, Lng ${lng}`);
        } catch {
          setAddress(`Lat ${lat}, Lng ${lng}`);
        }
      },
      (err) => {
        setGpsLoading(false);
        if (err.code === 1) {
          setGpsError('Location permission denied. Enable location access in browser settings or use site coordinates check-in.');
        } else {
          setGpsError('Unable to obtain GPS coordinates. Move to an open area and retry, or check in with site coordinates.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const useIssueCoordinatesCheckin = () => {
    if (!selectedTask?.master_issue?.latitude || !selectedTask?.master_issue?.longitude) {
      return toast.error('No site coordinates available on this task.');
    }
    const lat = Number(selectedTask.master_issue.latitude);
    const lng = Number(selectedTask.master_issue.longitude);
    setGpsData({ lat, lng, accuracy: 25, capturedAt: new Date().toISOString() });
    setAddress(selectedTask.master_issue.address || selectedTask.master_issue.locality || `Lat ${lat}, Lng ${lng}`);
    setGpsError(null);
  };

  const openCamera = async () => {
    if (!gpsData) {
      toast.warning('Please complete Step 1 (Capture Location) before opening the camera.');
      return;
    }
    if (!window.isSecureContext) {
      setCamError('Live camera requires HTTPS. You may upload site photos directly below.');
      setCamPhase('error');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Your browser does not support live camera capture. You may upload site photos directly below.');
      setCamPhase('error');
      return;
    }

    setCamPhase('requesting');
    setCamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCamPhase('open');
    } catch (err) {
      stopCameraTracks();
      setCamError(
        err.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access or upload site photos directly below.'
          : `${err.message || 'Camera unavailable on this device.'} You may upload site photos directly below.`
      );
      setCamPhase('error');
    }
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `inspection-${Date.now()}.jpg`, { type: 'image/jpeg' });
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setCapturedFile(file);
        setPreviewUrl(URL.createObjectURL(blob));
        stopCameraTracks();
        setCamPhase('preview');
      },
      'image/jpeg',
      0.88
    );
  };

  const handleRetake = async () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setCapturedFile(null);
    setPreviewUrl(null);
    await openCamera();
  };

  const hasPhotoEvidence = Boolean((capturedFile && camPhase === 'confirmed') || extraPhotos.length > 0);

  const handleSubmitInspection = async (e) => {
    e.preventDefault();
    if (!selectedTask) return toast.error('Select an assigned inspection task first.');
    if (!gpsData) return toast.error('Step 1 (Site Location) is required.');
    if (!hasPhotoEvidence) return toast.error('Step 2 (Site Photograph) is required.');
    if (findings.trim().length < 10) return toast.error('Please enter detailed site observations (min 10 characters).');
    if (recommendedMethod.trim().length < 3) return toast.error('Please enter a recommended repair method.');

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('master_issue_id', selectedTask.master_issue_id);
      fd.append('verification_request_id', selectedTask.id);
      fd.append('inspection_type', 'field');
      fd.append('physical_observations', findings.trim());
      fd.append('recommended_method', recommendedMethod.trim());
      if (safetyConcerns.trim()) fd.append('safety_concerns', safetyConcerns.trim());
      if (technicalNotes.trim()) fd.append('technical_notes', technicalNotes.trim());
      if (estimatedCost) fd.append('estimated_repair_cost', String(Number(estimatedCost)));
      if (estimatedHours) fd.append('estimated_duration_hours', String(Number(estimatedHours)));
      fd.append('damage_measurements', JSON.stringify(measurements));
      fd.append('inspection_outcome', outcome);
      fd.append('verification_result', outcome === 'issue_confirmed' ? 'verified' : 'rejected');
      fd.append('actual_latitude', String(gpsData.lat));
      fd.append('actual_longitude', String(gpsData.lng));
      fd.append('gps_accuracy_meters', String(gpsData.accuracy));
      fd.append('location_captured_at', gpsData.capturedAt);
      fd.append('reverse_geocoded_address', address);
      if (capturedFile && camPhase === 'confirmed') {
        fd.append('images', capturedFile);
      }
      for (const f of extraPhotos.slice(0, 4)) {
        fd.append('images', f);
      }

      const { data } = await api.post('/inspections', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      toast.success(data.message || 'Technical inspection report submitted for government decision');
      resetInspectionForm();
      setSelectedTask(null);
      setActiveSection('pending');
      loadTasks();
    } catch (err) {
      toast.error(err.message || 'Failed to submit inspection report');
    } finally {
      setSubmitting(false);
    }
  };

  const navItems = [{ to: '/engineer', label: 'Pending Verification Requests', icon: Briefcase }];

  const submittableTasks = tasks.filter((t) =>
    ['pending', 'assigned', 'accepted', 'in_progress', 'rejected'].includes(t.status)
  );
  const displayedTasks = activeSection === 'pending' ? submittableTasks : tasks;
  const unreadAssignNotifs = notifications.filter((n) => !n.is_read && n.type === 'verification');

  return (
    <PortalLayout
      title="Field Engineer Inspection Portal"
      subtitle="Review pending verification requests, inspect assigned sites, record findings & photos, and submit technical reports"
      navItems={navItems}
      badgeCounts={{ '/engineer': submittableTasks.length }}
    >
      <div className="space-y-6">
        {/* Authoritative Field Engineer Profile & Department Bar (Responsive Desktop/Mobile) */}
        <div className="card grid gap-3 border-emerald-800/70 bg-[#071c12] p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/70">Field Engineer</p>
            <p className="mt-0.5 font-bold text-white">{profile?.full_name || 'Engineer'}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/70">Department</p>
            <p className={`mt-0.5 font-semibold ${profile?.department?.name ? 'text-emerald-300' : 'text-amber-300'}`}>
              {profile?.department?.name || 'Unassigned'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/70">Jurisdiction</p>
            <p className="mt-0.5 font-medium text-emerald-100">
              {profile?.assigned_jurisdiction || profile?.locality || 'Mangalore'}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/70">Specialization</p>
            <p className="mt-0.5 font-medium text-emerald-100">
              {profile?.expertise || engineerApplication?.specialization || 'Not specified'}
            </p>
          </div>
        </div>

        {/* Assignment Notification Banner */}
        {(unreadAssignNotifs.length > 0 || submittableTasks.length > 0) && (
          <div className="card flex flex-wrap items-center justify-between gap-3 border-sky-500/60 bg-sky-950/30 p-4 text-xs">
            <div className="flex items-start gap-3">
              <Bell className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
              <div>
                <p className="font-bold text-white">
                  {submittableTasks.length} Pending Verification / Inspection Request(s)
                  {unreadAssignNotifs.length > 0 ? ` • ${unreadAssignNotifs.length} new notification(s)` : ''}
                </p>
                <p className="mt-0.5 text-sky-100/80">
                  {unreadAssignNotifs[0]?.message ||
                    'Review assigned verification requests, visit the site, capture evidence and measurements, and submit your findings for Government review.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Section Switcher */}
        <div className="flex flex-wrap gap-3 border-b border-emerald-800/60 pb-4">
          <button
            type="button"
            onClick={() => {
              stopCameraTracks();
              setActiveSection('pending');
            }}
            className={activeSection === 'pending' ? 'btn-primary' : 'btn-secondary'}
          >
            <ClipboardCheck className="h-4 w-4" />
            Pending Verification Requests ({submittableTasks.length})
          </button>
          <button
            type="button"
            onClick={() => {
              stopCameraTracks();
              setActiveSection('all');
            }}
            className={activeSection === 'all' ? 'btn-primary' : 'btn-secondary'}
          >
            <Briefcase className="h-4 w-4" />
            All Assigned Work ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('upload')}
            className={activeSection === 'upload' ? 'btn-primary' : 'btn-secondary'}
          >
            <Upload className="h-4 w-4" />
            Submit Findings / Inspection Report
          </button>
        </div>

        {/* SECTION A: PENDING VERIFICATION REQUESTS / ALL ASSIGNED WORK */}
        {(activeSection === 'pending' || activeSection === 'all') && (
          <div className="space-y-4">
            {loading ? (
              <div className="card p-8 text-center text-sm text-emerald-200/75">
                Loading assigned verification requests...
              </div>
            ) : displayedTasks.length === 0 ? (
              <div className="card p-8 text-center text-sm text-emerald-200/75">
                {activeSection === 'pending'
                  ? 'No pending verification requests assigned to you right now.'
                  : 'No inspection tasks have been assigned to you yet.'}
              </div>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {displayedTasks.map((task) => {
                  const issue = task.master_issue || {};
                  const thumb = issue.media?.[0]?.public_url;
                  const badge = STATUS_LABELS[task.status] || STATUS_LABELS.assigned;
                  const canAccept = ['pending', 'assigned'].includes(task.status);
                  const canStart = ['pending', 'assigned', 'accepted', 'in_progress', 'rejected'].includes(task.status);

                  return (
                    <div key={task.id} className="card flex flex-col justify-between space-y-4 p-5">
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-emerald-400">
                              {task.request_code || issue.issue_code}
                            </span>
                            {task.assignment_kind === 'additional_info' && (
                              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                                Additional Info Request
                              </span>
                            )}
                          </div>
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>

                        <div className="flex items-start gap-3">
                          {thumb && (
                            <img src={thumb} alt={issue.issue_code} className="h-16 w-20 shrink-0 rounded-lg object-cover" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-emerald-300">
                              {issue.category?.name || 'Infrastructure Issue'}
                            </p>
                            <h3 className="text-base font-bold text-white">{issue.title}</h3>
                            <p className="mt-0.5 text-xs text-emerald-200/80">
                              Location: {issue.address || issue.locality || 'Mangalore'}
                            </p>
                          </div>
                        </div>

                        <div className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3 text-xs text-emerald-100/90">
                          {(task.requested_info_details || task.reason) && (
                            <p className="mb-1.5 rounded bg-amber-500/20 px-2 py-1 font-semibold text-amber-200">
                              <strong>Requested Info / Reason:</strong> {task.requested_info_details || task.reason}
                            </p>
                          )}
                          <p>
                            <strong>Citizen Description:</strong> {issue.description || 'See attached photos and location.'}
                          </p>
                          {task.instructions && (
                            <p className="mt-1">
                              <strong>Gov Instructions:</strong> {task.instructions}
                            </p>
                          )}
                          <p className="mt-1 text-[11px] text-emerald-300/70">
                            Assigned: {new Date(task.created_at).toLocaleDateString()}
                            {task.deadline ? ` • Deadline: ${task.deadline}` : ''}
                            {issue.media?.length ? ` • ${issue.media.length} citizen photo(s)` : ''}
                          </p>
                        </div>

                        {task.status === 'rejected' && task.government_decision_reason && (
                          <div className="rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
                            <strong>Government Follow-up Request:</strong> {task.government_decision_reason}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-800/60 pt-3">
                        <button
                          type="button"
                          onClick={() => setDetailModal(task)}
                          className="btn-secondary py-1.5 text-xs"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                          View Details &amp; Evidence
                        </button>
                        <div className="flex flex-wrap items-center gap-2">
                          {canAccept && (
                            <button
                              type="button"
                              onClick={() => handleAcceptRequest(task)}
                              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/60 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Accept Request
                            </button>
                          )}
                          {canStart && (
                            <button
                              type="button"
                              onClick={() => handleStartInspection(task)}
                              className="btn-primary py-1.5 text-xs"
                            >
                              <Play className="h-3.5 w-3.5" />
                              {task.status === 'in_progress'
                                ? 'Continue & Submit Findings'
                                : task.status === 'rejected'
                                ? 'Submit Follow-up Report'
                                : 'Start & Submit Findings'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* SECTION B: TECHNICAL INSPECTION REPORT */}
        {activeSection === 'upload' && (
          <form onSubmit={handleSubmitInspection} className="mx-auto max-w-3xl space-y-6">
            <div className="card space-y-3 p-5">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-emerald-100">
                  Assigned Verification / Inspection Task *
                </label>
                <select
                  required
                  className="input-field"
                  value={selectedTask?.id || ''}
                  onChange={(e) => {
                    const found = submittableTasks.find((t) => t.id === e.target.value);
                    setSelectedTask(found || null);
                  }}
                >
                  <option value="">Select an assigned inspection task...</option>
                  {submittableTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.request_code || t.master_issue?.issue_code} — {t.master_issue?.title}
                    </option>
                  ))}
                </select>
              </div>
              {selectedTask && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-3 text-xs text-emerald-100">
                  <p className="font-semibold text-amber-200">
                    Requested Info / Reason: {selectedTask.requested_info_details || selectedTask.reason}
                  </p>
                  {selectedTask.instructions && (
                    <p className="mt-1">
                      <strong>Instructions:</strong> {selectedTask.instructions}
                    </p>
                  )}
                  <p className="mt-1 text-emerald-200/80">
                    <strong>Location:</strong> {selectedTask.master_issue?.address || selectedTask.master_issue?.locality || 'Mangalore'}
                    {selectedTask.deadline ? ` • Deadline: ${selectedTask.deadline}` : ''}
                  </p>
                </div>
              )}
            </div>

            {/* Step 1: Capture Location */}
            <div className="card space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Step 1 – Site Location Check-in *</h3>
                  <p className="text-xs text-emerald-200/75">
                    Detect your on-site GPS coordinates at the pothole location.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={captureGps} disabled={gpsLoading} className="btn-primary text-xs">
                    <MapPin className="h-3.5 w-3.5" />
                    {gpsLoading ? 'Acquiring GPS...' : gpsData ? 'Refresh GPS' : 'Capture Location'}
                  </button>
                  {selectedTask?.master_issue?.latitude && !gpsData && (
                    <button
                      type="button"
                      onClick={useIssueCoordinatesCheckin}
                      className="btn-secondary text-xs"
                    >
                      Use Site Coordinates
                    </button>
                  )}
                </div>
              </div>

              {gpsError && (
                <div className="rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
                  {gpsError}
                </div>
              )}

              {gpsData && (
                <div className="space-y-1 rounded-lg border border-emerald-800/70 bg-[#071c12] p-3 text-xs">
                  <p className="font-bold text-white">{address || 'Resolving address...'}</p>
                  <p className="font-mono text-[11px] text-emerald-300">
                    Lat: {gpsData.lat}, Lng: {gpsData.lng} • Accuracy: ±{gpsData.accuracy}m • Captured:{' '}
                    {new Date(gpsData.capturedAt).toLocaleTimeString()}
                  </p>
                </div>
              )}
            </div>

            {/* Step 2: Capture / Upload Site Photographs */}
            <div className="card space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Step 2 – Site Photographs *</h3>
                  <p className="text-xs text-emerald-200/75">
                    Capture live rear camera evidence and/or upload additional site photographs.
                  </p>
                </div>
                {camPhase === 'idle' && (
                  <button type="button" onClick={openCamera} className="btn-primary text-xs">
                    <Camera className="h-3.5 w-3.5" />
                    Open Camera
                  </button>
                )}
              </div>

              {camPhase === 'error' && (
                <div className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-950/40 p-3 text-xs text-amber-200">
                  <p>{camError}</p>
                  <button type="button" onClick={openCamera} className="btn-secondary text-xs">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Camera
                  </button>
                </div>
              )}

              {camPhase === 'open' && (
                <div className="space-y-3">
                  <div className="overflow-hidden rounded-xl border border-emerald-700 bg-black">
                    <video ref={videoRef} playsInline muted className="max-h-80 w-full object-cover" />
                  </div>
                  <div className="flex justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        stopCameraTracks();
                        setCamPhase('idle');
                      }}
                      className="btn-secondary text-xs"
                    >
                      Close Camera
                    </button>
                    <button type="button" onClick={capturePhoto} className="btn-primary text-xs">
                      <Camera className="h-3.5 w-3.5" />
                      Capture Photo
                    </button>
                  </div>
                </div>
              )}

              {(camPhase === 'preview' || camPhase === 'confirmed') && previewUrl && (
                <div className="space-y-3">
                  <img
                    src={previewUrl}
                    alt="Inspection capture"
                    className="max-h-72 w-full rounded-xl bg-black object-contain"
                  />
                  {camPhase === 'preview' ? (
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={handleRetake} className="btn-secondary text-xs">
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retake
                      </button>
                      <button type="button" onClick={() => setCamPhase('confirmed')} className="btn-primary text-xs">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Confirm Photo
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-xs text-emerald-300">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <CheckCircle2 className="h-4 w-4" />
                        Live inspection photograph ready
                      </span>
                      <button type="button" onClick={handleRetake} className="underline">
                        Retake
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Upload Site Photographs (up to 4 images)
                </label>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="input-field text-xs"
                  onChange={(e) => setExtraPhotos(Array.from(e.target.files || []))}
                />
                {extraPhotos.length > 0 && (
                  <p className="mt-1 text-[11px] text-emerald-300">{extraPhotos.length} photo(s) selected for upload.</p>
                )}
              </div>

              <canvas ref={canvasRef} className="hidden" />
            </div>

            {/* Step 3: Technical Assessment — Observations, Measurements, Safety & Method */}
            <div className="card space-y-4 p-5">
              <h3 className="text-sm font-bold text-white">Step 3 – Technical Assessment &amp; Measurements</h3>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Site Observations *</label>
                <textarea
                  rows={3}
                  required
                  minLength={10}
                  className="input-field"
                  placeholder="Record surface condition, base failure, water pooling, traffic lane impact..."
                  value={findings}
                  onChange={(e) => setFindings(e.target.value)}
                />
              </div>

              <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-3.5">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <Ruler className="h-3.5 w-3.5" />
                  Damage Measurements
                </p>
                <div className="grid gap-3 sm:grid-cols-5">
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Length (cm)</label>
                    <input
                      type="number"
                      min={0}
                      className="input-field text-xs"
                      value={measurements.length_cm}
                      onChange={(e) => setMeasurements((m) => ({ ...m, length_cm: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Width (cm)</label>
                    <input
                      type="number"
                      min={0}
                      className="input-field text-xs"
                      value={measurements.width_cm}
                      onChange={(e) => setMeasurements((m) => ({ ...m, width_cm: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Depth (cm)</label>
                    <input
                      type="number"
                      min={0}
                      className="input-field text-xs"
                      value={measurements.depth_cm}
                      onChange={(e) => setMeasurements((m) => ({ ...m, depth_cm: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Area (sq.m)</label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      className="input-field text-xs"
                      value={measurements.affected_area_sqm}
                      onChange={(e) => setMeasurements((m) => ({ ...m, affected_area_sqm: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-emerald-200/80">Severity Grade</label>
                    <select
                      className="input-field text-xs"
                      value={measurements.severity_grade}
                      onChange={(e) => setMeasurements((m) => ({ ...m, severity_grade: e.target.value }))}
                    >
                      <option value="low">Low</option>
                      <option value="moderate">Moderate</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-200">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Safety Concerns Identified *
                </label>
                <textarea
                  rows={2}
                  required
                  className="input-field"
                  placeholder="e.g., Two-wheeler skid hazard near school crossing; needs barricades and night reflectors."
                  value={safetyConcerns}
                  onChange={(e) => setSafetyConcerns(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-emerald-100">
                  <Wrench className="h-3.5 w-3.5" />
                  Recommended Repair Method *
                </label>
                <input
                  type="text"
                  required
                  className="input-field"
                  placeholder="e.g., Sub-base recompaction + hot-mix bituminous asphalt patching & edge sealing"
                  value={recommendedMethod}
                  onChange={(e) => setRecommendedMethod(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-emerald-100">Est. Repair Cost (INR)</label>
                  <input
                    type="number"
                    min={0}
                    className="input-field"
                    value={estimatedCost}
                    onChange={(e) => setEstimatedCost(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-emerald-100">Est. Repair Duration (Hours)</label>
                  <input
                    type="number"
                    min={1}
                    className="input-field"
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Technical Notes (Optional)</label>
                <textarea
                  rows={2}
                  className="input-field"
                  placeholder="Drainage slope, utility line proximity, traffic diversion notes..."
                  value={technicalNotes}
                  onChange={(e) => setTechnicalNotes(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-bold text-white">Step 4 – Inspection Result *</label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setOutcome('issue_confirmed')}
                    className={`rounded-xl border p-3.5 text-left text-xs transition-all ${
                      outcome === 'issue_confirmed'
                        ? 'border-emerald-400 bg-emerald-500/20 text-white ring-1 ring-emerald-400'
                        : 'border-emerald-800/70 bg-[#071c12] text-emerald-100'
                    }`}
                  >
                    <p className="flex items-center gap-1.5 font-bold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Issue Confirmed
                    </p>
                    <p className="mt-1 opacity-80">
                      The reported pothole / infrastructure issue exists and requires government action.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOutcome('issue_not_found')}
                    className={`rounded-xl border p-3.5 text-left text-xs transition-all ${
                      outcome === 'issue_not_found'
                        ? 'border-red-400 bg-red-500/20 text-white ring-1 ring-red-400'
                        : 'border-emerald-800/70 bg-[#071c12] text-emerald-100'
                    }`}
                  >
                    <p className="flex items-center gap-1.5 font-bold text-red-300">
                      <XCircle className="h-4 w-4" />
                      Issue Not Found / Suspected Fake
                    </p>
                    <p className="mt-1 opacity-80">
                      The reported issue could not be verified at the inspected location.
                    </p>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-emerald-800/60 pt-4">
                <p className="text-[11px] text-emerald-200/70">
                  Government officials review this report to authorize a repair crew or external contractor.
                </p>
                <button
                  type="submit"
                  disabled={submitting || !selectedTask || !gpsData || !hasPhotoEvidence}
                  className="btn-primary px-6 py-2.5"
                >
                  <Send className="h-4 w-4" />
                  {submitting ? 'Submitting...' : 'Submit Technical Report'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Task Details, Citizen Evidence & Map Modal */}
      {detailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-emerald-400">
                    {detailModal.request_code || detailModal.master_issue?.issue_code}
                  </span>
                  {detailModal.assignment_kind === 'additional_info' && (
                    <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                      Additional Info Request
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      (STATUS_LABELS[detailModal.status] || STATUS_LABELS.assigned).cls
                    }`}
                  >
                    {(STATUS_LABELS[detailModal.status] || STATUS_LABELS.assigned).label}
                  </span>
                </div>
                <h3 className="mt-1 text-base font-bold text-white">{detailModal.master_issue?.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailModal(null);
                  if (searchParams.has('request')) {
                    const next = new URLSearchParams(searchParams);
                    next.delete('request');
                    setSearchParams(next, { replace: true });
                  }
                }}
              >
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div className="space-y-2 rounded-lg border border-emerald-800/60 bg-[#071c12] p-3.5 text-xs text-emerald-100">
              {(detailModal.requested_info_details || detailModal.reason) && (
                <p className="rounded bg-amber-500/20 px-2.5 py-1.5 font-semibold text-amber-200">
                  <strong>Reason / Additional Info Needed:</strong> {detailModal.requested_info_details || detailModal.reason}
                </p>
              )}
              {detailModal.instructions && (
                <p>
                  <strong>Officer Instructions:</strong> {detailModal.instructions}
                </p>
              )}
              {detailModal.deadline && (
                <p>
                  <strong>Deadline:</strong> {detailModal.deadline}
                </p>
              )}
              <p>
                <strong>Citizen Report Description:</strong>{' '}
                {detailModal.master_issue?.description || 'No description provided.'}
              </p>
              <p>
                <strong>Location:</strong>{' '}
                {detailModal.master_issue?.address || detailModal.master_issue?.locality || 'Mangalore'}
              </p>
            </div>

            {detailModal.master_issue?.media?.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  Citizen Evidence Photos ({detailModal.master_issue.media.length})
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {detailModal.master_issue.media.map((m, idx) => (
                    <a key={m.id || idx} href={m.public_url} target="_blank" rel="noreferrer">
                      <img
                        src={m.public_url}
                        alt={m.file_name || `Citizen evidence ${idx + 1}`}
                        className="h-28 w-full rounded-lg border border-emerald-800/60 object-cover"
                      />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {detailModal.master_issue?.latitude && detailModal.master_issue?.longitude && (
              <>
                <MapPicker
                  mode="picker"
                  selectedPosition={{
                    lat: detailModal.master_issue.latitude,
                    lng: detailModal.master_issue.longitude,
                  }}
                  heightClass="h-56"
                />
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${detailModal.master_issue.latitude},${detailModal.master_issue.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary w-full text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Directions to Site
                </a>
              </>
            )}

            {['pending', 'assigned', 'accepted', 'in_progress', 'rejected'].includes(detailModal.status) && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-emerald-800/60 pt-3">
                {['pending', 'assigned'].includes(detailModal.status) && (
                  <button
                    type="button"
                    onClick={() => handleAcceptRequest(detailModal)}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/60 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Accept Request
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleStartInspection(detailModal)}
                  className="btn-primary text-xs"
                >
                  <Play className="h-3.5 w-3.5" />
                  {detailModal.status === 'in_progress'
                    ? 'Continue & Submit Findings'
                    : detailModal.status === 'rejected'
                    ? 'Submit Follow-up Report'
                    : 'Start Inspection & Submit Findings'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
