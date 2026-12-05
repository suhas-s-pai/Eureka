import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Menu,
  X,
  LogOut,
  Bell,
  Building2,
  CheckCircle2,
  XCircle,
  Trash2,
  MapPin,
  Clock,
  ThumbsUp,
  ThumbsDown,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime, useRealtimeRefresh } from '../contexts/RealtimeContext';
import { useToast } from '../contexts/ToastContext';
import api from '../services/api';
import { dedupeById } from '../utils/realtimeHelpers';

export default function PortalLayout({ title, subtitle, navItems = [], badgeCounts = {}, children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [deletingNotifId, setDeletingNotifId] = useState(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [verificationRequests, setVerificationRequests] = useState([]);
  const [votingIssueId, setVotingIssueId] = useState(null);
  const notifRef = useRef(null);
  const { profile, signOut } = useAuth();
  const { connectionState, isConnected } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const fetchNotifs = () => {
    if (!profile?.id) return;
    api
      .get('/notifications')
      .then((res) => {
        setNotifications(dedupeById(res.data.data.notifications || []));
      })
      .catch(() => {});

    if (profile.role === 'citizen') {
      api
        .get('/community-verification/requests')
        .then((res) => setVerificationRequests(dedupeById(res.data.data.requests || [])))
        .catch(() => {});
    }
  };

  useRealtimeRefresh(
    ['notifications', 'community_verification_requests', 'master_issues', 'followed_locations'],
    fetchNotifs,
    [profile?.id, profile?.role],
    { debounceMs: 250 }
  );

  useEffect(() => {
    if (!profile?.id) return undefined;
    fetchNotifs();
    // Fallback poll only when WebSocket Realtime is unavailable
    const timer = !isConnected ? setInterval(fetchNotifs, 30000) : null;
    const onSync = () => fetchNotifs();
    const onPushSync = (evt) => {
      fetchNotifs();
      const detail = evt?.detail;
      if (detail?.title && !detail?.tapped) {
        toast.info(`${detail.title}${detail.body ? `: ${detail.body}` : ''}`);
      }
      if (detail?.tapped && detail?.action_url) {
        navigate(detail.action_url);
      }
    };
    window.addEventListener('kudla:community-verification-updated', onSync);
    window.addEventListener('kudla:notifications-updated', onPushSync);
    return () => {
      if (timer) clearInterval(timer);
      window.removeEventListener('kudla:community-verification-updated', onSync);
      window.removeEventListener('kudla:notifications-updated', onPushSync);
    };
  }, [profile?.id, profile?.role, isConnected]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const cvIssueIds = new Set(verificationRequests.map((r) => r.master_issue_id));
  const otherNotifications = notifications.filter(
    (n) =>
      !(
        cvIssueIds.has(n.related_issue_id) &&
        (n.type === 'community_verification_request' || n.metadata?.kind === 'community_verification_request')
      )
  );
  const pendingVerificationCount = verificationRequests.filter((r) => !r.my_vote).length;
  const unreadOtherCount = otherNotifications.filter((n) => !n.is_read).length;
  const unreadCount = pendingVerificationCount + unreadOtherCount;

  const handleBellVote = async (e, reqItem, decision) => {
    e.stopPropagation();
    const masterIssueId = reqItem.master_issue_id;
    setVotingIssueId(masterIssueId);
    try {
      const { data } = await api.post(`/community-verification/requests/${masterIssueId}/vote`, {
        decision,
      });
      toast.success(data.message || 'Your decision has been recorded.');

      // Mark any linked notification as read
      const linkedNotif = notifications.find(
        (n) =>
          n.related_issue_id === masterIssueId &&
          !n.is_read &&
          (n.type === 'community_verification_request' || n.metadata?.kind === 'community_verification_request')
      );
      if (linkedNotif) {
        api.patch(`/notifications/${linkedNotif.id}/read`).catch(() => {});
      }

      fetchNotifs();
      window.dispatchEvent(new CustomEvent('kudla:community-verification-updated'));
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Failed to record your decision.');
    } finally {
      setVotingIssueId(null);
    }
  };

  const handleNotificationClick = async (n) => {
    if (!n.is_read) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      api.patch(`/notifications/${n.id}/read`).catch(() => {});
    }
    setNotifOpen(false);
    const target =
      n.metadata?.action_url ||
      (n.type === 'community_verification_request' || n.metadata?.kind === 'community_verification_request'
        ? `/citizen/community-verification${n.related_issue_id ? `?issue=${n.related_issue_id}` : ''}`
        : null);
    if (target) navigate(target);
  };

  const handleDeleteNotification = async (e, id) => {
    e.stopPropagation();
    const prev = notifications;
    setDeletingNotifId(id);
    setNotifications((curr) => curr.filter((n) => n.id !== id));
    try {
      await api.delete(`/notifications/${id}`);
      toast.info('Notification deleted');
    } catch (err) {
      setNotifications(prev);
      toast.error(err.response?.data?.message || 'Failed to delete notification');
    } finally {
      setDeletingNotifId(null);
    }
  };

  const handleClearAllNotifications = async () => {
    const prev = notifications;
    setClearingAll(true);
    setNotifications([]);
    setConfirmClearAll(false);
    try {
      await api.delete('/notifications');
      toast.info('All notifications cleared');
    } catch (err) {
      setNotifications(prev);
      toast.error(err.response?.data?.message || 'Failed to clear notifications');
    } finally {
      setClearingAll(false);
    }
  };

  const handleLogout = async () => {
    await signOut();
    toast.info('Signed out of KudlaNirmaan');
    navigate('/login');
  };

  const roleLabel = (profile?.role || 'citizen').replace(/_/g, ' ');

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-[#06180f] text-emerald-50">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Dark Emerald Sidebar matching Reference Image 1 */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-emerald-900/70 bg-[#071e13] text-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-emerald-900/70 px-5">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500 text-forest-950 shadow-sm">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-base font-bold tracking-tight text-white">
                Kudla<span className="text-emerald-400">Nirmaan</span>
              </span>
              <span className="block text-[10px] font-medium uppercase tracking-wider text-emerald-300/70">
                Mangalore Grid
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="text-emerald-300 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            const badge = badgeCounts[item.to];
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-all ${
                  active
                    ? 'bg-gradient-to-r from-emerald-500 to-emerald-400 font-semibold text-forest-950 shadow-sm'
                    : 'text-emerald-100/80 hover:bg-emerald-900/50 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {badge > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                      active ? 'bg-forest-950 text-emerald-300' : 'bg-red-500 text-white'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-emerald-900/70 p-4">
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-800 bg-emerald-950/80 px-3 py-2 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-900 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#081f14]">
        <header className="flex min-h-[4rem] items-center justify-between gap-3 border-b border-emerald-900/70 bg-[#071e13]/90 px-4 py-2.5 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="shrink-0 rounded-lg p-2 text-emerald-200 hover:bg-emerald-900/60 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-white sm:text-xl">{title}</h1>
              {subtitle && <p className="line-clamp-1 text-xs text-emerald-200/70">{subtitle}</p>}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {profile?.id && (
              <span
                title={
                  connectionState === 'connected'
                    ? 'Real-time updates active'
                    : connectionState === 'reconnecting' || connectionState === 'connecting'
                    ? 'Reconnecting real-time sync...'
                    : 'Offline / fallback sync mode'
                }
                className={`hidden items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium sm:inline-flex ${
                  connectionState === 'connected'
                    ? 'border-emerald-700/70 bg-emerald-950/70 text-emerald-300'
                    : connectionState === 'reconnecting' || connectionState === 'connecting'
                    ? 'border-amber-600/70 bg-amber-950/60 text-amber-200'
                    : 'border-rose-700/70 bg-rose-950/60 text-rose-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connectionState === 'connected'
                      ? 'bg-emerald-400'
                      : connectionState === 'reconnecting' || connectionState === 'connecting'
                      ? 'animate-pulse bg-amber-400'
                      : 'bg-rose-400'
                  }`}
                />
                {connectionState === 'connected'
                  ? 'Live'
                  : connectionState === 'reconnecting' || connectionState === 'connecting'
                  ? 'Syncing'
                  : 'Offline'}
              </span>
            )}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next) fetchNotifs();
                }}
                aria-label="Notifications"
                className="relative rounded-full border border-emerald-800/80 bg-emerald-950/70 p-2 text-emerald-200 transition-colors hover:bg-emerald-900 hover:text-white"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-emerald-400 px-1 font-mono text-[10px] font-bold text-forest-950">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="fixed right-3 top-16 z-50 w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-xl border border-emerald-800 bg-[#071e13] shadow-2xl sm:absolute sm:right-0 sm:top-auto sm:mt-2 sm:w-[420px] sm:max-w-[calc(100vw-2rem)]">
                  <div className="flex items-center justify-between gap-2 border-b border-emerald-900/70 px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-white">Notifications</span>
                      <span className="rounded-full bg-emerald-950 px-2 py-0.5 text-[10px] font-medium text-emerald-300/85">
                        {unreadCount} unread
                      </span>
                    </div>
                    {notifications.length > 0 && !confirmClearAll && (
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(true)}
                        className="text-[11px] font-semibold text-rose-300 transition-colors hover:text-rose-200"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  {confirmClearAll && (
                    <div className="flex items-center justify-between gap-2 border-b border-rose-900/60 bg-rose-950/50 px-4 py-2 text-xs">
                      <span className="text-rose-200">Clear all notifications?</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmClearAll(false)}
                          className="rounded px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-900/50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={clearingAll}
                          onClick={handleClearAllNotifications}
                          className="rounded bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                        >
                          {clearingAll ? 'Clearing...' : 'Confirm'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="max-h-[75vh] divide-y divide-emerald-900/60 overflow-y-auto sm:max-h-[28rem]">
                    {/* Community Verification Requests inside the Notification Bell */}
                    {verificationRequests.length > 0 && (
                      <div className="divide-y divide-emerald-900/60">
                        <div className="bg-emerald-950/70 px-3.5 py-2 text-[10px] font-bold uppercase tracking-wider text-emerald-300 sm:px-4">
                          Community Verification Requests ({verificationRequests.length})
                        </div>
                        {verificationRequests.map((reqItem) => {
                          const issue = reqItem.master_issue;
                          const photo = issue?.media?.[0]?.public_url;
                          const approvals = issue?.community_approval_count ?? 0;
                          const rejections = issue?.community_rejection_count ?? 0;
                          const myVote = reqItem.my_vote?.decision;
                          const hasVoted = Boolean(myVote);

                          return (
                            <div key={reqItem.id} className="space-y-2.5 bg-[#06180f] p-3.5 sm:p-4">
                              <div className="flex items-start gap-3">
                                {photo ? (
                                  <img
                                    src={photo}
                                    alt={issue?.title || 'Issue evidence'}
                                    className="h-14 w-16 shrink-0 rounded-lg border border-emerald-800/70 object-cover"
                                  />
                                ) : (
                                  <div className="flex h-14 w-16 shrink-0 items-center justify-center rounded-lg border border-emerald-800/70 bg-emerald-950/60 text-[10px] text-emerald-300/70">
                                    No Img
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate font-mono text-[10px] font-bold text-emerald-400">
                                      {issue?.issue_code} • {issue?.category?.name || 'Infrastructure'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setNotifOpen(false);
                                        navigate(`/citizen/community-verification?issue=${reqItem.master_issue_id}`);
                                      }}
                                      className="shrink-0 text-[10px] font-semibold text-emerald-300 hover:underline"
                                    >
                                      View
                                    </button>
                                  </div>
                                  <p className="mt-0.5 truncate text-xs font-bold text-white">
                                    {issue?.title}
                                  </p>
                                  <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-emerald-200/80">
                                    <span className="inline-flex items-center gap-1">
                                      <MapPin className="h-3 w-3 text-emerald-400" />
                                      {issue?.locality || 'Mangalore'} (~{Math.round(reqItem.distance_meters)}m)
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-3 w-3 text-emerald-400" />
                                      {new Date(issue?.created_at || reqItem.created_at).toLocaleString()}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {issue?.description && (
                                <p className="line-clamp-2 text-[11px] leading-snug text-emerald-100/85">
                                  {issue.description}
                                </p>
                              )}

                              <div className="flex items-center justify-between rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-2.5 py-1.5 text-[11px]">
                                <span className="font-mono font-semibold text-emerald-300">
                                  Approvals: {approvals}/2 needed
                                </span>
                                <span className="font-mono font-semibold text-rose-300">
                                  Rejections: {rejections}
                                </span>
                              </div>

                              {hasVoted ? (
                                <div
                                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                                    myVote === 'APPROVE'
                                      ? 'border-emerald-600/60 bg-emerald-950/70 text-emerald-300'
                                      : 'border-rose-600/60 bg-rose-950/70 text-rose-200'
                                  }`}
                                >
                                  {myVote === 'APPROVE' ? (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  ) : (
                                    <XCircle className="h-3.5 w-3.5" />
                                  )}
                                  Decision recorded: {myVote}
                                </div>
                              ) : (
                                <div className="grid grid-cols-2 gap-2">
                                  <button
                                    type="button"
                                    disabled={votingIssueId === reqItem.master_issue_id}
                                    onClick={(e) => handleBellVote(e, reqItem, 'APPROVE')}
                                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-bold text-forest-950 transition hover:bg-emerald-400 disabled:opacity-50"
                                  >
                                    <ThumbsUp className="h-3 w-3" /> APPROVE
                                  </button>
                                  <button
                                    type="button"
                                    disabled={votingIssueId === reqItem.master_issue_id}
                                    onClick={(e) => handleBellVote(e, reqItem, 'REJECT')}
                                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-700/80 bg-rose-950/60 px-2.5 py-1.5 text-[11px] font-bold text-rose-200 transition hover:bg-rose-900/80 disabled:opacity-50"
                                  >
                                    <ThumbsDown className="h-3 w-3" /> REJECT
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Standard Notifications */}
                    {otherNotifications.length === 0 && verificationRequests.length === 0 ? (
                      <p className="p-5 text-center text-xs text-emerald-200/70">No notifications yet.</p>
                    ) : (
                      otherNotifications.map((n) => (
                        <div
                          key={n.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleNotificationClick(n)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') handleNotificationClick(n);
                          }}
                          className={`group flex w-full cursor-pointer items-start justify-between gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-emerald-900/40 sm:px-4 ${
                            n.is_read ? 'opacity-75' : 'bg-emerald-950/50'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                                {!n.is_read ? (
                                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500/70" />
                                )}
                                <span className="truncate">{n.title}</span>
                              </p>
                              <span className="shrink-0 text-[10px] text-emerald-300/60">
                                {new Date(n.created_at).toLocaleDateString()}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] leading-snug text-emerald-100/85">{n.message}</p>
                          </div>
                          <button
                            type="button"
                            disabled={deletingNotifId === n.id}
                            onClick={(e) => handleDeleteNotification(e, n.id)}
                            aria-label="Delete notification"
                            title="Delete notification"
                            className="mt-0.5 shrink-0 rounded p-1.5 text-emerald-300/60 transition-colors hover:bg-rose-950/70 hover:text-rose-300 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2.5 rounded-full border border-emerald-800/80 bg-emerald-950/80 py-1 pl-1.5 pr-3">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-xs font-bold text-forest-950">
                {profile?.full_name?.[0]?.toUpperCase() || 'K'}
              </div>
              <div className="hidden text-left sm:block">
                <p className="text-xs font-semibold leading-tight text-white">{profile?.full_name || 'User'}</p>
                <p className="text-[10px] capitalize text-emerald-300/80">{roleLabel}</p>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
