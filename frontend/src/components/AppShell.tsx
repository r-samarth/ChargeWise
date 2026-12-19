import {
  Bell,
  Car,
  Compass,
  Home,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Shield,
  User as UserIcon,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { apiRequest, getApiStatusSnapshot, subscribeApiStatus } from "../lib/api";

let startupAvailabilityProbe: Promise<void> | null = null;

export function AppShell({ children }: { children: React.ReactNode }) {
  const { firebaseUser, profile, isAdmin, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();
  const apiStatus = useSyncExternalStore(subscribeApiStatus, getApiStatusSnapshot, getApiStatusSnapshot);

  useEffect(() => {
    // One-row reachability probe only. The landing map itself is fully static
    // and never downloads station records or map tiles from an API.
    if (!startupAvailabilityProbe) {
      startupAvailabilityProbe = apiRequest("/stations?page=1&page_size=1")
        .then(() => undefined)
        .catch(() => undefined);
    }
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  const navItems = [
    { to: "/stations", label: "Stations", icon: Compass },
    ...(firebaseUser
      ? [
          { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
          { to: "/plan", label: "Trip Planner", icon: MapIcon },
          { to: "/vehicles", label: "Vehicles", icon: Car },
          { to: "/saved-journeys", label: "Saved Trips", icon: Zap },
          { to: "/notifications", label: "Inbox", icon: Bell },
          ...(isAdmin ? [{ to: "/admin", label: "Admin", icon: Shield }] : []),
        ]
      : []),
  ];

  return (
    <div className="min-h-screen flex flex-col text-[#0F172A]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-[12px] focus:left-[12px] focus:z-50 cw-btn-primary"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 cw-glass-nav">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-[68px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="flex items-center gap-2.5 font-bold text-[18px] text-[#0F172A] tracking-tight"
              style={{ fontFamily: "var(--font-display)" }}
            >
              <span
                className="w-[32px] h-[32px] rounded-full text-white inline-flex items-center justify-center shadow-sm"
                style={{
                  background: "linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)",
                  boxShadow: "0 4px 12px rgba(37, 99, 235, 0.35), inset 0 1px 0 rgba(255,255,255,0.3)",
                }}
              >
                <Zap size={16} aria-hidden="true" />
              </span>
              <span>ChargeWise</span>
              <span className="hidden sm:inline-flex cw-pill cw-pill-accent">Pan-India</span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-1.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[13.5px] font-medium transition-all ${
                        isActive
                          ? "bg-[#2563EB] text-white shadow-[0_6px_16px_-4px_rgba(37,99,235,0.45)]"
                          : "text-[#475569] hover:bg-[#DBEAFE]/65 hover:text-[#1D4ED8]"
                      }`
                    }
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="hidden lg:flex items-center gap-2.5">
            {firebaseUser ? (
              <>
                <Link
                  to="/profile"
                  className="cw-btn-secondary !py-[7px] !px-[14px]"
                >
                  <UserIcon size={14} aria-hidden="true" />
                  <span>{profile?.display_name || firebaseUser.email?.split("@")[0] || "Account"}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="cw-btn-secondary !py-[7px] !px-[14px]"
                  aria-label="Sign out"
                >
                  <LogOut size={14} aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="cw-btn-secondary">
                  Sign in
                </Link>
                <Link to="/register" className="cw-btn-primary">
                  Create account
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            className="lg:hidden cw-btn-secondary !p-2 min-w-[44px] min-h-[44px]"
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>

        {mobileOpen && (
          <nav
            aria-label="Mobile navigation"
            className="lg:hidden border-t border-white/75 bg-white/85 backdrop-blur-xl px-4 py-4 flex flex-col gap-2"
          >
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className="px-3.5 py-3 min-h-[48px] flex items-center rounded-2xl text-[15px] font-medium text-[#0F172A] hover:bg-[#DBEAFE]/60"
              >
                {item.label}
              </Link>
            ))}
            <div className="pt-2 border-t border-slate-200/70 flex flex-wrap gap-2">
              {firebaseUser ? (
                <>
                  <Link
                    to="/profile"
                    onClick={() => setMobileOpen(false)}
                    className="cw-btn-secondary"
                  >
                    Profile
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      void handleLogout();
                    }}
                    className="cw-btn-primary"
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setMobileOpen(false)}
                    className="cw-btn-secondary"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setMobileOpen(false)}
                    className="cw-btn-primary"
                  >
                    Create account
                  </Link>
                </>
              )}
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1 cw-main-pad">
        {apiStatus.backend === "backup" && (
          <div
            role="status"
            aria-live="polite"
            className="mx-auto mt-3 max-w-[1280px] flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-100 shadow-lg shadow-slate-950/10"
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_0_4px_rgba(52,211,153,0.12)]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold text-white">
                {apiStatus.wakingBackup ? "Restoring service…" : "Running on our secondary service"}
              </p>
              <p className="text-xs text-slate-300">
                {apiStatus.wakingBackup
                  ? "Please wait while we reconnect."
                  : "Some account updates may be temporarily unavailable."}
              </p>
            </div>
          </div>
        )}
        {apiStatus.backend === "unavailable" ? (
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="service-outage-title"
            aria-describedby="service-outage-description"
            className="fixed inset-0 z-[100] flex min-h-screen items-center justify-center bg-[#07111F] px-5 py-10 text-center text-white"
          >
            <div className="w-full max-w-[520px]">
              <div className="mx-auto mb-7 flex h-20 w-20 items-center justify-center rounded-[26px] border border-slate-700 bg-slate-800/80 text-4xl shadow-2xl shadow-black/30" aria-hidden="true">
                ⚡
              </div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">ChargeWise service notice</p>
              <h1 id="service-outage-title" className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                We’ll be back shortly.
              </h1>
              <p id="service-outage-description" className="mx-auto mt-4 max-w-[420px] text-base leading-7 text-slate-300">
                Our services are temporarily unavailable. Please come back in a little while.
              </p>
              <p className="mt-5 text-sm text-slate-400">
                We’re sorry for the interruption. Thank you for your patience. 🙏
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-8 inline-flex min-h-12 items-center justify-center rounded-full border border-blue-400/40 bg-blue-500 px-7 text-sm font-semibold text-white shadow-lg shadow-blue-950/30 transition hover:bg-blue-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300"
              >
                Try again
              </button>
            </div>
          </section>
        ) : children}
      </main>

      {/* Mobile bottom navigation (thumb zone, safe-area aware) */}
      <nav aria-label="Mobile bottom navigation" className="cw-bottom-nav lg:hidden fixed bottom-0 inset-x-0 z-40 cw-glass-nav border-t border-white/80">
        <div className="grid grid-cols-5">
          {[
            { to: "/", label: "Home", icon: Home, end: true },
            { to: "/stations", label: "Stations", icon: Compass, end: false },
            { to: firebaseUser ? "/plan" : "/login", label: "Plan trip", icon: MapIcon, end: false },
            { to: firebaseUser ? "/vehicles" : "/register", label: firebaseUser ? "Vehicles" : "Join", icon: Car, end: false },
            { to: firebaseUser ? "/profile" : "/login", label: firebaseUser ? "Profile" : "Sign in", icon: UserIcon, end: false },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.label} to={item.to} end={item.end} onClick={() => setMobileOpen(false)}
                className={({ isActive }) => `flex flex-col items-center justify-center gap-0.5 min-h-[60px] py-2 text-[11px] font-semibold ${isActive ? "text-[#1D4ED8]" : "text-[#64748B]"}`}>
                <Icon size={21} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>

      <footer className="mt-16 pb-24 lg:pb-0 border-t border-white/80 bg-white/60 backdrop-blur-xl">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-[13px] text-[#475569]">
          <div className="space-y-1">
            <p className="font-semibold text-[#0F172A]">
              ChargeWise — Go farther. Charge smarter.
            </p>
            <p className="text-[#64748B]">
              Verified station provenance & deterministic trip planning across India. Live charger occupancy is never fabricated.
            </p>
          </div>
          <div className="flex flex-wrap gap-5 font-medium text-[#334155]">
            <Link to="/stations" className="hover:text-[#2563EB] transition-colors inline-flex items-center min-h-[44px]">
              Station Explorer
            </Link>
            <Link to="/plan" className="hover:text-[#2563EB] transition-colors inline-flex items-center min-h-[44px]">
              Trip Planner
            </Link>
            <Link to="/trip-history" className="hover:text-[#2563EB] transition-colors inline-flex items-center min-h-[44px]">
              Trip History
            </Link>
          </div>
          <p className="text-[12px] text-[#94A3B8]">Built by Sam · <a className="hover:text-[#2563EB]" href="https://github.com/r-samarth/ChargeWise" target="_blank" rel="noreferrer">Open source</a></p>
        </div>
      </footer>
    </div>
  );
}
