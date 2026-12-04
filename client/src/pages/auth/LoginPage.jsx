import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { TreePine, LogIn, AlertCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

export default function LoginPage() {
  const { signIn, isSupabaseConfigured, getDefaultRouteForRole } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm();

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      await signIn(values.email, values.password);
      // Fetch role from backend /auth/me via AuthContext or redirect to /citizen as fallback
      toast.success('Signed in successfully');
      navigate('/redirect');
    } catch (err) {
      toast.error(err.message || 'Failed to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-warm-white px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-forest-800 text-white">
              <TreePine className="h-6 w-6" />
            </div>
            <span className="text-2xl font-bold text-forest-950">Kudla360</span>
          </Link>
          <p className="mt-2 text-sm text-stone-600">
            Sign in to Citizen, Traffic Police, or Government Administration Portal
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Supabase environment variables are not configured in <code>client/.env</code>. Configure{' '}
              <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to enable live authentication.
            </span>
          </div>
        )}

        <div className="card p-6 sm:p-8">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="mb-1 block text-sm font-medium text-charcoal">Email Address</label>
              <input
                type="email"
                className="input-field"
                placeholder="you@example.com"
                {...register('email', { required: 'Email is required' })}
              />
              {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-sm font-medium text-charcoal">Password</label>
                <Link to="/forgot-password" className="text-xs font-medium text-forest-700 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <input
                type="password"
                className="input-field"
                placeholder="••••••••"
                {...register('password', { required: 'Password is required' })}
              />
              {errors.password && <p className="mt-1 text-xs text-red-600">{errors.password.message}</p>}
            </div>

            <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
              <LogIn className="h-4 w-4" />
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <div className="mt-6 border-t border-stone-200 pt-4 text-center text-sm text-stone-600">
            New citizen in Mangalore?{' '}
            <Link to="/register" className="font-semibold text-forest-800 hover:underline">
              Create a Citizen Account
            </Link>
          </div>
          <p className="mt-2 text-center text-xs text-stone-500">
            Government &amp; Traffic Police accounts are provisioned by a system administrator.
          </p>
        </div>
      </div>
    </div>
  );
}
