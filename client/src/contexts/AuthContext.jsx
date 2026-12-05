import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabase';
import api from '../services/api';
import {
  attachPushBridgeListeners,
  unregisterFcmTokenOnLogout,
} from '../services/fcmBridgeService';
import {
  getPendingOnboardingLocations,
  batchCreateFrequentLocations,
  clearPendingOnboardingLocations,
} from '../services/frequentLocationsService';

const AuthContext = createContext(null);

export const WORKER_ROLES = [
  'contractor',
  'maintenance_supervisor',
  'field_inspector',
  'engineer',
];

export const GOV_ADMIN_ROLES = [
  'government_admin',
  'department_officer',
  'auditor',
];

export const OFFICIAL_ROLES = [...GOV_ADMIN_ROLES, ...WORKER_ROLES];

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [teamApplication, setTeamApplication] = useState(null);
  const [engineerApplication, setEngineerApplication] = useState(null);
  const [approvedTeam, setApprovedTeam] = useState(null);
  const [loading, setLoading] = useState(true);
  const inFlightProfileRef = useRef(null);

  const loadBackendProfile = useCallback(async () => {
    if (inFlightProfileRef.current) {
      return inFlightProfileRef.current;
    }

    const promise = (async () => {
      try {
        const { data } = await api.get('/auth/me');
        setProfile(data.data.profile);
        setPermissions(data.data.permissions || []);
        setTeamApplication(data.data.team_application || null);
        setEngineerApplication(data.data.engineer_application || null);
        setApprovedTeam(data.data.approved_team || null);
        if (data.data.profile?.id) {
          const pendingPlaces = getPendingOnboardingLocations();
          if (pendingPlaces.length > 0) {
            batchCreateFrequentLocations(pendingPlaces)
              .then(() => clearPendingOnboardingLocations())
              .catch(() => { /* Retry cleanly next login */ });
          }
        }
        return { data: data.data, error: null };
      } catch (err) {
        setProfile(null);
        setPermissions([]);
        setTeamApplication(null);
        setEngineerApplication(null);
        setApprovedTeam(null);
        return { data: null, error: err?.message || 'Failed to load user profile' };
      } finally {
        inFlightProfileRef.current = null;
      }
    })();

    inFlightProfileRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setUser(session?.user || null);
      if (session?.user) {
        await loadBackendProfile();
      }
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, session) => {
      setUser(session?.user || null);
      if (session?.user) {
        await loadBackendProfile();
      } else {
        setProfile(null);
        setPermissions([]);
        setTeamApplication(null);
        setEngineerApplication(null);
        setApprovedTeam(null);
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [loadBackendProfile]);

  useEffect(() => {
    if (!profile?.id) return undefined;
    return attachPushBridgeListeners({
      userId: profile.id,
    });
  }, [profile?.id]);

  const signIn = async (email, password) => {
    if (!supabase) throw new Error('Supabase is not configured in client/.env');
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const { data: me, error: profileErr } = await loadBackendProfile();
    if (profileErr || !me?.profile) {
      throw new Error(profileErr || 'Failed to load verified user profile from server.');
    }
    return { auth: data, me };
  };

  const signInWithGoogle = async () => {
    if (!supabase) throw new Error('Supabase is not configured in client/.env');
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) throw error;
    return data;
  };

  const signUp = async ({ email, password, full_name, phone, locality }) => {
    if (!supabase) throw new Error('Supabase is not configured in client/.env');
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name, phone, locality },
      },
    });
    if (error) throw error;
    return data;
  };

  const resetPassword = async (email) => {
    if (!supabase) throw new Error('Supabase is not configured in client/.env');
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login`,
    });
    if (error) throw error;
  };

  const signOut = async () => {
    await unregisterFcmTokenOnLogout();
    if (supabase) await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setPermissions([]);
    setTeamApplication(null);
    setEngineerApplication(null);
    setApprovedTeam(null);
  };

  const getDefaultRouteForRole = useCallback(
    (role, app = teamApplication, team = approvedTeam, prof = profile, engApp = engineerApplication) => {
      const cleanRole = typeof role === 'string' ? role.trim() : '';
      if (!cleanRole) return null;

      if (GOV_ADMIN_ROLES.includes(cleanRole)) return '/gov';

      if (prof?.account_status === 'suspended' || team?.is_suspended || app?.status === 'SUSPENDED') {
        return '/citizen';
      }

      if (['engineer', 'field_inspector'].includes(cleanRole) || engApp?.status === 'APPROVED') {
        return '/engineer';
      }

      if (['contractor', 'maintenance_supervisor'].includes(cleanRole) || app?.status === 'APPROVED') {
        return '/worker';
      }

      if (cleanRole === 'citizen') return '/citizen';

      // Invalid/unknown role: do NOT silently fall back to Citizen Dashboard
      return null;
    },
    [teamApplication, engineerApplication, approvedTeam, profile]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        permissions,
        teamApplication,
        engineerApplication,
        approvedTeam,
        loading,
        isSupabaseConfigured,
        signIn,
        signInWithGoogle,
        signUp,
        resetPassword,
        signOut,
        refreshProfile: loadBackendProfile,
        getDefaultRouteForRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
