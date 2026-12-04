import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  Layers,
  ShieldCheck,
  Users,
  Wrench,
  RefreshCw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import GovShell from './GovShell';
import api from '../../services/api';
import { DemoBadge } from '../../components/StatusBadge';

const COLORS = ['#14452b', '#2d965d', '#4ea856', '#d97706', '#dc2626', '#0284c7'];

export default function GovDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/analytics/overview')
      .then((res) => setData(res.data.data))
      .finally(() => setLoading(false));
  }, []);

  const s = data?.summary || {};

  const kpis = [
    { label: 'Master Issues', value: s.total_master_issues ?? 0, icon: Layers, tone: 'text-forest-800 bg-forest-50' },
    { label: 'Citizen Reports', value: s.total_reports ?? 0, icon: Users, tone: 'text-sky-700 bg-sky-50' },
    { label: 'Urgent / Emergency', value: s.urgent_issues ?? 0, icon: AlertOctagon, tone: 'text-red-700 bg-red-50' },
    { label: 'Field Verified', value: s.verified_issues ?? 0, icon: ShieldCheck, tone: 'text-forest-800 bg-forest-100' },
    { label: 'Ongoing Repairs', value: s.ongoing_repairs ?? 0, icon: Wrench, tone: 'text-amber-700 bg-amber-50' },
    { label: 'Completed Repairs', value: s.completed_repairs ?? 0, icon: CheckCircle2, tone: 'text-leaf-600 bg-leaf-100' },
    { label: 'Reopened Issues', value: s.reopened_issues ?? 0, icon: RefreshCw, tone: 'text-rose-700 bg-rose-50' },
    { label: 'Available Teams', value: s.available_teams ?? 0, icon: Clock, tone: 'text-indigo-700 bg-indigo-50' },
  ];

  return (
    <GovShell
      title="Government Administration Dashboard"
      subtitle="Mangalore Public Infrastructure Intelligence & Maintenance Overview"
    >
      <div className="space-y-6">
        {s.has_demo_records && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <DemoBadge />
              <span>
                Some records in this view are clearly labelled <strong>[DEMO]</strong> synthetic Mangalore demonstration data, not live municipal statistics.
              </span>
            </div>
            <Link to="/gov/intelligence" className="font-semibold text-forest-900 underline">
              Open Intelligence Queue →
            </Link>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((k) => {
            const Icon = k.icon;
            return (
              <div key={k.label} className="card border-t-2 border-t-forest-800 p-4 transition-shadow hover:shadow-md">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">{k.label}</span>
                  <div className={`rounded-lg p-2 ${k.tone}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2 font-mono text-2xl font-bold text-charcoal">{loading ? '—' : k.value}</p>
              </div>
            );
          })}
        </div>

        {/* Quick Decision Shortcuts */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Link to="/gov/intelligence" className="card flex items-center justify-between p-4 transition-colors hover:border-forest-500">
            <div>
              <p className="text-sm font-semibold text-forest-950">Explainable Priority Queue</p>
              <p className="text-xs text-stone-500">Inspect risk vs confidence rankings</p>
            </div>
            <span className="rounded-lg bg-forest-50 px-2.5 py-1 text-xs font-semibold text-forest-800">Open →</span>
          </Link>
          <Link to="/gov/work-orders" className="card flex items-center justify-between p-4 transition-colors hover:border-forest-500">
            <div>
              <p className="text-sm font-semibold text-forest-950">Work Orders &amp; Verification</p>
              <p className="text-xs text-stone-500">{s.pending_work_orders ?? 0} pending • {s.ongoing_repairs ?? 0} active</p>
            </div>
            <span className="rounded-lg bg-forest-50 px-2.5 py-1 text-xs font-semibold text-forest-800">Manage →</span>
          </Link>
          <Link to="/gov/map" className="card flex items-center justify-between p-4 transition-colors hover:border-forest-500">
            <div>
              <p className="text-sm font-semibold text-forest-950">Mangalore Spatial Grid</p>
              <p className="text-xs text-stone-500">Interactive ward &amp; hazard map</p>
            </div>
            <span className="rounded-lg bg-forest-50 px-2.5 py-1 text-xs font-semibold text-forest-800">View Map →</span>
          </Link>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card p-5">
            <h3 className="mb-4 text-base font-semibold text-charcoal">Category Distribution</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.category_distribution || []}>
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#1b5e3a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card p-5">
            <h3 className="mb-4 text-base font-semibold text-charcoal">Priority Breakdown</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data?.priority_distribution || []}
                    dataKey="count"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={85}
                    label={({ name, count }) => `${name}: ${count}`}
                  >
                    {(data?.priority_distribution || []).map((_entry, idx) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
    </GovShell>
  );
}
