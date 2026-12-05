import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  XCircle,
  MapPin,
  Clock,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  ThumbsUp,
  ThumbsDown,
} from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { useRealtime, useRealtimeRefresh } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { dedupeById } from '../../utils/realtimeHelpers';
import { StatusBadge } from '../../components/StatusBadge';
import {
  captureCurrentGpsPosition,
  getCitizenLocationStatus,
  saveCitizenLocation,
} from '../../services/locationService';

export default function CommunityVerificationPage() {
  const toast = useToast();
  const { isConnected } = useRealtime();
  const [searchParams] = useSearchParams();
  const highlightedIssueId = searchParams.get('issue');
  const [requests, setRequests] = useState([]);
  const [locStatus, setLocStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatingLoc, setUpdatingLoc] = useState(false);
  const [confirmVote, setConfirmVote] = useState(null); // { masterIssueId, decision, title }
  const [submittingId, setSubmittingId] = useState(null);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [reqRes, locRes] = await Promise.all([
        api.get('/community-verification/requests').catch(() => ({ data: { data: { requests: [] } } })),
        getCitizenLocationStatus().catch(() => null),
      ]);
      setRequests(dedupeById(reqRes.data.data.requests || []));
      setLocStatus(locRes);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
    const onSync = () => loadData(true);
    window.addEventListener('kudla:community-verification-updated', onSync);
    return () => window.removeEventListener('kudla:community-verification-updated', onSync);
  }, []);

  useEffect(() => {
    if (!isConnected) {
      const timer = setInterval(() => loadData(true), 25000);
      return () => clearInterval(timer);
    }
    return undefined;
  }, [isConnected]);

  useRealtimeRefresh(
    ['community_verification_requests', 'community_verification_votes', 'master_issues', 'notifications', 'followed_locations'],
    () => loadData(true),
    [],
    { debounceMs: 250 }
  );

  const handleUpdateLocation = async () => {
    setUpdatingLoc(true);
    try {
      const coords = await captureCurrentGpsPosition();
      if (coords.accuracy_meters > 200) {
        toast.info(`GPS captured with ±${coords.accuracy_meters}m accuracy. You may retry outdoors for better precision.`);
      }
      const saved = await saveCitizenLocation(coords);
      setLocStatus(saved);
      toast.success('Your GPS location has been updated.');
      await loadData(true);
      window.dispatchEvent(new CustomEvent('kudla:community-verification-updated'));
    } catch (err) {
      toast.error(err.message || 'Could not update your location.');
    } finally {
      setUpdatingLoc(false);
    }
  };

  const submitVote = async () => {
    if (!confirmVote) return;
    const { masterIssueId, decision } = confirmVote;
    setSubmittingId(masterIssueId);
    try {
      const { data } = await api.post(`/community-verification/requests/${masterIssueId}/vote`, {
        decision,
      });
      toast.success(data.message || 'Your decision has been recorded.');
      setConfirmVote(null);
      await loadData();
      window.dispatchEvent(new CustomEvent('kudla:community-verification-updated'));
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Failed to record your vote.');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <CitizenShell
      title="Community Verification"
      subtitle="Verify nearby infrastructure issues within 1 km of your registered GPS location"
    >
      <div className="space-y-6">
        {/* Location Status Banner */}
        <div className="card flex flex-wrap items-center justify-between gap-4 border-emerald-800/70 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                {locStatus?.is_fresh
                  ? 'Location Enabled & Fresh (Within 24 Hours)'
                  : locStatus?.is_available
                  ? 'Your Location Needs Updating'
                  : 'Enable Location Access'}
              </h2>
              <p className="mt-0.5 text-xs text-emerald-200/80">
                {locStatus?.is_fresh
                  ? `Last updated ${new Date(locStatus.location.captured_at).toLocaleString()} (±${Math.round(locStatus.location.accuracy_meters || 0)}m accuracy).`
                  : locStatus?.is_available
                  ? 'Your location needs updating to receive nearby issue verification requests.'
                  : 'Allow KudlaNirmaan to use your location to identify infrastructure issues near you and send relevant community verification requests.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={updatingLoc}
            onClick={handleUpdateLocation}
            className="btn-primary text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${updatingLoc ? 'animate-spin' : ''}`} />
            {locStatus?.is_available ? 'Update My Location' : 'Enable Location'}
          </button>
        </div>

        {/* Verification Requests List */}
        {loading ? (
          <div className="card p-8 text-center text-sm text-emerald-200/75">
            Loading nearby community verification requests...
          </div>
        ) : requests.length === 0 ? (
          <div className="card flex flex-col items-center justify-center p-10 text-center">
            <ShieldCheck className="h-10 w-10 text-emerald-400/70" />
            <p className="mt-3 text-base font-semibold text-white">
              No nearby reports require your verification right now.
            </p>
            <p className="mt-1 max-w-md text-xs text-emerald-200/70">
              When a citizen reports an infrastructure issue within 1 km of your fresh GPS location, it will appear here for your confirmation.
            </p>
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            {requests.map((reqItem) => {
              const issue = reqItem.master_issue;
              const photo = issue?.media?.[0]?.public_url;
              const myVote = reqItem.my_vote?.decision;
              const hasVoted = Boolean(myVote);
              const approvals = issue?.community_approval_count ?? 0;
              const rejections = issue?.community_rejection_count ?? 0;

              const isHighlighted = highlightedIssueId && reqItem.master_issue_id === highlightedIssueId;

              return (
                <div
                  key={reqItem.id}
                  id={`cv-card-${reqItem.master_issue_id}`}
                  className={`card flex flex-col justify-between overflow-hidden bg-[#071c12] ${
                    isHighlighted
                      ? 'border-emerald-400 ring-2 ring-emerald-400/70'
                      : 'border-emerald-800/70'
                  }`}
                >
                  <div>
                    {photo ? (
                      <img
                        src={photo}
                        alt={issue?.title || 'Reported issue'}
                        className="h-48 w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-40 items-center justify-center bg-emerald-950/60 text-xs text-emerald-300/60">
                        No photo evidence attached
                      </div>
                    )}

                    <div className="space-y-3 p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-emerald-400">
                          {issue?.issue_code} • {issue?.category?.name || 'Infrastructure'}
                        </span>
                        <StatusBadge status={issue?.status || 'community_verification'} />
                      </div>

                      <h3 className="text-base font-bold text-white">{issue?.title}</h3>

                      <div className="flex flex-wrap gap-3 text-xs text-emerald-200/80">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-emerald-400" />
                          {issue?.locality || 'Mangalore'} (~{Math.round(reqItem.distance_meters)}m from your location)
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-emerald-400" />
                          {new Date(issue?.created_at || reqItem.created_at).toLocaleString()}
                        </span>
                      </div>

                      <p className="rounded-lg border border-emerald-900/60 bg-[#04110b] p-3 text-xs leading-relaxed text-emerald-100/90">
                        {issue?.description}
                      </p>

                      {/* Community Tally */}
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-lg border border-emerald-800/60 bg-emerald-950/40 px-3 py-2">
                          <span className="block text-[11px] text-emerald-300/75">Approvals</span>
                          <span className="font-mono text-base font-bold text-emerald-400">
                            {approvals} / 2 needed
                          </span>
                        </div>
                        <div className="rounded-lg border border-emerald-800/60 bg-emerald-950/40 px-3 py-2">
                          <span className="block text-[11px] text-emerald-300/75">Rejections</span>
                          <span className="font-mono text-base font-bold text-rose-300">{rejections}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="border-t border-emerald-900/60 bg-[#06180f] p-4">
                    {hasVoted ? (
                      <div
                        className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold ${
                          myVote === 'APPROVE'
                            ? 'border-emerald-600/60 bg-emerald-950/70 text-emerald-300'
                            : 'border-rose-600/60 bg-rose-950/70 text-rose-200'
                        }`}
                      >
                        {myVote === 'APPROVE' ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <XCircle className="h-4 w-4" />
                        )}
                        Your decision recorded: {myVote}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          disabled={submittingId === reqItem.master_issue_id}
                          onClick={() =>
                            setConfirmVote({
                              masterIssueId: reqItem.master_issue_id,
                              decision: 'APPROVE',
                              title: issue?.title,
                            })
                          }
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2.5 text-xs font-bold text-forest-950 transition hover:bg-emerald-400 disabled:opacity-50"
                        >
                          <ThumbsUp className="h-3.5 w-3.5" /> APPROVE
                        </button>
                        <button
                          type="button"
                          disabled={submittingId === reqItem.master_issue_id}
                          onClick={() =>
                            setConfirmVote({
                              masterIssueId: reqItem.master_issue_id,
                              decision: 'REJECT',
                              title: issue?.title,
                            })
                          }
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-700/80 bg-rose-950/60 px-3 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-900/80 disabled:opacity-50"
                        >
                          <ThumbsDown className="h-3.5 w-3.5" /> REJECT
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Confirmation Modal */}
        {confirmVote && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-md rounded-2xl border border-emerald-800 bg-[#071e13] p-5 shadow-2xl">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                <div>
                  <h4 className="text-sm font-bold text-white">
                    Confirm {confirmVote.decision === 'APPROVE' ? 'Approval' : 'Rejection'}
                  </h4>
                  <p className="mt-1 text-xs text-emerald-200/80">
                    {confirmVote.decision === 'APPROVE'
                      ? `Confirm that "${confirmVote.title}" exists at this location. Your decision is final and cannot be changed.`
                      : `Confirm that you do NOT see "${confirmVote.title}" at this location. Your decision is final and cannot be changed.`}
                  </p>
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmVote(null)}
                  className="btn-secondary py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submittingId === confirmVote.masterIssueId}
                  onClick={submitVote}
                  className={`rounded-lg px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50 ${
                    confirmVote.decision === 'APPROVE'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-rose-600 hover:bg-rose-500'
                  }`}
                >
                  {submittingId === confirmVote.masterIssueId ? 'Submitting...' : `Confirm ${confirmVote.decision}`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </CitizenShell>
  );
}
