import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  Crosshair,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Send,
  BrainCircuit,
  X,
  MapPin,
  Camera,
  FileText,
  Layers,
} from 'lucide-react';
import CitizenShell from './CitizenShell';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { PriorityBadge } from '../../components/StatusBadge';

export default function ReportIssuePage() {
  const toast = useToast();
  const [categories, setCategories] = useState([]);
  const [position, setPosition] = useState({ lat: 12.8698, lng: 74.843 });
  const [files, setFiles] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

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
      locality: 'Hampankatta',
    },
  });

  const selectedCategoryId = watch('category_id');

  useEffect(() => {
    api
      .get('/reference/categories')
      .then((res) => setCategories(res.data.data.categories || []))
      .catch(() => toast.error('Could not load infrastructure categories'));
  }, []);

  useEffect(() => {
    return () => {
      previews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [previews]);

  const captureGPS = () => {
    if (!navigator.geolocation) {
      toast.warning('Geolocation is not supported by your browser. Please click on the map.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setPosition({ lat, lng });
        toast.success(`GPS captured: ${lat}, ${lng}`);
      },
      () => toast.warning('Location permission denied. Click on the map to pin the location.')
    );
  };

  const handleFileChange = (e) => {
    const selected = Array.from(e.target.files || []);
    const valid = [];
    for (const f of selected) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
        toast.error(`${f.name}: Only JPEG, PNG, or WEBP allowed.`);
        continue;
      }
      if (f.size > 5 * 1024 * 1024) {
        toast.error(`${f.name}: Exceeds 5MB limit.`);
        continue;
      }
      valid.push(f);
    }
    const merged = [...files, ...valid].slice(0, 5);
    previews.forEach((url) => URL.revokeObjectURL(url));
    setFiles(merged);
    setPreviews(merged.map((f) => URL.createObjectURL(f)));
  };

  const removeFile = (idx) => {
    URL.revokeObjectURL(previews[idx]);
    setFiles((prev) => prev.filter((_, i) => i !== idx));
    setPreviews((prev) => prev.filter((_, i) => i !== idx));
  };

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      const formData = new FormData();
      if (values.title) formData.append('title', values.title);
      formData.append('category_id', values.category_id);
      formData.append('description', values.description);
      formData.append('severity_observation', values.severity_observation);
      formData.append('latitude', String(position.lat));
      formData.append('longitude', String(position.lng));
      if (values.address) formData.append('address', values.address);
      if (values.locality) formData.append('locality', values.locality);
      if (values.traffic_exposure_note) formData.append('traffic_exposure_note', values.traffic_exposure_note);
      if (values.is_accident_prone) formData.append('is_accident_prone', 'true');

      for (const f of files) {
        formData.append('images', f);
      }

      const { data } = await api.post('/reports', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      setResult(data.data);
      toast.success(data.message);
      reset();
      previews.forEach((url) => URL.revokeObjectURL(url));
      setFiles([]);
      setPreviews([]);
    } catch (err) {
      toast.error(err.message || 'Failed to submit report');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CitizenShell
      title="Report an Infrastructure Issue"
      subtitle="Guided geotagged evidence submission with duplicate consolidation & AI-assisted analysis"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Step Overview Bar */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { icon: Layers, label: '1. Category' },
            { icon: Camera, label: '2. Evidence Photos' },
            { icon: MapPin, label: '3. GPS / Map Pin' },
            { icon: FileText, label: '4. Hazard Details' },
          ].map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.label}
                className="flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-xs font-semibold text-forest-900 shadow-2xs"
              >
                <Icon className="h-4 w-4 shrink-0 text-forest-700" />
                <span className="truncate">{s.label}</span>
              </div>
            );
          })}
        </div>

        {/* Submission Result Banner */}
        {result && (
          <div className="card border-forest-300 bg-forest-50 p-6">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-forest-800" />
              <div className="flex-1 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-forest-950">
                    Report {result.report.report_code} Submitted
                  </h3>
                  {result.assessment && (
                    <PriorityBadge
                      level={result.assessment.priority_level}
                      isEmergency={result.assessment.is_emergency}
                    />
                  )}
                </div>

                {result.consolidated_into_existing ? (
                  <p className="text-sm text-forest-900">
                    <strong>Duplicate Consolidation:</strong> Your report was matched and consolidated into
                    existing Master Issue{' '}
                    <span className="font-mono font-semibold">{result.duplicate_match?.issue_code}</span> (
                    {result.duplicate_match?.distance_meters}m away, {result.duplicate_match?.similarity_score}% match).
                  </p>
                ) : (
                  <p className="text-sm text-forest-900">
                    Created a new Master Issue and scored by the Kudla360 Intelligence Engine.
                  </p>
                )}

                {result.assessment && (
                  <div className="rounded-lg border border-forest-200 bg-white p-3 text-xs text-charcoal">
                    <div className="flex flex-wrap gap-4 font-medium">
                      <span>Risk Score: <strong>{result.assessment.risk_score}/100</strong></span>
                      <span>Evidence Confidence: <strong>{result.assessment.evidence_confidence}%</strong></span>
                      <span>Recommended Action: <strong className="capitalize">{result.assessment.recommended_action.replace(/_/g, ' ')}</strong></span>
                    </div>
                  </div>
                )}

                {result.evidence_analysis && (
                  <div className="flex items-start gap-2 rounded-lg border border-stone-200 bg-white p-3 text-xs text-stone-700">
                    <BrainCircuit className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" />
                    <div>
                      <p className="font-semibold capitalize">
                        Preliminary Evidence Check ({result.evidence_analysis.outcome.replace(/_/g, ' ')})
                      </p>
                      <p>{result.evidence_analysis.summary}</p>
                      <p className="mt-1 text-[11px] text-stone-500">{result.evidence_analysis.disclaimer}</p>
                    </div>
                  </div>
                )}

                {result.points_awarded > 0 && (
                  <p className="text-xs font-semibold text-forest-800">
                    +{result.points_awarded} contribution points awarded for verified non-duplicate reporting!
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="card space-y-6 p-5 sm:p-7">
          {/* Issue Title */}
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-white">
              Issue Title *
            </label>
            <input
              type="text"
              className="input-field"
              placeholder="e.g., Deep pothole near Pumpwell Circle"
              {...register('title', { required: 'Issue title is required' })}
            />
            {errors.title && <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>}
          </div>

          {/* Step 1: Visual Category Picker */}
          <div>
            <label className="mb-2 block text-sm font-semibold text-charcoal">
              1. Select Infrastructure Category *
            </label>
            <input type="hidden" {...register('category_id', { required: 'Please select a category' })} />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {categories.map((cat) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setValue('category_id', cat.id, { shouldValidate: true })}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-all ${
                      active
                        ? 'border-forest-800 bg-forest-50 text-forest-950 ring-1 ring-forest-800'
                        : 'border-stone-200 bg-white text-charcoal hover:border-forest-400'
                    }`}
                  >
                    <span className="pr-2">{cat.name}</span>
                    {cat.emergency_capable && (
                      <span className="shrink-0 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                        SOS
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {errors.category_id && <p className="mt-1.5 text-xs text-red-600">{errors.category_id.message}</p>}
          </div>

          {/* Step 2: Photographs with Preview */}
          <div>
            <label className="mb-2 block text-sm font-semibold text-charcoal">
              2. Upload Evidence Photographs (Max 5 images, 5MB each)
            </label>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-stone-300 bg-stone-50/70 px-4 py-6 text-center transition-colors hover:border-forest-600 hover:bg-forest-50/40">
              <Upload className="h-6 w-6 text-forest-700" />
              <span className="mt-2 text-sm font-medium text-charcoal">
                Tap or click to attach JPEG, PNG, or WEBP photos
              </span>
              <span className="mt-0.5 text-xs text-stone-500">
                Clear photos improve evidence confidence &amp; speed up verification
              </span>
              <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleFileChange} />
            </label>

            {previews.length > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {previews.map((src, idx) => (
                  <div key={src} className="group relative overflow-hidden rounded-lg border border-stone-200">
                    <img src={src} alt={files[idx]?.name} className="h-24 w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removeFile(idx)}
                      className="absolute right-1 top-1 rounded-full bg-charcoal/80 p-1 text-white hover:bg-red-700"
                      aria-label="Remove image"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Step 3: GPS & Map Selection */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-semibold text-charcoal">
                3. Pin Location on Mangalore Map or Capture GPS *
              </label>
              <button type="button" onClick={captureGPS} className="btn-secondary py-1.5 text-xs">
                <Crosshair className="h-3.5 w-3.5" />
                Use My Current GPS
              </button>
            </div>
            <MapPicker
              mode="picker"
              selectedPosition={position}
              onSelectLocation={(lat, lng) => setPosition({ lat, lng })}
              heightClass="h-64 sm:h-72"
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Coordinates</label>
                <input
                  type="text"
                  readOnly
                  value={`${position.lat}, ${position.lng}`}
                  className="input-field bg-stone-50 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Locality / Area</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Hampankatta, Kadri"
                  {...register('locality')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">Landmark / Street</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Near Jyothi Circle"
                  {...register('address')}
                />
              </div>
            </div>
          </div>

          {/* Step 4: Description, Severity & Road Hazard Flags */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-semibold text-charcoal">
                4. Detailed Description *
              </label>
              <textarea
                rows={4}
                className="input-field"
                placeholder="Describe the exact problem, nearby schools/hospitals/bus stops, and safety impact..."
                {...register('description', {
                  required: 'Description is required',
                  minLength: { value: 10, message: 'Please provide at least 10 characters' },
                })}
              />
              {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description.message}</p>}
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-charcoal">
                  5. Observed Severity
                </label>
                <select className="input-field" {...register('severity_observation')}>
                  <option value="low">Low — Minor wear</option>
                  <option value="moderate">Moderate — Needs attention</option>
                  <option value="high">High — Significant hazard</option>
                  <option value="critical">Critical — Immediate safety risk</option>
                </select>
              </div>

              <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs font-medium text-amber-950">
                <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-stone-300" {...register('is_accident_prone')} />
                <span>Flag as dangerous road / accident-prone hazard</span>
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-600">
              Commuter / Traffic Exposure Observation (Optional)
            </label>
            <input
              type="text"
              className="input-field"
              placeholder="e.g., Heavy school bus traffic, blind curve, or peak-hour bottleneck..."
              {...register('traffic_exposure_note')}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4">
            <p className="flex items-center gap-1.5 text-xs text-stone-500">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              Your personal identity is never shown on public maps.
            </p>
            <button type="submit" disabled={submitting} className="btn-primary px-6 py-2.5">
              <Send className="h-4 w-4" />
              {submitting ? 'Analyzing & Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </div>
    </CitizenShell>
  );
}
