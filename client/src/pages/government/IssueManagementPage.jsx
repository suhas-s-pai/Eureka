
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Eye, ChevronLeft, ChevronRight } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useRealtime, useRealtimeRefresh } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PriorityBadge,
  StatusBadge,
  VerificationBadge,
  ConfirmationEligibilityBadge,
  DemoBadge,
} from '../../components/StatusBadge';
import ComplaintDetailModal from '../../components/government/ComplaintDetailModal';

export default function IssueManagementPage() {
  const toast = useToast();
  const { isConnected } = useRealtime();
  const [searchParams, setSearchParams] = useSearchParams();
  const [issues, setIssues] = useState([]);
  const [categories, setCategories] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);

  const loadIssues = (page = 1, silent = false) => {
    if (!silent) setLoading(true);

    const params = new URLSearchParams({
      page: String(page),
      limit: '15',
    });

    if (search.trim()) params.append('search', search.trim());
    if (statusFilter) params.append('status', statusFilter);
    if (categoryFilter) params.append('category_id', categoryFilter);
    if (departmentFilter) params.append('department_id', departmentFilter);

    api
      .get(`/issues?${params.toString()}`)
      .then((res) => {
        setIssues(res.data.data.issues || []);
        setPagination(
          res.data.data.pagination || {
            page: 1,
            totalPages: 1,
            total: 0,
          }
        );
      })
      .catch((err) => {
        if (!silent) toast.error(err.message);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    api
      .get('/reference/categories')
      .then((res) => setCategories(res.data.data.categories || []))
      .catch(() => {});
    api
      .get('/reference/departments')
      .then((res) => setDepartments(res.data.data.departments || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadIssues(1, false);
  }, [statusFilter, categoryFilter, departmentFilter]);

  useEffect(() => {
    if (!isConnected) {
      const fallbackTimer = setInterval(() => loadIssues(pagination.page || 1, true), 45000);
      return () => clearInterval(fallbackTimer);
    }
    return undefined;
  }, [isConnected, pagination.page, statusFilter, categoryFilter, departmentFilter, search]);

  useRealtimeRefresh(
    [
      'master_issues',
      'reports',
      'community_verification_votes',
      'community_validations',
      'inspections',
      'work_orders',
      'field_verification_requests',
      'audit_logs',
    ],
    () => {
      loadIssues(pagination.page || 1, true);
      if (detail?.issue?.id) {
        openDetail(detail.issue.id);
      }
    },
    [pagination.page, statusFilter, categoryFilter, search, detail?.issue?.id],
    { debounceMs: 300 }
  );

  const openDetail = async (id) => {
    try {
      const { data } = await api.get(`/issues/${id}`);
      setDetail(data.data);
    } catch (err) {
      toast.error(err.message);
    }
  };

  useEffect(() => {
    const issueId = searchParams.get('issue');
    if (issueId) {
      openDetail(issueId);
    }
  }, [searchParams]);

  const handleCloseDetail = () => {
    setDetail(null);

    if (searchParams.has('issue')) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('issue');
      setSearchParams(nextParams, { replace: true });
    }
  };

  const handleDetailUpdated = async (id) => {
    await openDetail(id);
    loadIssues(pagination.page || 1);
  };

  return (
    <GovShell
      title="Incoming Reports"
      subtitle="Review citizen-submitted complaints, verify evidence, and select resolution paths"
    >
      <div className="space-y-4">
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadIssues(1);
              }}
              className="flex flex-1 items-center gap-2"
            >
              <div className="relative max-w-sm flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-emerald-300/60" />
                <input
                  type="search"
                  className="input-field pl-9"
                  placeholder="Search ID (KD-...), title, or locality..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <button type="submit" className="btn-secondary">
                Search
              </button>
            </form>

            <select
              aria-label="Filter by category"
              className="input-field w-auto"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by department"
              className="input-field w-auto"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              className="input-field w-auto"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="community_verification">
                Awaiting Community Confirmation
              </option>
              <option value="under_analysis">
                Community Verified / Under Analysis
              </option>
              <option value="awaiting_verification">Awaiting Verification</option>
              <option value="verified">Verified</option>
              <option value="repair_requested">Repair Requested</option>
              <option value="quotation_submitted">Quotation Submitted</option>
              <option value="inspection_assigned">Inspection Assigned</option>
              <option value="inspection_submitted">Inspection Submitted</option>
              <option value="prioritised">Prioritised</option>
              <option value="work_order_created">Work Order Created</option>
              <option value="assigned">Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="awaiting_repair_verification">
                Awaiting Repair Verification
              </option>
              <option value="resolved">Resolved</option>
              <option value="reopened">Reopened</option>
            </select>
          </div>
        </div>

        <div className="card overflow-hidden">
          {/* Mobile Card View */}
          <div className="divide-y divide-emerald-900/50 md:hidden">
            {loading ? (
              <p className="px-4 py-8 text-center text-sm text-emerald-200/75">
                Loading incoming reports...
              </p>
            ) : issues.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-emerald-200/75">
                No matching reports found.
              </p>
            ) : (
              issues.map((i) => (
                <div
                  key={i.id}
                  onClick={() => openDetail(i.id)}
                  className="cursor-pointer space-y-2 p-4 hover:bg-emerald-900/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-emerald-400">
                        {i.issue_code}
                      </span>
                      {i.is_demo_data && <DemoBadge />}
                    </div>
                    <PriorityBadge
                      level={i.priority_level}
                      isEmergency={i.is_emergency}
                    />
                  </div>

                  <p className="text-sm font-semibold text-white">{i.title}</p>

                  <p className="text-xs text-emerald-200/80">
                    {i.category?.name} • {i.locality || i.address || 'Mangalore'} •{' '}
                    {new Date(
                      i.first_reported_at || i.created_at
                    ).toLocaleDateString()}
                  </p>

                  <p className="text-xs text-emerald-100/90">
                    {i.report_count ?? 1} citizen submissions •{' '}
                    <span className="font-semibold text-emerald-300">
                      {Math.min(2, i.community_approval_count ?? 0)}/2
                    </span>{' '}
                    confirmations
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <VerificationBadge status={i.verification_status} />
                      <StatusBadge status={i.status} />
                      <ConfirmationEligibilityBadge
                        eligible={i.eligible_for_government_review}
                        distinctConfirmations={
                          i.distinct_citizen_confirmations ?? 0
                        }
                      />
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetail(i.id);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-emerald-700 px-3 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-900"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Open
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-emerald-800/60 bg-[#071c12] text-xs font-semibold uppercase text-emerald-300/75">
                <tr>
                  <th className="px-4 py-3">Complaint ID</th>
                  <th className="px-4 py-3">Category &amp; Details</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Severity / AI Priority</th>
                  <th className="px-4 py-3">Verification</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-emerald-900/50">
                {loading ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-8 text-center text-emerald-200/75"
                    >
                      Loading incoming reports...
                    </td>
                  </tr>
                ) : issues.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-8 text-center text-emerald-200/75"
                    >
                      No matching reports found.
                    </td>
                  </tr>
                ) : (
                  issues.map((i) => (
                    <tr
                      key={i.id}
                      onClick={() => openDetail(i.id)}
                      className="cursor-pointer hover:bg-emerald-900/20"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-bold text-emerald-400">
                        {i.issue_code}
                        {i.is_demo_data && (
                          <div className="mt-1">
                            <DemoBadge />
                          </div>
                        )}
                      </td>

                      <td className="max-w-xs px-4 py-3">
                        <p className="text-xs font-semibold text-emerald-300">
                          {i.category?.name}
                        </p>
                        <p className="truncate font-medium text-white">
                          {i.title}
                        </p>
                        <p className="mt-0.5 text-[11px] text-emerald-200/80">
                          {i.report_count ?? 1} submissions •{' '}
                          <span className="font-semibold text-emerald-300">
                            {Math.min(2, i.community_approval_count ?? 0)}/2
                          </span>{' '}
                          confirmations
                        </p>
                      </td>

                      <td className="px-4 py-3 text-xs text-emerald-100/85">
                        {i.locality || i.address || 'Mangalore'}
                      </td>

                      <td className="px-4 py-3 font-mono text-xs text-emerald-200/80">
                        {new Date(
                          i.first_reported_at || i.created_at
                        ).toLocaleDateString()}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <PriorityBadge
                            level={i.priority_level}
                            isEmergency={i.is_emergency}
                          />
                          <span className="text-[11px] capitalize text-emerald-200/75">
                            Risk {i.risk_score} •{' '}
                            {(i.recommended_action || 'review').replace(
                              /_/g,
                              ' '
                            )}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <VerificationBadge status={i.verification_status} />
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={i.status} />
                          <ConfirmationEligibilityBadge
                            eligible={i.eligible_for_government_review}
                            distinctConfirmations={
                              i.distinct_citizen_confirmations ?? 0
                            }
                          />
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDetail(i.id);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2.5 py-1 text-xs font-medium text-emerald-100 hover:bg-emerald-900"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Open
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-emerald-800/60 bg-[#071c12] px-4 py-3 text-xs text-emerald-200/80">
            <span>Total: {pagination.total} Complaints</span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => loadIssues(pagination.page - 1)}
                className="btn-secondary px-2 py-1 text-xs"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <span>
                Page {pagination.page} of {Math.max(1, pagination.totalPages)}
              </span>

              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => loadIssues(pagination.page + 1)}
                className="btn-secondary px-2 py-1 text-xs"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <ComplaintDetailModal
        detail={detail}
        onClose={handleCloseDetail}
        onUpdated={handleDetailUpdated}
      />
    </GovShell>
  );
}
