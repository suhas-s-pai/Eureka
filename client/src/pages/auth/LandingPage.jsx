import { Link } from 'react-router-dom';
import {
  TreePine,
  ShieldAlert,
  BrainCircuit,
  Wrench,
  CheckCircle2,
  MapPin,
  ArrowRight,
  Building2,
  Users,
} from 'lucide-react';

const LIFECYCLE_STEPS = [
  {
    icon: MapPin,
    title: '1. Evidence-Based Reporting',
    desc: 'Citizens and Traffic Police submit geotagged infrastructure reports with photographic evidence across 13 Mangalore categories.',
  },
  {
    icon: BrainCircuit,
    title: '2. AI Adapter & Duplicate Consolidation',
    desc: 'Preliminary evidence checks and GPS/text duplicate detection consolidate multiple reports into single Master Issues without losing history.',
  },
  {
    icon: ShieldAlert,
    title: '3. Explainable Risk Prioritisation',
    desc: 'Category-specific weighted scoring separates Risk Score from Evidence Confidence and preserves emergency safety escalations.',
  },
  {
    icon: Wrench,
    title: '4. Resource-Aware Work Orders',
    desc: 'Departments plan repairs with team capacity, equipment, and budgets, while independent inspectors verify completion before closure.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-warm-white text-charcoal">
      {/* Top Navbar */}
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest-800 text-white sm:h-10 sm:w-10">
              <TreePine className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div>
              <span className="block text-base font-bold tracking-tight text-forest-950 sm:text-lg">Kudla360</span>
              <span className="block text-[11px] text-stone-500 sm:text-xs">Smart Infrastructure. Smarter Kudla.</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <Link to="/login" className="btn-secondary px-3 py-1.5 text-xs sm:px-4 sm:py-2 sm:text-sm">
              Sign In
            </Link>
            <Link to="/register" className="btn-primary px-3 py-1.5 text-xs sm:px-4 sm:py-2 sm:text-sm">
              Citizen Signup
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="border-b border-stone-200 bg-white py-16 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-2 rounded-full bg-forest-50 px-3 py-1 text-xs font-semibold text-forest-800">
              Mangalore (Kudla), Karnataka — Civic Infrastructure Intelligence
            </span>
            <h1 className="mt-4 text-3xl font-bold tracking-tight text-forest-950 sm:text-5xl">
              Evidence-Based Public Infrastructure Maintenance &amp; Decision Intelligence
            </h1>
            <p className="mt-5 text-base leading-relaxed text-stone-600 sm:text-lg">
              Kudla360 connects citizens, traffic police, engineers, and municipal departments on one
              transparent platform — transforming fragmented complaints into explainable risk scores,
              resource-aware repair schedules, and independently verified resolutions.
            </p>

            <div className="mt-8 flex flex-wrap gap-4">
              <Link to="/register" className="btn-primary px-6 py-3 text-base">
                <Users className="h-4 w-4" />
                Report an Issue (Citizen Portal)
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/login" className="btn-secondary px-6 py-3 text-base">
                <Building2 className="h-4 w-4" />
                Government &amp; Traffic Police Login
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* End-to-End Lifecycle */}
      <section className="py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-10">
            <h2 className="text-2xl font-bold text-forest-950">
              Complete Infrastructure Decision Lifecycle
            </h2>
            <p className="mt-1 text-sm text-stone-600">
              Every report moves through an auditable, explainable workflow from submission to independent verification.
            </p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {LIFECYCLE_STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <div key={step.title} className="card p-6">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-forest-100 text-forest-800">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-charcoal">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-stone-600">{step.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Principles */}
      <section className="border-t border-stone-200 bg-white py-12">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-forest-950">
              Built for Public Accountability &amp; Engineering Rigor
            </h3>
            <p className="text-sm text-stone-600">
              Separate risk &amp; evidence confidence • Emergency safety escalation • Immutable audit logs
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-forest-800">
            <CheckCircle2 className="h-4 w-4 text-leaf-600" />
            Role-Based Access Control (9 Civic &amp; Official Roles)
          </div>
        </div>
      </section>
    </div>
  );
}
