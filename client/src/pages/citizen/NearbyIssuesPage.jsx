import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ThumbsUp, Flag, Filter } from 'lucide-react';
import CitizenShell from './CitizenShell';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { useRealtimeRefresh } from '../../contexts/RealtimeContext';
import { PriorityBadge, StatusBadge, DemoBadge } from '../../components/StatusBadge';

export default function NearbyIssuesPage({ WrapperComponent = CitizenShell }) {
  const [searchParams] = useSearchParams();
  const deepIssueId = searchParams.get('issue');
  const toast = useToast();
  const [issues, setIssues] = useState([]);
  const [categories, setCategories] = useState([]);
  const [filters, setFilters] = useState({ category_id: '', priority_level: '', status: '' });
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [flagReason, setFlagReason] = useState('');
  const [loading, setLoading] = useState(true);

  const loadIssues = (silent = false) => {
    if (!silent) setLoading(true);
    const params = new URLSearchParams();
    if (filters.category_id) params.append('category_id', filters.category_id);
    if (filters.priority_level) params.append('priority_level', filters.priority_level);
    if (filters.status) params.append('status', filters.status);
    params.append('limit', '50');

    api
      .get(`/issues?${params.toString()}`)
      .then((res) => setIssues(res.data.data.issues || []))
      .catch(() => {
        if (!silent) toast.error('Failed to load nearby issues');
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    api.get('/reference/categories').then((res) => setCategories(res.data.data.categories || []));
  }, []);

  useEffect(() => {
    loadIssues(false);
  }, [filters]);

  useRealtimeRefresh(
    ['master_issues', 'reports', 'community_verification_votes', 'community_validations'],
    () => loadIssues(true),
    [filters],
    { debounceMs: 300 }
  );

  useEffect(() => {
    if (!deepIssueId) return;
    const match = issues.find((i) => i.id === deepIssueId);
    if (match) {
      setSelectedIssue(match);
    } else {
      api
        .get(`/issues/${deepIssueId}`)
        .then((res) => {
          if (res.data?.data?.issue) setSelectedIssue(res.data.data.issue);
        })
        .catch(() => {});
    }
  }, [deepIssueId, issues]);

  const handleVote = async (issueId, voteType) => {
    if (voteType === 'flag' && !flagReason.trim()) {
      toast.warning('Please enter a reason before flagging an issue.');
      return;
    }
    try {
      await api.post(`/issues/${issueId}/validate`, {
        vote_type: voteType,
        reason: voteType === 'flag' ? flagReason : 'Confirmed issue exists on site',
      });
      toast.success(
        voteType === 'confirm'
          ? 'Thank you! Community confirmation recorded.'
          : 'Issue flagged for administrative review.'
      );
      setFlagReason('');
      loadIssues();
    } catch (err) {
      toast.error(err.message || 'Could not record validation');
    }
  };

  return (
    <WrapperComponent
      title="Nearby Infrastructure Issues & Community Validation"
      subtitle="Explore Mangalore issues on the map and help verify conditions responsibly"
    >
      <div className="space-y-6">
        {/* Filters */}
        <div className="card flex flex-wrap items-center gap-3 p-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-600">
            <Filter className="h-4 w-4" />
            Filters:
          </div>
          <select
            className="input-field w-auto"
            value={filters.category_id}
            onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select
            className="input-field w-auto"
            value={filters.priority_level}
            onChange={(e) => setFilters((f) => ({ ...f, priority_level: e.target.value }))}
          >
            <option value="">All Priorities</option>
            <option value="emergency">Emergency</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select
            className="input-field w-auto"
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          >
            <option value="">All Statuses</option>
            <option value="under_analysis">Under Analysis</option>
            <option value="awaiting_verification">Awaiting Verification</option>
            <option value="prioritised">Prioritised</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>

        {/* Interactive Map */}
        <MapPicker
          mode="issues"
          issues={issues}
          onSelectIssue={(issue) => setSelectedIssue(issue)}
          heightClass="h-64 sm:h-80 lg:h-[380px]"
        />

        {/* Selected Issue Validation Card */}
        {selectedIssue && (
          <div className="card border-forest-300 bg-forest-50/50 p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-forest-800">{selectedIssue.issue_code}</span>
                  {selectedIssue.is_demo_data && <DemoBadge />}
                  <PriorityBadge level={selectedIssue.priority_level} isEmergency={selectedIssue.is_emergency} />
                  <StatusBadge status={selectedIssue.status} />
                </div>
                <h3 className="mt-1 text-base font-bold text-charcoal">{selectedIssue.title}</h3>
                <p className="mt-1 text-xs text-stone-600">
                  {selectedIssue.address || selectedIssue.locality} • Risk Score: {selectedIssue.risk_score}/100 • Evidence Confidence: {selectedIssue.evidence_confidence}%
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIssue(null)}
                className="text-xs font-medium text-stone-500 hover:text-charcoal"
              >
                Close
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-forest-200 pt-4">
              <button
                type="button"
                onClick={() => handleVote(selectedIssue.id, 'confirm')}
                className="btn-primary py-1.5 text-xs"
              >
                <ThumbsUp className="h-3.5 w-3.5" />
                Confirm Issue Exists
              </button>
              <div className="flex flex-1 items-center gap-2">
                <input
                  type="text"
                  value={flagReason}
                  onChange={(e) => setFlagReason(e.target.value)}
                  placeholder="Reason if flagging as incorrect/duplicate..."
                  className="input-field py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleVote(selectedIssue.id, 'flag')}
                  className="btn-secondary shrink-0 py-1.5 text-xs text-rose-700"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Flag Report
                </button>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-stone-500">
              Note: Community flags do not delete issues; conflicting feedback is preserved for authorized verification.
            </p>
          </div>
        )}

        {/* Issue List */}
        <div className="grid gap-4 md:grid-cols-2">
          {loading ? (
            <p className="text-sm text-emerald-200/70">Loading nearby issues...</p>
          ) : issues.length === 0 ? (
            <div className="card col-span-full p-8 text-center text-sm text-emerald-200/75">
              No infrastructure issues match the selected filters in Mangalore right now.
            </div>
          ) : (
            issues.map((issue) => (
              <div
                key={issue.id}
                onClick={() => setSelectedIssue(issue)}
                className="card cursor-pointer p-4 transition-colors hover:border-forest-500"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-forest-800">{issue.issue_code}</span>
                    {issue.is_demo_data && <DemoBadge />}
                  </div>
                  <PriorityBadge level={issue.priority_level} isEmergency={issue.is_emergency} />
                </div>
                <h4 className="mt-2 text-sm font-semibold text-charcoal">{issue.title}</h4>
                <p className="mt-1 text-xs text-stone-500">
                  {issue.locality || 'Mangalore'} • {issue.report_count} report(s)
                </p>
                <div className="mt-3 flex items-center justify-between text-xs">
                  <span className="text-stone-600">
                    Risk: <strong>{issue.risk_score}</strong> | Confidence: <strong>{issue.evidence_confidence}%</strong>
                  </span>
                  <StatusBadge status={issue.status} />
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </WrapperComponent>
  );
}
