import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  Camera,
  CheckCircle2,
  AlertTriangle,
  Send,
  BrainCircuit,
  RotateCcw,
  MapPin,
  RefreshCw,
  X,
  ShieldCheck,
} from 'lucide-react';
import CitizenShell from './CitizenShell';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { PriorityBadge } from '../../components/StatusBadge';

export default function ReportIssuePage() {
  const toast = useToast();
  const [categories, setCategories] = useState([]);
  const [catError, setCatError] = useState(null);

  // GPS-first + Live Camera state
  const [phase, setPhase] = useState('idle'); // 'idle' | 'requesting_gps' | 'gps_error' | 'requesting_camera' | 'camera_open' | 'captured_preview' | 'confirmed' | 'camera_error'
  const [gpsData, setGpsData] = useState(null); // { lat, lng, accuracy, capturedAt, permissionStatus }
  const [gpsError, setGpsError] = useState(null);
  const [cameraError, setCameraError] = useState(null);
  const [capturedFile, setCapturedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [geocodedAddress, setGeocodedAddress] = useState('');
  const [geocodedLocality, setGeocodedLocality] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm({
    defaultValues: {
      title: '',
      category_id: '',
      severity_observation: 'moderate',
    },
  });

  const selectedCategoryId = watch('category_id');

  const stopCameraTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    api
      .get('/reference/categories')
      .then((res) => {
        setCategories(res.data.data.categories || []);
        setCatError(null);
      })
      .catch((err) => {
        setCatError(err.message || 'Could not load infrastructure categories');
        toast.error(err.message || 'Could not load infrastructure categories');
      });

    return () => {
      stopCameraTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, []);

  // Attach MediaStream to <video> whenever camera_open becomes active
  useEffect(() => {
    if (phase === 'camera_open' && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [phase]);

  const reverseGeocode = async (lat, lng) => {
    try {
      const { data } = await api.get(`/reference/reverse-geocode?lat=${lat}&lng=${lng}`);
      setGeocodedAddress(data.data.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`);
      setGeocodedLocality(data.data.locality || 'Mangalore');
    } catch {
      setGeocodedAddress(`Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`);
      setGeocodedLocality('Mangalore');
    }
  };

  const openLiveCamera = async () => {
    if (!window.isSecureContext) {
      setCameraError('Live camera and GPS require a secure HTTPS connection.');
      setPhase('camera_error');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Your browser does not support live camera capture.');
      setPhase('camera_error');
      return;
    }

    setPhase('requesting_camera');
    setCameraError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setPhase('camera_open');
    } catch (err) {
      stopCameraTracks();
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraError('Camera permission was denied. Please allow camera access in your browser settings and retry.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraError('No camera device was found on this device.');
      } else if (err.name === 'NotReadableError') {
        setCameraError('Camera is currently in use by another application.');
      } else {
        setCameraError(err.message || 'Unable to access live camera.');
      }
      setPhase('camera_error');
    }
  };

  // Step 1: Request GPS FIRST, only open camera after GPS succeeds
  const startLocationAndCameraFlow = async () => {
    setGpsError(null);
    setCameraError(null);

    if (!window.isSecureContext) {
      setGpsError('Location and camera access require HTTPS.');
      setPhase('gps_error');
      return;
    }

    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by your browser.');
      setPhase('gps_error');
      return;
    }

    setPhase('requesting_gps');

    let permStatus = 'granted';
    try {
      if (navigator.permissions?.query) {
        const p = await navigator.permissions.query({ name: 'geolocation' });
        permStatus = p.state;
      }
    } catch {
      // Ignore Permissions API unavailability
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 0);
        const capturedAt = new Date().toISOString();

        setGpsData({
          lat,
          lng,
          accuracy,
          capturedAt,
          permissionStatus: permStatus,
        });

        reverseGeocode(lat, lng);
        await openLiveCamera();
      },
      (err) => {
        if (err.code === 1) {
          setGpsError(
            'Location permission was denied. Location is required to verify where the issue exists. Please enable Location access in your browser/site settings (lock icon → Site Settings → Location → Allow) and click Retry.'
          );
        } else if (err.code === 2) {
          setGpsError('GPS position is currently unavailable. Move to an open area or enable device location services and retry.');
        } else {
          setGpsError('Location request timed out. Please retry.');
        }
        setPhase('gps_error');
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, width, height);

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          toast.error('Failed to capture photo from camera stream.');
          return;
        }
        const file = new File([blob], `kudlanirmaan-capture-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const url = URL.createObjectURL(blob);
        setCapturedFile(file);
        setPreviewUrl(url);
        stopCameraTracks();
        setPhase('captured_preview');
      },
      'image/jpeg',
      0.88
    );
  };

  const handleRetake = async () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setCapturedFile(null);
    setPreviewUrl(null);
    await openLiveCamera();
  };

  const handleCloseCamera = () => {
    stopCameraTracks();
    setPhase(capturedFile ? 'confirmed' : 'idle');
  };

  const onSubmit = async (values) => {
    if (!gpsData) {
      toast.error('Verified GPS location is required before submitting.');
      return;
    }
    if (!capturedFile) {
      toast.error('Please capture a live photograph of the issue first.');
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('title', values.title);
      formData.append('category_id', values.category_id);
      formData.append('description', values.description);
      formData.append('severity_observation', values.severity_observation);
      formData.append('latitude', String(gpsData.lat));
      formData.append('longitude', String(gpsData.lng));
      formData.append('gps_accuracy_meters', String(gpsData.accuracy));
      formData.append('location_captured_at', gpsData.capturedAt);
      formData.append('location_permission_status', gpsData.permissionStatus);
      formData.append('evidence_capture_method', 'live_camera');
      formData.append('address', geocodedAddress || `Lat ${gpsData.lat}, Lng ${gpsData.lng}`);
      formData.append('locality', geocodedLocality || 'Mangalore');
      if (values.traffic_exposure_note) formData.append('traffic_exposure_note', values.traffic_exposure_note);
      if (values.is_accident_prone) formData.append('is_accident_prone', 'true');
      formData.append('images', capturedFile);

      const { data } = await api.post('/reports', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      setResult(data.data);
      toast.success(data.message);
      reset();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setCapturedFile(null);
      setPreviewUrl(null);
      setGpsData(null);
      setPhase('idle');
    } catch (err) {
      toast.error(err.message || 'Failed to submit report');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CitizenShell
      title="Report an Infrastructure Issue"
      subtitle="Live camera & verified GPS evidence capture for Mangalore"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        {result && (
          <div className="card border-emerald-500/70 bg-emerald-950/60 p-6">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" />
              <div className="flex-1 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-white">
                    Report {result.report.report_code} Submitted
                  </h3>
                  {result.assessment && (
                    <PriorityBadge
                      level={result.assessment.priority_level}
                      isEmergency={result.assessment.is_emergency}
                    />
                  )}
                </div>
                <p className="text-xs text-emerald-100/85">
                  {result.consolidated_into_existing
                    ? `Consolidated into Master Issue ${result.duplicate_match?.issue_code} (${result.duplicate_match?.distance_meters}m away).`
                    : 'Created a new Master Issue and scored by the KudlaNirmaan Intelligence Engine.'}
                </p>
                {result.evidence_analysis && (
                  <div className="flex items-start gap-2 rounded-lg border border-emerald-800/70 bg-[#071c12] p-3 text-xs text-emerald-100">
                    <BrainCircuit className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <div>
                      <p className="font-semibold capitalize">
                        Preliminary Evidence Check ({result.evidence_analysis.outcome.replace(/_/g, ' ')})
                      </p>
                      <p className="text-emerald-200/80">{result.evidence_analysis.summary}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Step 1: GPS + Live Camera Capture Card */}
        <div className="card space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-800/60 pb-3">
            <div>
              <h2 className="text-base font-bold text-white">1. Capture Live Photo &amp; GPS Location *</h2>
              <p className="text-xs text-emerald-200/75">
                Location permission is requested first, followed by live camera capture. Gallery uploads are disabled to improve evidence quality.
              </p>
            </div>
            {phase === 'idle' && (
              <button type="button" onClick={startLocationAndCameraFlow} className="btn-primary">
                <Camera className="h-4 w-4" />
                Open Camera
              </button>
            )}
          </div>

          {phase === 'idle' && (
            <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-5 text-center">
              <Camera className="mx-auto h-9 w-9 text-emerald-400" />
              <p className="mt-2 text-sm font-semibold text-white">Location Permission Required Before Camera Opens</p>
              <p className="mx-auto mt-1 max-w-md text-xs text-emerald-200/75">
                When you click <strong>Open Camera</strong>, your browser will ask for GPS location first, then open your rear camera to photograph the infrastructure issue.
              </p>
              <button type="button" onClick={startLocationAndCameraFlow} className="btn-primary mt-4">
                <Camera className="h-4 w-4" />
                Open Camera
              </button>
            </div>
          )}

          {phase === 'requesting_gps' && (
            <div className="flex items-center justify-center gap-3 rounded-xl border border-emerald-800/60 bg-[#071c12] p-6 text-sm text-emerald-100">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-800 border-t-emerald-400" />
              Acquiring high-accuracy GPS coordinates...
            </div>
          )}

          {phase === 'gps_error' && (
            <div className="space-y-3 rounded-xl border border-red-500/50 bg-red-950/50 p-4 text-xs text-red-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span>{gpsError}</span>
              </div>
              <button type="button" onClick={startLocationAndCameraFlow} className="btn-primary text-xs">
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Location &amp; Open Camera
              </button>
            </div>
          )}

          {phase === 'requesting_camera' && (
            <div className="flex items-center justify-center gap-3 rounded-xl border border-emerald-800/60 bg-[#071c12] p-6 text-sm text-emerald-100">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-800 border-t-emerald-400" />
              GPS acquired ({gpsData?.lat}, {gpsData?.lng}). Requesting camera permission...
            </div>
          )}

          {phase === 'camera_error' && (
            <div className="space-y-3 rounded-xl border border-red-500/50 bg-red-950/50 p-4 text-xs text-red-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span>{cameraError}</span>
              </div>
              <button type="button" onClick={openLiveCamera} className="btn-primary text-xs">
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Camera
              </button>
            </div>
          )}

          {phase === 'camera_open' && (
            <div className="space-y-3">
              <div className="relative overflow-hidden rounded-xl border border-emerald-700 bg-black">
                <video ref={videoRef} playsInline muted className="max-h-[400px] w-full object-cover" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={handleCloseCamera} className="btn-secondary text-xs">
                  <X className="h-3.5 w-3.5" />
                  Close Camera
                </button>
                <button type="button" onClick={capturePhoto} className="btn-primary px-6 py-2.5">
                  <Camera className="h-4 w-4" />
                  Capture Photo
                </button>
              </div>
            </div>
          )}

          {(phase === 'captured_preview' || phase === 'confirmed') && previewUrl && (
            <div className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-emerald-700 bg-black">
                <img src={previewUrl} alt="Captured evidence" className="max-h-72 w-full object-contain" />
              </div>

              {phase === 'captured_preview' && (
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={handleRetake} className="btn-secondary">
                    <RotateCcw className="h-4 w-4" />
                    Retake
                  </button>
                  <button type="button" onClick={() => setPhase('confirmed')} className="btn-primary">
                    <CheckCircle2 className="h-4 w-4" />
                    Continue
                  </button>
                </div>
              )}

              {phase === 'confirmed' && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-700/60 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-200">
                  <span className="flex items-center gap-1.5 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Live photo locked for submission
                  </span>
                  <button type="button" onClick={handleRetake} className="text-emerald-400 hover:underline">
                    Retake Photo
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Hidden canvas for frame capture */}
          <canvas ref={canvasRef} className="hidden" />

          {/* Captured GPS Details + Auto-Centered Map */}
          {gpsData && (
            <div className="space-y-3 border-t border-emerald-800/60 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-200">
                  <MapPin className="h-4 w-4 text-emerald-400" />
                  <span>
                    <strong>Detected Address:</strong> {geocodedAddress || 'Resolving address...'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[#071c12] px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                    Accuracy: ±{gpsData.accuracy}m
                  </span>
                  {gpsData.accuracy > 100 && (
                    <button type="button" onClick={startLocationAndCameraFlow} className="text-amber-300 underline">
                      Poor GPS — Retry
                    </button>
                  )}
                </div>
              </div>

              {gpsData.accuracy > 100 && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/50 p-2.5 text-xs text-amber-200">
                  GPS accuracy is ±{gpsData.accuracy}m (low precision). You may retry in an open area for a tighter pin.
                </div>
              )}

              <MapPicker
                mode="picker"
                selectedPosition={{ lat: gpsData.lat, lng: gpsData.lng }}
                heightClass="h-56 sm:h-64"
              />
            </div>
          )}
        </div>

        {/* Step 2: Issue Details Form */}
        <form onSubmit={handleSubmit(onSubmit)} className="card space-y-5 p-5 sm:p-6">
          <h2 className="text-base font-bold text-white">2. Issue Details</h2>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-emerald-100">Issue Title *</label>
            <input
              type="text"
              className="input-field"
              placeholder="e.g., Deep pothole near Pumpwell Circle"
              {...register('title', { required: 'Issue title is required' })}
            />
            {errors.title && <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>}
          </div>

          <div>
            <label className="mb-2 block text-xs font-semibold text-emerald-100">Infrastructure Category *</label>
            {catError && (
              <div className="mb-2 rounded-lg border border-red-500/40 bg-red-950/50 p-2.5 text-xs text-red-200">
                {catError}
              </div>
            )}
            <input type="hidden" {...register('category_id', { required: 'Please select a category' })} />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {categories.map((cat) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setValue('category_id', cat.id, { shouldValidate: true })}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-all ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/20 text-white ring-1 ring-emerald-400'
                        : 'border-emerald-800/70 bg-[#071c12] text-emerald-100 hover:border-emerald-600'
                    }`}
                  >
                    <span className="pr-2">{cat.name}</span>
                    {cat.emergency_capable && (
                      <span className="shrink-0 rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                        SOS
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {errors.category_id && <p className="mt-1 text-xs text-red-400">{errors.category_id.message}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-emerald-100">Detailed Description *</label>
              <textarea
                rows={4}
                className="input-field"
                placeholder="Describe the problem, nearby landmarks, and safety impact..."
                {...register('description', {
                  required: 'Description is required',
                  minLength: { value: 10, message: 'Minimum 10 characters required' },
                })}
              />
              {errors.description && <p className="mt-1 text-xs text-red-400">{errors.description.message}</p>}
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-emerald-100">Observed Severity</label>
                <select className="input-field" {...register('severity_observation')}>
                  <option value="low">Low — Minor wear</option>
                  <option value="moderate">Moderate — Needs attention</option>
                  <option value="high">High — Significant hazard</option>
                  <option value="critical">Critical — Immediate safety risk</option>
                </select>
              </div>
              <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/40 p-2.5 text-xs text-amber-100">
                <input type="checkbox" className="mt-0.5 h-4 w-4 rounded" {...register('is_accident_prone')} />
                <span>Flag as dangerous road / accident-prone hazard</span>
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-emerald-100">
              Commuter / Traffic Exposure Note (Optional)
            </label>
            <input
              type="text"
              className="input-field"
              placeholder="e.g., School bus route, blind curve, heavy evening traffic"
              {...register('traffic_exposure_note')}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-800/60 pt-4">
            <p className="flex items-center gap-1.5 text-[11px] text-emerald-200/70">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
              Live camera &amp; GPS metadata improve evidence quality; final verification is performed by authorized officials.
            </p>
            <button
              type="submit"
              disabled={submitting || !gpsData || !capturedFile || phase !== 'confirmed'}
              className="btn-primary px-6 py-2.5"
            >
              <Send className="h-4 w-4" />
              {submitting ? 'Submitting Report...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </div>
    </CitizenShell>
  );
}
