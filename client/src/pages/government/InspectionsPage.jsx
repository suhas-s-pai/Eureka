import { useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

export default function InspectionsPage() {
  const toast = useToast();
  const [inspections, setInspections] = useState([]);
  const [issues, setIssues] = useState([]);
  const [form, setForm] = useState({
    master_issue_id: '',
    inspection_type: 'field',
    physical_observations: '',
    technical_notes: '',
    recommended_method: '',
    estimated_repair_cost: '',
    estimated_duration_hours: '',
    verification_result: 'verified',
  });

  const loadData = () => {
    api.get('/inspections').then((res) => setInspections(res.data.data.inspections || []));
    api.get('/issues?limit=50').then((res) => setIssues(res.data.data.issues || []));
  };

  useEffect(loadData, []);

  const submitInspection = async (e) => {
    e.preventDefault();
    try {
      await api.post('/inspections', {
        ...form,
        estimated_repair_cost: form.estimated_repair_cost ? Number(form.estimated_repair_cost) : null,
        estimated_duration_hours: form.estimated_duration_hours ? Number(form.estimated_duration_hours) : null,
      });
      toast.success('Inspection recorded and issue risk reassessed');
      setForm({
        master_issue_id: '',
        inspection_type: 'field',
        physical_observations: '',
        technical_notes: '',
        recommended_method: '',
        estimated_repair_cost: '',
        estimated_duration_hours: '',
        verification_result: 'verified',
      });
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <GovShell
      title="Field & Engineering Inspections"
      subtitle="Physical verification and technical repair estimation supporting the priority engine"
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={submitInspection} className="card space-y-3 p-5">
          <h3 className="text-base font-semibold text-charcoal">Record Inspection</h3>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Master Issue *</label>
            <select
              required
              className="input-field"
              value={form.master_issue_id}
              onChange={(e) => setForm((f) => ({ ...f, master_issue_id: e.target.value }))}
            >
              <option value="">Select issue...</option>
              {issues.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.issue_code} — {i.title.slice(0, 40)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Type</label>
              <select
                className="input-field"
                value={form.inspection_type}
                onChange={(e) => setForm((f) => ({ ...f, inspection_type: e.target.value }))}
              >
                <option value="field">Field Inspection</option>
                <option value="engineering">Engineering Assessment</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Result</label>
              <select
                className="input-field"
                value={form.verification_result}
                onChange={(e) => setForm((f) => ({ ...f, verification_result: e.target.value }))}
              >
                <option value="verified">Verified</option>
                <option value="needs_more_evidence">Needs More Evidence</option>
                <option value="emergency_escalated">Emergency Escalate</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Physical Observations *</label>
            <textarea
              rows={3}
              required
              className="input-field"
              value={form.physical_observations}
              onChange={(e) => setForm((f) => ({ ...f, physical_observations: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Recommended Repair Method</label>
            <input
              type="text"
              className="input-field"
              placeholder="e.g., Hot-mix asphalt patching + edge sealing"
              value={form.recommended_method}
              onChange={(e) => setForm((f) => ({ ...f, recommended_method: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Est. Cost (INR)</label>
              <input
                type="number"
                className="input-field"
                value={form.estimated_repair_cost}
                onChange={(e) => setForm((f) => ({ ...f, estimated_repair_cost: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Est. Hours</label>
              <input
                type="number"
                className="input-field"
                value={form.estimated_duration_hours}
                onChange={(e) => setForm((f) => ({ ...f, estimated_duration_hours: e.target.value }))}
              />
            </div>
          </div>
          <button type="submit" className="btn-primary w-full">
            <ClipboardCheck className="h-4 w-4" />
            Submit Inspection
          </button>
        </form>

        <div className="card p-5 lg:col-span-2">
          <h3 className="mb-4 text-base font-semibold text-charcoal">Inspection History</h3>
          {inspections.length === 0 ? (
            <p className="text-sm text-stone-500">No inspections recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {inspections.map((ins) => (
                <div key={ins.id} className="rounded-lg border border-stone-200 p-3.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-forest-800">
                      {ins.master_issue?.issue_code} • {ins.inspection_type.toUpperCase()}
                    </span>
                    <span className="rounded bg-forest-50 px-2 py-0.5 text-xs font-semibold capitalize text-forest-800">
                      {ins.verification_result.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="mt-1.5 text-stone-700">{ins.physical_observations}</p>
                  <p className="mt-1 text-xs text-stone-500">
                    Inspector: {ins.inspector?.full_name} ({ins.inspector_role})
                    {ins.estimated_repair_cost ? ` • Est. ₹${Number(ins.estimated_repair_cost).toLocaleString()}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </GovShell>
  );
}
