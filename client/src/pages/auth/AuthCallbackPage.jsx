import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Building2 } from 'lucide-react';
import { supabase } from '../../services/supabase';
import { useAuth } from '../../contexts/AuthContext';

export default function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshProfile, getDefaultRouteForRole } = useAuth();
  const [errorMsg, setErrorMsg] = useState(null);
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;

    const err = searchParams.get('error_description') || searchParams.get('error');
    if (err) {
      handledRef.current = true;
      setErrorMsg(
        err.toLowerCase().includes('access_denied')
          ? 'Google sign-in was cancelled. You can try again or sign in with email and password.'
          : decodeURIComponent(err)
      );
      return;
    }

    if (!supabase) {
      handledRef.current = true;
      setErrorMsg('Supabase is not configured in client/.env.');
      return;
    }

    let isMounted = true;
    let subscription = null;
    let timeoutId = null;

    const completeLogin = async (verifiedSession) => {
      if (handledRef.current || !isMounted) return;
      if (!verifiedSession?.access_token || !verifiedSession?.user) return;
      handledRef.current = true;
      if (timeoutId) clearTimeout(timeoutId);
      if (subscription) subscription.unsubscribe();

      const { data: me, error: profileError } = await refreshProfile();
      if (!isMounted) return;

      if (me?.profile) {
        const target = getDefaultRouteForRole(
          me.profile.role,
          me.team_application,
          me.approved_team,
          me.profile,
          me.engineer_application
        );
        if (!target) {
          setErrorMsg(
            `Access denied: your account role ('${me.profile.role || 'none'}') is missing or invalid. Contact an administrator.`
          );
          return;
        }
        navigate(target, { replace: true });
      } else {
        setErrorMsg(
          profileError ||
            'Authenticated with Google, but failed to load your profile from the KudlaNirmaan server.'
        );
      }
    };

    (async () => {
      try {
        // 1. Check if Supabase detectSessionInUrl already completed the OAuth exchange
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) {
          if (isMounted) setErrorMsg(error.message);
          return;
        }

        if (session?.access_token && session?.user) {
          await completeLogin(session);
          return;
        }

        // 2. Otherwise wait for Supabase's in-flight OAuth exchange via onAuthStateChange
        const { data: authListener } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
          if (
            (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') &&
            nextSession?.access_token &&
            nextSession?.user
          ) {
            await completeLogin(nextSession);
          }
        });
        subscription = authListener.subscription;

        // 3. Safety timeout so users never get stuck on an infinite loading screen
        timeoutId = setTimeout(() => {
          if (!handledRef.current && isMounted) {
            handledRef.current = true;
            if (subscription) subscription.unsubscribe();
            setErrorMsg(
              'Google authentication timed out or the session could not be restored. Please try signing in again.'
            );
          }
        }, 10000);
      } catch (e) {
        if (isMounted) {
          setErrorMsg(e?.message || 'Unexpected error during Google sign-in.');
        }
      }
    })();

    return () => {
      isMounted = false;
      if (timeoutId) clearTimeout(timeoutId);
      if (subscription) subscription.unsubscribe();
    };
  }, [searchParams, navigate, refreshProfile, getDefaultRouteForRole]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#06180f] px-4 text-white">
      <div className="card w-full max-w-md space-y-5 p-6 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-500 text-forest-950">
          <Building2 className="h-6 w-6" />
        </div>

        {errorMsg ? (
          <>
            <div className="flex items-start gap-2.5 rounded-lg border border-red-400/50 bg-red-950/60 p-3 text-left text-xs text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
            <Link to="/login" className="btn-primary w-full">
              <ArrowLeft className="h-4 w-4" />
              Return to Sign In
            </Link>
          </>
        ) : (
          <div className="space-y-3 py-4">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-emerald-900 border-t-emerald-400" />
            <p className="text-sm font-medium text-emerald-100">
              Completing Google sign-in and verifying your KudlaNirmaan role...
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
