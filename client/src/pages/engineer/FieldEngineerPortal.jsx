import { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  Upload,
  MapPin,
  Camera,
  Play,
  ExternalLink,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

const STATUS_LABELS = {
  pending: { label: 'Assigned', cls: 'bg-sky-500/20 text-sky-300' },
  assigned: { label: 'Assigned', cls: 'bg-sky-500/20 text-sky-300' },
  in_progress: { label: 'Inspection In Progress', cls: 'bg-amber-500/20 text-amber-300' },
  report_submitted: { label: 'Pending Government Verification', cls: 'bg-purple-500/20 text-purple-300' },
  completed: { label: 'Pending Government Verification', cls: 'bg-purple-500/20 text-purple-300' },
  approved: { label: 'Approved', cls: 'bg-emerald-500/20 text-emerald-300' },
  rejected: { label: 'Rejected', cls: 'bg-red-500/20 text-red-300' },
};

export default function FieldEngineerPortal() {
  const toast = useToast();
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeSection, setActiveSection] = useState('assigned'); // 'assigned' | 'upload'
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

  const [findings, setFindings] = useState('');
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

  const loadTasks = () => {
    setLoading(true);
    api
      .get('/inspections/requests')
      .then((res) => setTasks(res.data.data.requests || []))
      .catch((err) => toast.error(err.message || 'Could not load assigned inspection tasks'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadTasks();
    return () => {
      stopCameraTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, []);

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
    setFindings('');
    setOutcome('issue_confirmed');
  };

  const handleStartInspection = async (task) => {
    try {
      if (['pending', 'assigned'].includes(task.status)) {
        await api.post(`/inspections/requests/${task.id}/start`);
        toast.success(`Inspection started for ${task.request_code || task.master_issue?.issue_code}`);
      }
      resetInspectionForm();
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
          setGpsError('Location permission denied. Enable location access in browser settings and click Retry.');
        } else {
          setGpsError('Unable to obtain GPS coordinates. Please move to an open area and retry.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const openCamera = async () => {
    if (!gpsData) {
      toast.warning('Please complete Step 1 (Capture Location) before opening the camera.');
      return;
    }
    if (!window.isSecureContext) {
      setCamError('Live camera requires HTTPS.');
      setCamPhase('error');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Your browser does not support live camera capture.');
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
          ? 'Camera permission denied. Allow camera access and retry.'
          : err.message || 'Camera unavailable on this device.'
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

  const handleSubmitInspection = async (e) => {
    e.preventDefault();
    if (!selectedTask) return toast.error('Select an assigned inspection task first.');
    if (!gpsData) return toast.error('Step 1 (GPS Location) is required.');
    if (!capturedFile || camPhase !== 'confirmed') return toast.error('Step 2 (Live Photograph) is required.');
    if (findings.trim().length < 10) return toast.error('Please enter detailed inspection findings (min 10 characters).');

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('master_issue_id', selectedTask.master_issue_id);
      fd.append('verification_request_id', selectedTask.id);
      fd.append('inspection_type', 'field');
      fd.append('physical_observations', findings.trim());
      fd.append('inspection_outcome', outcome);
      fd.append('verification_result', outcome === 'issue_confirmed' ? 'verified' : 'rejected');
      fd.append('actual_latitude', String(gpsData.lat));
      fd.append('actual_longitude', String(gpsData.lng));
      fd.append('gps_accuracy_meters', String(gpsData.accuracy));
      fd.append('location_captured_at', gpsData.capturedAt);
      fd.append('reverse_geocoded_address', address);
      fd.append('images', capturedFile);

      const { data } = await api.post('/inspections', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      toast.success(data.message || 'Inspection report submitted — Pending Government Verification');
      resetInspectionForm();
      setSelectedTask(null);
      setActiveSection('assigned');
      loadTasks();
    } catch (err) {
      toast.error(err.message || 'Failed to submit inspection report');
    } finally {
      setSubmitting(false);
    }
  };

  const navItems = [
    { to: '/engineer', label: 'My Assigned Work', icon: Briefcase },
  ];

  const submittableTasks = tasks.filter((t) =>
    ['pending', 'assigned', 'in_progress', 'rejected'].includes(t.status)
  );

  return (
    <PortalLayout
      title="Field Engineer Inspection Portal"
      subtitle="Verify reported infrastructure conditions on site and submit findings for government review"
      navItems={navItems}
      badgeCounts={{ '/engineer': submittableTasks.length }}
    >
      <div className="space-y-6">
        {/* Only Two Main Sections */}
        <div className="flex flex-wrap gap-3 border-b border-emerald-800/60 pb-4">
          <button
            type="button"
            onClick={() => {
              stopCameraTracks();
              setActiveSection('assigned');
            }}
            className={activeSection === 'assigned' ? 'btn-primary' : 'btn-secondary'}
          >
            <Briefcase className="h-4 w-4" />
            My Assigned Work ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('upload')}
            className={activeSection === 'upload' ? 'btn-primary' : 'btn-secondary'}
          >
            <Upload className="h-4 w-4" />
            Upload Inspection Report
          </button>
        </div>

        {/* SECTION A: MY ASSIGNED WORK */}
        {activeSection === 'assigned' && (
          <div className="space-y-4">
            {loading ? (
              <div className="card p-8 text-center text-sm text-emerald-200/75">
                Loading assigned inspection tasks...
              </div>
            ) : tasks.length === 0 ? (
              <div className="card p-8 text-center text-sm text-emerald-200/75">
                No inspection tasks have been assigned to you yet.
              </div>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {tasks.map((task) => {
                  const issue = task.master_issue || {};
                  const thumb = issue.media?.[0]?.public_url;
                  const badge = STATUS_LABELS[task.status] || STATUS_LABELS.assigned;
                  const canStart = ['pending', 'assigned', 'in_progress', 'rejected'].includes(task.status);

                  return (
                    <div key={task.id} className="card flex flex-col justify-between space-y-4 p-5">
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-emerald-400">
                            Inspection Task: {task.request_code || issue.issue_code}
                          </span>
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
                          <p><strong>Citizen Description:</strong> {issue.description}</p>
                          <p className="mt-1"><strong>Gov Instructions:</strong> {task.instructions || task.reason}</p>
                          <p className="mt-1 text-[11px] text-emerald-300/70">
                            Assigned: {new Date(task.created_at).toLocaleDateString()}
                            {task.deadline ? ` • Deadline: ${task.deadline}` : ''}
                          </p>
                        </div>

                        {task.status === 'rejected' && task.government_decision_reason && (
                          <div className="rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
                            <strong>Government Rejection Reason:</strong> {task.government_decision_reason}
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
                          View Task &amp; Map
                        </button>
                        {canStart && (
                          <button
                            type="button"
                            onClick={() => handleStartInspection(task)}
                            className="btn-primary py-1.5 text-xs"
                          >
                            <Play className="h-3.5 w-3.5" />
                            {task.status === 'in_progress' ? 'Continue Inspection' : 'Start Inspection'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* SECTION B: UPLOAD INSPECTION REPORT */}
        {activeSection === 'upload' && (
          <form onSubmit={handleSubmitInspection} className="mx-auto max-w-3xl space-y-6">
            <div className="card p-5">
              <label className="mb-1.5 block text-xs font-semibold text-emerald-100">
                Assigned Inspection Task *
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

            {/* Step 1: Capture Location */}
            <div className="card space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Step 1 – Capture Location *</h3>
                  <p className="text-xs text-emerald-200/75">
                    Detect your on-site GPS coordinates before capturing inspection evidence.
                  </p>
                </div>
                <button type="button" onClick={captureGps} disabled={gpsLoading} className="btn-primary text-xs">
                  <MapPin className="h-3.5 w-3.5" />
                  {gpsLoading ? 'Acquiring GPS...' : gpsData ? 'Refresh GPS' : 'Capture Location'}
                </button>
              </div>

              {gpsError && (
                <div className="rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
                  {gpsError}
                </div>
              )}

              {gpsData && (
                <div className="space-y-2 rounded-lg border border-emerald-800/70 bg-[#071c12] p-3 text-xs">
                  <p className="font-bold text-white">{address || 'Resolving address...'}</p>
                  <p className="font-mono text-[11px] text-emerald-300">
                    Lat: {gpsData.lat}, Lng: {gpsData.lng} • Accuracy: ±{gpsData.accuracy}m • Captured:{' '}
                    {new Date(gpsData.capturedAt).toLocaleTimeString()}
                  </p>
                  {gpsData.accuracy > 100 && (
                    <p className="text-amber-300">
                      GPS accuracy is low (±{gpsData.accuracy}m). Click Refresh GPS in an open area to retry.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Step 2: Capture Photograph */}
            <div className="card space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Step 2 – Capture Photograph *</h3>
                  <p className="text-xs text-emerald-200/75">
                    Live on-site rear camera capture is required.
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
                <div className="space-y-2 rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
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
                  <img src={previewUrl} alt="Inspection capture" className="max-h-72 w-full rounded-xl object-contain bg-black" />
                  {camPhase === 'preview' ? (
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={handleRetake} className="btn-secondary text-xs">
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retake
                      </button>
                      <button type="button" onClick={() => setCamPhase('confirmed')} className="btn-primary text-xs">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Continue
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

              <canvas ref={canvasRef} className="hidden" />
            </div>

            {/* Step 3 & 4: Inspection Findings & Result */}
            <div className="card space-y-4 p-5">
              <div>
                <label className="mb-1.5 block text-sm font-bold text-white">
                  Step 3 – Inspection Details *
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  className="input-field"
                  placeholder="Describe the actual condition of the road, pothole, drainage, or other infrastructure at the assigned location."
                  value={findings}
                  onChange={(e) => setFindings(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-bold text-white">
                  Step 4 – Inspection Result *
                </label>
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
                      The reported infrastructure issue exists at the inspected location.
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
                      The reported issue could not be verified or the report appears inaccurate.
                    </p>
                  </button>
                </div>
              </div>

              <div className="flex justify-end border-t border-emerald-800/60 pt-4">
                <button
                  type="submit"
                  disabled={submitting || !selectedTask || !gpsData || !capturedFile || camPhase !== 'confirmed'}
                  className="btn-primary px-6 py-2.5"
                >
                  <Send className="h-4 w-4" />
                  {submitting ? 'Submitting...' : 'Submit Inspection Report'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Task Details & Map Modal */}
      {detailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="card max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">
                  {detailModal.request_code || detailModal.master_issue?.issue_code}
                </span>
                <h3 className="text-base font-bold text-white">{detailModal.master_issue?.title}</h3>
              </div>
              <button type="button" onClick={() => setDetailModal(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <p className="text-xs text-emerald-200/85">
              <strong>Location:</strong> {detailModal.master_issue?.address || detailModal.master_issue?.locality}
            </p>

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
                  className="btn-primary w-full text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Directions to Site
                </a>
              </>
            )}
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
