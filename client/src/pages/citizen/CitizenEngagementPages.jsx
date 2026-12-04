import { useEffect, useState } from 'react';
import { BookmarkPlus, Trash2, Award, Trophy, Save, AlertTriangle } from 'lucide-react';
import CitizenShell from './CitizenShell';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import ConfirmDialog from '../../components/ConfirmDialog';

const MANGALORE_COORDS = {
  Hampankatta: { lat: 12.8698, lng: 74.843 },
  Kadri: { lat: 12.8856, lng: 74.856 },
  Bejai: { lat: 12.8872, lng: 74.8415 },
  Kankanady: { lat: 12.868, lng: 74.8615 },
  Surathkal: { lat: 12.9912, lng: 74.7938 },
  Derebail: { lat: 12.9052, lng: 74.8355 },
  Kavoor: { lat: 12.9218, lng: 74.8551 },
  Ullal: { lat: 12.8155, lng: 74.8572 },
};

export function FollowedLocationsPage() {
  const toast = useToast();
  const [locations, setLocations] = useState([]);
  const [label, setLabel] = useState('');
  const [locality, setLocality] = useState('Hampankatta');

  const load = () => {
    api.get('/followed-locations').then((res) => setLocations(res.data.data.locations || []));
  };
  useEffect(load, []);

  const addLocation = async (e) => {
    e.preventDefault();
    const coords = MANGALORE_COORDS[locality] || MANGALORE_COORDS.Hampankatta;
    try {
      await api.post('/followed-locations', {
        label: label || `${locality} Watch`,
        locality,
        latitude: coords.lat,
        longitude: coords.lng,
        radius_meters: 1500,
      });
      toast.success(`Now following ${locality}`);
      setLabel('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const removeLocation = async (id) => {
    await api.delete(`/followed-locations/${id}`);
    toast.info('Removed followed location');
    load();
  };

  return (
    <CitizenShell
      title="Followed Locations"
      subtitle="Opt-in alerts for localities you commute through (no background location tracking)"
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={addLocation} className="card space-y-4 p-5">
          <h3 className="text-base font-semibold text-charcoal">Follow a Mangalore Locality</h3>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Custom Label</label>
            <input
              type="text"
              className="input-field"
              placeholder="e.g., School Route, Office Area"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Locality</label>
            <select className="input-field" value={locality} onChange={(e) => setLocality(e.target.value)}>
              {Object.keys(MANGALORE_COORDS).map((loc) => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn-primary w-full">
            <BookmarkPlus className="h-4 w-4" />
            Follow Locality
          </button>
        </form>

        <div className="card p-5 lg:col-span-2">
          <h3 className="mb-4 text-base font-semibold text-charcoal">Your Followed Zones</h3>
          {locations.length === 0 ? (
            <p className="text-sm text-stone-500">No followed locations yet.</p>
          ) : (
            <div className="space-y-3">
              {locations.map((loc) => (
                <div key={loc.id} className="flex items-center justify-between rounded-lg border border-stone-200 p-3">
                  <div>
                    <p className="font-semibold text-charcoal">{loc.label}</p>
                    <p className="text-xs text-stone-500">
                      {loc.locality} • Radius: {loc.radius_meters}m
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeLocation(loc.id)}
                    className="rounded-lg p-2 text-stone-400 hover:bg-rose-50 hover:text-rose-700"
                    aria-label="Unfollow location"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </CitizenShell>
  );
}

export function RewardsPage() {
  const [rewardData, setRewardData] = useState({ points: 0, badges: [], transactions: [] });
  const [leaderboard, setLeaderboard] = useState([]);

  useEffect(() => {
    api.get('/rewards').then((res) => setRewardData(res.data.data));
    api.get('/reference/leaderboard').then((res) => setLeaderboard(res.data.data.leaderboard || []));
  }, []);

  return (
    <CitizenShell
      title="Responsible Contribution Rewards"
      subtitle="Points are awarded only for verified non-duplicate civic reporting"
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="card flex items-center justify-between bg-forest-900 p-6 text-white">
            <div>
              <p className="text-xs uppercase tracking-wider text-forest-300">Your Total Points</p>
              <p className="mt-1 text-4xl font-bold">{rewardData.points}</p>
            </div>
            <Award className="h-12 w-12 text-leaf-400" />
          </div>

          <div className="card p-5">
            <h3 className="mb-3 text-base font-semibold text-charcoal">Contribution History</h3>
            {rewardData.transactions.length === 0 ? (
              <p className="text-sm text-stone-500">No reward transactions yet.</p>
            ) : (
              <div className="divide-y divide-stone-100">
                {rewardData.transactions.map((tx) => (
                  <div key={tx.id} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="text-charcoal">{tx.reason}</span>
                    <span className="font-mono font-semibold text-forest-800">+{tx.points} pts</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card p-5">
          <div className="mb-4 flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-600" />
            <h3 className="text-base font-semibold text-charcoal">Kudla Civic Leaderboard</h3>
          </div>
          <div className="space-y-2.5">
            {leaderboard.map((u, idx) => (
              <div key={u.id} className="flex items-center justify-between rounded-lg bg-stone-50 px-3 py-2 text-sm">
                <div>
                  <span className="mr-2 font-mono text-xs font-bold text-forest-800">#{idx + 1}</span>
                  <span className="font-medium text-charcoal">{u.full_name}</span>
                  <span className="block pl-6 text-[11px] text-stone-500">{u.locality || 'Mangalore'}</span>
                </div>
                <span className="font-mono text-xs font-semibold text-forest-800">{u.contribution_points} pts</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </CitizenShell>
  );
}

export function CitizenProfilePage() {
  const { profile, refreshProfile, signOut } = useAuth();
  const toast = useToast();
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [locality, setLocality] = useState(profile?.locality || 'Mangalore');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const saveProfile = async (e) => {
    e.preventDefault();
    try {
      await api.patch('/auth/profile', { full_name: fullName, phone, locality });
      await refreshProfile();
      toast.success('Profile updated');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDeleteRequest = async () => {
    try {
      await api.post('/auth/request-deletion', { reason: 'Requested via Citizen Profile' });
      setConfirmOpen(false);
      toast.info('Account deletion request submitted.');
      await signOut();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <CitizenShell title="Citizen Profile & Preferences" subtitle="Manage your account details and privacy">
      <div className="mx-auto max-w-2xl space-y-6">
        <form onSubmit={saveProfile} className="card space-y-4 p-6">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Email</label>
            <input type="email" readOnly value={profile?.email || ''} className="input-field bg-stone-50" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">Full Name</label>
            <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} className="input-field" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Phone</label>
              <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-600">Primary Locality</label>
              <input type="text" value={locality} onChange={(e) => setLocality(e.target.value)} className="input-field" />
            </div>
          </div>
          <button type="submit" className="btn-primary">
            <Save className="h-4 w-4" />
            Save Profile
          </button>
        </form>

        <div className="card border-rose-200 p-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-rose-800">
            <AlertTriangle className="h-4 w-4" />
            Account Deletion
          </h3>
          <p className="mt-1 text-xs text-stone-600">
            Request deactivation and deletion review of your citizen account.
          </p>
          <button type="button" onClick={() => setConfirmOpen(true)} className="btn-danger mt-4 text-xs">
            Request Account Deletion
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Request Account Deletion?"
        message="Your account will be flagged for deletion review and you will be signed out."
        confirmLabel="Submit Request"
        variant="danger"
        onConfirm={handleDeleteRequest}
        onCancel={() => setConfirmOpen(false)}
      />
    </CitizenShell>
  );
}
