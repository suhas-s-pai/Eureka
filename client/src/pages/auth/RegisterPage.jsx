import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { TreePine, UserPlus, ArrowLeft, CheckCircle2 } from 'lucide-react';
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
  const { signUp } = useAuth();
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
      await signUp(values);
      toast.success('Registration successful! Please check your email to verify your account.');
      navigate('/login');
    } catch (err) {
      toast.error(err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-warm-white lg:grid-cols-12">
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
            Join Mangalore&apos;s Civic Infrastructure Network
          </h2>
          <ul className="mt-6 space-y-3 text-sm text-forest-200">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-leaf-400" />
              Report potholes, drainage, streetlights &amp; road hazards
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-leaf-400" />
              Track repair work orders &amp; verification in real time
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-leaf-400" />
              Follow your locality &amp; earn responsible civic points
            </li>
          </ul>
        </div>
        <p className="text-xs text-forest-300">
          Citizen self-registration creates a Citizen account only. Government roles are provisioned separately by administrators.
        </p>
      </div>

      <div className="flex flex-col justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div>
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-forest-800 hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Kudla360 Home
            </Link>
            <h1 className="mt-4 text-2xl font-bold text-forest-950">Create Citizen Account</h1>
            <p className="mt-1 text-sm text-stone-600">Register to report and track infrastructure in Kudla</p>
          </div>

          <div className="card p-6 sm:p-8">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-charcoal">Full Name</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="e.g., Rohan Shetty"
                  {...register('full_name', { required: 'Full name is required' })}
                />
                {errors.full_name && <p className="mt-1 text-xs text-red-600">{errors.full_name.message}</p>}
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-charcoal">Email Address</label>
                <input
                  type="email"
                  className="input-field"
                  placeholder="rohan@example.com"
                  {...register('email', { required: 'Email is required' })}
                />
                {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium text-charcoal">Phone (Optional)</label>
                  <input
                    type="tel"
                    className="input-field"
                    placeholder="+91 98450..."
                    {...register('phone')}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-charcoal">Locality</label>
                  <select className="input-field" {...register('locality')}>
                    {MANGALORE_LOCALITIES.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-charcoal">Password</label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Minimum 8 characters"
                  {...register('password', {
                    required: 'Password is required',
                    minLength: { value: 8, message: 'Password must be at least 8 characters' },
                  })}
                />
                {errors.password && <p className="mt-1 text-xs text-red-600">{errors.password.message}</p>}
              </div>

              <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
                <UserPlus className="h-4 w-4" />
                {submitting ? 'Creating Account...' : 'Register as Citizen'}
              </button>
            </form>

            <div className="mt-6 border-t border-stone-200 pt-4 text-center text-sm text-stone-600">
              Already registered?{' '}
              <Link to="/login" className="font-semibold text-forest-800 hover:underline">
                Sign In
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
