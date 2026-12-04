import {
  LayoutDashboard,
  PlusCircle,
  FileText,
  MapPin,
  Bookmark,
  Award,
  User,
} from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';

const CITIZEN_NAV = [
  { to: '/citizen', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/citizen/report', label: 'Report Issue', icon: PlusCircle },
  { to: '/citizen/my-reports', label: 'My Reports', icon: FileText },
  { to: '/citizen/nearby', label: 'Nearby Issues', icon: MapPin },
  { to: '/citizen/locations', label: 'Followed Locations', icon: Bookmark },
  { to: '/citizen/rewards', label: 'Rewards & Ranks', icon: Award },
  { to: '/citizen/profile', label: 'Profile', icon: User },
];

export default function CitizenShell({ title, subtitle, children }) {
  return (
    <PortalLayout title={title} subtitle={subtitle} navItems={CITIZEN_NAV}>
      {children}
    </PortalLayout>
  );
}
