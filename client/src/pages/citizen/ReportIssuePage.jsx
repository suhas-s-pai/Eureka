import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Crosshair, Upload, CheckCircle2, AlertTriangle, Send, BrainCircuit } from 'lucide-react';
import CitizenShell from './CitizenShell';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { PriorityBadge } from '../../components/StatusBadge';

export default function ReportIssuePage({ isTrafficPolice = false, WrapperComponent = CitizenShell }) {
  const toast = useToast();
  const [categories, setCategories] = useState([]);
  const [position, setPosition] = useState({ lat: 12.8698, lng: 74.843 });
  const [files, setFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({
    defaultValues: {
      severity_observation: 'moderate',
      locality: 'Hampankatta',
    },
  });

  useEffect(() => {
    api
      .get('/reference/categories')
      .then((res) => setCategories(res.data.data.categories || []))
      .catch(() => toast.error('Could not load infrastructure categories'));
  }, []);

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
    setFiles(valid.slice(0, 5));
  };

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      const formData = new FormData();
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
      setFiles([]);
    } catch (err) {
      toast.error(err.message || 'Failed to submit report');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <WrapperComponent
      title={isTrafficPolice ? 'Report Traffic & Road Hazard' : 'Report Infrastructure Issue'}
      subtitle="Geotagged evidence submission with duplicate consolidation & AI-assisted preliminary analysis"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        {result && (
          <div className="card border-forest-300 bg-forest-50 p-6">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-forest-800" />
              <div className="flex-1 space-y-2">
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
                      <p className="font-semibold">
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

        <form onSubmit={handleSubmit(onSubmit)} className="card space-y-6 p-6">
          {/* Step 1: Category */}
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-charcoal">
              1. Infrastructure Category *
            </label>
            <select
              className="input-field"
              {...register('category_id', { required: 'Please select a category' })}
            >
              <option value="">Select category...</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
            {errors.category_id && <p className="mt-1 text-xs text-red-600">{errors.category_id.message}</p>}
          </div>

          {/* Step 2: Photographs */}
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-charcoal">
              2. Upload Evidence Photographs (Max 5 images, 5MB each)
            </label>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 px-4 py-6 text-center transition-colors hover:border-forest-600 hover:bg-forest-50/40">
              <Upload className="h-6 w-6 text-forest-700" />
              <span className="mt-2 text-sm font-medium text-charcoal">
                Click to select JPEG, PNG, or WEBP photos
              </span>
              <span className="mt-0.5 text-xs text-stone-500">
                {files.length > 0 ? `${files.length} file(s) selected: ${files.map((f) => f.name).join(', ')}` : 'Clear photos improve evidence confidence'}
              </span>
              <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleFileChange} />
            </label>
          </div>

          {/* Step 3 & 4: GPS & Map Selection */}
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
              height="280px"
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

          {/* Step 5 & 6: Description & Severity */}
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

              {isTrafficPolice && (
                <label className="mt-4 flex items-center gap-2 text-xs font-medium text-charcoal">
                  <input type="checkbox" className="h-4 w-4 rounded border-stone-300" {...register('is_accident_prone')} />
                  Flag as Accident-Prone Spot
                </label>
              )}
            </div>
          </div>

          {isTrafficPolice && (
            <div>
              <label className="mb-1 block text-sm font-semibold text-charcoal">
                Traffic Police Exposure Observation
              </label>
              <input
                type="text"
                className="input-field"
                placeholder="e.g., Peak hour two-wheeler bottleneck, heavy bus corridor..."
                {...register('traffic_exposure_note')}
              />
            </div>
          )}

          <div className="flex items-center justify-between border-t border-stone-200 pt-4">
            <p className="flex items-center gap-1.5 text-xs text-stone-500">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              Your personal identity is protected on public maps.
            </p>
            <button type="submit" disabled={submitting} className="btn-primary px-6 py-2.5">
              <Send className="h-4 w-4" />
              {submitting ? 'Analyzing & Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </div>
    </WrapperComponent>
  );
}
