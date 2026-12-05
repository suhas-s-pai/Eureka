import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Eye,
  X,
  Plus,
  Search,
  MapPin,
  Calendar,
  Send,
  Wrench,
} from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';

export default function WorkOrdersPage() {
  const toast = useToast();
  const [workOrders, setWorkOrders] = useState([]);
  const [issues, setIssues] = useState([]);
  const [teams, setTeams] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [jurisdictions, setJurisdictions] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);

  const [filters, setFilters] = useState({
    search: '',
    status: '',
    department_id: '',
    jurisdiction_id: '',
    team_id: '',
    category_id: '',
    due_before: '',
  });

  // Create / Draft Work Order Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    master_issue_id: '',
    team_id: '',
    title: '',
    work_description: '',
    estimated_cost: 25000,
    target_completion_date: '',
    draft: true,
  });

  // Review & Track Modal
  const [reviewTarget, setReviewTarget] = useState(null);
  const [decision, setDecision] = useState('approved_resolved');
  const [observations, setObservations] = useState('');
  const [checks, setChecks] = useState({
    problemAddressed: true,
    locationMatches: true,
    evidenceSufficient: true,
  });

  const loadAll = () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (filters.status) params.append('status', filters.status);
    if (filters.department_id) params.append('department_id', filters.department_id);
    if (filters.jurisdiction_id) params.append('jurisdiction_id', filters.jurisdiction_id);
    if (filters.team_id) params.append('team_id', filters.team_id);
    if (filters.category_id) params.append('category_id', filters.category_id);
    if (filters.due_before) params.append('due_before', filters.due_before);
    if (filters.search.trim()) params.append('search', filters.search.trim());

    Promise.all([
      api.get(`/work-orders?${params.toString()}`).catch(() => ({ data: { data: { work_orders: [] } } })),
      api.get('/issues?limit=50').catch(() => ({ data: { data: { issues: [] } } })),
      api.get('/resources/teams?approved_only=true').catch(() => ({ data: { data: { teams: [] } } })),
      api.get('/reference/departments').catch(() => ({ data: { data: { departments: [] } } })),
      api.get('/reference/jurisdictions').catch(() => ({ data: { data: { jurisdictions: [] } } })),
      api.get('/reference/categories').catch(() => ({ data: { data: { categories: [] } } })),
    ])
      .then(([woRes, iRes, tRes, dRes, jRes, cRes]) => {
        setWorkOrders(woRes.data.data.work_orders || []);
        setIssues(
          (iRes.data.data.issues || []).filter(
            (i) => !['community_verification', 'resolved', 'rejected_with_reason'].includes(i.status)
          )
        );
        setTeams(tRes.data.data.teams || []);
        setDepartments(dRes.data.data.departments || []);
        setJurisdictions(jRes.data.data.jurisdictions || []);
        setCategories(cRes.data.data.categories || []);
      })
      .finally(() => setLoading(false));
  };

  useEffect(loadAll, [
    filters.status,
    filters.department_id,
    filters.jurisdiction_id,
    filters.team_id,
    filters.category_id,
    filters.due_before,
  ]);

  const handleIssuePick = (issueId) => {
    const picked = issues.find((i) => i.id === issueId);
    setCreateForm((f) => ({
      ...f,
      master_issue_id: issueId,
      title: picked ? `Repair: ${picked.title}` : '',
      work_description: picked?.description || picked?.title || '',
    }));
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    try {
      const picked = issues.find((i) => i.id === createForm.master_issue_id);
      await api.post('/work-orders', {
        master_issue_id: createForm.master_issue_id,
        department_id: picked?.department_id || null,
        team_id: createForm.team_id || null,
        title: createForm.title.trim(),
        work_description: createForm.work_description.trim(),
        estimated_cost: Number(createForm.estimated_cost || 0),
        target_completion_date: createForm.target_completion_date || null,
        draft: createForm.draft,
      });
      toast.success(
        createForm.draft
          ? 'Draft work order created (awaiting approval).'
          : 'Work order approved and issued!'
      );
      setCreateOpen(false);
      setCreateForm({
        master_issue_id: '',
        team_id: '',
        title: '',
        work_description: '',
        estimated_cost: 25000,
        target_completion_date: '',
        draft: true,
      });
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleTransition = async (woId, nextStatus) => {
    try {
      await api.patch(`/work-orders/${woId}/status`, { status: nextStatus });
      toast.success(`Work order updated (${nextStatus.replace(/_/g, ' ')})`);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/work-orders/${reviewTarget.id}/verify`, {
        verification_status: decision,
        observations,
      });
      toast.success(
        decision === 'approved_resolved'
          ? 'Completion approved & verified! Issue marked resolved and citizen notified.'
          : 'Completion rejected and returned to repair team.'
      );
      setReviewTarget(null);
      setObservations('');
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const pendingApprovals = workOrders.filter((w) =>
    ['awaiting_government_approval', 'awaiting_repair_verification', 'repair_completed', 'work_submitted'].includes(
      w.status
    )
  );
  const selectedTeamInfo = teams.find((t) => t.id === createForm.team_id);

  return (
    <GovShell
      title="Work Orders & Government Completion Approval"
      subtitle="Create & issue work orders, inspect side-by-side completion evidence, and verify completed repairs"
    >
      <div className="space-y-6">
        {/* Filters & Create Action */}
        <div className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadAll();
              }}
              className="flex flex-1 items-center gap-2"
            >
              <div className="relative min-w-[220px] max-w-sm flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-emerald-300/60" />
                <input
                  type="search"
                  className="input-field pl-9"
                  placeholder="Search Work Order ID or Issue ID..."
                  value={filters.search}
                  onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                />
              </div>
              <button type="submit" className="btn-secondary text-xs">
                Search
              </button>
            </form>

            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="btn-primary text-xs"
            >
              <Plus className="h-4 w-4" />
              Create Work Order
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by work-order status"
              className="input-field w-auto"
              value={filters.status}
              onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            >
              <option value="">All Statuses</option>
              <option value="awaiting_approval">Awaiting Approval (Draft)</option>
              <option value="work_order_created">Approved</option>
              <option value="assigned">Issued / Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="awaiting_government_approval">Submitted for Completion</option>
              <option value="awaiting_repair_verification">Awaiting Repair Verification</option>
              <option value="approved">Verified</option>
              <option value="resolved">Closed / Resolved</option>
              <option value="reopened">Reopened</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>

            <select
              aria-label="Filter by department"
              className="input-field w-auto"
              value={filters.department_id}
              onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value }))}
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by jurisdiction"
              className="input-field w-auto"
              value={filters.jurisdiction_id}
              onChange={(e) => setFilters((f) => ({ ...f, jurisdiction_id: e.target.value }))}
            >
              <option value="">All Jurisdictions</option>
              {jurisdictions.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by repair team"
              className="input-field w-auto"
              value={filters.team_id}
              onChange={(e) => setFilters((f) => ({ ...f, team_id: e.target.value }))}
            >
              <option value="">All Repair Teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by issue category"
              className="input-field w-auto"
              value={filters.category_id}
              onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))}
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-1.5 text-xs text-emerald-200/80">
              <span>Due by:</span>
              <input
                type="date"
                className="input-field w-auto py-1.5"
                value={filters.due_before}
                onChange={(e) => setFilters((f) => ({ ...f, due_before: e.target.value }))}
              />
            </label>
          </div>
        </div>

        {/* Pending Government Approvals Banner */}
        {pendingApprovals.length > 0 && (
          <div className="card border-amber-500/60 p-5">
            <h3 className="mb-3 text-sm font-bold text-amber-300">
              Pending Government Completion Approvals ({pendingApprovals.length})
            </h3>
            <div className="space-y-3">
              {pendingApprovals.map((wo) => (
                <div
                  key={wo.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-800 bg-[#071c12] p-4"
                >
                  <div>
                    <span className="font-mono text-xs font-bold text-emerald-400">
                      {wo.work_order_code} • {wo.master_issue?.issue_code}
                    </span>
                    <p className="text-sm font-semibold text-white">{wo.title}</p>
                    <p className="text-xs text-emerald-200/75">
                      Team: {wo.assignments?.[0]?.team?.name || 'Assigned Team'} • Locality:{' '}
                      {wo.master_issue?.locality || 'Mangalore'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReviewTarget(wo);
                      setDecision('approved_resolved');
                    }}
                    className="btn-primary text-xs"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Inspect Completion Evidence
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* All Work Orders Table */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] uppercase text-emerald-300/75">
                <tr>
                  <th className="px-3 py-3">Work Order ID</th>
                  <th className="px-3 py-3">Issue ID</th>
                  <th className="px-3 py-3">Work Description</th>
                  <th className="px-3 py-3">Assigned Team</th>
                  <th className="px-3 py-3">Department</th>
                  <th className="px-3 py-3">Jurisdiction</th>
                  <th className="px-3 py-3">Due Date</th>
                  <th className="px-3 py-3">Budget</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-900/50">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-emerald-200/70">
                      Loading work orders...
                    </td>
                  </tr>
                ) : workOrders.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-emerald-200/70">
                      No work orders match your filters yet. Create one from an eligible verified issue.
                    </td>
                  </tr>
                ) : (
                  workOrders.map((wo) => (
                    <tr key={wo.id} className="hover:bg-emerald-900/20">
                      <td className="px-3 py-3 font-mono font-bold text-emerald-400">
                        {wo.work_order_code}
                      </td>
                      <td className="px-3 py-3 font-mono text-white">
                        {wo.master_issue?.issue_code || '—'}
                      </td>
                      <td className="max-w-xs px-3 py-3">
                        <p className="truncate font-semibold text-white">{wo.title}</p>
                        <p className="truncate text-emerald-200/70">
                          {wo.work_description || wo.master_issue?.locality}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        {wo.assignments?.[0]?.team?.name || 'Unassigned'}
                      </td>
                      <td className="px-3 py-3">{wo.department?.name || '—'}</td>
                      <td className="px-3 py-3">
                        {wo.master_issue?.jurisdiction?.name || wo.master_issue?.locality || 'Mangalore'}
                      </td>
                      <td className="px-3 py-3 font-mono">
                        {wo.target_completion_date || '—'}
                      </td>
                      <td className="px-3 py-3 font-mono text-emerald-200">
                        ₹{Number(wo.approved_budget || wo.estimated_cost || 0).toLocaleString()}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge status={wo.status} />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {wo.status === 'awaiting_approval' && (
                            <button
                              type="button"
                              onClick={() => handleTransition(wo.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2 py-1 text-[11px] font-bold text-forest-950 hover:bg-emerald-400"
                            >
                              <Send className="h-3 w-3" />
                              Approve &amp; Issue
                            </button>
                          )}
                          {wo.status === 'work_order_created' && (
                            <button
                              type="button"
                              onClick={() => handleTransition(wo.id, 'issued')}
                              className="rounded border border-emerald-600 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-900"
                            >
                              Issue
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setReviewTarget(wo);
                              setDecision('approved_resolved');
                            }}
                            className="rounded border border-emerald-700 px-2.5 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-900"
                          >
                            View / Review
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Create / Draft Work Order Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="card max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto p-6 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-white">
                <Wrench className="h-4 w-4 text-emerald-400" />
                Create Repair Work Order
              </h3>
              <button type="button" onClick={() => setCreateOpen(false)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            <div>
              <label className="mb-1 block font-medium text-emerald-100">
                Eligible Infrastructure Issue *
              </label>
              <select
                required
                className="input-field"
                value={createForm.master_issue_id}
                onChange={(e) => handleIssuePick(e.target.value)}
              >
                <option value="">Select issue...</option>
                {issues.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.issue_code} — {i.title} ({i.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-emerald-100">
                Approved Repair Team
              </label>
              <select
                className="input-field"
                value={createForm.team_id}
                onChange={(e) => setCreateForm((f) => ({ ...f, team_id: e.target.value }))}
              >
                <option value="">Assign later (draft/pending team)...</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.status} • {t.active_workload || 0} active jobs)
                  </option>
                ))}
              </select>
              {selectedTeamInfo && (
                <p className="mt-1 text-[11px] text-emerald-300/80">
                  Capabilities: {selectedTeamInfo.expertise} • Service Area:{' '}
                  {selectedTeamInfo.base_locality || selectedTeamInfo.service_area || 'Mangalore'}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block font-medium text-emerald-100">Work Order Title *</label>
              <input
                required
                minLength={5}
                className="input-field"
                value={createForm.title}
                onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-emerald-100">
                Proposed Work Description *
              </label>
              <textarea
                required
                minLength={10}
                rows={3}
                className="input-field"
                value={createForm.work_description}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, work_description: e.target.value }))
                }
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium text-emerald-100">
                  Estimated Budget (₹) *
                </label>
                <input
                  required
                  type="number"
                  min={0}
                  className="input-field"
                  value={createForm.estimated_cost}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, estimated_cost: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-emerald-100">Due Date</label>
                <input
                  type="date"
                  className="input-field"
                  value={createForm.target_completion_date}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, target_completion_date: e.target.value }))
                  }
                />
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 text-emerald-200">
              <input
                type="checkbox"
                checked={createForm.draft}
                onChange={(e) => setCreateForm((f) => ({ ...f, draft: e.target.checked }))}
              />
              Create as Draft (Awaiting Approval) before issuing to repair team
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                {createForm.draft ? 'Save Draft Work Order' : 'Approve & Issue Work Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Government Completion Review Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={handleReviewSubmit}
            className="card max-h-[90vh] w-full max-w-3xl space-y-4 overflow-y-auto p-6"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="font-mono text-xs font-bold text-emerald-400">
                  {reviewTarget.work_order_code} • {reviewTarget.master_issue?.issue_code}
                </span>
                <h3 className="text-lg font-bold text-white">
                  Government Completion Evidence Inspection
                </h3>
              </div>
              <button type="button" onClick={() => setReviewTarget(null)}>
                <X className="h-5 w-5 text-emerald-300" />
              </button>
            </div>

            {(() => {
              const latestProgress = [...(reviewTarget.progress || [])].sort(
                (a, b) => new Date(b.created_at) - new Date(a.created_at)
              )[0];
              const citizenPhoto = reviewTarget.master_issue?.media?.find(
                (m) => m.media_type === 'evidence'
              )?.public_url;
              const beforePhoto =
                latestProgress?.before_media_urls?.[0] ||
                reviewTarget.master_issue?.media?.find((m) => m.media_type === 'before_repair')
                  ?.public_url;
              const duringPhoto =
                latestProgress?.during_media_urls?.[0] ||
                reviewTarget.master_issue?.media?.find((m) => m.media_type === 'during_repair')
                  ?.public_url;
              const afterPhoto =
                latestProgress?.after_media_urls?.[0] ||
                reviewTarget.master_issue?.media?.find((m) => m.media_type === 'after_repair')
                  ?.public_url;

              return (
                <div className="space-y-4 rounded-lg border border-emerald-800/70 bg-[#071c12] p-4 text-xs">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="font-semibold text-white">{reviewTarget.title}</p>
                      <p className="mt-1 text-emerald-200/80">
                        <strong>Work Performed:</strong>{' '}
                        {latestProgress?.status_note ||
                          reviewTarget.work_description ||
                          'No completion notes submitted yet.'}
                      </p>
                    </div>
                    <div className="space-y-1 text-emerald-200/80">
                      <p className="flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          <strong>Completion Date:</strong>{' '}
                          {reviewTarget.actual_completion_date ||
                            (latestProgress?.created_at
                              ? new Date(latestProgress.created_at).toLocaleDateString()
                              : 'Pending')}
                        </span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          <strong>Location:</strong>{' '}
                          {reviewTarget.master_issue?.address ||
                            reviewTarget.master_issue?.locality ||
                            'Mangalore'}{' '}
                          {reviewTarget.master_issue?.latitude != null
                            ? `(${Number(reviewTarget.master_issue.latitude).toFixed(5)}, ${Number(
                                reviewTarget.master_issue.longitude
                              ).toFixed(5)})`
                            : ''}
                        </span>
                      </p>
                    </div>
                  </div>

                  {reviewTarget.rejection_reason && (
                    <div className="rounded border border-rose-800/70 bg-rose-950/40 p-2.5 text-rose-200">
                      <strong>Previous Rejection Reason:</strong> {reviewTarget.rejection_reason}
                    </div>
                  )}

                  {/* Side-by-Side Before vs After Inspection */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                      <p className="mb-1.5 font-semibold text-emerald-300">Before Repair Photo</p>
                      {beforePhoto ? (
                        <img
                          src={beforePhoto}
                          alt="Before repair"
                          className="h-44 w-full rounded object-cover"
                        />
                      ) : citizenPhoto ? (
                        <img
                          src={citizenPhoto}
                          alt="Original citizen evidence"
                          className="h-44 w-full rounded object-cover"
                        />
                      ) : (
                        <div className="flex h-44 items-center justify-center rounded bg-emerald-950 text-emerald-400/60">
                          No before photo uploaded
                        </div>
                      )}
                    </div>
                    <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                      <p className="mb-1.5 font-semibold text-emerald-300">
                        After Completion Photo
                      </p>
                      {afterPhoto ? (
                        <img
                          src={afterPhoto}
                          alt="After completion"
                          className="h-44 w-full rounded object-cover"
                        />
                      ) : (
                        <div className="flex h-44 items-center justify-center rounded bg-emerald-950 text-emerald-400/60">
                          No after completion photo uploaded
                        </div>
                      )}
                    </div>
                  </div>

                  {duringPhoto && (
                    <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                      <p className="mb-1 text-[11px] font-semibold text-emerald-300">
                        During Repair Evidence
                      </p>
                      <img
                        src={duringPhoto}
                        alt="During repair"
                        className="h-28 w-48 rounded object-cover"
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Inspection Verification Checklist */}
            <div className="grid gap-2 rounded-lg border border-emerald-800/60 bg-[#071c12] p-3 text-xs sm:grid-cols-3">
              <label className="flex items-center gap-2 text-emerald-100">
                <input
                  type="checkbox"
                  checked={checks.problemAddressed}
                  onChange={(e) =>
                    setChecks((c) => ({ ...c, problemAddressed: e.target.checked }))
                  }
                />
                Problem fully addressed
              </label>
              <label className="flex items-center gap-2 text-emerald-100">
                <input
                  type="checkbox"
                  checked={checks.locationMatches}
                  onChange={(e) =>
                    setChecks((c) => ({ ...c, locationMatches: e.target.checked }))
                  }
                />
                Location matches complaint
              </label>
              <label className="flex items-center gap-2 text-emerald-100">
                <input
                  type="checkbox"
                  checked={checks.evidenceSufficient}
                  onChange={(e) =>
                    setChecks((c) => ({ ...c, evidenceSufficient: e.target.checked }))
                  }
                />
                Evidence is sufficient
              </label>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Decision *</label>
              <select
                className="input-field"
                value={decision}
                onChange={(e) => setDecision(e.target.value)}
              >
                <option value="approved_resolved">
                  Approve Completion → Verify &amp; Close Work Order (Resolve Issue)
                </option>
                <option value="rejected_reopen">
                  Reject Completion → Reopen &amp; Return to Repair Team
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">
                Verification Observations / Mandatory Rejection Reason *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                className="input-field"
                placeholder="Enter verification remarks or explain why additional work is required..."
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  decision === 'approved_resolved' &&
                  (!checks.problemAddressed || !checks.locationMatches || !checks.evidenceSufficient)
                }
                className={`${
                  decision === 'approved_resolved' ? 'btn-primary' : 'btn-danger'
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {decision === 'approved_resolved' ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Approve Completion &amp; Close
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4" />
                    Reject Completion &amp; Reopen
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </GovShell>
  );
}
