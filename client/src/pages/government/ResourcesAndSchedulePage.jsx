import { useEffect, useState } from 'react';
import { AlertOctagon, CalendarClock, Users, Wallet, Layers } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';

export default function ResourcesAndSchedulePage() {
  const [teams, setTeams] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [plan, setPlan] = useState(null);

  useEffect(() => {
    Promise.all([
      api.get('/resources/teams'),
      api.get('/budgets'),
      api.get('/intelligence/schedule-plan'),
    ]).then(([tRes, bRes, pRes]) => {
      setTeams(tRes.data.data.teams || []);
      setBudgets(bRes.data.data.budgets || []);
      setPlan(pRes.data.data.plan || null);
    });
  }, []);

  return (
    <GovShell
      title="Resource, Budget & Repair Schedule Planning"
      subtitle="Separates issue urgency from resource-aware repair batching while preserving emergency escalations"
    >
      <div className="space-y-6">
        {/* Rule-Based Schedule Plan */}
        {plan && (
          <div className="card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-forest-800" />
                <h3 className="text-base font-bold text-charcoal">
                  Rule-Based Repair Schedule Recommendation
                </h3>
              </div>
              <span className="rounded bg-stone-100 px-2.5 py-1 text-[11px] text-stone-600">
                {plan.disclaimer}
              </span>
            </div>

            {plan.emergency_escalations?.length > 0 && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-4">
                <h4 className="flex items-center gap-2 text-sm font-bold text-red-900">
                  <AlertOctagon className="h-4 w-4" />
                  Immediate Emergency Escalations ({plan.emergency_escalations.length})
                </h4>
                <div className="mt-2 space-y-2">
                  {plan.emergency_escalations.map((e) => (
                    <div key={e.id} className="flex items-center justify-between rounded bg-white px-3 py-2 text-xs">
                      <span>
                        <strong className="font-mono text-red-800">{e.issue_code}</strong> — {e.title} ({e.locality})
                      </span>
                      <span className="font-semibold text-red-700">{e.scheduling_note}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-stone-200 p-4">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-charcoal">
                  <Layers className="h-4 w-4 text-forest-800" />
                  Nearby Combinable Locality Clusters
                </h4>
                {plan.nearby_combinable_clusters?.length === 0 ? (
                  <p className="text-xs text-stone-500">No multi-issue locality clusters right now.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {plan.nearby_combinable_clusters.map((c) => (
                      <li key={c.locality} className="rounded bg-forest-50 p-2.5 text-forest-900">
                        <strong>{c.locality}</strong> ({c.issue_count} issues: {c.issue_codes.join(', ')})
                        <p className="text-stone-600">{c.note}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-stone-200 p-4">
                <h4 className="mb-2 text-sm font-semibold text-charcoal">
                  Top Priority Repairs Queue ({plan.recommended_priority_repairs?.length || 0})
                </h4>
                <div className="space-y-1.5 text-xs">
                  {(plan.recommended_priority_repairs || []).slice(0, 5).map((r) => (
                    <div key={r.id} className="flex items-center justify-between rounded bg-stone-50 px-2.5 py-1.5">
                      <span className="truncate">
                        <strong className="font-mono text-forest-800">{r.issue_code}</strong> {r.title}
                      </span>
                      <span className="shrink-0 font-mono text-stone-600">
                        Risk {r.risk_score} • ~₹{r.estimated_cost.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Teams & Budgets */}
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-charcoal">
              <Users className="h-4 w-4 text-forest-800" />
              Maintenance Teams ({teams.length})
            </h3>
            <div className="space-y-2.5">
              {teams.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-lg border border-stone-200 p-3 text-xs">
                  <div>
                    <p className="font-semibold text-charcoal">{t.name}</p>
                    <p className="text-stone-500">
                      {t.department?.name} • Base: {t.base_locality}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="rounded bg-forest-50 px-2 py-0.5 font-semibold capitalize text-forest-800">
                      {t.status}
                    </span>
                    <p className="mt-1 text-stone-500">
                      Jobs: {t.active_jobs_count}/{t.capacity_jobs}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-charcoal">
              <Wallet className="h-4 w-4 text-forest-800" />
              Department Budgets (FY 2026-27)
            </h3>
            <div className="space-y-2.5">
              {budgets.map((b) => (
                <div key={b.id} className="rounded-lg border border-stone-200 p-3 text-xs">
                  <div className="flex items-center justify-between font-semibold text-charcoal">
                    <span>{b.department?.name}</span>
                    <span className="font-mono text-forest-800">
                      Remaining: ₹{Number(b.remaining_amount).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-stone-500">
                    Allocated: ₹{Number(b.allocated_amount).toLocaleString()} • Spent: ₹
                    {Number(b.spent_amount).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </GovShell>
  );
}
