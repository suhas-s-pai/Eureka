import { useEffect, useState } from 'react';
import { Award, Trophy, Save } from 'lucide-react';
import CitizenShell from './CitizenShell';
import FrequentLocationsSection from '../../components/citizen/FrequentLocationsSection';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

export function FollowedLocationsPage() {
  const { profile } = useAuth();
  return (
    <CitizenShell
      title="Frequent Locations"
      subtitle="Opt-in proximity alerts (max 1,000m) for places you regularly visit — zero background tracking"
    >
      <FrequentLocationsSection userId={profile?.id} showOnboardingPrompt={false} />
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
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [locality, setLocality] = useState(profile?.locality || 'Mangalore');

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

  return (
    <CitizenShell title="Citizen Profile & Preferences" subtitle="Manage your account details">
      <div className="mx-auto max-w-2xl">
        <form onSubmit={saveProfile} className="card space-y-4 p-6">
          <div>
            <label className="mb-1 block text-xs font-medium text-emerald-100">Email</label>
            <input type="email" readOnly value={profile?.email || ''} className="input-field opacity-75" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-emerald-100">Full Name</label>
            <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} className="input-field" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Phone</label>
              <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-emerald-100">Primary Locality</label>
              <input type="text" value={locality} onChange={(e) => setLocality(e.target.value)} className="input-field" />
            </div>
          </div>
          <button type="submit" className="btn-primary">
            <Save className="h-4 w-4" />
            Save Profile
          </button>
        </form>
      </div>
    </CitizenShell>
  );
}
