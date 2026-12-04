import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FileText,
  Clock,
  CheckCircle2,
  AlertCircle,
  Award,
  Bell,
  PlusCircle,
  Bookmark,
} from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { PriorityBadge, StatusBadge, DemoBadge } from '../../components/StatusBadge';

export default function CitizenDashboard() {
  const { profile } = useAuth();
  const [reports, setReports] = useState([]);
  const [recentIssues, setRecentIssues] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/reports/my').catch(() => ({ data: { data: { reports: [] } } })),
      api.get('/issues?limit=5').catch(() => ({ data: { data: { issues: [] } } })),
      api.get('/notifications').catch(() => ({ data: { data: { notifications: [] } } })),
      api.get('/followed-locations').catch(() => ({ data: { data: { locations: [] } } })),
    ])
      .then(([rptRes, issRes, notifRes, locRes]) => {
        setReports(rptRes.data.data.reports || []);
        setRecentIssues(issRes.data.data.issues || []);
        setNotifications(notifRes.data.data.notifications || []);
        setLocations(locRes.data.data.locations || []);
      })
      .finally(() => setLoading(false));
  }, []);

  const markRead = async (id) => {
    try {
      await api.patch(`/notifications/${id}/read`);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch {
      // Ignore
    }
  };

  const activeCount = reports.filter(
    (r) => !['resolved', 'rejected_with_reason'].includes(r.master_issue?.status || r.status)
  ).length;
  const resolvedCount = reports.filter((r) => (r.master_issue?.status || r.status) === 'resolved').length;
  const needsInfoCount = reports.filter((r) => r.verification_status === 'needs_info').length;

  const stats = [
    { label: 'Submitted Reports', value: reports.length, icon: FileText, color: 'text-forest-800 bg-forest-50' },
    { label: 'Active Issues', value: activeCount, icon: Clock, color: 'text-amber-700 bg-amber-50' },
    { label: 'Resolved Issues', value: resolvedCount, icon: CheckCircle2, color: 'text-leaf-600 bg-leaf-100' },
    { label: 'Needs Info', value: needsInfoCount, icon: AlertCircle, color: 'text-rose-700 bg-rose-50' },
    { label: 'Contribution Points', value: profile?.contribution_points || 0, icon: Award, color: 'text-indigo-700 bg-indigo-50' },
  ];

  return (
    <CitizenShell
      title={`Welcome, ${profile?.full_name || 'Citizen'}`}
      subtitle={`Locality: ${profile?.locality || 'Mangalore'} • Kudla360 Citizen Portal`}
    >
      <div className="space-y-6">
        {/* Action Banner */}
        <div className="relative overflow-hidden rounded-2xl border border-forest-800 bg-gradient-to-r from-forest-950 via-forest-900 to-forest-800 p-6 text-white shadow-sm">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div className="max-w-xl">
              <span className="inline-block rounded-full bg-forest-800 px-2.5 py-0.5 text-[11px] font-semibold text-leaf-400">
                Mangalore Civic Grid
              </span>
              <h2 className="mt-2 text-lg font-bold sm:text-xl">
                Spot an infrastructure hazard in Kudla?
              </h2>
              <p className="mt-1 text-sm text-forest-200">
                Submit geotagged photographic evidence to feed the automatic risk &amp; maintenance prioritisation engine.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link
                to="/citizen/report"
                className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-leaf-500 px-4 py-2.5 text-sm font-semibold text-forest-950 shadow-xs transition-colors hover:bg-leaf-400"
              >
                <PlusCircle className="h-4 w-4" />
                Report Issue
              </Link>
              <Link
                to="/citizen/nearby"
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-forest-600 bg-forest-900/70 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-forest-800"
              >
                Explore Nearby Map
              </Link>
            </div>
          </div>
        </div>

        {/* Metrics */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {stats.map((s) => {
            const Icon = s.icon;
            return (
              <div key={s.label} className="card p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-stone-500">{s.label}</span>
                  <div className={`rounded-lg p-2 ${s.color}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2 text-2xl font-bold text-charcoal">{loading ? '—' : s.value}</p>
              </div>
            );
          })}
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Recent Infrastructure Issues */}
          <div className="card p-5 lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-charcoal">Recent Mangalore Infrastructure Issues</h3>
              <Link to="/citizen/nearby" className="text-xs font-medium text-forest-800 hover:underline">
                View Map &amp; Validate →
              </Link>
            </div>
            {loading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-lg bg-stone-100" />
                ))}
              </div>
            ) : recentIssues.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-500">No infrastructure issues recorded yet.</p>
            ) : (
              <div className="divide-y divide-stone-100">
                {recentIssues.map((issue) => (
                  <div key={issue.id} className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-forest-800">{issue.issue_code}</span>
                        {issue.is_demo_data && <DemoBadge />}
                        <PriorityBadge level={issue.priority_level} isEmergency={issue.is_emergency} />
                      </div>
                      <p className="mt-1 truncate text-sm font-medium text-charcoal">{issue.title}</p>
                      <p className="text-xs text-stone-500">
                        {issue.locality || 'Mangalore'} • {issue.report_count} supporting report(s)
                      </p>
                    </div>
                    <div className="shrink-0">
                      <StatusBadge status={issue.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Notifications & Followed Locations */}
          <div className="space-y-6">
            <div className="card p-5">
              <div className="mb-3 flex items-center gap-2">
                <Bell className="h-4 w-4 text-forest-800" />
                <h3 className="text-base font-semibold text-charcoal">Recent Notifications</h3>
              </div>
              {notifications.length === 0 ? (
                <p className="text-xs text-stone-500">No notifications yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {notifications.slice(0, 4).map((n) => (
                    <div
                      key={n.id}
                      onClick={() => !n.is_read && markRead(n.id)}
                      className={`cursor-pointer rounded-lg border p-3 text-xs ${
                        n.is_read ? 'border-stone-200 bg-white text-stone-600' : 'border-forest-200 bg-forest-50 text-charcoal'
                      }`}
                    >
                      <p className="font-semibold">{n.title}</p>
                      <p className="mt-0.5">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bookmark className="h-4 w-4 text-forest-800" />
                  <h3 className="text-base font-semibold text-charcoal">Followed Locations</h3>
                </div>
                <Link to="/citizen/locations" className="text-xs font-medium text-forest-800 hover:underline">
                  Manage
                </Link>
              </div>
              {locations.length === 0 ? (
                <p className="text-xs text-stone-500">You are not following any localities yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {locations.map((loc) => (
                    <li key={loc.id} className="flex items-center justify-between rounded bg-stone-50 px-3 py-2">
                      <span className="font-medium text-charcoal">{loc.label}</span>
                      <span className="text-stone-500">{loc.locality}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </CitizenShell>
  );
}
