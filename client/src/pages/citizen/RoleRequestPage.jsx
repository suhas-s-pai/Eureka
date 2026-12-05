import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  Wrench,
  HardHat,
  Upload,
  CheckCircle2,
  Clock,
  XCircle,
  ShieldAlert,
  Send,
  ArrowRight,
  X,
} from 'lucide-react';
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

function StatusBadgePill({ status }) {
  const isApproved = status === 'APPROVED';
  const isRejected = status === 'REJECTED' || status === 'SUSPENDED';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase ${
        isApproved
          ? 'bg-emerald-500/20 text-emerald-300'
          : isRejected
          ? 'bg-red-500/20 text-red-300'
          : 'bg-amber-500/20 text-amber-300'
      }`}
    >
      {isApproved && <CheckCircle2 className="h-3.5 w-3.5" />}
      {!isApproved && !isRejected && <Clock className="h-3.5 w-3.5" />}
      {status === 'REJECTED' && <XCircle className="h-3.5 w-3.5" />}
      {status === 'SUSPENDED' && <ShieldAlert className="h-3.5 w-3.5" />}
      {status}
    </span>
  );
}

export default function RoleRequestPage() {
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();

  const [teamApps, setTeamApps] = useState([]);
  const [engApps, setEngApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeForm, setActiveForm] = useState(null); // null | 'team' | 'engineer'

  const [teamDocs, setTeamDocs] = useState([]);
  const [engDocs, setEngDocs] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const teamForm = useForm({
    defaultValues: {
      leader_name: profile?.full_name || '',
      email: profile?.email || '',
      contact_number: profile?.phone || '',
      service_area: profile?.locality || 'Mangalore',
      team_size: 4,
    },
  });

  const engForm = useForm({
    defaultValues: {
      full_name: profile?.full_name || '',
      email: profile?.email || '',
      contact_number: profile?.phone || '',
      service_area: profile?.locality || 'Mangalore',
      years_of_experience: 2,
    },
  });

  const loadAll = () => {
    setLoading(true);
    Promise.all([
      api.get('/repair-teams/my-application').catch(() => ({ data: { data: { applications: [] } } })),
      api.get('/field-engineer-applications/my-application').catch(() => ({ data: { data: { applications: [] } } })),
    ])
      .then(([tRes, eRes]) => {
        setTeamApps(tRes.data.data.applications || []);
        setEngApps(eRes.data.data.applications || []);
      })
      .finally(() => setLoading(false));
  };

  useEffect(loadAll, []);

  const activeTeamApp = teamApps.find((a) => ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'SUSPENDED'].includes(a.status));
  const latestTeamApp = teamApps[0] || null;

  const activeEngApp = engApps.find((a) => ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'SUSPENDED'].includes(a.status));
  const latestEngApp = engApps[0] || null;

  const submitTeam = async (values) => {
    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(values).forEach(([k, v]) => {
        if (v !== undefined && v !== null) fd.append(k, String(v));
      });
      for (const f of teamDocs) fd.append('documents', f);
      await api.post('/repair-teams/apply', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Repair Team application submitted! Status: PENDING review.');
      setActiveForm(null);
      setTeamDocs([]);
      await refreshProfile();
      loadAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const submitEngineer = async (values) => {
    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(values).forEach(([k, v]) => {
        if (v !== undefined && v !== null) fd.append(k, String(v));
      });
      for (const f of engDocs) fd.append('documents', f);
      await api.post('/field-engineer-applications/apply', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('Field Engineer application submitted! Status: PENDING review.');
      setActiveForm(null);
      setEngDocs([]);
      await refreshProfile();
      loadAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CitizenShell
      title="Role Request"
      subtitle="Apply to become an authorized Repair Team or Field Engineer for KudlaNirmaan"
    >
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Two Visually Distinct Application Blocks */}
        <div className="grid gap-6 md:grid-cols-2">
          {/* Block 1: Apply as Repair Team */}
          <div className="card flex flex-col justify-between border-emerald-700/70 p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                  <Wrench className="h-6 w-6" />
                </div>
                {latestTeamApp && <StatusBadgePill status={latestTeamApp.status} />}
              </div>
              <h2 className="text-lg font-bold text-white">Apply as Repair Team</h2>
              <p className="text-xs leading-relaxed text-emerald-100/80">
                Apply to become an authorized KudlaNirmaan maintenance and repair team.
              </p>

              {latestTeamApp && (
                <div className="rounded-lg border border-emerald-800/70 bg-[#071c12] p-3 text-xs">
                  <p className="font-semibold text-white">
                    {latestTeamApp.application_code} • {latestTeamApp.team_name}
                  </p>
                  <p className="mt-0.5 text-emerald-200/75">{latestTeamApp.team_category}</p>
                  {(latestTeamApp.rejection_reason || latestTeamApp.government_feedback) && (
                    <p className="mt-1.5 text-amber-200">
                      <strong>Remarks:</strong> {latestTeamApp.rejection_reason || latestTeamApp.government_feedback}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="mt-5 pt-2">
              {!activeTeamApp ? (
                <button
                  type="button"
                  onClick={() => setActiveForm(activeForm === 'team' ? null : 'team')}
                  className="btn-primary w-full"
                >
                  {activeForm === 'team' ? 'Hide Form' : latestTeamApp?.status === 'REJECTED' ? 'Re-Apply Now' : 'Apply Now'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <p className="text-center text-xs font-medium text-emerald-300/80">
                  Active application ({activeTeamApp.status})
                </p>
              )}
            </div>
          </div>

          {/* Block 2: Apply as Field Engineer */}
          <div className="card flex flex-col justify-between border-sky-700/60 p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
                  <HardHat className="h-6 w-6" />
                </div>
                {latestEngApp && <StatusBadgePill status={latestEngApp.status} />}
              </div>
              <h2 className="text-lg font-bold text-white">Apply as Field Engineer</h2>
              <p className="text-xs leading-relaxed text-emerald-100/80">
                Apply to become an authorized field engineer who can inspect reported infrastructure issues, verify site conditions, provide technical assessments, and submit inspection findings to the government administration.
              </p>

              {latestEngApp && (
                <div className="rounded-lg border border-emerald-800/70 bg-[#071c12] p-3 text-xs">
                  <p className="font-semibold text-white">
                    {latestEngApp.application_code} • {latestEngApp.qualification}
                  </p>
                  <p className="mt-0.5 text-emerald-200/75">
                    <strong>Specialization:</strong> {latestEngApp.specialization}
                  </p>
                  <p className="mt-0.5 text-sky-300">
                    <strong>Assigned Department:</strong>{' '}
                    {profile?.department?.name || 'Unassigned (Pending Admin Assignment)'}
                  </p>
                  {(latestEngApp.rejection_reason || latestEngApp.government_feedback) && (
                    <p className="mt-1.5 text-amber-200">
                      <strong>Remarks:</strong> {latestEngApp.rejection_reason || latestEngApp.government_feedback}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="mt-5 pt-2">
              {!activeEngApp ? (
                <button
                  type="button"
                  onClick={() => setActiveForm(activeForm === 'engineer' ? null : 'engineer')}
                  className="btn-primary w-full"
                >
                  {activeForm === 'engineer' ? 'Hide Form' : latestEngApp?.status === 'REJECTED' ? 'Re-Apply Now' : 'Apply Now'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <p className="text-center text-xs font-medium text-emerald-300/80">
                  Active application ({activeEngApp.status})
                </p>
              )}
            </div>
          </div>
        </div>

        {loading && (
          <p className="text-center text-xs text-emerald-200/70">Checking your application status...</p>
        )}

        {/* Repair Team Registration Form */}
        {activeForm === 'team' && !activeTeamApp && (
          <form onSubmit={teamForm.handleSubmit(submitTeam)} className="card space-y-5 p-6">
            <div className="flex items-center justify-between border-b border-emerald-800/60 pb-3">
              <div className="flex items-center gap-2">
                <Wrench className="h-5 w-5 text-emerald-400" />
                <h3 className="text-base font-bold text-white">Repair Team Registration Application</h3>
              </div>
              <button type="button" onClick={() => setActiveForm(null)} className="text-emerald-300 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Name *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Kudla Rapid Road Squad"
                  {...teamForm.register('team_name', { required: 'Team name is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Category *</label>
                <select className="input-field" {...teamForm.register('team_category', { required: true })}>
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
                  {...teamForm.register('leader_name', { required: 'Leader name is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Contact Number *</label>
                <input
                  type="tel"
                  className="input-field"
                  {...teamForm.register('contact_number', { required: 'Contact number is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Email Address *</label>
                <input
                  type="email"
                  className="input-field"
                  {...teamForm.register('email', { required: 'Email is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Team Size *</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  className="input-field"
                  {...teamForm.register('team_size', { required: true, min: 1 })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Service Area / Locality *</label>
                <input
                  type="text"
                  className="input-field"
                  {...teamForm.register('service_area', { required: 'Service area is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Experience *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., 5 years in civil asphalt works"
                  {...teamForm.register('experience', { required: 'Experience is required' })}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Team Member Details</label>
              <textarea
                rows={2}
                className="input-field"
                placeholder="List key technicians/workers and their specializations..."
                {...teamForm.register('member_details')}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Team Description &amp; Equipment *</label>
              <textarea
                rows={3}
                className="input-field"
                placeholder="Describe capabilities, tools, safety gear, and past civic repair experience..."
                {...teamForm.register('description', { required: true, minLength: 10 })}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-emerald-100">
                Supporting Documents / Certificates (JPEG, PNG, WEBP, PDF — max 3)
              </label>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-emerald-700/70 bg-[#071c12] px-4 py-4 text-center hover:border-emerald-400">
                <Upload className="h-5 w-5 text-emerald-400" />
                <span className="mt-1 text-xs text-white">
                  {teamDocs.length > 0 ? `${teamDocs.length} file(s) selected` : 'Upload supporting documents'}
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => setTeamDocs(Array.from(e.target.files || []).slice(0, 3))}
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-emerald-800/60 pt-4">
              <button type="button" onClick={() => setActiveForm(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="btn-primary px-6">
                <Send className="h-4 w-4" />
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
            </div>
          </form>
        )}

        {/* Field Engineer Application Form */}
        {activeForm === 'engineer' && !activeEngApp && (
          <form onSubmit={engForm.handleSubmit(submitEngineer)} className="card space-y-5 p-6">
            <div className="flex items-center justify-between border-b border-emerald-800/60 pb-3">
              <div className="flex items-center gap-2">
                <HardHat className="h-5 w-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">Field Engineer Application</h3>
              </div>
              <button type="button" onClick={() => setActiveForm(null)} className="text-emerald-300 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Full Name *</label>
                <input
                  type="text"
                  className="input-field"
                  {...engForm.register('full_name', { required: 'Full name is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Email Address *</label>
                <input
                  type="email"
                  className="input-field"
                  {...engForm.register('email', { required: 'Email is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Contact Number *</label>
                <input
                  type="tel"
                  className="input-field"
                  {...engForm.register('contact_number', { required: 'Contact number is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Engineering Qualification *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., B.E. Civil Engineering / Diploma in Electrical"
                  {...engForm.register('qualification', { required: 'Qualification is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Engineering Specialization *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Structural, Transportation, Hydraulics, Power"
                  {...engForm.register('specialization', { required: 'Specialization is required' })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Years of Experience *</label>
                <input
                  type="number"
                  min={0}
                  max={70}
                  className="input-field"
                  {...engForm.register('years_of_experience', { required: true, min: 0 })}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">
                  Professional Registration / License Number (Optional)
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., KEC-2021-4821"
                  {...engForm.register('license_number')}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Service Area / Locality *</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Hampankatta, Kadri, Surathkal"
                  {...engForm.register('service_area', { required: 'Service area is required' })}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Previous Relevant Experience *</label>
              <textarea
                rows={2}
                className="input-field"
                placeholder="Summarize past site inspection, municipal audit, or structural assessment experience..."
                {...engForm.register('previous_experience', {
                  required: 'Previous experience is required',
                  minLength: { value: 5, message: 'Minimum 5 characters required' },
                })}
              />
              {engForm.formState.errors.previous_experience && (
                <p className="mt-1 text-xs text-red-400">{engForm.formState.errors.previous_experience.message}</p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Technical Skills and Expertise *</label>
              <input
                type="text"
                className="input-field"
                placeholder="e.g., Pavement condition survey, drainage hydraulics, electrical safety audit"
                {...engForm.register('technical_skills', {
                  required: 'Technical skills are required',
                  minLength: { value: 3, message: 'Minimum 3 characters required' },
                })}
              />
              {engForm.formState.errors.technical_skills && (
                <p className="mt-1 text-xs text-red-400">{engForm.formState.errors.technical_skills.message}</p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Application Description *</label>
              <textarea
                rows={3}
                className="input-field"
                placeholder="Explain why you want to serve as a KudlaNirmaan Field Engineer..."
                {...engForm.register('description', {
                  required: 'Application description is required',
                  minLength: { value: 10, message: 'Minimum 10 characters required' },
                })}
              />
              {engForm.formState.errors.description && (
                <p className="mt-1 text-xs text-red-400">{engForm.formState.errors.description.message}</p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-emerald-100">
                Supporting Documents / Certificates (JPEG, PNG, WEBP, PDF — max 3)
              </label>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-sky-700/60 bg-[#071c12] px-4 py-4 text-center hover:border-sky-400">
                <Upload className="h-5 w-5 text-sky-400" />
                <span className="mt-1 text-xs text-white">
                  {engDocs.length > 0 ? `${engDocs.length} file(s) selected` : 'Upload degree, license, or ID certificates'}
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => setEngDocs(Array.from(e.target.files || []).slice(0, 3))}
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-emerald-800/60 pt-4">
              <button type="button" onClick={() => setActiveForm(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="btn-primary px-6">
                <Send className="h-4 w-4" />
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
            </div>
          </form>
        )}
      </div>
    </CitizenShell>
  );
}
