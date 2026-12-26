import {
  Activity,
  Clock,
  FileText,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Map as MapIcon,
  RefreshCw,
  Route,
  Smartphone,
  Sparkles,
  UserCheck,
  Users,
} from "lucide-react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/shared/auth/AuthContext";
import { BrandMark, CARECALL_TAGLINE } from "@/shared/components/BrandMark";
import { ConnectionBadge } from "@/shared/components/ConnectionBadge";
import { DashboardProvider, useDashboardContext } from "./DashboardContext";

const OPS_NAV = [
  { to: "/dashboard", label: "Command Overview", icon: LayoutDashboard, accent: "text-violet-400", end: true },
  { to: "/dashboard/map", label: "Incident Map", icon: MapIcon, accent: "text-emerald-400", end: false },
  { to: "/dashboard/reports", label: "Witness & Conflicts", icon: FileText, accent: "text-coral-400", end: false },
  { to: "/dashboard/intelligence", label: "AI Intelligence", icon: Sparkles, accent: "text-violet-300", end: false },
  { to: "/dashboard/timeline", label: "Live Timeline", icon: Clock, accent: "text-ember-400", end: false },
  { to: "/dashboard/relay", label: "Rescue Relay", icon: Route, accent: "text-emerald-300", end: false },
  { to: "/dashboard/helpers", label: "Helper Availability", icon: Users, accent: "text-ember-300", end: false },
];

function DashboardShellInner() {
  const { backend, realtime, loadingData, syncAll, stats } = useDashboardContext();
  const { user, profile, requireAuth, signOut } = useAuth();
  const readyCount = backend.capabilities.filter(
    (c) =>
      c.status === "ready" &&
      (c.key !== "dispatch_gateway" || c.mode === "production"),
  ).length;

  return (
    <div className="flex min-h-screen w-full bg-charcoal-950 text-ash-100">
      {/* Persistent Full-Height Left Navigation Sidebar */}
      <aside className="sticky top-0 flex h-screen w-60 xl:w-64 shrink-0 flex-col border-r border-charcoal-800 bg-charcoal-900">
        <div className="border-b border-charcoal-800 px-4 py-4">
          <BrandMark size="md" />
          <p className="mt-2 text-[11px] font-medium text-ash-400">
            {CARECALL_TAGLINE}
          </p>
        </div>

        <nav
          aria-label="Operations dashboard navigation"
          className="flex-1 space-y-1 overflow-y-auto px-2.5 py-4"
        >
          <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-ash-500">
            Operations
          </div>

          {OPS_NAV.map(({ to, label, icon: Icon, accent, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
                  isActive
                    ? "border-violet-500/35 bg-violet-500/12 text-ash-100 shadow-[inset_2px_0_0_#A052F5]"
                    : "border-transparent text-ash-400 hover:bg-charcoal-850 hover:text-ash-200"
                }`
              }
            >
              <Icon className={`h-4 w-4 shrink-0 ${accent}`} aria-hidden="true" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}

          <div className="px-3 pb-1.5 pt-6 text-[10px] font-semibold uppercase tracking-[0.16em] text-ash-500">
            Switch App
          </div>
          <Link
            to="/citizen"
            className="flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13px] font-medium text-ash-400 transition hover:bg-charcoal-850 hover:text-coral-300"
          >
            <Smartphone className="h-4 w-4 shrink-0 text-coral-400" aria-hidden="true" />
            <span>Citizen Mobile App</span>
          </Link>
          <Link
            to="/"
            className="flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13px] font-medium text-ash-400 transition hover:bg-charcoal-850 hover:text-ash-200"
          >
            <Home className="h-4 w-4 shrink-0 text-ember-400" aria-hidden="true" />
            <span>Platform Launcher</span>
          </Link>
        </nav>

        <div className="border-t border-charcoal-800 p-3">
          <div className="rounded-xl border border-charcoal-750 bg-charcoal-850 p-3 text-xs">
            <div className="flex items-center justify-between text-ash-300">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Activity className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Subsystems</span>
              </span>
              <span className="font-mono text-[11px] text-emerald-300">
                {backend.capabilities.length > 0
                  ? `${readyCount}/${backend.capabilities.length}`
                  : "—"}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-ash-500">
              <span>API /api/v1</span>
              <span>
                data: {loadingData && !stats ? "loading…" : (stats?.source ?? "unavailable")}
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Full-Width Operations Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-charcoal-800 bg-charcoal-900/95 px-5 py-3 backdrop-blur">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-charcoal-700 bg-charcoal-850 px-2.5 py-1 font-mono text-[11px] text-ash-300">
              <span className="h-1.5 w-1.5 rounded-full bg-ember-400" aria-hidden="true" />
              <span>{backend.health?.environment ?? "development"}</span>
            </span>
            <span className="hidden text-xs text-ash-500 xl:inline">
              Desktop Coordination Console • Shared CareCall data contract
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <ConnectionBadge
              state={backend.connection}
              latencyMs={backend.latencyMs}
              onRefresh={() => void syncAll()}
            />
            <span
              title={
                realtime.status === "live"
                  ? "Subscribed to Supabase Realtime (postgres_changes). Strict RLS remains enabled."
                  : "Using 15s backend-confirmed auto-refresh fallback while Realtime connects or waits for sign-in."
              }
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] sm:inline-flex ${
                realtime.status === "live"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : realtime.status === "reconnecting" || realtime.status === "connecting"
                    ? "border-violet-500/35 bg-violet-500/10 text-violet-300"
                    : "border-ember-500/35 bg-ember-500/10 text-ember-300"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  realtime.status === "live"
                    ? "bg-emerald-400"
                    : realtime.status === "reconnecting" || realtime.status === "connecting"
                      ? "bg-violet-400 animate-pulse"
                      : "bg-ember-400"
                }`}
              />
              <span>
                {realtime.status === "live"
                  ? "Realtime"
                  : realtime.status === "fallback"
                    ? "Sync 15s"
                    : realtime.status === "reconnecting"
                      ? "Reconnecting"
                      : "Connecting"}
              </span>
            </span>
            {user ? (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-200">
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="max-w-[140px] truncate font-mono">
                  {profile?.role ?? "user"}
                </span>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  aria-label="Sign out"
                  title="Sign out"
                  className="ml-1 rounded p-0.5 text-ash-300 hover:bg-charcoal-800 hover:text-coral-300"
                >
                  <LogOut className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <Link
                to="/auth?next=%2Fdashboard"
                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 transition hover:bg-violet-500/25"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => void syncAll()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-1.5 text-xs font-medium text-ash-200 transition hover:border-emerald-500/40 hover:text-ash-100"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Sync All</span>
            </button>
          </div>
        </header>

        <main className="w-full flex-1 overflow-y-auto px-5 py-4">
          {!user && !requireAuth && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-charcoal-750 bg-charcoal-900/90 px-3.5 py-2 text-[11px] text-ash-400">
              <span>
                Local dev mode (<span className="font-mono text-ash-300">REQUIRE_AUTH=false</span>) — sign in to verify coordinator role restrictions.
              </span>
              <Link to="/auth?next=%2Fdashboard" className="font-medium text-violet-300 hover:text-violet-200">
                Sign In →
              </Link>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function DashboardLayout() {
  return (
    <DashboardProvider>
      <DashboardShellInner />
    </DashboardProvider>
  );
}
