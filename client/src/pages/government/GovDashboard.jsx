import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Clock,
  CheckCircle2,
  TrendingUp,
  Wrench,
  UserCheck,
  ShieldBan,
  Eye,
  X,
} from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import GovShell from './GovShell';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useRealtime, useRealtimeRefresh } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { PriorityBadge, StatusBadge } from '../../components/StatusBadge';

const DONUT_COLORS = ['#ef4444', '#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899'];

export default function GovDashboard() {
  const toast = useToast();
  const { isConnected } = useRealtime();
  const [analytics, setAnalytics] = useState(null);
  const [issues, setIssues] = useState([]);
  const [teams, setTeams] = useState([]);
  const [engineers, setEngineers] = useState([]);
  const [activeTab, setActiveTab] = useState('recent');
  const [loading, setLoading] = useState(true);

  // Modals
  const [assignIssue, setAssignIssue] = useState(null);
  const [assignForm, setAssignForm] = useState({
    team_id: '',
    required_equipment: '',
    target_completion_date: '',
    estimated_cost: 25000,
    instructions: '',
  });

  const [verifyIssue, setVerifyIssue] = useState(null);
  const [verifyForm, setVerifyForm] = useState({
    engineer_id: '',
    reason: '',
    deadline: '',
    instructions: '',
  });

  const loadAll = (silent = false) => {
    if (!silent) setLoading(true);
    Promise.all([
      api.get('/analytics/overview').catch(() => ({ data: { data: null } })),
      api.get('/issues?limit=50').catch(() => ({ data: { data: { issues: [] } } })),
      api.get('/resources/teams').catch(() => ({ data: { data: { teams: [] } } })),
      api.get('/admin/engineers').catch(() => ({ data: { data: { engineers: [] } } })),
    ])
      .then(([aRes, iRes, tRes, eRes]) => {
        setAnalytics(aRes.data.data);
        setIssues(iRes.data.data.issues || []);
        setTeams(tRes.data.data.teams || []);
        setEngineers(eRes.data.data.engineers || []);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    loadAll(false);
    if (!isConnected) {
      const fallbackTimer = setInterval(() => loadAll(true), 45000);
      return () => clearInterval(fallbackTimer);
    }
    return undefined;
  }, [isConnected]);

  useRealtimeRefresh(
    ['master_issues', 'reports', 'community_verification_votes', 'work_orders', 'inspections', 'audit_logs'],
    () => loadAll(true),
    [],
    { debounceMs: 300 }
  );

  const s = analytics?.summary || {};
  const categoryDist = analytics?.category_distribution || [];

  const filteredIssues = issues.filter((i) => {
    if (activeTab === 'community_verified') return i.verification_status === 'community_verified';
    if (activeTab === 'assigned') return ['work_order_created', 'assigned', 'in_progress'].includes(i.status);
    if (activeTab === 'verification') return ['awaiting_verification', 'awaiting_repair_verification'].includes(i.status);
    if (activeTab === 'completed') return i.status === 'resolved';
    return true;
  });

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/work-orders', {
        master_issue_id: assignIssue.id,
        department_id: assignIssue.department_id,
        title: `Repair: ${assignIssue.title}`,
        work_description: assignIssue.description || assignIssue.title,
        estimated_cost: Number(assignForm.estimated_cost || 25000),
        target_completion_date: assignForm.target_completion_date || null,
        team_id: assignForm.team_id,
        required_equipment: assignForm.required_equipment,
        instructions: assignForm.instructions,
      });
      toast.success(`Work order created & assigned for ${assignIssue.issue_code}`);
      setAssignIssue(null);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleVerifyRequestSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/inspections/requests', {
        master_issue_id: verifyIssue.id,
        ...verifyForm,
      });
      toast.success(`Field Engineer verification requested for ${verifyIssue.issue_code}`);
      setVerifyIssue(null);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <GovShell
      title="Government Dashboard"
      subtitle="Review reports, verify on-ground issues, assign work and track maintenance."
      incomingCount={s.awaiting_inspection || 0}
    >
      <div className="space-y-6">
        {/* Top 4 KPI Cards matching Reference Image 1 */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-red-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <p className="font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.total_reports ?? s.total_master_issues ?? 0}
              </p>
              <p className="text-xs text-emerald-200/75">Total Reports</p>
            </div>
          </div>

          <div className="card flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
              <Clock className="h-6 w-6" />
            </div>
            <div>
              <p className="font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.ongoing_repairs ?? 0}
              </p>
              <p className="text-xs text-emerald-200/75">In Progress</p>
            </div>
          </div>

          <div className="card flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <p className="font-mono text-2xl font-bold text-white">
                {loading ? '—' : s.completed_repairs ?? 0}
              </p>
              <p className="text-xs text-emerald-200/75">Resolved</p>
            </div>
          </div>

          <div className="card flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-400">
              <TrendingUp className="h-6 w-6" />
            </div>
            <div>
              <p className="font-mono text-2xl font-bold text-white">
                {loading ? '—' : `${s.avg_resolution_days ?? 0} days`}
              </p>
              <p className="text-xs text-emerald-200/75">Avg. Resolution</p>
            </div>
          </div>
        </div>

        {/* Middle Row: Issue Hotspot Map + Issue Categories Donut */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="card p-4 lg:col-span-7">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Issue Hotspot Map (Mangaluru)</h3>
              <Link to="/gov/map" className="text-xs font-semibold text-emerald-400 hover:underline">
                Full Map →
              </Link>
            </div>
            <MapPicker mode="issues" issues={issues} heightClass="h-64 sm:h-72" />
          </div>

          <div className="card flex flex-col justify-between p-4 lg:col-span-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Issue Categories</h3>
              <span className="text-xs text-emerald-200/70">{s.total_master_issues ?? 0} Master Issues</span>
            </div>
            <div className="grid items-center gap-4 sm:grid-cols-2">
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryDist}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={75}
                      paddingAngle={2}
                    >
                      {categoryDist.map((_entry, idx) => (
                        <Cell key={idx} fill={DONUT_COLORS[idx % DONUT_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{ backgroundColor: '#071e13', borderColor: '#065f46', color: '#fff', fontSize: 12 }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 text-xs">
                {categoryDist.slice(0, 6).map((c, idx) => (
                  <div key={c.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 truncate text-emerald-100/85">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                      />
                      <span className="truncate">{c.name}</span>
                    </span>
                    <span className="font-mono font-bold text-white">{c.count}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Row: Tabbed Incoming Reports Table */}
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-emerald-800/60 bg-[#082014] px-4 py-3">
            {[
              { id: 'recent', label: `Recent Reports (${issues.length})` },
              {
                id: 'community_verified',
                label: `Community Verified Reports (${issues.filter((i) => i.verification_status === 'community_verified').length})`,
              },
              { id: 'assigned', label: 'Assigned Work' },
              { id: 'verification', label: 'Verification (Field)' },
              { id: 'completed', label: 'Completed' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === tab.id
                    ? 'bg-emerald-500 text-forest-950'
                    : 'text-emerald-200/80 hover:bg-emerald-900/50 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                <tr>
                  <th className="px-4 py-3">#</th>
                  <th className="px-4 py-3">Issue Details</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Assigned To</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-900/50">
                {filteredIssues.slice(0, 10).map((issue) => {
                  const thumb = issue.media?.[0]?.public_url;
                  const assignedTeam = issue.work_orders?.[0]?.assignments?.[0]?.team?.name;
                  return (
                    <tr key={issue.id} className="hover:bg-emerald-900/20">
                      <td className="px-4 py-3 font-mono font-bold text-emerald-400">{issue.issue_code}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {thumb ? (
                            <img src={thumb} alt={issue.issue_code} className="h-9 w-12 shrink-0 rounded object-cover" />
                          ) : (
                            <div className="flex h-9 w-12 shrink-0 items-center justify-center rounded bg-emerald-900/60 text-[10px] text-emerald-300">
                              No Img
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-white">{issue.title}</p>
                            <p className="text-[11px] text-emerald-200/70">
                              {issue.locality || 'Mangalore'} • Risk {issue.risk_score}/100 • Confirmations:{' '}
                              <span className="font-semibold text-emerald-300">
                                {Math.min(2, issue.community_approval_count ?? 0)}/2
                              </span>
                              {issue.verification_status === 'community_verified' && (
                                <span className="ml-1.5 text-emerald-400">
                                  • Community Verified
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <PriorityBadge level={issue.priority_level} isEmergency={issue.is_emergency} />
                      </td>
                      <td className="px-4 py-3 text-emerald-100/85">
                        {assignedTeam || issue.department?.name || 'Unassigned'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={issue.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <Link
                            to={`/gov/issues?issue=${issue.id}`}
                            className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-900"
                          >
                            <Eye className="h-3 w-3" />
                            View
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              setAssignIssue(issue);
                              setAssignForm((f) => ({ ...f, team_id: teams[0]?.id || '' }));
                            }}
                            className="rounded bg-emerald-500 px-2 py-1 text-[11px] font-semibold text-forest-950 hover:bg-emerald-400"
                          >
                            Assign
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setVerifyIssue(issue);
                              const activeEng = engineers.find((e) => e.account_status === 'active');
                              setVerifyForm((f) => ({ ...f, engineer_id: activeEng?.id || '' }));
                            }}
                            className="rounded bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-500"
                          >
                            Field Engineer
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Bottom 3 Action Cards matching Reference Image 1 */}
        <div className="grid gap-4 md:grid-cols-3">
          <Link
            to="/gov/work-orders"
            className="card flex items-center gap-4 p-4 transition-colors hover:border-emerald-500"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
              <Wrench className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Assign Work &amp; Approvals</p>
              <p className="text-xs text-emerald-200/75">
                Allocate to maintenance team or review submitted completion proof.
              </p>
            </div>
          </Link>

          <Link
            to="/gov/engineers"
            className="card flex items-center gap-4 p-4 transition-colors hover:border-violet-400"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-500/20 text-violet-400">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Field Engineer</p>
              <p className="text-xs text-emerald-200/75">
                Send an engineer for on-site verification before assignment.
              </p>
            </div>
          </Link>

          <Link
            to="/gov/engineers"
            className="card flex items-center gap-4 p-4 transition-colors hover:border-red-400"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-500/20 text-red-400">
              <ShieldBan className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Block Field Engineer</p>
              <p className="text-xs text-emerald-200/75">
                Restrict or deactivate an engineer&apos;s access (inactive or misuse).
              </p>
            </div>
          </Link>
        </div>
      </div>

      {/* Assign Work Modal */}
      {assignIssue && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleAssignSubmit} className="card max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">{assignIssue.issue_code}</span>
                <h3 className="text-base font-bold text-white">Assign Maintenance Team</h3>
              </div>
              <button type="button" onClick={() => setAssignIssue(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div className="rounded-lg border border-emerald-800/70 bg-[#071c12] p-3 text-xs">
              <p className="font-semibold text-white">{assignIssue.title}</p>
              <p className="mt-1 text-emerald-200/75">{assignIssue.address || assignIssue.locality}</p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Maintenance Team *</label>
              <select
                required
                className="input-field"
                value={assignForm.team_id}
                onChange={(e) => setAssignForm((f) => ({ ...f, team_id: e.target.value }))}
              >
                <option value="">Select team...</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.status} • {t.active_jobs_count}/{t.capacity_jobs} jobs)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Expected Completion</label>
                <input
                  type="date"
                  className="input-field"
                  value={assignForm.target_completion_date}
                  onChange={(e) => setAssignForm((f) => ({ ...f, target_completion_date: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-emerald-100">Est. Cost (INR)</label>
                <input
                  type="number"
                  className="input-field"
                  value={assignForm.estimated_cost}
                  onChange={(e) => setAssignForm((f) => ({ ...f, estimated_cost: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Required Equipment</label>
              <input
                type="text"
                className="input-field"
                placeholder="e.g., Cold-mix asphalt compactor, barricades"
                value={assignForm.required_equipment}
                onChange={(e) => setAssignForm((f) => ({ ...f, required_equipment: e.target.value }))}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Instructions for Team</label>
              <textarea
                rows={2}
                className="input-field"
                placeholder="Specify safety precautions or exact repair scope..."
                value={assignForm.instructions}
                onChange={(e) => setAssignForm((f) => ({ ...f, instructions: e.target.value }))}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAssignIssue(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Confirm &amp; Create Work Order
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Field Engineer Verification Modal */}
      {verifyIssue && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleVerifyRequestSubmit} className="card max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-6">
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-violet-400">{verifyIssue.issue_code}</span>
                <h3 className="text-base font-bold text-white">Request Field Engineer Verification</h3>
              </div>
              <button type="button" onClick={() => setVerifyIssue(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Select Active Field Engineer *</label>
              <select
                required
                className="input-field"
                value={verifyForm.engineer_id}
                onChange={(e) => setVerifyForm((f) => ({ ...f, engineer_id: e.target.value }))}
              >
                <option value="">Select engineer...</option>
                {engineers
                  .filter((e) => e.account_status === 'active')
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.full_name} ({e.role.replace(/_/g, ' ')})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Reason for Verification *</label>
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g., Conflicting reports or low photo clarity"
                value={verifyForm.reason}
                onChange={(e) => setVerifyForm((f) => ({ ...f, reason: e.target.value }))}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Deadline</label>
              <input
                type="date"
                className="input-field"
                value={verifyForm.deadline}
                onChange={(e) => setVerifyForm((f) => ({ ...f, deadline: e.target.value }))}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">On-Site Instructions</label>
              <textarea
                rows={2}
                className="input-field"
                value={verifyForm.instructions}
                onChange={(e) => setVerifyForm((f) => ({ ...f, instructions: e.target.value }))}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setVerifyIssue(null)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Send Verification Request
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
