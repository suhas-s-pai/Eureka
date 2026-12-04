import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, Bell, Building2, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import api from '../services/api';

export default function PortalLayout({ title, subtitle, navItems = [], badgeCounts = {}, children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const notifRef = useRef(null);
  const { profile, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  useEffect(() => {
    if (!profile?.id) return undefined;
    let active = true;
    const fetchNotifs = () => {
      api
        .get('/notifications')
        .then((res) => {
          if (active) setNotifications(res.data.data.notifications || []);
        })
        .catch(() => {});
    };
    fetchNotifs();
    const timer = setInterval(fetchNotifs, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [profile?.id]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const handleNotificationClick = async (n) => {
    if (!n.is_read) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      api.patch(`/notifications/${n.id}/read`).catch(() => {});
    }
    setNotifOpen(false);
    const target =
      n.metadata?.action_url ||
      (n.type === 'community_verification_request' ? '/citizen/community-verification' : null);
    if (target) navigate(target);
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
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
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
                <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-emerald-800 bg-[#071e13] shadow-2xl">
                  <div className="flex items-center justify-between border-b border-emerald-900/70 px-4 py-2.5">
                    <span className="text-xs font-bold text-white">Notifications</span>
                    <span className="text-[11px] text-emerald-300/80">{unreadCount} unread</span>
                  </div>
                  <div className="max-h-80 divide-y divide-emerald-900/60 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-center text-xs text-emerald-200/70">No notifications yet.</p>
                    ) : (
                      notifications.slice(0, 12).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={`block w-full px-4 py-3 text-left transition-colors hover:bg-emerald-900/40 ${
                            n.is_read ? 'opacity-75' : 'bg-emerald-950/50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                              {!n.is_read ? (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                              ) : (
                                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500/70" />
                              )}
                              {n.title}
                            </p>
                            <span className="shrink-0 text-[10px] text-emerald-300/60">
                              {new Date(n.created_at).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-emerald-100/85">{n.message}</p>
                        </button>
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
