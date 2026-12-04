import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { TreePine, UserPlus } from 'lucide-react';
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
    <div className="flex min-h-screen items-center justify-center bg-warm-white px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-forest-800 text-white">
              <TreePine className="h-6 w-6" />
            </div>
            <span className="text-2xl font-bold text-forest-950">Kudla360</span>
          </Link>
          <p className="mt-2 text-sm text-stone-600">Create your Citizen Portal account</p>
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
  );
}
