import { useEffect, useState } from 'react';
import { Building2, MapPin } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';

export default function DepartmentsPage() {
  const [departments, setDepartments] = useState([]);
  const [jurisdictions, setJurisdictions] = useState([]);

  useEffect(() => {
    api.get('/reference/departments').then((res) => setDepartments(res.data.data.departments || []));
    api.get('/reference/jurisdictions').then((res) => setJurisdictions(res.data.data.jurisdictions || []));
  }, []);

  return (
    <GovShell
      title="Departments & Mangalore Jurisdictions"
      subtitle="Multi-authority responsibility mapping across MCC wards, PVS, and highway corridors"
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-charcoal">
            <Building2 className="h-4 w-4 text-forest-800" />
            Responsible Departments ({departments.length})
          </h3>
          <div className="space-y-3">
            {departments.map((d) => (
              <div key={d.id} className="rounded-lg border border-stone-200 p-3.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-charcoal">{d.name}</span>
                  <span className="font-mono text-xs text-forest-800">{d.code}</span>
                </div>
                <p className="mt-1 text-xs text-stone-600">{d.description}</p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Nodal: {d.head_officer_name} • {d.contact_email}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-charcoal">
            <MapPin className="h-4 w-4 text-forest-800" />
            Mangalore Jurisdictions ({jurisdictions.length})
          </h3>
          <div className="space-y-3">
            {jurisdictions.map((j) => (
              <div key={j.id} className="rounded-lg border border-stone-200 p-3.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-charcoal">{j.name}</span>
                  <span className="rounded bg-forest-50 px-2 py-0.5 font-mono text-xs text-forest-800">
                    {j.code}
                  </span>
                </div>
                <p className="mt-1 text-xs text-stone-600">
                  Authority: <strong>{j.authority_name}</strong> ({j.jurisdiction_type})
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Localities: {(j.locality_names || []).join(', ')}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </GovShell>
  );
}
