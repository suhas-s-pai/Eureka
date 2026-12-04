import { useState } from 'react';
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
  Construction,
  Waves,
  CloudRain,
  Droplets,
  LightbulbOff,
  Zap,
  Footprints,
  Trash2,
  AlertOctagon,
  Layers,
  Menu,
  X,
  Gauge,
  FileCheck2,
  Lock,
} from 'lucide-react';

const HOW_IT_WORKS = [
  {
    step: '01',
    icon: MapPin,
    title: 'Geotagged Evidence Reporting',
    desc: 'Citizens submit photos, GPS coordinates, and hazard observations across 13 Mangalore infrastructure categories.',
  },
  {
    step: '02',
    icon: Layers,
    title: 'AI Check & Duplicate Consolidation',
    desc: 'Preliminary evidence analysis and GPS/text matching consolidate duplicate reports into one Master Issue without losing history.',
  },
  {
    step: '03',
    icon: BrainCircuit,
    title: 'Explainable Risk Prioritisation',
    desc: 'Category-specific weighted scoring separates Risk Score from Evidence Confidence and preserves emergency safety escalations.',
  },
  {
    step: '04',
    icon: Wrench,
    title: 'Resource-Aware Work Orders',
    desc: 'Departments dispatch teams within budget & capacity, and independent inspectors verify repairs before closure.',
  },
];

const CATEGORIES = [
  { name: 'Roads & Potholes', icon: Construction, emergency: true },
  { name: 'Drainage Blockages', icon: Waves, emergency: false },
  { name: 'Waterlogging & Flooding', icon: CloudRain, emergency: true },
  { name: 'Water Pipeline Leaks', icon: Droplets, emergency: false },
  { name: 'Water Supply Disruptions', icon: Droplets, emergency: false },
  { name: 'Streetlight Failures', icon: LightbulbOff, emergency: false },
  { name: 'Electrical & Exposed Wires', icon: Zap, emergency: true },
  { name: 'Damaged Footpaths', icon: Footprints, emergency: false },
  { name: 'Public Building Damage', icon: Building2, emergency: true },
  { name: 'Garbage & Dumping', icon: Trash2, emergency: false },
  { name: 'Damaged Bridges', icon: AlertOctagon, emergency: true },
  { name: 'Fallen Trees & Obstructions', icon: TreePine, emergency: true },
];

const LIFECYCLE_STAGES = [
  'Report Submitted',
  'AI Evidence Check',
  'Duplicate Consolidation',
  'Risk & Confidence Scored',
  'Field Inspection',
  'Work Order Approved',
  'Team Assigned',
  'Repair In Progress',
  'Independent Verification',
  'Resolved / Reopened',
];

export default function LandingPage() {
  const [mobileNav, setMobileNav] = useState(false);

  return (
    <div className="min-h-screen bg-warm-white text-charcoal">
      {/* Sticky GovTech Navbar */}
      <header className="sticky top-0 z-40 border-b border-stone-200/90 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-900 text-white shadow-sm">
              <TreePine className="h-5 w-5 text-leaf-400" />
            </div>
            <div>
              <span className="block text-lg font-bold tracking-tight text-forest-950">Kudla360</span>
              <span className="block text-[11px] font-medium text-stone-500">
                Smart Infrastructure. Smarter Kudla.
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-6 text-sm font-medium text-stone-600 lg:flex">
            <a href="#how-it-works" className="transition-colors hover:text-forest-900">How It Works</a>
            <a href="#categories" className="transition-colors hover:text-forest-900">Categories</a>
            <a href="#benefits" className="transition-colors hover:text-forest-900">Benefits</a>
            <a href="#lifecycle" className="transition-colors hover:text-forest-900">Lifecycle</a>
          </nav>

          <div className="hidden items-center gap-2.5 sm:flex">
            <Link to="/login" className="btn-secondary px-3.5 py-2 text-xs sm:text-sm">
              Sign In
            </Link>
            <Link to="/register" className="btn-primary px-3.5 py-2 text-xs sm:text-sm">
              Citizen Signup
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileNav(!mobileNav)}
            className="rounded-lg p-2 text-stone-600 hover:bg-stone-100 sm:hidden"
            aria-label="Toggle menu"
          >
            {mobileNav ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileNav && (
          <div className="border-t border-stone-200 bg-white px-4 py-4 sm:hidden">
            <div className="flex flex-col gap-3 text-sm font-medium text-stone-700">
              <a href="#how-it-works" onClick={() => setMobileNav(false)}>How It Works</a>
              <a href="#categories" onClick={() => setMobileNav(false)}>Categories</a>
              <a href="#benefits" onClick={() => setMobileNav(false)}>Benefits</a>
              <a href="#lifecycle" onClick={() => setMobileNav(false)}>Lifecycle</a>
              <div className="mt-2 flex gap-2 border-t border-stone-100 pt-3">
                <Link to="/login" className="btn-secondary flex-1 text-center text-xs">
                  Sign In
                </Link>
                <Link to="/register" className="btn-primary flex-1 text-center text-xs">
                  Citizen Signup
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-stone-200 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 py-14 text-white sm:py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
          <div className="space-y-6 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-forest-600/60 bg-forest-900/80 px-3.5 py-1 text-xs font-semibold text-forest-100">
              <span className="h-2 w-2 rounded-full bg-leaf-400" />
              Mangalore (Kudla), Karnataka — Civic Decision Intelligence
            </div>

            <h1 className="text-3xl font-bold leading-tight tracking-tight text-white sm:text-5xl">
              Evidence-Based Public Infrastructure Intelligence for Mangalore
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-forest-100/90 sm:text-base">
              Kudla360 transforms citizen hazard reports into consolidated Master Issues,
              explainable risk rankings, resource-aware work orders, and independently verified
              municipal repairs across every ward in Kudla.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 rounded-lg bg-leaf-500 px-5 py-3 text-sm font-semibold text-forest-950 shadow-sm transition-all hover:bg-leaf-400"
              >
                <Users className="h-4 w-4" />
                Citizen Portal — Report an Issue
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-lg border border-forest-500 bg-forest-900/60 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-forest-800"
              >
                <Building2 className="h-4 w-4 text-leaf-400" />
                Government Portal Login
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-forest-200">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-leaf-400" />
                Zero-Trust Role Authorization
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-leaf-400" />
                Explainable Risk Scoring
              </span>
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-leaf-400" />
                Independent Repair Verification
              </span>
            </div>
          </div>

          {/* Right Column: Live-Style Intelligence Preview Card */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-forest-700/80 bg-white p-5 text-charcoal shadow-2xl">
              <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                <div className="flex items-center gap-2">
                  <BrainCircuit className="h-4 w-4 text-forest-800" />
                  <span className="text-xs font-bold uppercase tracking-wider text-forest-900">
                    Intelligence Engine Preview
                  </span>
                </div>
                <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-800">
                  Demo Sample
                </span>
              </div>

              <div className="mt-4 space-y-3">
                <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-red-800">KD-1002 • KADRI</span>
                    <span className="rounded-full bg-red-700 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                      Emergency • 96/100
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-charcoal">
                    Exposed live junction wires near Kadri Park
                  </p>
                  <p className="mt-1 text-xs text-stone-600">
                    Immediate Safety Escalation • Confidence: 92% • 4 consolidated reports
                  </p>
                </div>

                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-forest-800">KD-1001 • HAMPANKATTA</span>
                    <span className="rounded-full bg-orange-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                      Critical • 91.5/100
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-charcoal">
                    Deep arterial potholes near school crossing
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px]">
                    <div className="rounded bg-white p-1.5 shadow-2xs">
                      <span className="block text-stone-500">Severity</span>
                      <strong className="font-mono text-forest-900">92</strong>
                    </div>
                    <div className="rounded bg-white p-1.5 shadow-2xs">
                      <span className="block text-stone-500">Exposure</span>
                      <strong className="font-mono text-forest-900">94</strong>
                    </div>
                    <div className="rounded bg-white p-1.5 shadow-2xs">
                      <span className="block text-stone-500">Confidence</span>
                      <strong className="font-mono text-forest-900">88%</strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Platform Coverage & Demo Metrics */}
      <section className="border-b border-stone-200 bg-white py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-4 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-stone-500">
              Platform Architecture &amp; Mangalore Coverage
            </span>
            <span className="rounded border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[10px] text-stone-600">
              Configured Baseline
            </span>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-stone-200 bg-warm-white p-4">
              <p className="font-mono text-2xl font-bold text-forest-900">13</p>
              <p className="mt-0.5 text-xs font-medium text-stone-600">Infrastructure Categories</p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-warm-white p-4">
              <p className="font-mono text-2xl font-bold text-forest-900">8+</p>
              <p className="mt-0.5 text-xs font-medium text-stone-600">Mangalore Wards &amp; PVS Zones</p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-warm-white p-4">
              <p className="font-mono text-2xl font-bold text-forest-900">7</p>
              <p className="mt-0.5 text-xs font-medium text-stone-600">Municipal &amp; Nodal Departments</p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-warm-white p-4">
              <p className="font-mono text-2xl font-bold text-forest-900">2</p>
              <p className="mt-0.5 text-xs font-medium text-stone-600">Unified Citizen &amp; Gov Portals</p>
            </div>
          </div>
        </div>
      </section>

      {/* How Kudla360 Works */}
      <section id="how-it-works" className="py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-forest-700">
              Decision Intelligence Pipeline
            </span>
            <h2 className="mt-1 text-2xl font-bold text-forest-950 sm:text-3xl">
              How Kudla360 Works
            </h2>
            <p className="mt-2 text-sm text-stone-600">
              Every civic report passes through automated consolidation, explainable scoring, and auditable repair execution.
            </p>
          </div>

          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="card group relative p-6 transition-all hover:-translate-y-0.5 hover:border-forest-300 hover:shadow-md"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-forest-100 text-forest-800 transition-colors group-hover:bg-forest-800 group-hover:text-white">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-xs font-bold text-stone-400">{item.step}</span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-charcoal">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-stone-600">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Infrastructure Categories */}
      <section id="categories" className="border-y border-stone-200 bg-white py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-forest-700">
                Comprehensive Civic Coverage
              </span>
              <h2 className="mt-1 text-2xl font-bold text-forest-950 sm:text-3xl">
                Monitored Infrastructure Categories
              </h2>
            </div>
            <Link to="/register" className="text-sm font-semibold text-forest-800 hover:underline">
              Submit a report in any category →
            </Link>
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              return (
                <div
                  key={cat.name}
                  className="flex items-center justify-between rounded-xl border border-stone-200 bg-warm-white p-3.5 transition-colors hover:border-forest-400"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-50 text-forest-800">
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="text-sm font-medium text-charcoal">{cat.name}</span>
                  </div>
                  {cat.emergency && (
                    <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                      SOS
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Citizen & Government Benefits */}
      <section id="benefits" className="py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-8 lg:grid-cols-2">
            <div className="card border-forest-200 p-7">
              <div className="inline-flex items-center gap-2 rounded-full bg-forest-50 px-3 py-1 text-xs font-semibold text-forest-800">
                <Users className="h-3.5 w-3.5" />
                For Mangalore Citizens
              </div>
              <h3 className="mt-3 text-xl font-bold text-forest-950">
                Transparent Reporting &amp; Community Validation
              </h3>
              <ul className="mt-4 space-y-3 text-sm text-stone-600">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf-600" />
                  Step-by-step geotagged reporting with photo evidence and GPS/map pin.
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf-600" />
                  Track Master Issue status, priority explanations, and repair progress.
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf-600" />
                  Validate nearby issues, follow your daily commute localities, and earn civic points.
                </li>
              </ul>
              <div className="mt-6">
                <Link to="/register" className="btn-primary">
                  Open Citizen Portal
                </Link>
              </div>
            </div>

            <div className="card border-stone-300 bg-forest-950 p-7 text-white">
              <div className="inline-flex items-center gap-2 rounded-full bg-forest-800 px-3 py-1 text-xs font-semibold text-leaf-400">
                <Gauge className="h-3.5 w-3.5" />
                For Government &amp; Engineering Teams
              </div>
              <h3 className="mt-3 text-xl font-bold text-white">
                Explainable Prioritisation &amp; Resource Planning
              </h3>
              <ul className="mt-4 space-y-3 text-sm text-forest-100/90">
                <li className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-leaf-400" />
                  Automatic risk scoring separated from evidence confidence — low confidence triggers urgent verification, not silent rejection.
                </li>
                <li className="flex items-start gap-2.5">
                  <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf-400" />
                  Work order management, team/budget planning, and independent repair verification before issue closure.
                </li>
                <li className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-leaf-400" />
                  Immutable audit logs for every priority override, inspection, and expenditure record.
                </li>
              </ul>
              <div className="mt-6">
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 rounded-lg bg-leaf-500 px-4 py-2 text-sm font-semibold text-forest-950 hover:bg-leaf-400"
                >
                  Government Official Sign In
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Complete Lifecycle Strip */}
      <section id="lifecycle" className="border-t border-stone-200 bg-white py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h2 className="text-center text-xl font-bold text-forest-950 sm:text-2xl">
            Complete End-to-End Maintenance Lifecycle
          </h2>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
            {LIFECYCLE_STAGES.map((stage, i) => (
              <div key={stage} className="flex items-center gap-2">
                <span className="rounded-lg border border-forest-200 bg-forest-50 px-3 py-1.5 text-xs font-semibold text-forest-900">
                  {i + 1}. {stage}
                </span>
                {i < LIFECYCLE_STAGES.length - 1 && (
                  <ArrowRight className="hidden h-3.5 w-3.5 text-stone-400 sm:block" />
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-forest-900 bg-forest-950 py-10 text-forest-200">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div>
            <div className="flex items-center gap-2 text-white">
              <TreePine className="h-5 w-5 text-leaf-400" />
              <span className="text-base font-bold">Kudla360</span>
            </div>
            <p className="mt-1 text-xs text-forest-300">
              Smart Infrastructure. Smarter Kudla. • Mangalore, Karnataka, India
            </p>
          </div>
          <div className="flex flex-wrap gap-5 text-xs font-medium">
            <Link to="/login" className="hover:text-white">Sign In</Link>
            <Link to="/register" className="hover:text-white">Citizen Signup</Link>
            <a href="#how-it-works" className="hover:text-white">How It Works</a>
            <a href="#categories" className="hover:text-white">Categories</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
