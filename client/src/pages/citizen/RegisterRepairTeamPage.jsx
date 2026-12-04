import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Users, Upload, CheckCircle2, Clock, XCircle, ShieldAlert, Send } from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

const TEAM_CATEGORIES = [
  'Road and Pothole Repair',
  'Drainage and Sewerage',
  'Streetlight and Electrical Maintenance',
  'Water Pipeline Maintenance',
  'Waste Management',
  'General Infrastructure Maintenance',
];

export default function RegisterRepairTeamPage() {
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();
  const [applications, setApplications] = useState([]);
  const [docs, setDocs] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    defaultValues: {
      leader_name: profile?.full_name || '',
      email: profile?.email || '',
      contact_number: profile?.phone || '',
      service_area: profile?.locality || 'Mangalore',
      team_size: 4,
    },
  });

  const loadApps = () => {
    api
      .get('/repair-teams/my-application')
      .then((res) => setApplications(res.data.data.applications || []))
      .catch(() => {});
  };

  useEffect(loadApps, []);

  const activeApp = applications.find((a) => ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'SUSPENDED'].includes(a.status));

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(values).forEach(([k, v]) => {
        if (v !== undefined && v !== null) fd.append(k, String(v));
      });
      for (const f of docs) {
        fd.append('documents', f);
      }
      await api.post('/repair-teams/apply', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Repair Team application submitted! Status: PENDING review.');
      await refreshProfile();
      loadApps();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CitizenShell
      title="Register as Repair Team"
      subtitle="Apply to become an authorized KudlaNirmaan maintenance & repair team"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Existing Applications Status */}
        {applications.length > 0 && (
          <div className="space-y-3">
            {applications.map((app) => (
              <div
                key={app.id}
                className={`card p-5 ${
                  app.status === 'APPROVED'
                    ? 'border-emerald-500/70'
                    : app.status === 'REJECTED' || app.status === 'SUSPENDED'
                    ? 'border-red-500/70'
                    : 'border-amber-500/70'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-emerald-400">{app.application_code}</span>
                    <h3 className="text-base font-bold text-white">{app.team_name}</h3>
                    <p className="text-xs text-emerald-200/75">
                      {app.team_category} • {app.service_area} • Team Size: {app.team_size}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase ${
                      app.status === 'APPROVED'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : app.status === 'REJECTED' || app.status === 'SUSPENDED'
                        ? 'bg-red-500/20 text-red-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {app.status === 'APPROVED' && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {(app.status === 'PENDING' || app.status === 'UNDER_REVIEW') && <Clock className="h-3.5 w-3.5" />}
                    {app.status === 'REJECTED' && <XCircle className="h-3.5 w-3.5" />}
                    {app.status === 'SUSPENDED' && <ShieldAlert className="h-3.5 w-3.5" />}
                    {app.status}
                  </span>
                </div>

                {(app.government_feedback || app.rejection_reason) && (
                  <div className="mt-3 rounded-lg border border-emerald-800/60 bg-[#071c12] p-3 text-xs text-emerald-100">
                    <strong>Government Feedback:</strong> {app.rejection_reason || app.government_feedback}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Application Form (hidden if active pending/approved application already exists) */}
        {activeApp ? (
          <div className="card p-6 text-center text-sm text-emerald-100/85">
            You already have an application with status <strong>{activeApp.status}</strong>. Duplicate active applications are not permitted.
          </div>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="card space-y-5 p-6">
            <div className="flex items-center gap-2 border-b border-emerald-800/60 pb-3">
              <Users className="h-5 w-5 text-emerald-400" />
              <h2 className="text-base font-bold text-white">Repair Team Registration Application</h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Name *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Kudla Rapid Road Squad"
                  {...register('team_name', { required: 'Team name is required' })}
                />
                {errors.team_name && <p className="mt-1 text-xs text-red-400">{errors.team_name.message}</p>}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Category *</label>
                <select className="input-field" {...register('team_category', { required: true })}>
                  {TEAM_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Leader Name *</label>
                <input
                  type="text"
                  className="input-field"
                  {...register('leader_name', { required: 'Leader name is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Contact Number *</label>
                <input
                  type="tel"
                  className="input-field"
                  placeholder="+91 98450..."
                  {...register('contact_number', { required: 'Contact number is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Email Address *</label>
                <input
                  type="email"
                  className="input-field"
                  {...register('email', { required: 'Email is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Size *</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  className="input-field"
                  {...register('team_size', { required: true, min: 1 })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Service Area / Locality *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Hampankatta, Kadri, Pumpwell"
                  {...register('service_area', { required: 'Service area is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Experience *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., 5 years in civil asphalt & concrete works"
                  {...register('experience', { required: 'Experience is required' })}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Team Member Details</label>
              <textarea
                rows={2}
                className="input-field"
                placeholder="List key technicians/workers and their specializations..."
                {...register('member_details')}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Team Description &amp; Equipment *</label>
              <textarea
                rows={3}
                className="input-field"
                placeholder="Describe your capabilities, tools, safety gear, and past civic repair experience..."
                {...register('description', {
                  required: 'Description is required',
                  minLength: { value: 10, message: 'Minimum 10 characters required' },
                })}
              />
              {errors.description && <p className="mt-1 text-xs text-red-400">{errors.description.message}</p>}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-emerald-100">
                Supporting Documents / Certificates (JPEG, PNG, WEBP, PDF — max 3)
              </label>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-emerald-700/70 bg-[#071c12] px-4 py-5 text-center hover:border-emerald-400">
                <Upload className="h-5 w-5 text-emerald-400" />
                <span className="mt-1.5 text-xs font-medium text-white">
                  {docs.length > 0
                    ? `${docs.length} file(s) selected: ${docs.map((d) => d.name).join(', ')}`
                    : 'Click to upload license, registration, or safety certificates'}
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => setDocs(Array.from(e.target.files || []).slice(0, 3))}
                />
              </label>
            </div>

            <div className="flex justify-end border-t border-emerald-800/60 pt-4">
              <button type="submit" disabled={submitting} className="btn-primary px-6 py-2.5">
                <Send className="h-4 w-4" />
                {submitting ? 'Submitting Application...' : 'Submit Application'}
              </button>
            </div>
          </form>
        )}
      </div>
    </CitizenShell>
  );
}
