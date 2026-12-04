import { Navigate, useLocation } from 'react-router-dom';
import { useAuth, WORKER_ROLES } from '../contexts/AuthContext';

export default function ProtectedRoute({ children, allowedRoles = null }) {
  const { user, profile, teamApplication, engineerApplication, approvedTeam, loading, getDefaultRouteForRole } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#06180f] text-white">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-900 border-t-emerald-400" />
          <p className="text-sm text-emerald-200">Verifying KudlaNirmaan session...</p>
        </div>
      </div>
    );
  }

  if (!user || !profile) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Block suspended worker/team from accessing /worker or /engineer
  const isSuspended =
    profile.account_status === 'suspended' ||
    approvedTeam?.is_suspended ||
    teamApplication?.status === 'SUSPENDED';

  if ((location.pathname.startsWith('/worker') || location.pathname.startsWith('/engineer')) && isSuspended) {
    return <Navigate to="/citizen" replace />;
  }

  let effectiveAllowed = allowedRoles;
  if (allowedRoles?.includes('contractor') && teamApplication?.status === 'APPROVED' && !isSuspended) {
    effectiveAllowed = [...allowedRoles, 'citizen'];
  }
  if (allowedRoles?.includes('engineer') && engineerApplication?.status === 'APPROVED' && !isSuspended) {
    effectiveAllowed = [...(effectiveAllowed || []), 'citizen'];
  }

  if (effectiveAllowed && !effectiveAllowed.includes(profile.role)) {
    return <Navigate to={getDefaultRouteForRole(profile.role) || '/login'} replace />;
  }

  // Prevent pending/rejected citizen from accessing /worker or /engineer directly
  if (
    location.pathname.startsWith('/worker') &&
    !WORKER_ROLES.includes(profile.role) &&
    teamApplication?.status !== 'APPROVED'
  ) {
    return <Navigate to="/citizen" replace />;
  }

  if (
    location.pathname.startsWith('/engineer') &&
    !['engineer', 'field_inspector'].includes(profile.role) &&
    engineerApplication?.status !== 'APPROVED'
  ) {
    return <Navigate to="/citizen" replace />;
  }

  return children;
}
