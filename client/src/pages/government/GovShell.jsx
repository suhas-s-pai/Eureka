import {
  LayoutDashboard,
  Inbox,
  GitPullRequest,
  UserCog,
  Wrench,
  Building2,
  BarChart3,
  Users,
  ScrollText,
  UserCheck,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';
import { useAuth } from '../../contexts/AuthContext';

export default function GovShell({ title, subtitle, incomingCount = 0, children }) {
  const { profile } = useAuth();
  const role = profile?.role;

  const navItems = [
    { to: '/gov', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/gov/issues', label: 'Incoming Reports', icon: Inbox },
    { to: '/gov/intelligence', label: 'Assign & Manage', icon: GitPullRequest },
    { to: '/gov/engineers', label: 'Field Engineers', icon: UserCog },
    { to: '/gov/team-approvals', label: 'Team Approvals', icon: UserCheck },
    { to: '/gov/work-orders', label: 'Repair Verification', icon: Wrench },
    { to: '/gov/departments', label: 'Departments', icon: Building2 },
    { to: '/gov/analytics', label: 'Analytics', icon: BarChart3 },
  ];

  if (role === 'government_admin') {
    navItems.push({ to: '/gov/users', label: 'Users & Access', icon: Users });
  }
  if (role === 'government_admin' || role === 'auditor') {
    navItems.push({ to: '/gov/audit', label: 'Settings & Audit', icon: ScrollText });
  }

  return (
    <PortalLayout
      title={title}
      subtitle={subtitle}
      navItems={navItems}
      badgeCounts={{ '/gov/issues': incomingCount }}
    >
      {children}
    </PortalLayout>
  );
}
