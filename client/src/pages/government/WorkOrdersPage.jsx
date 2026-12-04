import { useEffect, useState } from 'react';
import { Wrench, Plus, UserCheck, CheckCircle2, RefreshCw } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { StatusBadge } from '../../components/StatusBadge';

export default function WorkOrdersPage() {
  const toast = useToast();
  const { profile } = useAuth();
  const [workOrders, setWorkOrders] = useState([]);
  const [issues, setIssues] = useState([]);
  const [teams, setTeams] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    master_issue_id: '',
    title: '',
    work_description: '',
    estimated_cost: 35000,
  });
  const [activeAction, setActiveAction] = useState(null); // { type: 'assign'|'progress'|'verify', wo }
  const [actionInput, setActionInput] = useState({});

  const canCreate = ['government_admin', 'department_officer', 'maintenance_supervisor'].includes(profile?.role);
  const canVerify = ['field_inspector', 'maintenance_supervisor', 'engineer', 'government_admin', 'department_officer'].includes(profile?.role);

  const loadAll = () => {
    api.get('/work-orders').then((res) => setWorkOrders(res.data.data.work_orders || []));
    api.get('/issues?limit=50').then((res) => setIssues(res.data.data.issues || []));
    api.get('/resources/teams').then((res) => setTeams(res.data.data.teams || []));
  };

  useEffect(loadAll, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api.post('/work-orders', createForm);
      toast.success('Work order created');
      setShowCreate(false);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleActionSubmit = async (e) => {
    e.preventDefault();
    const { type, wo } = activeAction;
    try {
      if (type === 'assign') {
        await api.post(`/work-orders/${wo.id}/assign`, {
          team_id: actionInput.team_id || null,
          notes: actionInput.notes || '',
        });
        toast.success('Team assigned to work order');
      } else if (type === 'progress') {
        await api.post(`/work-orders/${wo.id}/progress`, {
          progress_percent: Number(actionInput.progress_percent || 50),
          status_note: actionInput.status_note || 'Progress updated',
          actual_cost_incurred: Number(actionInput.actual_cost_incurred || 0),
          mark_completed: Boolean(actionInput.mark_completed),
        });
        toast.success(
          actionInput.mark_completed
            ? 'Submitted for independent repair verification'
            : 'Work progress recorded'
        );
      } else if (type === 'verify') {
        await api.post(`/work-orders/${wo.id}/verify`, {
          verification_status: actionInput.verification_status || 'approved_resolved',
          observations: actionInput.observations || 'Verified on site',
        });
        toast.success('Independent repair verification saved');
      }
      setActiveAction(null);
      setActionInput({});
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <GovShell
      title="Work Orders & Repair Verification"
      subtitle="Full maintenance workflow: Create → Assign → Progress → Independent Verification / Reopen"
    >
      <div className="space-y-6">
        {canCreate && (
          <div className="flex justify-end">
            <button type="button" onClick={() => setShowCreate(!showCreate)} className="btn-primary">
              <Plus className="h-4 w-4" />
              Create Work Order
            </button>
          </div>
        )}

        {showCreate && (
          <form onSubmit={handleCreate} className="card grid gap-4 p-5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Master Issue *</label>
              <select
                required
                className="input-field"
                value={createForm.master_issue_id}
                onChange={(e) => setCreateForm((f) => ({ ...f, master_issue_id: e.target.value }))}
              >
                <option value="">Select issue...</option>
                {issues.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.issue_code} — {i.title.slice(0, 40)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Estimated Cost (INR)</label>
              <input
                type="number"
                required
                className="input-field"
                value={createForm.estimated_cost}
                onChange={(e) => setCreateForm((f) => ({ ...f, estimated_cost: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-stone-600">Work Order Title *</label>
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g., Asphalt resurfacing & drainage shoulder repair"
                value={createForm.title}
                onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-stone-600">Scope &amp; Work Description *</label>
              <textarea
                rows={2}
                required
                className="input-field"
                value={createForm.work_description}
                onChange={(e) => setCreateForm((f) => ({ ...f, work_description: e.target.value }))}
              />
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Save Work Order
              </button>
            </div>
          </form>
        )}

        <div className="space-y-4">
          {workOrders.map((wo) => (
            <div key={wo.id} className="card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-forest-800">{wo.work_order_code}</span>
                    <span className="font-mono text-xs text-stone-500">
                      Issue: {wo.master_issue?.issue_code}
                    </span>
                    <StatusBadge status={wo.status} />
                  </div>
                  <h3 className="mt-1 text-base font-bold text-charcoal">{wo.title}</h3>
                  <p className="mt-0.5 text-xs text-stone-600">{wo.work_description}</p>
                  <p className="mt-1.5 text-xs text-stone-500">
                    Dept: {wo.department?.name || '—'} • Est: ₹{Number(wo.estimated_cost).toLocaleString()} • Actual: ₹
                    {Number(wo.actual_cost || 0).toLocaleString()}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveAction({ type: 'assign', wo });
                        setActionInput({ team_id: teams[0]?.id || '' });
                      }}
                      className="btn-secondary py-1.5 text-xs"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      Assign Team
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveAction({ type: 'progress', wo });
                      setActionInput({ progress_percent: 60, mark_completed: false });
                    }}
                    className="btn-secondary py-1.5 text-xs"
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    Update Progress
                  </button>
                  {canVerify && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveAction({ type: 'verify', wo });
                        setActionInput({ verification_status: 'approved_resolved' });
                      }}
                      className="btn-primary py-1.5 text-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verify Repair
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {activeAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 p-4">
          <form onSubmit={handleActionSubmit} className="card w-full max-w-md space-y-4 p-6">
            <h3 className="text-base font-bold text-charcoal">
              {activeAction.type === 'assign' && `Assign Team: ${activeAction.wo.work_order_code}`}
              {activeAction.type === 'progress' && `Update Progress: ${activeAction.wo.work_order_code}`}
              {activeAction.type === 'verify' && `Independent Repair Verification: ${activeAction.wo.work_order_code}`}
            </h3>

            {activeAction.type === 'assign' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">Select Maintenance Team</label>
                  <select
                    className="input-field"
                    value={actionInput.team_id || ''}
                    onChange={(e) => setActionInput((a) => ({ ...a, team_id: e.target.value }))}
                  >
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name} ({t.status})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">Assignment Notes</label>
                  <input
                    type="text"
                    className="input-field"
                    value={actionInput.notes || ''}
                    onChange={(e) => setActionInput((a) => ({ ...a, notes: e.target.value }))}
                  />
                </div>
              </>
            )}

            {activeAction.type === 'progress' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">Progress %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      className="input-field"
                      value={actionInput.progress_percent ?? 50}
                      onChange={(e) => setActionInput((a) => ({ ...a, progress_percent: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">Cost Incurred (INR)</label>
                    <input
                      type="number"
                      min={0}
                      className="input-field"
                      value={actionInput.actual_cost_incurred ?? 0}
                      onChange={(e) => setActionInput((a) => ({ ...a, actual_cost_incurred: e.target.value }))}
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">Status Note *</label>
                  <textarea
                    rows={2}
                    required
                    className="input-field"
                    value={actionInput.status_note || ''}
                    onChange={(e) => setActionInput((a) => ({ ...a, status_note: e.target.value }))}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-charcoal">
                  <input
                    type="checkbox"
                    checked={Boolean(actionInput.mark_completed)}
                    onChange={(e) => setActionInput((a) => ({ ...a, mark_completed: e.target.checked }))}
                  />
                  Mark repair work completed (sends to independent verification)
                </label>
              </>
            )}

            {activeAction.type === 'verify' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">Verification Decision</label>
                  <select
                    className="input-field"
                    value={actionInput.verification_status || 'approved_resolved'}
                    onChange={(e) => setActionInput((a) => ({ ...a, verification_status: e.target.value }))}
                  >
                    <option value="approved_resolved">Approve &amp; Mark Issue Resolved</option>
                    <option value="rejected_reopen">Reject Repair &amp; Reopen Issue</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">Inspector Observations *</label>
                  <textarea
                    rows={3}
                    required
                    className="input-field"
                    value={actionInput.observations || ''}
                    onChange={(e) => setActionInput((a) => ({ ...a, observations: e.target.value }))}
                  />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActiveAction(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
