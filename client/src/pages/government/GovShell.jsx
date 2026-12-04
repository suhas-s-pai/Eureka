import {
  LayoutDashboard,
  BrainCircuit,
  ListChecks,
  Map,
  ClipboardCheck,
  CalendarClock,
  Wrench,
  Building2,
  BarChart3,
  Users,
  ScrollText,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';
import { useAuth } from '../../contexts/AuthContext';

export default function GovShell({ title, subtitle, children }) {
  const { profile } = useAuth();
  const role = profile?.role;

  const navItems = [
    { to: '/gov', label: 'Gov Dashboard', icon: LayoutDashboard },
    { to: '/gov/intelligence', label: 'Intelligence Queue', icon: BrainCircuit },
    { to: '/gov/issues', label: 'Issue Management', icon: ListChecks },
    { to: '/gov/map', label: 'Infrastructure Map', icon: Map },
    { to: '/gov/inspections', label: 'Inspections', icon: ClipboardCheck },
    { to: '/gov/resources', label: 'Resources & Schedule', icon: CalendarClock },
    { to: '/gov/work-orders', label: 'Work Orders', icon: Wrench },
    { to: '/gov/departments', label: 'Departments & Wards', icon: Building2 },
    { to: '/gov/analytics', label: 'Analytics', icon: BarChart3 },
  ];

  if (role === 'government_admin') {
    navItems.push({ to: '/gov/users', label: 'User Management', icon: Users });
  }
  if (role === 'government_admin' || role === 'auditor') {
    navItems.push({ to: '/gov/audit', label: 'Audit Logs', icon: ScrollText });
  }

  return (
    <PortalLayout title={title} subtitle={subtitle} navItems={navItems}>
      {children}
    </PortalLayout>
  );
}
