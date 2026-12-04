import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, ShieldCheck, TreePine } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';

export default function PortalLayout({ title, subtitle, navItems = [], children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { profile, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const handleLogout = async () => {
    await signOut();
    toast.info('Signed out of Kudla360');
    navigate('/login');
  };

  const roleLabel = (profile?.role || 'citizen').replace(/_/g, ' ');

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-warm-white">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-charcoal/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-forest-950 text-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-forest-800 px-5">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-leaf-500 text-forest-950">
              <TreePine className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-base font-bold tracking-tight text-white">Kudla360</span>
              <span className="block text-[10px] font-medium uppercase tracking-wider text-forest-300">
                Smart Kudla
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="text-forest-300 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-forest-800 text-white shadow-xs'
                    : 'text-forest-200 hover:bg-forest-900 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-forest-800 p-4">
          <div className="mb-3 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-forest-800 text-xs font-bold text-leaf-400">
              {profile?.full_name?.[0]?.toUpperCase() || 'K'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">{profile?.full_name || 'User'}</p>
              <p className="flex items-center gap-1 truncate text-xs capitalize text-forest-300">
                <ShieldCheck className="h-3 w-3 text-leaf-400" />
                {roleLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-forest-700 bg-forest-900 px-3 py-2 text-xs font-medium text-forest-100 transition-colors hover:bg-forest-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[4rem] items-center justify-between gap-2 border-b border-stone-200 bg-white px-3 py-2 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="shrink-0 rounded-lg p-2 text-stone-600 hover:bg-stone-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-charcoal sm:text-lg">{title}</h1>
              {subtitle && <p className="line-clamp-2 text-xs text-stone-500">{subtitle}</p>}
            </div>
          </div>
          <div className="hidden shrink-0 items-center gap-2 text-xs text-stone-500 md:flex">
            <span className="rounded-full bg-forest-50 px-2.5 py-1 font-medium text-forest-800">
              Mangalore (Kudla) Civic Grid
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-3 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
