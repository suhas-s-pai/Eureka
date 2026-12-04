import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Building2 } from 'lucide-react';
import { supabase } from '../../services/supabase';
import { useAuth } from '../../contexts/AuthContext';

export default function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshProfile, getDefaultRouteForRole } = useAuth();
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    const err = searchParams.get('error_description') || searchParams.get('error');
    if (err) {
      setErrorMsg(
        err.toLowerCase().includes('access_denied')
          ? 'Google sign-in was cancelled. You can try again or sign in with email and password.'
          : decodeURIComponent(err)
      );
      return;
    }

    if (!supabase) {
      setErrorMsg('Supabase is not configured in client/.env.');
      return;
    }

    let cancelled = false;
    (async () => {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error) {
        if (!cancelled) setErrorMsg(error.message);
        return;
      }
      if (session?.user) {
        const me = await refreshProfile();
        if (!cancelled && me?.profile) {
          const target = getDefaultRouteForRole(
            me.profile.role,
            me.team_application,
            me.approved_team,
            me.profile
          );
          navigate(target, { replace: true });
        } else if (!cancelled) {
          setErrorMsg('Authenticated with Google, but failed to load user profile from server.');
        }
      } else {
        // Wait briefly for Supabase OAuth hash/code exchange
        setTimeout(async () => {
          const { data: retry } = await supabase.auth.getSession();
          if (retry?.session?.user && !cancelled) {
            const me = await refreshProfile();
            if (me?.profile) {
              navigate(
                getDefaultRouteForRole(
                  me.profile.role,
                  me.team_application,
                  me.approved_team,
                  me.profile
                ),
                { replace: true }
              );
              return;
            }
          }
          if (!cancelled) {
            setErrorMsg('Could not restore Google authentication session. Please try signing in again.');
          }
        }, 1200);
      }
    })();

    return () => {
      cancelled = true;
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
