import { Navigate, useLocation } from 'react-router-dom';
import { useAuth, WORKER_ROLES } from '../contexts/AuthContext';

export default function ProtectedRoute({ children, allowedRoles = null }) {
  const { user, profile, teamApplication, approvedTeam, loading, getDefaultRouteForRole } = useAuth();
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

  // Block suspended worker/team from accessing /worker
  const isSuspended =
    profile.account_status === 'suspended' ||
    approvedTeam?.is_suspended ||
    teamApplication?.status === 'SUSPENDED';

  if (location.pathname.startsWith('/worker') && isSuspended) {
    return <Navigate to="/citizen" replace />;
  }

  const effectiveAllowed =
    allowedRoles && allowedRoles.includes('contractor') && teamApplication?.status === 'APPROVED' && !isSuspended
      ? [...allowedRoles, 'citizen']
      : allowedRoles;

  if (effectiveAllowed && !effectiveAllowed.includes(profile.role)) {
    return <Navigate to={getDefaultRouteForRole(profile.role) || '/login'} replace />;
  }

  // Also prevent pending/rejected citizen from accessing /worker directly
  if (location.pathname.startsWith('/worker') && !WORKER_ROLES.includes(profile.role) && teamApplication?.status !== 'APPROVED') {
    return <Navigate to="/citizen" replace />;
  }

  return children;
}
