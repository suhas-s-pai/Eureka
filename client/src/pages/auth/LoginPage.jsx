import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Building2, LogIn, AlertCircle, ShieldCheck, ArrowLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

export default function LoginPage() {
  const { signIn, signInWithGoogle, getDefaultRouteForRole, isSupabaseConfigured } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const portalHint = searchParams.get('portal');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm();

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      const { me } = await signIn(values.email, values.password);
      const target = getDefaultRouteForRole(
        me.profile.role,
        me.team_application,
        me.approved_team,
        me.profile,
        me.engineer_application
      );

      if (!target) {
        toast.error(`Access denied: invalid or missing account role ('${me.profile.role || 'none'}').`);
        return;
      }

      if (portalHint === 'government' && me.profile.role === 'citizen') {
        toast.info('Signed in as Citizen. Government access requires an administrator-provisioned role.');
      } else {
        toast.success('Signed in successfully');
      }
      navigate(target, { replace: true });
    } catch (err) {
      toast.error(err.message || 'Failed to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      toast.error(err.message || 'Google authentication failed');
      setGoogleLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-[#06180f] text-white lg:grid-cols-12">
      {/* Left Brand Panel */}
      <div className="hidden flex-col justify-between border-r border-emerald-900/70 bg-[#071c12] p-10 lg:col-span-5 lg:flex">
        <div>
          <Link to="/" className="inline-flex items-center gap-2.5 text-white">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-forest-950">
              <Building2 className="h-6 w-6" />
            </div>
            <div>
              <span className="block text-xl font-bold">
                Kudla<span className="text-emerald-400">Nirmaan</span>
              </span>
              <span className="block text-xs text-emerald-300/70">Mangalore Infrastructure Platform</span>
            </div>
          </Link>

          <h2 className="mt-12 text-3xl font-bold leading-snug">
            {portalHint === 'government'
              ? 'Government & Field Team Sign In'
              : 'Sign In to KudlaNirmaan'}
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-emerald-100/75">
            Access the Citizen Portal, Government Administrator Portal, or Maintenance Worker &amp; Field Engineer Portal. Your account role automatically routes you to your workspace.
          </p>
        </div>

        <div className="space-y-2 rounded-xl border border-emerald-800/70 bg-emerald-950/60 p-5 text-xs text-emerald-200/85">
          <div className="flex items-center gap-2 font-semibold text-emerald-400">
            <ShieldCheck className="h-4 w-4" />
            Server-Verified Role Access
          </div>
          <p>
            Citizens can self-register. Government Administrators, Department Officers, Field Engineers, and Maintenance Team Members are provisioned by administrators.
          </p>
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="flex flex-col justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div>
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to KudlaNirmaan Home
            </Link>
            <h1 className="mt-4 text-2xl font-bold text-white">Sign In</h1>
            <p className="mt-1 text-sm text-emerald-200/70">
              Enter your email and password to continue
            </p>
          </div>

          {!isSupabaseConfigured && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-400/50 bg-amber-950/60 p-3 text-xs text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Supabase environment variables are not configured in <code>client/.env</code>.
              </span>
            </div>
          )}

          <div className="card p-6 sm:p-8">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-emerald-100">Email Address</label>
                <input
                  type="email"
                  className="input-field"
                  placeholder="you@example.com"
                  {...register('email', { required: 'Email is required' })}
                />
                {errors.email && <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-sm font-medium text-emerald-100">Password</label>
                  <Link to="/forgot-password" className="text-xs font-medium text-emerald-400 hover:underline">
                    Forgot password?
                  </Link>
                </div>
                <input
                  type="password"
                  className="input-field"
                  placeholder="••••••••"
                  {...register('password', { required: 'Password is required' })}
                />
                {errors.password && <p className="mt-1 text-xs text-red-400">{errors.password.message}</p>}
              </div>

              <button type="submit" disabled={submitting || googleLoading} className="btn-primary w-full py-2.5">
                <LogIn className="h-4 w-4" />
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3 text-xs text-emerald-300/60">
              <div className="h-px flex-1 bg-emerald-800/70" />
              <span>OR</span>
              <div className="h-px flex-1 bg-emerald-800/70" />
            </div>

            <button
              type="button"
              disabled={googleLoading || submitting}
              onClick={handleGoogleLogin}
              className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-emerald-700/80 bg-white px-4 py-2.5 text-sm font-semibold text-charcoal shadow-sm transition-colors hover:bg-stone-100 disabled:opacity-50"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
              </svg>
              {googleLoading ? 'Redirecting to Google...' : 'Continue with Google'}
            </button>

            <div className="mt-6 border-t border-emerald-800/60 pt-4 text-center text-sm text-emerald-200/75">
              New citizen in Mangalore?{' '}
              <Link to="/register" className="font-semibold text-emerald-400 hover:underline">
                Create a Citizen Account
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
