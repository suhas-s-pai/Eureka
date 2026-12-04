import { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from 'recharts';
import GovShell from './GovShell';
import api from '../../services/api';
import { DemoBadge } from '../../components/StatusBadge';

export default function AnalyticsPage() {
  const [data, setData] = useState(null);

  useEffect(() => {
    api.get('/analytics/overview').then((res) => setData(res.data.data));
  }, []);

  return (
    <GovShell
      title="Infrastructure & Maintenance Analytics"
      subtitle="Category, locality, department performance, and budget utilization insights"
    >
      <div className="space-y-6">
        {data?.summary?.has_demo_records && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <DemoBadge />
            <span>Charts include clearly labelled demonstration records stored in the database.</span>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card p-5">
            <h3 className="mb-4 text-base font-semibold text-charcoal">Locality-Wise Issues</h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.locality_distribution || []}>
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#2d965d" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card p-5">
            <h3 className="mb-4 text-base font-semibold text-charcoal">Department Performance</h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.department_performance || []}>
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="total" name="Total" fill="#14452b" />
                  <Bar dataKey="resolved" name="Resolved" fill="#4ea856" />
                  <Bar dataKey="urgent" name="Urgent" fill="#dc2626" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="card p-5">
          <h3 className="mb-4 text-base font-semibold text-charcoal">Budget Utilization (INR)</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.budget_utilization || []}>
                <XAxis dataKey="department" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="allocated" name="Allocated" fill="#b8e4cb" />
                <Bar dataKey="spent" name="Spent" fill="#1b5e3a" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </GovShell>
  );
}
