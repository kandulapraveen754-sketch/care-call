import { ArrowUpRight, LogIn, Monitor, ShieldAlert, Smartphone, UserCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/shared/auth/AuthContext";
import { BrandMark, CARECALL_TAGLINE } from "@/shared/components/BrandMark";
import { ConnectionBadge } from "@/shared/components/ConnectionBadge";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { useBackendStatus } from "@/shared/hooks/useBackendStatus";

export function LandingPage() {
  const { connection, health, capabilities, latencyMs, errorMessage, refresh } =
    useBackendStatus();
  const { user, profile } = useAuth();

  const readyCount = capabilities.filter(
    (c) =>
      c.status === "ready" &&
      (c.key !== "dispatch_gateway" || c.mode === "production"),
  ).length;

  return (
    <div className="carecall-ambient min-h-screen text-ash-100">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-6 py-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-charcoal-800 pb-6">
          <BrandMark size="md" showTagline />
          <div className="flex items-center gap-2.5">
            <ConnectionBadge
              state={connection}
              latencyMs={latencyMs}
              onRefresh={() => void refresh()}
            />
            <Link
              to="/auth"
              className="inline-flex items-center gap-1.5 rounded-full border border-charcoal-700 bg-charcoal-900 px-3.5 py-1.5 text-xs font-medium text-ash-200 transition hover:border-violet-500/45 hover:text-ash-100"
            >
              {user ? (
                <>
                  <UserCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>{profile?.role ?? "account"}</span>
                </>
              ) : (
                <>
                  <LogIn className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                  <span>Sign In</span>
                </>
              )}
            </Link>
          </div>
        </header>

        <main className="flex flex-1 flex-col justify-center py-12">
          <div className="max-w-3xl">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              <span>{CARECALL_TAGLINE}</span>
              <span className="text-charcoal-600">•</span>
              <span className="font-mono text-ash-200">
                {health ? `API v${health.version}` : "API offline"}
              </span>
            </div>

            <h1 className="text-4xl font-semibold tracking-tight text-ash-100 sm:text-5xl">
              Two purpose-built interfaces for{" "}
              <span className="bg-gradient-to-r from-coral-400 via-ember-400 to-violet-400 bg-clip-text text-transparent">
                emergency coordination
              </span>
            </h1>

            <p className="mt-4 max-w-2xl text-base leading-relaxed text-ash-300">
              Launch the dedicated mobile Citizen App or the desktop Coordination
              Dashboard. Both share the same FastAPI REST contract with honest status
              reporting and zero simulated incidents.
            </p>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-2">
            <Link
              to="/citizen"
              className="group relative overflow-hidden rounded-2xl border border-charcoal-700 bg-charcoal-900/90 p-7 transition duration-200 hover:border-coral-500/50 hover:bg-charcoal-850 hover:shadow-glow-coral"
            >
              <div className="absolute right-0 top-0 h-32 w-32 rounded-full bg-coral-500/10 blur-2xl transition group-hover:bg-coral-500/20" />
              <div className="relative flex items-start justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-coral-500/35 bg-coral-500/15 text-coral-400">
                  <Smartphone className="h-6 w-6" aria-hidden="true" />
                </div>
                <ArrowUpRight
                  className="h-5 w-5 text-ash-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-coral-400"
                  aria-hidden="true"
                />
              </div>
              <h2 className="relative mt-6 text-xl font-semibold text-ash-100">
                Citizen Mobile App
              </h2>
              <p className="relative mt-2 text-sm leading-relaxed text-ash-400">
                Bottom-tab mobile app featuring SOS access, Accident / Fire / Medical
                reporting, real browser GPS sharing, safety checklists, and a live
                incident room.
              </p>
              <div className="relative mt-5 inline-flex flex-wrap items-center gap-2 font-mono text-xs text-coral-300">
                <span>/citizen</span>
                <span className="text-charcoal-600">•</span>
                <span>report • incident • safety</span>
              </div>
            </Link>

            <Link
              to="/dashboard"
              className="group relative overflow-hidden rounded-2xl border border-charcoal-700 bg-charcoal-900/90 p-7 transition duration-200 hover:border-violet-500/50 hover:bg-charcoal-850 hover:shadow-glow-violet"
            >
              <div className="absolute right-0 top-0 h-32 w-32 rounded-full bg-violet-500/10 blur-2xl transition group-hover:bg-violet-500/20" />
              <div className="relative flex items-start justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-violet-500/35 bg-violet-500/15 text-violet-400">
                  <Monitor className="h-6 w-6" aria-hidden="true" />
                </div>
                <ArrowUpRight
                  className="h-5 w-5 text-ash-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-violet-400"
                  aria-hidden="true"
                />
              </div>
              <h2 className="relative mt-6 text-xl font-semibold text-ash-100">
                Desktop Coordination Dashboard
              </h2>
              <p className="relative mt-2 text-sm leading-relaxed text-ash-400">
                Sidebar operations console with overview metrics, live incident map,
                witness reports, AI intelligence boundary, session timeline, and Rescue
                Relay tasks.
              </p>
              <div className="relative mt-5 inline-flex flex-wrap items-center gap-2 font-mono text-xs text-violet-300">
                <span>/dashboard</span>
                <span className="text-charcoal-600">•</span>
                <span>map • reports • ai • relay</span>
              </div>
            </Link>
          </div>

          <section className="mt-10 grid gap-4 sm:grid-cols-3">
            {EMERGENCY_DOMAINS.map((domain) => (
              <div
                key={domain.id}
                className="rounded-xl border border-charcoal-800 bg-charcoal-900/75 p-4"
              >
                <div className="flex items-center gap-2.5">
                  <span className={domain.accentText}>
                    <EmergencyIcon category={domain.id} className="h-4 w-4" />
                  </span>
                  <span className="text-sm font-medium text-ash-100">{domain.label}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-ash-400">
                  {domain.description}
                </p>
              </div>
            ))}
          </section>

          <section className="mt-8 rounded-2xl border border-ember-500/25 bg-ember-500/5 p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-ember-400" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-ash-100">
                    Honest Data &amp; Dispatch Mode
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-ash-300">
                    No fake incidents, fake helpers, or fabricated dispatch confirmations
                    are displayed anywhere in CareCall.
                    {errorMessage ? ` Status detail: ${errorMessage}` : ""}
                  </p>
                </div>
              </div>
              {capabilities.length > 0 && (
                <div className="shrink-0 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs text-emerald-300">
                  {readyCount}/{capabilities.length} subsystems ready
                </div>
              )}
            </div>
          </section>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-charcoal-800 pt-5 text-xs text-ash-500">
          <span>CareCall • {CARECALL_TAGLINE}</span>
          <span className="font-mono">Shared API prefix: /api/v1</span>
        </footer>
      </div>
    </div>
  );
}
