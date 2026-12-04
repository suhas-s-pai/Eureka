import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { TreePine, Mail } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

export default function ForgotPasswordPage() {
  const { resetPassword } = useAuth();
  const toast = useToast();
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { register, handleSubmit } = useForm();

  const onSubmit = async ({ email }) => {
    setSubmitting(true);
    try {
      await resetPassword(email);
      setSent(true);
      toast.success('Password reset email sent.');
    } catch (err) {
      toast.error(err.message || 'Could not send reset email');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-warm-white px-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-forest-800 text-white">
              <TreePine className="h-6 w-6" />
            </div>
            <span className="text-2xl font-bold text-forest-950">Kudla360</span>
          </Link>
          <p className="mt-2 text-sm text-stone-600">Reset your Kudla360 password</p>
        </div>

        <div className="card p-6">
          {sent ? (
            <div className="space-y-4 text-center">
              <p className="text-sm text-stone-700">
                If an account exists for that email, a password reset link has been sent.
              </p>
              <Link to="/login" className="btn-primary w-full">
                Return to Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-charcoal">Email Address</label>
                <input
                  type="email"
                  required
                  className="input-field"
                  placeholder="you@example.com"
                  {...register('email', { required: true })}
                />
              </div>
              <button type="submit" disabled={submitting} className="btn-primary w-full">
                <Mail className="h-4 w-4" />
                {submitting ? 'Sending...' : 'Send Reset Link'}
              </button>
              <div className="text-center">
                <Link to="/login" className="text-xs font-medium text-forest-800 hover:underline">
                  Back to Sign In
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
