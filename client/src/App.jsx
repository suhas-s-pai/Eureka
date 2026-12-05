import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, GOV_ADMIN_ROLES, WORKER_ROLES, useAuth } from './contexts/AuthContext';
import { RealtimeProvider } from './contexts/RealtimeContext';
import { ToastProvider } from './contexts/ToastContext';
import ProtectedRoute from './routes/ProtectedRoute';

import LandingPage from './pages/auth/LandingPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import AuthCallbackPage from './pages/auth/AuthCallbackPage';

import CitizenDashboard from './pages/citizen/CitizenDashboard';
import ReportIssuePage from './pages/citizen/ReportIssuePage';
import MyReportsPage from './pages/citizen/MyReportsPage';
import NearbyIssuesPage from './pages/citizen/NearbyIssuesPage';
import CitizenHelpPage from './pages/citizen/CitizenHelpPage';
import RoleRequestPage from './pages/citizen/RoleRequestPage';
import CommunityVerificationPage from './pages/citizen/CommunityVerificationPage';
import {
  FollowedLocationsPage,
  RewardsPage,
  CitizenProfilePage,
} from './pages/citizen/CitizenEngagementPages';

import GovDashboard from './pages/government/GovDashboard';
import IntelligenceQueuePage from './pages/government/IntelligenceQueuePage';
import IssueManagementPage from './pages/government/IssueManagementPage';
import GovMapPage from './pages/government/GovMapPage';
import InspectionsPage from './pages/government/InspectionsPage';
import ResourcesAndSchedulePage from './pages/government/ResourcesAndSchedulePage';
import WorkOrdersPage from './pages/government/WorkOrdersPage';
import FieldEngineersPage from './pages/government/FieldEngineersPage';
import RoleApprovalPage from './pages/government/RoleApprovalPage';
import DepartmentsPage from './pages/government/DepartmentsPage';
import AnalyticsPage from './pages/government/AnalyticsPage';
import AdminUsersPage from './pages/government/AdminUsersPage';
import AuditLogsPage from './pages/government/AuditLogsPage';

import WorkerPortal from './pages/worker/WorkerPortal';
import FieldEngineerPortal from './pages/engineer/FieldEngineerPortal';

function RoleRedirect() {
  const { profile, loading, getDefaultRouteForRole } = useAuth();
  if (loading) return null;
  if (!profile) return <Navigate to="/login" replace />;
  const target = getDefaultRouteForRole(profile.role);
  if (!target) return <Navigate to="/login" replace />;
  return <Navigate to={target} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <RealtimeProvider>
          <BrowserRouter>
            <Routes>
            {/* Interface 1: Public Portal & Auth */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="/redirect" element={<RoleRedirect />} />

            {/* Interface 3: Citizen Portal */}
            <Route
              path="/citizen"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <CitizenDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/report"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <ReportIssuePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/my-reports"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <MyReportsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/community-verification"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <CommunityVerificationPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/role-request"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <RoleRequestPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/register-team"
              element={<Navigate to="/citizen/role-request" replace />}
            />
            <Route
              path="/citizen/nearby"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <NearbyIssuesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/locations"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <FollowedLocationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/rewards"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <RewardsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/leaderboard"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <RewardsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/help"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <CitizenHelpPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/citizen/profile"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <CitizenProfilePage />
                </ProtectedRoute>
              }
            />

            {/* Interface 2: Government Administrator Portal */}
            <Route
              path="/gov"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <GovDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/intelligence"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <IntelligenceQueuePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/issues"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <IssueManagementPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/engineers"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <FieldEngineersPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/role-approval"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <RoleApprovalPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/team-approvals"
              element={<Navigate to="/gov/role-approval" replace />}
            />
            <Route
              path="/gov/map"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <GovMapPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/inspections"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <InspectionsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/resources"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <ResourcesAndSchedulePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/work-orders"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <WorkOrdersPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/departments"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <DepartmentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/analytics"
              element={
                <ProtectedRoute allowedRoles={GOV_ADMIN_ROLES}>
                  <AnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/users"
              element={
                <ProtectedRoute allowedRoles={['government_admin']}>
                  <AdminUsersPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/audit"
              element={
                <ProtectedRoute allowedRoles={['government_admin', 'auditor']}>
                  <AuditLogsPage />
                </ProtectedRoute>
              }
            />

            {/* Interface 4: Worker / Maintenance Team & Field Engineer Portals */}
            <Route
              path="/worker"
              element={
                <ProtectedRoute allowedRoles={WORKER_ROLES}>
                  <WorkerPortal defaultSection="dashboard" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/engineer"
              element={
                <ProtectedRoute allowedRoles={['engineer', 'field_inspector']}>
                  <FieldEngineerPortal />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </BrowserRouter>
        </RealtimeProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
