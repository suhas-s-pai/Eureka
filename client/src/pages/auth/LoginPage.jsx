import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { TreePine, LogIn, AlertCircle, ShieldCheck, BrainCircuit, ArrowLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

export default function LoginPage() {
  const { signIn, isSupabaseConfigured } = useAuth();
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
      toast.success('Signed in successfully');
      navigate('/redirect');
    } catch (err) {
      toast.error(err.message || 'Failed to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-warm-white lg:grid-cols-12">
      {/* Left Brand Panel (Desktop) */}
      <div className="hidden flex-col justify-between bg-forest-950 p-10 text-white lg:col-span-5 lg:flex">
        <div>
          <Link to="/" className="inline-flex items-center gap-2.5 text-white">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-leaf-500 text-forest-950">
              <TreePine className="h-6 w-6" />
            </div>
            <div>
              <span className="block text-xl font-bold">Kudla360</span>
              <span className="block text-xs text-forest-300">Smart Infrastructure. Smarter Kudla.</span>
            </div>
          </Link>

          <h2 className="mt-12 text-3xl font-bold leading-snug">
            Unified Civic &amp; Government Infrastructure Portal
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-forest-200">
            Sign in with your Citizen or provisioned Government Official credentials. Your role automatically routes you to the appropriate workspace.
          </p>
        </div>

        <div className="space-y-4 rounded-xl border border-forest-800 bg-forest-900/70 p-5 text-xs text-forest-200">
          <div className="flex items-center gap-2 font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-leaf-400" />
            Role-Verified Access Control
          </div>
          <p>
            Citizens can self-register. Government Administrators, Department Officers, Field Inspectors, Engineers, Maintenance Supervisors, Contractors, and Auditors are provisioned by administrators.
          </p>
          <div className="flex items-center gap-2 pt-1 text-leaf-400">
            <BrainCircuit className="h-4 w-4" />
            <span>Powered by Explainable Risk &amp; Confidence Scoring</span>
          </div>
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="flex flex-col justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div>
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-forest-800 hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Kudla360 Home
            </Link>
            <h1 className="mt-4 text-2xl font-bold text-forest-950">Sign In to Kudla360</h1>
            <p className="mt-1 text-sm text-stone-600">
              Access the Citizen Portal or Government Administration Portal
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
          </div>
        </div>
      </div>
    </div>
  );
}
