import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Building2, UserPlus, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

const MANGALORE_LOCALITIES = [
  'Hampankatta',
  'Kadri',
  'Bejai',
  'Kankanady',
  'Surathkal',
  'Derebail',
  'Kavoor',
  'Ullal',
  'Other (Mangalore)',
];

export default function RegisterPage() {
  const { signUp, signInWithGoogle } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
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
      await signUp(values);
      toast.success('Registration successful! Please check your email to verify your account.');
      navigate('/login');
    } catch (err) {
      toast.error(err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignup = async () => {
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      toast.error(err.message || 'Google sign-up failed');
      setGoogleLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-[#06180f] text-white lg:grid-cols-12">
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
            Join Mangalore&apos;s Civic Infrastructure Network
          </h2>
          <ul className="mt-6 space-y-3 text-sm text-emerald-100/80">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Report potholes, drainage, streetlights &amp; hazards with photos
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Track government verification, work orders &amp; completion proof
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Earn reward points when your reported issues are resolved
            </li>
          </ul>
        </div>
        <p className="text-xs text-emerald-300/60">
          Citizen self-registration creates a Citizen account only. Official roles are provisioned by administrators.
        </p>
      </div>

      <div className="flex flex-col justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div>
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to KudlaNirmaan Home
            </Link>
            <h1 className="mt-4 text-2xl font-bold text-white">Create Citizen Account</h1>
            <p className="mt-1 text-sm text-emerald-200/70">Register to report and track infrastructure in Mangalore</p>
          </div>

          <div className="card p-6 sm:p-8">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-emerald-100">Full Name</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Suhas Pai"
                  {...register('full_name', { required: 'Full name is required' })}
                />
                {errors.full_name && <p className="mt-1 text-xs text-red-400">{errors.full_name.message}</p>}
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-emerald-100">Email Address</label>
                <input
                  type="email"
                  className="input-field"
                  placeholder="suhas@example.com"
                  {...register('email', { required: 'Email is required' })}
                />
                {errors.email && <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium text-emerald-100">Phone (Optional)</label>
                  <input type="tel" className="input-field" placeholder="+91 98450..." {...register('phone')} />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-emerald-100">Locality</label>
                  <select className="input-field" {...register('locality')}>
                    {MANGALORE_LOCALITIES.map((loc) => (
                      <option key={loc} value={loc}>{loc}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-emerald-100">Password</label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Minimum 8 characters"
                  {...register('password', {
                    required: 'Password is required',
                    minLength: { value: 8, message: 'Password must be at least 8 characters' },
                  })}
                />
                {errors.password && <p className="mt-1 text-xs text-red-400">{errors.password.message}</p>}
              </div>

              <button type="submit" disabled={submitting || googleLoading} className="btn-primary w-full py-2.5">
                <UserPlus className="h-4 w-4" />
                {submitting ? 'Creating Account...' : 'Register as Citizen'}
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
              onClick={handleGoogleSignup}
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
              Already registered?{' '}
              <Link to="/login" className="font-semibold text-emerald-400 hover:underline">
                Sign In
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
