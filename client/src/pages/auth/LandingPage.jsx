import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  Camera,
  BrainCircuit,
  Landmark,
  Bell,
  Gift,
  Trophy,
  ArrowRight,
  Search,
  Megaphone,
  Menu,
  X,
  UserCheck,
  ShieldCheck,
  MapPin,
  Wrench,
  CheckCircle2,
} from 'lucide-react';

const FEATURES = [
  {
    icon: Camera,
    title: 'Report with Evidence',
    desc: 'Upload photos, location and issue details.',
  },
  {
    icon: BrainCircuit,
    title: 'AI-Powered Analysis',
    desc: 'Automatically classify, assess severity and identify potential risks.',
  },
  {
    icon: Landmark,
    title: 'Government Action',
    desc: 'Assign workers, verify issues and track repairs.',
  },
  {
    icon: Bell,
    title: 'Transparent Updates',
    desc: 'Follow every stage from report to completion proof.',
  },
  {
    icon: Gift,
    title: 'Reward Program',
    desc: 'Earn reward points for valid and resolved reports.',
    badge: 'NEW',
  },
];

const HOW_IT_WORKS = [
  { step: '1', icon: MapPin, title: 'Report Issue', desc: 'Submit a photo and location.' },
  { step: '2', icon: BrainCircuit, title: 'AI Analysis', desc: 'Classify the issue and assess priority.' },
  { step: '3', icon: Wrench, title: 'Government Action', desc: 'Assign, verify and repair.' },
  { step: '4', icon: CheckCircle2, title: 'Resolution', desc: 'Verify the repair and notify the citizen.' },
];

export default function LandingPage() {
  const [mobileNav, setMobileNav] = useState(false);

  return (
    <div className="min-h-screen bg-[#06180f] text-white">
      {/* Top Navbar matching Reference Image 1 */}
      <header className="sticky top-0 z-40 border-b border-emerald-900/70 bg-[#071c12]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500 text-forest-950 shadow-sm">
              <Building2 className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight text-white">
              Kudla<span className="text-emerald-400">Nirmaan</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-6 text-sm font-medium text-emerald-100/85 lg:flex">
            <a href="#home" className="text-white hover:text-emerald-400">Home</a>
            <Link to="/citizen/report" className="hover:text-emerald-400">Report Issue</Link>
            <Link to="/citizen/my-reports" className="hover:text-emerald-400">Track Status</Link>
            <a
              href="#rewards"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/70 bg-emerald-950/70 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-900"
            >
              <Gift className="h-3.5 w-3.5 text-amber-400" />
              Reward
            </a>
            <a href="#how-it-works" className="hover:text-emerald-400">About</a>
          </nav>

          <div className="hidden items-center gap-2.5 sm:flex">
            <Link
              to="/login?portal=citizen"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-950/80 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-900"
            >
              <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
              Citizen Login
            </Link>
            <Link
              to="/login?portal=government"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-forest-950 shadow-sm transition-colors hover:bg-emerald-400"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Govt. Login
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileNav(!mobileNav)}
            className="rounded-lg p-2 text-emerald-200 hover:bg-emerald-900/50 sm:hidden"
            aria-label="Toggle menu"
          >
            {mobileNav ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileNav && (
          <div className="border-t border-emerald-900 bg-[#071c12] px-4 py-4 sm:hidden">
            <div className="flex flex-col gap-3 text-sm text-emerald-100">
              <a href="#home" onClick={() => setMobileNav(false)}>Home</a>
              <Link to="/citizen/report" onClick={() => setMobileNav(false)}>Report Issue</Link>
              <Link to="/citizen/my-reports" onClick={() => setMobileNav(false)}>Track Status</Link>
              <a href="#rewards" onClick={() => setMobileNav(false)}>Reward</a>
              <a href="#how-it-works" onClick={() => setMobileNav(false)}>About</a>
              <div className="mt-2 flex gap-2 border-t border-emerald-900 pt-3">
                <Link to="/login?portal=citizen" className="btn-secondary flex-1 text-center text-xs">
                  Citizen Login
                </Link>
                <Link to="/login?portal=government" className="btn-primary flex-1 text-center text-xs">
                  Govt. Login
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Hero Section with Uploaded Mangalore Coastal Lighthouse Background */}
      <section id="home" className="relative overflow-hidden border-b border-emerald-900/60">
        <div className="kudla-hero-bg absolute inset-0" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#05150d]/92 via-[#071f13]/68 to-[#06180f]/15" />

        <div className="relative mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="max-w-xl space-y-5">
            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl">
              Kudla<span className="text-emerald-400">Nirmaan</span>
            </h1>
            <p className="text-xl font-bold text-emerald-50 sm:text-3xl">
              A Smart Platform for Mangalore&apos;s Infrastructure.
            </p>
            <p className="max-w-xl text-sm leading-relaxed text-emerald-100/90 sm:text-base">
              Report infrastructure issues, track maintenance, earn rewards, and help build a safer,
              smarter Mangalore.
            </p>

            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                to="/citizen/report"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-bold text-forest-950 shadow-lg transition-all hover:bg-emerald-400"
              >
                <Megaphone className="h-4 w-4" />
                Report an Issue
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/citizen/my-reports"
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/50 bg-[#0a291a]/85 px-6 py-3 text-sm font-semibold text-white backdrop-blur-sm transition-colors hover:bg-emerald-900/90"
              >
                <Search className="h-4 w-4 text-emerald-400" />
                Track Your Report
              </Link>
            </div>
          </div>

          {/* 5 Feature Cards Row */}
          <div className="mt-12 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="relative rounded-xl border border-emerald-700/60 bg-[#0b291b]/85 p-4 backdrop-blur-md transition-transform hover:-translate-y-0.5 hover:border-emerald-500/80"
                >
                  {f.badge && (
                    <span className="absolute right-3 top-3 rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-forest-950">
                      {f.badge}
                    </span>
                  )}
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-900/80 text-emerald-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-white">{f.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-emerald-100/75">{f.desc}</p>
                </div>
              );
            })}
          </div>

          {/* Prominent Green Reward Banner */}
          <div
            id="rewards"
            className="mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-emerald-600/70 bg-gradient-to-r from-[#0e3924]/95 via-[#134c30]/95 to-[#0d3320]/95 p-5 shadow-xl sm:flex-row sm:items-center"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/40">
                <Trophy className="h-8 w-8" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-emerald-300 sm:text-xl">
                  Earn Rewards for a Better Mangalore!
                </h2>
                <p className="mt-0.5 text-xs text-emerald-100/85 sm:text-sm">
                  Earn points when your valid reports are accepted and successfully resolved and approved by the government.
                </p>
              </div>
            </div>
            <Link
              to="/citizen/rewards"
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-emerald-400 px-5 py-2.5 text-sm font-bold text-forest-950 transition-colors hover:bg-emerald-300"
            >
              View Rewards
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* How KudlaNirmaan Works */}
      <section id="how-it-works" className="border-b border-emerald-900/60 bg-[#071c12] py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8 text-center">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              End-to-End Civic Accountability
            </span>
            <h2 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
              How KudlaNirmaan Works
            </h2>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.step} className="card p-5">
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-xs font-bold text-emerald-500">STEP {item.step}</span>
                  </div>
                  <h3 className="mt-4 text-base font-bold text-white">{item.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-emerald-100/75">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-[#05130c] py-8 text-xs text-emerald-200/70">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2 text-white">
            <Building2 className="h-4 w-4 text-emerald-400" />
            <span className="font-bold">KudlaNirmaan</span>
            <span className="text-emerald-300/60">• Mangalore (Kudla), Karnataka</span>
          </div>
          <div className="flex flex-wrap gap-5">
            <a href="#how-it-works" className="hover:text-white">About KudlaNirmaan</a>
            <Link to="/citizen/help" className="hover:text-white">Contact</Link>
            <Link to="/citizen/help" className="hover:text-white">Help</Link>
            <a href="#home" className="hover:text-white">Privacy Policy</a>
            <a href="#home" className="hover:text-white">Terms and Conditions</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
