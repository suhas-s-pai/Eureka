import {
  LayoutDashboard,
  PlusCircle,
  FileText,
  Award,
  Trophy,
  HelpCircle,
  MapPin,
  User,
  Wrench,
  ShieldCheck,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';

const CITIZEN_NAV = [
  { to: '/citizen', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/citizen/report', label: 'Report Issue', icon: PlusCircle },
  { to: '/citizen/my-reports', label: 'My Reports', icon: FileText },
  { to: '/citizen/community-verification', label: 'Community Verification', icon: ShieldCheck },
  { to: '/citizen/role-request', label: 'Role Request', icon: Wrench },
  { to: '/citizen/rewards', label: 'Rewards', icon: Award },
  { to: '/citizen/leaderboard', label: 'Leaderboard', icon: Trophy },
  { to: '/citizen/nearby', label: 'Nearby Map', icon: MapPin },
  { to: '/citizen/help', label: 'Help & FAQ', icon: HelpCircle },
  { to: '/citizen/profile', label: 'Profile', icon: User },
];

export default function CitizenShell({ title, subtitle, children }) {
  return (
    <PortalLayout title={title} subtitle={subtitle} navItems={CITIZEN_NAV}>
      {children}
    </PortalLayout>
  );
}
