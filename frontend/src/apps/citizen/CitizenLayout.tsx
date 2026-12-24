import {
  FileWarning,
  Home,
  Monitor,
  Radio,
  ShieldCheck,
  UserCircle2,
  Users,
} from "lucide-react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/shared/auth/AuthContext";
import { BrandMark } from "@/shared/components/BrandMark";
import { ConnectionBadge } from "@/shared/components/ConnectionBadge";
import { CitizenProvider, useCitizenContext } from "./CitizenContext";

const MOBILE_NAV_ITEMS = [
  { to: "/citizen", label: "Home", icon: Home, end: true },
  { to: "/citizen/report", label: "Report", icon: FileWarning, end: false },
  { to: "/citizen/incident", label: "Incident", icon: Radio, end: false },
  { to: "/citizen/helper", label: "Helper", icon: Users, end: false },
  { to: "/citizen/safety", label: "Safety", icon: ShieldCheck, end: false },
];

function CitizenShellInner() {
  const { backend } = useCitizenContext();
  const { user, profile } = useAuth();

  return (
    <div className="carecall-ambient h-dvh overflow-hidden bg-charcoal-950 text-ash-100 md:flex md:items-center md:justify-center md:px-6 md:py-4">
      <div className="flex h-full w-full flex-col overflow-hidden bg-charcoal-950 md:h-[min(820px,calc(100dvh-2rem))] md:max-w-[420px] md:rounded-[2.25rem] md:border md:border-charcoal-700 md:shadow-[0_24px_80px_-20px_rgba(0,0,0,0.85)]">
        {/* Mobile top app bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-charcoal-800 bg-charcoal-900/95 px-4 py-3 backdrop-blur">
          <Link to="/" aria-label="Back to CareCall launcher" className="shrink-0">
            <BrandMark size="sm" />
          </Link>

          <div className="flex items-center gap-2">
            <ConnectionBadge
              compact
              state={backend.connection}
              latencyMs={backend.latencyMs}
              onRefresh={() => void backend.refresh()}
            />
            <Link
              to="/auth"
              title={user ? `${user.email ?? "Account"} (${profile?.role ?? "user"})` : "Sign In / Create Account"}
              aria-label={user ? "Manage account" : "Sign in"}
              className={`relative inline-flex h-8 w-8 items-center justify-center rounded-full border bg-charcoal-850 transition ${
                user
                  ? "border-emerald-500/45 text-emerald-300"
                  : "border-charcoal-700 text-ash-300 hover:border-violet-500/45"
              }`}
            >
              <UserCircle2 className="h-4 w-4" aria-hidden="true" />
              {user && (
                <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-charcoal-900" />
              )}
            </Link>
            <Link
              to="/dashboard"
              title="Open Desktop Coordination Dashboard"
              aria-label="Open Desktop Coordination Dashboard"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-charcoal-700 bg-charcoal-850 text-violet-300 transition hover:border-violet-500/45 hover:bg-charcoal-800"
            >
              <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </header>

        {/* Scrollable mobile viewport */}
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 pb-8">
          <Outlet />
        </main>

        {/* Persistent mobile bottom tab navigation */}
        <nav
          aria-label="Citizen app navigation"
          className="z-20 grid shrink-0 grid-cols-5 border-t border-charcoal-800 bg-charcoal-900/95 px-1.5 pb-2 pt-2 backdrop-blur"
        >
          {MOBILE_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[11px] font-medium transition ${
                  isActive
                    ? "bg-charcoal-800 text-ash-100"
                    : "text-ash-400 hover:bg-charcoal-850 hover:text-ash-200"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`flex h-6 w-10 items-center justify-center rounded-full transition ${
                      isActive ? "bg-coral-500/15 text-coral-400" : ""
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}

export function CitizenLayout() {
  return (
    <CitizenProvider>
      <CitizenShellInner />
    </CitizenProvider>
  );
}
