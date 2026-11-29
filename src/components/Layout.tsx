import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  CreditCard,
  SlidersHorizontal,
  BrainCircuit,
  Settings,
  Bell,
  Menu,
  X,
  ShieldCheck,
  Calendar,
  ArrowUpRight,
  MessageSquareText,
} from 'lucide-react';
import { api, formatINR, ACTION_LABEL_MAP, type DashboardSummary } from '../lib/api';

interface LayoutProps {
  children: React.ReactNode;
  onInspectOrder: (orderId: string) => void;
}

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/orders', label: 'Orders', icon: Package },
  { to: '/assistant', label: 'SafeDrop AI', icon: MessageSquareText },
  { to: '/checkout', label: 'ProofPay Checkout', icon: CreditCard },
  { to: '/simulator', label: 'Savings Simulator', icon: SlidersHorizontal },
  { to: '/model-intelligence', label: 'Model Intelligence', icon: BrainCircuit },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  '/': {
    title: 'Overview',
    subtitle: 'COD risk posture, RTO exposure, and dispatch savings across stored orders',
  },
  '/orders': {
    title: 'Orders',
    subtitle: 'Expected-loss dispatch triage, adaptive confirmation, and CSV operations',
  },
  '/assistant': {
    title: 'SafeDrop AI',
    subtitle: 'Seller business assistant for orders, sales analytics, RTO explanations, and customer messaging',
  },
  '/checkout': {
    title: 'ProofPay Checkout',
    subtitle: 'Stage 1 pre-order risk prediction and dynamic payment nudges',
  },
  '/simulator': {
    title: 'Savings Simulator',
    subtitle: 'Three-scenario financial modeling across identical COD order volume',
  },
  '/model-intelligence': {
    title: 'Model Intelligence',
    subtitle: 'Out-of-sample evaluation, probability calibration, and feature attributions',
  },
  '/settings': {
    title: 'Settings',
    subtitle: 'Seller unit economics, intervention costs, and policy assumptions',
  },
};

export function Layout({ children, onInspectOrder }: LayoutProps) {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [summaryMeta, setSummaryMeta] = useState<{
    dateRange: string;
    alerts: DashboardSummary['pending_alerts'];
  }>({
    dateRange: 'Aug 2026 – Nov 2026',
    alerts: [],
  });
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .get<DashboardSummary>('/dashboard/summary')
      .then((res) => {
        const { date_range, pending_alerts } = res.data;
        const fromStr = date_range?.from
          ? new Date(date_range.from).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
          : 'Aug 2026';
        const toStr = date_range?.to
          ? new Date(date_range.to).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
          : 'Nov 2026';
        setSummaryMeta({
          dateRange: `${fromStr} – ${toStr}`,
          alerts: pending_alerts ?? [],
        });
      })
      .catch(() => {
        // Silently keep defaults if summary fails
      });
  }, [location.pathname]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const currentMeta = PAGE_TITLES[location.pathname] ?? PAGE_TITLES['/'];

  const SidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex h-16 items-center gap-2.5 px-5 border-b border-slate-200">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-white shrink-0">
          <ShieldCheck className="h-4.5 w-4.5" />
        </div>
        <span className="font-display text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
          SafeDrop
        </span>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary Navigation">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#0F172A] text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-slate-200 px-5 py-4 text-xs text-slate-500 space-y-1">
        <div className="font-medium text-slate-700">Two-Stage Risk Engine</div>
        <p className="leading-relaxed text-slate-500">
          Stage 1 ProofPay checkout + Stage 2 SafeDrop expected-loss dispatch.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile / Tablet slide-over sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 transition-opacity"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-64 max-w-[82vw] h-full shadow-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close navigation menu"
            >
              <X className="h-5 w-5" />
            </button>
            {SidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold tracking-tight text-[#0F172A] truncate">
                {currentMeta.title}
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 truncate">
                {currentMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 sm:gap-5 shrink-0">
            {/* Date range & Demo mode metadata — clean unboxed typography */}
            <div className="hidden xl:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-mono tabular-nums">{summaryMeta.dateRange}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-amber-700">Demo Mode (Synthetic Data)</span>
            </div>

            {/* Notification Popover (Real high-risk pending orders from SQLite) */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-[#0F172A] transition-colors"
                aria-label="High-risk pending order notifications"
              >
                <Bell className="h-4 w-4" />
                {summaryMeta.alerts.length > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                    {summaryMeta.alerts.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden z-50">
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                    <div>
                      <div className="text-sm font-semibold text-[#0F172A]">High-Risk Action Queue</div>
                      <div className="text-xs text-slate-500">Pending COD orders needing dispatch review</div>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {summaryMeta.alerts.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-500">
                        No pending high-risk alerts right now.
                      </div>
                    ) : (
                      summaryMeta.alerts.map((alert) => (
                        <button
                          key={alert.order_id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onInspectOrder(alert.order_id);
                          }}
                          className="w-full px-4 py-3 text-left hover:bg-slate-50 transition-colors flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-semibold text-[#0F172A]">
                                {alert.order_id}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="truncate text-slate-700">{alert.customer_name}</span>
                            </div>
                            <div className="mt-1 text-xs text-slate-500">
                              {alert.city} · {formatINR(alert.order_value)} ·{' '}
                              <span className="font-medium text-red-700">
                                Risk {alert.dispatch_risk_score}/100
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              Recommended: {ACTION_LABEL_MAP[alert.recommended_action] ?? alert.recommended_action}
                            </div>
                          </div>
                          <ArrowUpRight className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Seller Profile */}
            <div className="flex items-center gap-2.5 pl-1 border-l border-slate-200">
              <img
                src="/src/assets/images/seller_avatar_rohan_1795807308808.jpg"
                alt="Rohan Mehta seller profile"
                referrerPolicy="no-referrer"
                className="h-8 w-8 rounded-full object-cover border border-slate-200 bg-slate-100 shrink-0"
              />
              <div className="hidden md:block leading-tight">
                <div className="text-xs font-semibold text-[#0F172A] whitespace-nowrap">Rohan Mehta</div>
                <div className="text-[11px] text-slate-500 whitespace-nowrap">Kora Studio D2C</div>
              </div>
            </div>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
