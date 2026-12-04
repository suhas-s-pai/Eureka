import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import GovShell from './GovShell';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { DemoBadge } from '../../components/StatusBadge';

export default function GovMapPage() {
  const [issues, setIssues] = useState([]);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState('');
  const [priority, setPriority] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/reference/categories').then((res) => setCategories(res.data.data.categories || []));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ limit: '100' });
    if (categoryId) params.append('category_id', categoryId);
    if (priority) params.append('priority_level', priority);
    api.get(`/issues?${params.toString()}`).then((res) => setIssues(res.data.data.issues || []));
  }, [categoryId, priority]);

  return (
    <GovShell
      title="Mangalore Geographic Infrastructure Map"
      subtitle="Spatial distribution of infrastructure hazards, risk levels, and repair status"
    >
      <div className="space-y-4">
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <select className="input-field w-auto" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select className="input-field w-auto" value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="">All Priorities</option>
              <option value="emergency">Emergency</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="flex items-center gap-2 text-xs text-stone-600">
            <DemoBadge />
            <span>Showing {issues.length} mapped issues in Mangalore</span>
          </div>
        </div>

        <MapPicker
          mode="issues"
          issues={issues}
          onSelectIssue={() => navigate('/gov/issues')}
          heightClass="h-72 sm:h-96 lg:h-[540px]"
        />
      </div>
    </GovShell>
  );
}
