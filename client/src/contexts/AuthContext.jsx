import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabase';
import api from '../services/api';

const AuthContext = createContext(null);

export const OFFICIAL_ROLES = [
  'traffic_police',
  'government_admin',
  'department_officer',
  'field_inspector',
  'engineer',
  'maintenance_supervisor',
  'contractor',
  'auditor',
];

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadBackendProfile = useCallback(async () => {
    try {
      const { data } = await api.get('/auth/me');
      setProfile(data.data.profile);
      setPermissions(data.data.permissions || []);
    } catch {
      setProfile(null);
      setPermissions([]);
    }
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
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [loadBackendProfile]);

  const signIn = async (email, password) => {
    if (!supabase) throw new Error('Supabase is not configured in client/.env');
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    await loadBackendProfile();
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
    if (supabase) await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setPermissions([]);
  };

  const getDefaultRouteForRole = (role) => {
    if (role === 'traffic_police') return '/traffic-police';
    if (OFFICIAL_ROLES.includes(role)) return '/gov';
    return '/citizen';
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        permissions,
        loading,
        isSupabaseConfigured,
        signIn,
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
