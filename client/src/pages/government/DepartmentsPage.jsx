import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  MapPin,
  Route,
  Landmark,
  Search,
  Plus,
  AlertTriangle,
  CheckCircle2,
  Upload,
} from 'lucide-react';
import GovShell from './GovShell';
import JurisdictionMap from '../../components/JurisdictionMap';
import MapPicker from '../../components/MapPicker';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { DemoBadge } from '../../components/StatusBadge';

const TABS = [
  { id: 'map', label: 'Jurisdiction map', icon: MapPin },
  { id: 'departments', label: 'Departments', icon: Building2 },
  { id: 'wards', label: 'MCC wards', icon: Landmark },
  { id: 'highways', label: 'Highway corridors', icon: Route },
  { id: 'routing', label: 'Auto-routing', icon: Search },
];

const DEPT_CATEGORIES = [
  ['roads_infrastructure', 'Roads and infrastructure'],
  ['drainage_stormwater', 'Drainage and stormwater'],
  ['solid_waste_sanitation', 'Solid waste and sanitation'],
  ['water_supply', 'Water supply'],
  ['streetlight_electrical', 'Streetlight and electrical'],
  ['public_health', 'Public health'],
  ['parks_public_spaces', 'Parks and public spaces'],
  ['traffic_transport', 'Traffic and transport'],
  ['other_infrastructure', 'Other infrastructure'],
];

const emptyDept = {
  name: '',
  code: '',
  description: '',
  parent_authority: 'Mangaluru City Corporation',
  department_category: 'roads_infrastructure',
  responsibilities: '',
  head_officer_name: '',
  contact_email: '',
  contact_phone: '',
  office_address: '',
  working_hours: 'Mon–Sat 10:00–17:30',
  escalation_authority: '',
};

const emptyWard = {
  name: '',
  code: '',
  ward_number: '',
  jurisdiction_type: 'ward',
  authority_name: 'Mangaluru City Corporation',
  locality_names: '',
  center_lat: '12.8698',
  center_lng: '74.8430',
  assigned_officer_name: '',
  assigned_officer_contact: '',
  official_verification_status: 'pending_official_records',
};

export default function DepartmentsPage() {
  const toast = useToast();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'government_admin';
  const [tab, setTab] = useState('map');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [layers, setLayers] = useState({ wards: true, other: true, highways: true, issues: true });
  const [selected, setSelected] = useState(null);
  const [flyTo, setFlyTo] = useState(null);
  const [showDeptForm, setShowDeptForm] = useState(false);
  const [showWardForm, setShowWardForm] = useState(false);
  const [deptForm, setDeptForm] = useState(emptyDept);
  const [wardForm, setWardForm] = useState(emptyWard);
  const [categories, setCategories] = useState([]);
  const [sim, setSim] = useState({ lat: 12.9052, lng: 74.8355, category_id: '' });
  const [suggestion, setSuggestion] = useState(null);
  const [override, setOverride] = useState({ issueId: '', department_id: '', reason: '' });

  const load = useCallback(() => {
    setLoading(true);
    api
      .get('/jurisdictions/overview')
      .then((res) => setData(res.data.data))
      .catch((err) => toast.error(err.message || 'Could not load jurisdiction module'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    load();
    api.get('/reference/categories').then((res) => setCategories(res.data.data.categories || [])).catch(() => {});
  }, [load]);

  const departments = data?.departments || [];
  const jurisdictions = data?.jurisdictions || [];
  const highways = data?.highways || [];
  const issues = data?.issues || [];

  const selectedJurisdiction = jurisdictions.find((j) => j.id === selected);
  const selectedHighway = highways.find((h) => h.id === selected);
  const selectedIssues = issues.filter((i) => {
    if (selectedJurisdiction) return i.jurisdiction_id === selected;
    if (selectedHighway) return i.highway_corridor_id === selected;
    return false;
  });

  const filteredWards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jurisdictions.filter((j) => {
      if (!q) return true;
      const blob = [
        j.name,
        j.code,
        j.ward_number,
        j.authority_name,
        ...(j.locality_names || []),
      ]
        .join(' ')
        .toLowerCase();
      return blob.includes(q);
    });
  }, [jurisdictions, search]);

  const filteredHighways = useMemo(() => {
    const q = search.trim().toLowerCase();
    return highways.filter((h) => {
      if (!q) return true;
      return [h.official_name, h.highway_number, h.corridor_code, h.maintaining_authority, h.start_location, h.end_location]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [highways, search]);

  const onSelectJurisdiction = (id) => {
    setSelected(id);
    const j = jurisdictions.find((x) => x.id === id);
    const h = highways.find((x) => x.id === id);
    if (j) setFlyTo([j.center_lat, j.center_lng]);
    if (h?.alignment_geojson?.coordinates?.[0]) {
      const [lng, lat] = h.alignment_geojson.coordinates[0];
      setFlyTo([lat, lng]);
    }
  };

  const saveDepartment = async (e) => {
    e.preventDefault();
    try {
      await api.post('/jurisdictions/departments', deptForm);
      toast.success('Department record created');
      setShowDeptForm(false);
      setDeptForm(emptyDept);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleDept = async (dept) => {
    try {
      await api.patch(`/jurisdictions/departments/${dept.id}`, { is_active: !dept.is_active });
      toast.info(dept.is_active ? 'Department deactivated' : 'Department reactivated');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const saveWard = async (e) => {
    e.preventDefault();
    try {
      await api.post('/jurisdictions', {
        ...wardForm,
        locality_names: String(wardForm.locality_names || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        center_lat: Number(wardForm.center_lat),
        center_lng: Number(wardForm.center_lng),
      });
      toast.success('Jurisdiction record created (pending official GIS if no boundary uploaded)');
      setShowWardForm(false);
      setWardForm(emptyWard);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const uploadBoundary = async (j, file) => {
    const text = await file.text();
    let geojson;
    try {
      geojson = JSON.parse(text);
    } catch {
      toast.error('File is not valid JSON. Convert Shapefile to GeoJSON first.');
      return;
    }
    try {
      await api.post(`/jurisdictions/${j.id}/boundary`, {
        geojson,
        data_source: file.name,
        change_note: 'Official / imported boundary upload',
      });
      toast.success('Boundary uploaded and queued for review');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const approveJurisdiction = async (j) => {
    try {
      await api.post(`/jurisdictions/${j.id}/approve`);
      toast.success('Jurisdiction change approved');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleJurisdiction = async (j) => {
    try {
      await api.patch(`/jurisdictions/${j.id}`, { is_active: !j.is_active });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const flagHighwayOwnership = async (h, certainty) => {
    try {
      await api.patch(`/jurisdictions/highways/${h.id}`, { ownership_certainty: certainty });
      toast.success('Highway ownership record updated');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const runRoute = async () => {
    try {
      const { data: res } = await api.post('/jurisdictions/route', {
        latitude: sim.lat,
        longitude: sim.lng,
        category_id: sim.category_id || null,
      });
      setSuggestion(res.data.suggestion);
      setFlyTo([sim.lat, sim.lng]);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitOverride = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/jurisdictions/issues/${override.issueId}/override`, {
        department_id: override.department_id,
        reason: override.reason,
      });
      toast.success('Routing corrected and audit-logged');
      setOverride({ issueId: '', department_id: '', reason: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const reviewIssues = issues.filter((i) => i.routing_requires_review);

  return (
    <GovShell
      title="Departments & Mangalore Jurisdictions"
      subtitle="MCC wards, other authorities, highway corridors, and automatic complaint routing"
    >
      <div className="space-y-4">
        {data?.disclaimer && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <DemoBadge /> {data.disclaimer}
            </span>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${
                  tab === t.id ? 'bg-emerald-500 text-forest-950' : 'bg-forest-900 text-emerald-100 hover:bg-forest-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {loading && <p className="text-sm text-emerald-200/70">Loading jurisdiction directory…</p>}

        {tab === 'map' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <div className="card flex flex-wrap items-center gap-3 p-3">
                <input
                  className="input-field max-w-sm"
                  placeholder="Search ward, locality, road…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {['wards', 'other', 'highways', 'issues'].map((key) => (
                  <label key={key} className="flex items-center gap-1.5 text-xs capitalize">
                    <input
                      type="checkbox"
                      checked={layers[key]}
                      onChange={(e) => setLayers((l) => ({ ...l, [key]: e.target.checked }))}
                    />
                    {key === 'other' ? 'PVS / other' : key}
                  </label>
                ))}
              </div>
              <JurisdictionMap
                jurisdictions={filteredWards}
                highways={filteredHighways}
                issues={issues}
                layers={layers}
                selectedId={selected}
                flyTo={flyTo}
                onSelectJurisdiction={onSelectJurisdiction}
              />
            </div>
            <div className="card space-y-3 p-4">
              <h3 className="text-sm font-semibold">Selected area</h3>
              {!selectedJurisdiction && !selectedHighway && (
                <p className="text-xs text-emerald-200/70">Click a ward, authority boundary or highway on the map.</p>
              )}
              {selectedJurisdiction && (
                <div className="space-y-2 text-xs">
                  <p className="text-base font-semibold text-white">{selectedJurisdiction.name}</p>
                  <p>
                    {selectedJurisdiction.code}
                    {selectedJurisdiction.ward_number ? ` · Ward ${selectedJurisdiction.ward_number}` : ''}
                  </p>
                  <p>Authority: {selectedJurisdiction.authority_name}</p>
                  <p>Type: {selectedJurisdiction.jurisdiction_type}</p>
                  <p>Officer: {selectedJurisdiction.assigned_officer_name || '—'}</p>
                  <p>Verification: {selectedJurisdiction.official_verification_status?.replace(/_/g, ' ')}</p>
                  {selectedJurisdiction.overlap_notes && (
                    <p className="rounded border border-amber-500/40 bg-amber-950/50 p-2 text-amber-100">
                      {selectedJurisdiction.overlap_notes}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {Object.entries(selectedJurisdiction.complaint_stats || {}).map(([k, v]) => (
                      <div key={k} className="rounded bg-forest-950/80 p-2">
                        <p className="text-[10px] uppercase text-emerald-300/70">{k.replace(/_/g, ' ')}</p>
                        <p className="text-lg font-semibold">{v}</p>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1 pt-2">
                    {selectedIssues.slice(0, 8).map((i) => (
                      <div key={i.id} className="rounded border border-emerald-800/60 p-2">
                        <span className="font-mono">{i.issue_code}</span> · {i.title}
                      </div>
                    ))}
                    {selectedIssues.length === 0 && <p className="text-emerald-200/60">No complaints in this jurisdiction.</p>}
                  </div>
                </div>
              )}
              {selectedHighway && (
                <div className="space-y-2 text-xs">
                  <p className="text-base font-semibold text-white">{selectedHighway.official_name}</p>
                  <p>
                    {selectedHighway.highway_number} · {selectedHighway.maintaining_authority}
                  </p>
                  <p>Ownership: {selectedHighway.ownership_certainty}</p>
                  <p>
                    {selectedHighway.start_location} → {selectedHighway.end_location}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'departments' && (
          <div className="space-y-4">
            {isAdmin && (
              <button type="button" className="btn-primary" onClick={() => setShowDeptForm((v) => !v)}>
                <Plus className="h-4 w-4" /> New department
              </button>
            )}
            {showDeptForm && (
              <form onSubmit={saveDepartment} className="card grid gap-3 p-4 sm:grid-cols-2">
                {['name', 'code', 'parent_authority', 'head_officer_name', 'contact_email', 'contact_phone', 'office_address', 'working_hours', 'escalation_authority'].map(
                  (key) => (
                    <input
                      key={key}
                      required={key === 'name' || key === 'code'}
                      className="input-field"
                      placeholder={key.replace(/_/g, ' ')}
                      value={deptForm[key]}
                      onChange={(e) => setDeptForm((f) => ({ ...f, [key]: e.target.value }))}
                    />
                  )
                )}
                <select
                  className="input-field"
                  value={deptForm.department_category}
                  onChange={(e) => setDeptForm((f) => ({ ...f, department_category: e.target.value }))}
                >
                  {DEPT_CATEGORIES.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
                <textarea
                  className="input-field sm:col-span-2"
                  rows={3}
                  placeholder="Responsibilities and scope"
                  value={deptForm.responsibilities}
                  onChange={(e) => setDeptForm((f) => ({ ...f, responsibilities: e.target.value }))}
                />
                <button type="submit" className="btn-primary sm:col-span-2">
                  Save department
                </button>
              </form>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {departments.map((d) => (
                <div key={d.id} className="card space-y-2 p-4 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-white">{d.name}</p>
                      <p className="font-mono text-xs text-emerald-300">{d.code}</p>
                    </div>
                    <span className={`rounded px-2 py-0.5 text-[10px] uppercase ${d.is_active ? 'bg-emerald-900 text-emerald-200' : 'bg-stone-800 text-stone-300'}`}>
                      {d.is_active ? 'active' : 'inactive'}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-100/80">{d.parent_authority}</p>
                  <p className="text-xs capitalize text-emerald-200/70">{d.department_category?.replace(/_/g, ' ')}</p>
                  <p className="text-xs text-emerald-100/70">{d.responsibilities || d.description}</p>
                  <p className="text-[11px] text-emerald-300/70">
                    {d.head_officer_name} · {d.contact_email} · {d.office_address}
                  </p>
                  <p className="text-[11px]">Escalation: {d.escalation_authority || '—'}</p>
                  <div className="flex flex-wrap gap-3 pt-1 text-xs">
                    <span>Total {d.complaint_stats?.total || 0}</span>
                    <span>Pending {d.complaint_stats?.pending || 0}</span>
                    <span>Resolved {d.complaint_stats?.resolved || 0}</span>
                  </div>
                  {isAdmin && (
                    <button type="button" className="btn-secondary text-xs" onClick={() => toggleDept(d)}>
                      {d.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'wards' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <input
                className="input-field max-w-sm"
                placeholder="Filter by ward number, name or locality"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {isAdmin && (
                <button type="button" className="btn-primary" onClick={() => setShowWardForm((v) => !v)}>
                  <Plus className="h-4 w-4" /> Add jurisdiction
                </button>
              )}
            </div>
            {showWardForm && (
              <form onSubmit={saveWard} className="card grid gap-3 p-4 sm:grid-cols-2">
                <input className="input-field" required placeholder="Official name" value={wardForm.name} onChange={(e) => setWardForm((f) => ({ ...f, name: e.target.value }))} />
                <input className="input-field" required placeholder="Code e.g. WARD-40" value={wardForm.code} onChange={(e) => setWardForm((f) => ({ ...f, code: e.target.value }))} />
                <input className="input-field" placeholder="Ward number" value={wardForm.ward_number} onChange={(e) => setWardForm((f) => ({ ...f, ward_number: e.target.value }))} />
                <select className="input-field" value={wardForm.jurisdiction_type} onChange={(e) => setWardForm((f) => ({ ...f, jurisdiction_type: e.target.value }))}>
                  <option value="ward">MCC ward</option>
                  <option value="pvs">PVS (unverified expansion)</option>
                  <option value="other_authority">Other local authority</option>
                  <option value="port">Port authority</option>
                  <option value="zone">Zone</option>
                </select>
                <input className="input-field sm:col-span-2" placeholder="Authority name" value={wardForm.authority_name} onChange={(e) => setWardForm((f) => ({ ...f, authority_name: e.target.value }))} />
                <input className="input-field sm:col-span-2" placeholder="Localities, comma separated" value={wardForm.locality_names} onChange={(e) => setWardForm((f) => ({ ...f, locality_names: e.target.value }))} />
                <input className="input-field" placeholder="Center lat" value={wardForm.center_lat} onChange={(e) => setWardForm((f) => ({ ...f, center_lat: e.target.value }))} />
                <input className="input-field" placeholder="Center lng" value={wardForm.center_lng} onChange={(e) => setWardForm((f) => ({ ...f, center_lng: e.target.value }))} />
                <input className="input-field" placeholder="Assigned officer" value={wardForm.assigned_officer_name} onChange={(e) => setWardForm((f) => ({ ...f, assigned_officer_name: e.target.value }))} />
                <input className="input-field" placeholder="Officer contact" value={wardForm.assigned_officer_contact} onChange={(e) => setWardForm((f) => ({ ...f, assigned_officer_contact: e.target.value }))} />
                <button type="submit" className="btn-primary sm:col-span-2">
                  Save jurisdiction
                </button>
              </form>
            )}
            <div className="card overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-forest-950 text-emerald-200">
                  <tr>
                    <th className="px-3 py-2">Ward</th>
                    <th className="px-3 py-2">Authority</th>
                    <th className="px-3 py-2">Officer</th>
                    <th className="px-3 py-2">Complaints</th>
                    <th className="px-3 py-2">Status</th>
                    {isAdmin && <th className="px-3 py-2">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredWards.map((j) => (
                    <tr key={j.id} className="border-t border-emerald-900/60">
                      <td className="px-3 py-2">
                        <button type="button" className="text-left font-semibold text-white hover:underline" onClick={() => { onSelectJurisdiction(j.id); setTab('map'); }}>
                          {j.name}
                        </button>
                        <p className="font-mono text-[10px] text-emerald-300">
                          {j.code}
                          {j.ward_number ? ` · No. ${j.ward_number}` : ''}
                        </p>
                        <p className="text-[10px] text-emerald-200/60">{(j.locality_names || []).join(', ')}</p>
                      </td>
                      <td className="px-3 py-2">
                        {j.authority_name}
                        <p className="capitalize text-emerald-300/70">{j.jurisdiction_type.replace('_', ' ')}</p>
                      </td>
                      <td className="px-3 py-2">{j.assigned_officer_name || '—'}</td>
                      <td className="px-3 py-2">
                        {j.complaint_stats?.total || 0} total · {j.complaint_stats?.pending || 0} pending · {j.complaint_stats?.resolved || 0} resolved
                        {(j.complaint_stats?.high_priority_unresolved || 0) > 0 && (
                          <p className="text-amber-300">{j.complaint_stats.high_priority_unresolved} high-priority open</p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <p>{j.is_active ? 'Active' : 'Inactive'}</p>
                        <p className="text-emerald-300/70">{j.approval_status}</p>
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-2">
                          <div className="flex flex-col gap-1">
                            <label className="inline-flex cursor-pointer items-center gap-1 text-emerald-200">
                              <Upload className="h-3 w-3" /> GeoJSON
                              <input
                                type="file"
                                accept=".json,.geojson,application/geo+json,application/json"
                                className="hidden"
                                onChange={(e) => e.target.files?.[0] && uploadBoundary(j, e.target.files[0])}
                              />
                            </label>
                            {j.approval_status === 'pending_review' && (
                              <button type="button" className="text-left text-emerald-300" onClick={() => approveJurisdiction(j)}>
                                Approve
                              </button>
                            )}
                            <button type="button" className="text-left" onClick={() => toggleJurisdiction(j)}>
                              {j.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'highways' && (
          <div className="space-y-3">
            <p className="text-xs text-emerald-200/70">
              Highway carriageways are routed independently of MCC wards. A complaint inside a ward is not assumed to be MCC-owned if it sits on NH/SH alignment.
            </p>
            {filteredHighways.map((h) => (
              <div key={h.id} className="card grid gap-3 p-4 text-sm lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <p className="font-semibold text-white">{h.official_name}</p>
                  <p className="font-mono text-xs text-orange-300">
                    {h.highway_number} · {h.corridor_code} · {h.highway_category}
                  </p>
                  <p className="mt-1 text-xs">
                    {h.start_location} → {h.end_location}
                  </p>
                  <p className="text-xs text-emerald-200/80">
                    {h.maintaining_authority} · {h.maintenance_division}
                  </p>
                  <p className="text-[11px] text-emerald-300/70">
                    {h.contact_email} · {h.contact_phone}
                  </p>
                </div>
                <div className="space-y-2 text-xs">
                  <p>
                    Ownership:{' '}
                    <span className={h.ownership_certainty === 'mapped' ? 'text-emerald-300' : 'text-amber-300'}>{h.ownership_certainty}</span>
                  </p>
                  <p>
                    Complaints: {h.complaint_stats?.total || 0} · high-priority {h.complaint_stats?.high_priority_unresolved || 0}
                  </p>
                  {isAdmin && (
                    <div className="flex flex-wrap gap-2">
                      {['mapped', 'uncertain', 'disputed'].map((c) => (
                        <button key={c} type="button" className="btn-secondary py-1 text-[11px]" onClick={() => flagHighwayOwnership(h, c)}>
                          Mark {c}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="text-emerald-300 underline"
                    onClick={() => {
                      onSelectJurisdiction(h.id);
                      setTab('map');
                    }}
                  >
                    Show on map
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'routing' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <div className="card space-y-3 p-4">
                <h3 className="text-sm font-semibold">Simulate complaint routing</h3>
                <select
                  className="input-field"
                  value={sim.category_id}
                  onChange={(e) => setSim((s) => ({ ...s, category_id: e.target.value }))}
                >
                  <option value="">Category (optional)</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <MapPicker
                  mode="picker"
                  selectedPosition={{ lat: sim.lat, lng: sim.lng }}
                  onSelectLocation={(lat, lng) => setSim((s) => ({ ...s, lat, lng }))}
                  heightClass="h-56"
                />
                <p className="text-[11px] text-emerald-300/70">
                  {sim.lat.toFixed(5)}, {sim.lng.toFixed(5)}
                </p>
                <button type="button" className="btn-primary" onClick={runRoute}>
                  Suggest department
                </button>
              </div>
              {suggestion && (
                <div className="card space-y-2 p-4 text-sm">
                  <div className="flex items-center gap-2">
                    {suggestion.requires_review ? (
                      <AlertTriangle className="h-4 w-4 text-amber-400" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    )}
                    <p className="font-semibold">
                      {suggestion.department?.name || 'Unassigned'} · {suggestion.confidence}% confidence
                    </p>
                  </div>
                  <p className="text-xs">
                    Jurisdiction: {suggestion.jurisdiction?.name || '—'} ({suggestion.jurisdiction?.authority_name || 'unmapped'})
                  </p>
                  <p className="text-xs">Highway: {suggestion.highway?.official_name || 'Not on mapped NH/SH'}</p>
                  <ul className="list-disc space-y-1 pl-4 text-xs text-emerald-100/80">
                    {suggestion.reasons?.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div className="card p-4">
                <h3 className="mb-3 text-sm font-semibold">Needs ownership review ({reviewIssues.length})</h3>
                <div className="space-y-2 text-xs">
                  {reviewIssues.length === 0 && <p className="text-emerald-200/60">No flagged routing records in current issues.</p>}
                  {reviewIssues.map((i) => (
                    <button
                      key={i.id}
                      type="button"
                      className="w-full rounded border border-amber-500/30 bg-amber-950/30 p-2 text-left"
                      onClick={() => setOverride((o) => ({ ...o, issueId: i.id }))}
                    >
                      <span className="font-mono">{i.issue_code}</span> · {i.title}
                      <p className="text-amber-100/80">{i.locality} · confidence {i.routing_confidence ?? '—'}</p>
                    </button>
                  ))}
                </div>
              </div>
              {isAdmin || profile?.role === 'department_officer' ? (
                <form onSubmit={submitOverride} className="card space-y-3 p-4">
                  <h3 className="text-sm font-semibold">Correct assignment</h3>
                  <select
                    required
                    className="input-field"
                    value={override.issueId}
                    onChange={(e) => setOverride((o) => ({ ...o, issueId: e.target.value }))}
                  >
                    <option value="">Select issue</option>
                    {issues.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.issue_code} — {i.title}
                      </option>
                    ))}
                  </select>
                  <select
                    required
                    className="input-field"
                    value={override.department_id}
                    onChange={(e) => setOverride((o) => ({ ...o, department_id: e.target.value }))}
                  >
                    <option value="">Responsible department</option>
                    {departments.filter((d) => d.is_active !== false).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <textarea
                    required
                    minLength={10}
                    className="input-field"
                    rows={3}
                    placeholder="Mandatory reason (audit log)"
                    value={override.reason}
                    onChange={(e) => setOverride((o) => ({ ...o, reason: e.target.value }))}
                  />
                  <button type="submit" className="btn-primary">
                    Save correction
                  </button>
                </form>
              ) : null}
              <div className="card p-4">
                <h3 className="mb-2 text-sm font-semibold">Recent routing audit</h3>
                <div className="max-h-64 space-y-2 overflow-y-auto text-[11px]">
                  {(data?.routing_records || []).map((r) => (
                    <div key={r.id} className="rounded border border-emerald-900/70 p-2">
                      <p>
                        {r.confidence}% · {r.was_overridden ? 'overridden' : 'auto'}
                        {r.requires_review ? ' · review' : ''}
                      </p>
                      <p className="text-emerald-200/70">{(r.reasons || []).slice(0, 2).join(' ')}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </GovShell>
  );
}
