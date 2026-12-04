import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  ListChecks,
  ArrowRight,
  Star,
  Award,
  Gift,
  Bell,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../contexts/ToastContext';
import {
  captureCurrentGpsPosition,
  getCitizenLocationStatus,
  saveCitizenLocation,
} from '../../services/locationService';

function getBadgeForPoints(points) {
  if (points >= 500) return 'Kudla Champion';
  if (points >= 250) return 'Gold Contributor';
  if (points >= 100) return 'Silver Reporter';
  if (points >= 40) return 'Bronze Citizen';
  return 'New Contributor';
}

export default function CitizenDashboard() {
  const { profile, teamApplication, engineerApplication, approvedTeam } = useAuth();
  const toast = useToast();
  const [reports, setReports] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [locStatus, setLocStatus] = useState(null);
  const [updatingLoc, setUpdatingLoc] = useState(false);
  const [confirmClearNotifs, setConfirmClearNotifs] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/reports/my').catch(() => ({ data: { data: { reports: [] } } })),
      api.get('/notifications').catch(() => ({ data: { data: { notifications: [] } } })),
      getCitizenLocationStatus().catch(() => null),
    ])
      .then(([rptRes, notifRes, locRes]) => {
        setReports(rptRes.data.data.reports || []);
        setNotifications(notifRes.data.data.notifications || []);
        setLocStatus(locRes);
      })
      .finally(() => setLoading(false));
  }, []);

  const handleUpdateLocation = async () => {
    setUpdatingLoc(true);
    try {
      const coords = await captureCurrentGpsPosition();
      if (coords.accuracy_meters > 200) {
        toast.info(`GPS accuracy is ±${coords.accuracy_meters}m. You can retry outdoors for better precision.`);
      }
      const saved = await saveCitizenLocation(coords);
      setLocStatus(saved);
      toast.success('Your GPS location has been updated.');
    } catch (err) {
      toast.error(err.message || 'Could not update your location.');
    } finally {
      setUpdatingLoc(false);
    }
  };

  const firstName = profile?.full_name?.split(' ')[0] || 'Citizen';
  const points = profile?.contribution_points || 0;
  const badge = getBadgeForPoints(points);

  return (
    <CitizenShell
      title="Citizen Dashboard"
      subtitle={`Mangalore Civic Portal • ${profile?.locality || 'Mangalore'}`}
    >
      <div className="space-y-6">
        {/* Repair Team Application / Suspension Banner */}
        {(teamApplication || approvedTeam?.is_suspended) && (
          <div
            className={`card flex flex-wrap items-center justify-between gap-3 p-4 text-xs ${
              teamApplication?.status === 'REJECTED' || teamApplication?.status === 'SUSPENDED' || approvedTeam?.is_suspended
                ? 'border-red-500/70 bg-red-950/50 text-red-100'
                : 'border-amber-500/70 bg-amber-950/40 text-amber-100'
            }`}
          >
            <div>
              <p className="font-bold">
                {approvedTeam?.is_suspended || teamApplication?.status === 'SUSPENDED'
                  ? `Repair Team Suspended: ${approvedTeam?.name || teamApplication?.team_name}`
                  : `Repair Team Application (${teamApplication?.application_code}): ${teamApplication?.status}`}
              </p>
              {(teamApplication?.rejection_reason || teamApplication?.government_feedback || approvedTeam?.suspension_reason) && (
                <p className="mt-0.5 opacity-90">
                  Feedback: {approvedTeam?.suspension_reason || teamApplication?.rejection_reason || teamApplication?.government_feedback}
                </p>
              )}
            </div>
            <Link to="/citizen/role-request" className="btn-secondary py-1.5 text-xs">
              View Application
            </Link>
          </div>
        )}

        {/* GPS Location Management Card */}
        <div className="card flex flex-wrap items-center justify-between gap-4 border-emerald-800/70 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                locStatus?.is_fresh
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-white">
                  {locStatus?.is_fresh
                    ? 'Location Enabled'
                    : locStatus?.is_available
                    ? 'Location Update Needed'
                    : 'Enable Location Access'}
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    locStatus?.is_fresh
                      ? 'bg-emerald-900/80 text-emerald-300'
                      : 'bg-amber-900/70 text-amber-200'
                  }`}
                >
                  {locStatus?.is_fresh ? 'Active (24h)' : locStatus?.is_available ? 'Expired' : 'Unavailable'}
                </span>
              </div>
              <p className="mt-1 text-xs text-emerald-200/80">
                {locStatus?.is_fresh
                  ? `Last updated: ${new Date(locStatus.location.captured_at).toLocaleString()} • Accuracy ±${Math.round(locStatus.location.accuracy_meters || 0)}m`
                  : locStatus?.is_available
                  ? 'Your location needs updating to receive nearby issue verification requests.'
                  : 'Allow KudlaNirmaan to use your location to identify infrastructure issues near you and send relevant community verification requests.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link to="/citizen/community-verification" className="btn-secondary py-2 text-xs">
              <ShieldCheck className="h-3.5 w-3.5" /> Community Verification
            </Link>
            <button
              type="button"
              disabled={updatingLoc}
              onClick={handleUpdateLocation}
              className="btn-primary py-2 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updatingLoc ? 'animate-spin' : ''}`} />
              {locStatus?.is_available ? 'Update My Location' : 'Enable Location'}
            </button>
          </div>
        </div>

        {engineerApplication && (
          <div
            className={`card flex flex-wrap items-center justify-between gap-3 p-4 text-xs ${
              engineerApplication.status === 'REJECTED' || engineerApplication.status === 'SUSPENDED'
                ? 'border-red-500/70 bg-red-950/50 text-red-100'
                : 'border-sky-500/70 bg-sky-950/40 text-sky-100'
            }`}
          >
            <div>
              <p className="font-bold">
                Field Engineer Application ({engineerApplication.application_code}): {engineerApplication.status}
              </p>
              {(engineerApplication.rejection_reason || engineerApplication.government_feedback) && (
                <p className="mt-0.5 opacity-90">
                  Feedback: {engineerApplication.rejection_reason || engineerApplication.government_feedback}
                </p>
              )}
            </div>
            <Link to="/citizen/role-request" className="btn-secondary py-1.5 text-xs">
              View Application
            </Link>
          </div>
        )}

        {/* GPS Location Management Card */}
        <div className="card flex flex-wrap items-center justify-between gap-4 border-emerald-800/70 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                locStatus?.is_fresh
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-white">
                  {locStatus?.is_fresh
                    ? 'Location Enabled'
                    : locStatus?.is_available
                    ? 'Location Update Needed'
                    : 'Enable Location Access'}
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    locStatus?.is_fresh
                      ? 'bg-emerald-900/80 text-emerald-300'
                      : 'bg-amber-900/70 text-amber-200'
                  }`}
                >
                  {locStatus?.is_fresh ? 'Active (24h)' : locStatus?.is_available ? 'Expired' : 'Unavailable'}
                </span>
              </div>
              <p className="mt-1 text-xs text-emerald-200/80">
                {locStatus?.is_fresh
                  ? `Last updated: ${new Date(locStatus.location.captured_at).toLocaleString()} • Accuracy ±${Math.round(locStatus.location.accuracy_meters || 0)}m`
                  : locStatus?.is_available
                  ? 'Your location needs updating to receive nearby issue verification requests.'
                  : 'Allow KudlaNirmaan to use your location to identify infrastructure issues near you and send relevant community verification requests.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link to="/citizen/community-verification" className="btn-secondary py-2 text-xs">
              <ShieldCheck className="h-3.5 w-3.5" /> Community Verification
            </Link>
            <button
              type="button"
              disabled={updatingLoc}
              onClick={handleUpdateLocation}
              className="btn-primary py-2 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updatingLoc ? 'animate-spin' : ''}`} />
              {locStatus?.is_available ? 'Update My Location' : 'Enable Location'}
            </button>
          </div>
        </div>

        {/* Coastal Welcome Banner + 2 Action Cards matching Reference Image 1 */}
        <div className="relative overflow-hidden rounded-2xl border border-emerald-800/70 p-6 shadow-xl">
          <div
            className="absolute inset-0 bg-cover bg-center opacity-35"
            style={{ backgroundImage: "url('/hero-mangalore.jpg')" }}
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#071f13]/95 via-[#0a2c1b]/90 to-[#081f14]/85" />

          <div className="relative space-y-5">
            <div>
              <h2 className="text-2xl font-bold text-white sm:text-3xl">
                Hello, {firstName}!
              </h2>
              <p className="mt-1 text-sm text-emerald-100/85">
                Track your reports, see updates and earn rewards.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Link
                to="/citizen/report"
                className="flex items-center justify-between gap-4 rounded-xl bg-white p-4 text-charcoal shadow-md transition-transform hover:-translate-y-0.5"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                    <Camera className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-base font-bold text-forest-950">Report a New Issue</p>
                    <p className="text-xs text-stone-600">Upload photo, location and details</p>
                  </div>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 text-emerald-700" />
              </Link>

              <Link
                to="/citizen/my-reports"
                className="flex items-center justify-between gap-4 rounded-xl bg-white p-4 text-charcoal shadow-md transition-transform hover:-translate-y-0.5"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                    <ListChecks className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-base font-bold text-forest-950">Track My Reports</p>
                    <p className="text-xs text-stone-600">Check the current status of your submitted issues</p>
                  </div>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 text-violet-700" />
              </Link>
            </div>
          </div>
        </div>

        {/* Bottom 2-Column Grid: My Reports + My Rewards */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="card p-5 lg:col-span-7">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">My Reports</h3>
              <Link to="/citizen/my-reports" className="text-xs font-semibold text-emerald-400 hover:underline">
                View All →
              </Link>
            </div>

            {loading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-16 animate-pulse rounded-lg bg-emerald-950/60" />
                ))}
              </div>
            ) : reports.length === 0 ? (
              <div className="rounded-xl border border-emerald-800/50 bg-[#071c12] p-6 text-center text-sm text-emerald-200/75">
                You have not submitted any reports yet. Click <strong>Report a New Issue</strong> to get started.
              </div>
            ) : (
              <div className="space-y-3">
                {reports.slice(0, 4).map((r) => {
                  const thumb = r.media?.[0]?.public_url;
                  const status = r.master_issue?.status || r.status;
                  return (
                    <Link
                      key={r.id}
                      to="/citizen/my-reports"
                      className="flex items-center justify-between gap-3 rounded-xl border border-emerald-800/60 bg-[#071c12] p-3 transition-colors hover:border-emerald-500/70"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {thumb ? (
                          <img src={thumb} alt={r.report_code} className="h-12 w-16 shrink-0 rounded-lg object-cover" />
                        ) : (
                          <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded-lg bg-emerald-900/50 text-[10px] text-emerald-300">
                            {r.report_code}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-white">
                            {r.title || r.category?.name}
                          </p>
                          <p className="text-xs text-emerald-200/70">
                            Reported on {new Date(r.created_at).toLocaleDateString()} • {r.locality || 'Mangalore'}
                          </p>
                        </div>
                      </div>
                      <StatusBadge status={status} />
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-6 lg:col-span-5">
            <div className="card p-5">
              <h3 className="mb-4 text-base font-bold text-white">My Rewards</h3>
              <div className="space-y-3">
                <div className="flex items-center gap-3.5 rounded-xl border border-emerald-800/60 bg-[#071c12] p-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-400/15 text-amber-400">
                    <Star className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-mono text-2xl font-bold text-white">{points}</p>
                    <p className="text-xs text-emerald-200/75">Reward Points</p>
                  </div>
                </div>

                <div className="flex items-center gap-3.5 rounded-xl border border-emerald-800/60 bg-[#071c12] p-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-400">
                    <Award className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-base font-bold text-white">{badge}</p>
                    <p className="text-xs text-emerald-200/75">Current Badge</p>
                  </div>
                </div>

                <div className="flex items-center gap-3.5 rounded-xl border border-emerald-800/60 bg-[#071c12] p-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-400/15 text-rose-400">
                    <Gift className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-mono text-lg font-bold text-white">0</p>
                    <p className="text-xs text-emerald-200/75">Rewards Redeemed</p>
                  </div>
                </div>
              </div>

              <Link to="/citizen/rewards" className="btn-primary mt-4 w-full">
                View Rewards →
              </Link>
            </div>

            {/* Resolution & Activity Notifications */}
            <div className="card p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                  <Bell className="h-4 w-4 text-emerald-400" />
                  Recent Updates &amp; Resolutions
                </h3>
                {notifications.length > 0 && !confirmClearNotifs && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearNotifs(true)}
                    className="text-[11px] font-semibold text-rose-300 hover:text-rose-200"
                  >
                    Clear All
                  </button>
                )}
              </div>
              {confirmClearNotifs && (
                <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-rose-900/60 bg-rose-950/50 px-3 py-2 text-xs">
                  <span className="text-rose-200">Clear all notifications?</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmClearNotifs(false)}
                      className="rounded px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-900/50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const prev = notifications;
                        setNotifications([]);
                        setConfirmClearNotifs(false);
                        try {
                          await api.delete('/notifications');
                          toast.info('All notifications cleared');
                        } catch {
                          setNotifications(prev);
                          toast.error('Failed to clear notifications');
                        }
                      }}
                      className="rounded bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                    >
                      Confirm
                    </button>
                  </div>
                </div>
              )}
              {notifications.length === 0 ? (
                <p className="text-xs text-emerald-200/70">No notifications yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {notifications.slice(0, 3).map((n) => (
                    <div key={n.id} className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <p className="flex items-center gap-1.5 font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          {n.title}
                        </p>
                        <button
                          type="button"
                          aria-label="Delete notification"
                          onClick={async () => {
                            const prev = notifications;
                            setNotifications((curr) => curr.filter((x) => x.id !== n.id));
                            try {
                              await api.delete(`/notifications/${n.id}`);
                              toast.info('Notification deleted');
                            } catch {
                              setNotifications(prev);
                              toast.error('Failed to delete notification');
                            }
                          }}
                          className="shrink-0 rounded p-1 text-emerald-300/60 hover:bg-rose-950/60 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-1 text-emerald-100/85">{n.message}</p>
                      {n.metadata?.completion_photo_url && (
                        <img
                          src={n.metadata.completion_photo_url}
                          alt="Approved completion"
                          className="mt-2 h-24 w-full rounded object-cover"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </CitizenShell>
  );
}
