import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, OFFICIAL_ROLES, useAuth } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import ProtectedRoute from './routes/ProtectedRoute';

import LandingPage from './pages/auth/LandingPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';

import CitizenDashboard from './pages/citizen/CitizenDashboard';
import ReportIssuePage from './pages/citizen/ReportIssuePage';
import MyReportsPage from './pages/citizen/MyReportsPage';
import NearbyIssuesPage from './pages/citizen/NearbyIssuesPage';
import {
  FollowedLocationsPage,
  RewardsPage,
  CitizenProfilePage,
} from './pages/citizen/CitizenEngagementPages';

import {
  TrafficPoliceHazardPage,
  TrafficPoliceNearbyPage,
} from './pages/traffic-police/TrafficPolicePortal';

import GovDashboard from './pages/government/GovDashboard';
import IntelligenceQueuePage from './pages/government/IntelligenceQueuePage';
import IssueManagementPage from './pages/government/IssueManagementPage';
import GovMapPage from './pages/government/GovMapPage';
import InspectionsPage from './pages/government/InspectionsPage';
import ResourcesAndSchedulePage from './pages/government/ResourcesAndSchedulePage';
import WorkOrdersPage from './pages/government/WorkOrdersPage';
import DepartmentsPage from './pages/government/DepartmentsPage';
import AnalyticsPage from './pages/government/AnalyticsPage';
import AdminUsersPage from './pages/government/AdminUsersPage';
import AuditLogsPage from './pages/government/AuditLogsPage';

const GOV_ROLES = OFFICIAL_ROLES.filter((r) => r !== 'traffic_police');

function RoleRedirect() {
  const { profile, loading, getDefaultRouteForRole } = useAuth();
  if (loading) return null;
  if (!profile) return <Navigate to="/login" replace />;
  return <Navigate to={getDefaultRouteForRole(profile.role)} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public & Auth */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/redirect" element={<RoleRedirect />} />

            {/* Citizen Portal */}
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
              path="/citizen/profile"
              element={
                <ProtectedRoute allowedRoles={['citizen']}>
                  <CitizenProfilePage />
                </ProtectedRoute>
              }
            />

            {/* Traffic Police Portal */}
            <Route
              path="/traffic-police"
              element={
                <ProtectedRoute allowedRoles={['traffic_police']}>
                  <TrafficPoliceHazardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/traffic-police/nearby"
              element={
                <ProtectedRoute allowedRoles={['traffic_police']}>
                  <TrafficPoliceNearbyPage />
                </ProtectedRoute>
              }
            />

            {/* Government Administration Portal */}
            <Route
              path="/gov"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <GovDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/intelligence"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <IntelligenceQueuePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/issues"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <IssueManagementPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/map"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <GovMapPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/inspections"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <InspectionsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/resources"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <ResourcesAndSchedulePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/work-orders"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <WorkOrdersPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/departments"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
                  <DepartmentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gov/analytics"
              element={
                <ProtectedRoute allowedRoles={GOV_ROLES}>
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

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
