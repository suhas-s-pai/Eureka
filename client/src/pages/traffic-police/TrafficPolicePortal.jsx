import { ShieldAlert, MapPin, FileText } from 'lucide-react';
import PortalLayout from '../../layouts/PortalLayout';
import ReportIssuePage from '../citizen/ReportIssuePage';
import NearbyIssuesPage from '../citizen/NearbyIssuesPage';

const TRAFFIC_NAV = [
  { to: '/traffic-police', label: 'Report Traffic Hazard', icon: ShieldAlert },
  { to: '/traffic-police/nearby', label: 'Corroborate Issues', icon: MapPin },
];

export function TrafficPoliceShell({ title, subtitle, children }) {
  return (
    <PortalLayout title={title} subtitle={subtitle} navItems={TRAFFIC_NAV}>
      {children}
    </PortalLayout>
  );
}

export function TrafficPoliceHazardPage() {
  return <ReportIssuePage isTrafficPolice WrapperComponent={TrafficPoliceShell} />;
}

export function TrafficPoliceNearbyPage() {
  return <NearbyIssuesPage WrapperComponent={TrafficPoliceShell} />;
}
