import { useState } from "react";
import {
  AlertTriangle,
  ChevronRight,
  Crosshair,
  MapPin,
  PhoneCall,
  ShieldCheck,
  X,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { CARECALL_TAGLINE } from "@/shared/components/BrandMark";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { SAFETY_TIPS } from "@/shared/constants/safetyTips";
import { useCitizenContext } from "./CitizenContext";

export function CitizenHome() {
  const navigate = useNavigate();
  const { backend, geo } = useCitizenContext();
  const [sosModalOpen, setSosModalOpen] = useState(false);

  const previewTips = SAFETY_TIPS.slice(0, 2);
  const dispatchCap = backend.capabilities.find((c) => c.key === "dispatch_gateway");
  // Never treat credentials alone or a sandbox connection as live official dispatch.
  const dispatchReady =
    dispatchCap?.status === "ready" && dispatchCap?.mode === "production";

  return (
    <div className="space-y-6">
      {/* Branding & tagline greeting */}
      <section className="space-y-1">
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-emerald-400">
          Citizen Safety Companion
        </p>
        <h1 className="text-xl font-semibold tracking-tight text-ash-100">
          {CARECALL_TAGLINE}
        </h1>
        <p className="text-xs leading-relaxed text-ash-400">
          Choose an emergency type below to prepare details or share your device GPS
          location directly from this session.
        </p>
      </section>

      {/* Primary SOS Trigger */}
      <section
        aria-label="Emergency SOS action"
        className="relative overflow-hidden rounded-3xl border border-coral-500/30 bg-gradient-to-b from-charcoal-850 to-charcoal-900 p-6 text-center"
      >
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 h-48 w-48 -translate-x-1/2 -translate-y-1/2 rounded-full bg-coral-500/15 blur-3xl"
          aria-hidden="true"
        />

        <div className="relative flex flex-col items-center">
          <button
            type="button"
            onClick={() => setSosModalOpen(true)}
            aria-label="Open SOS emergency options"
            className="group relative flex h-36 w-36 flex-col items-center justify-center rounded-full border-2 border-coral-400/70 bg-gradient-to-br from-coral-500 via-coral-600 to-ember-600 text-ash-100 shadow-sos-ring transition duration-200 hover:scale-[1.03] active:scale-[0.98]"
          >
            <span
              className="pointer-events-none absolute -inset-2 rounded-full border border-coral-400/30 animate-pulse-soft"
              aria-hidden="true"
            />
            <PhoneCall className="mb-1 h-7 w-7 text-ash-100" aria-hidden="true" />
            <span className="text-2xl font-bold tracking-[0.14em]">SOS</span>
            <span className="mt-0.5 text-[10px] font-medium uppercase tracking-wider text-ash-100/90">
              Tap for help
            </span>
          </button>

          <p className="mt-4 max-w-[260px] text-[11px] leading-relaxed text-ash-400">
            {dispatchReady
              ? "Dispatch gateway credentials detected."
              : "Live dispatch is not connected in this build. SOS opens direct emergency options without faking dispatch."}
          </p>
        </div>
      </section>

      {/* Emergency Categories */}
      <section className="space-y-3" aria-labelledby="quick-categories-heading">
        <div className="flex items-center justify-between">
          <h2
            id="quick-categories-heading"
            className="text-xs font-semibold uppercase tracking-wider text-ash-300"
          >
            Emergency Type
          </h2>
          <Link
            to="/citizen/report"
            className="text-xs font-medium text-violet-300 transition hover:text-violet-200"
          >
            Full form
          </Link>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {EMERGENCY_DOMAINS.map((domain) => (
            <button
              key={domain.id}
              type="button"
              onClick={() => navigate(`/citizen/report?type=${domain.id}`)}
              className={`group flex flex-col items-center gap-2 rounded-2xl border p-3.5 text-center transition ${domain.accentBorder} bg-charcoal-900 hover:bg-charcoal-850`}
            >
              <span
                className={`flex h-11 w-11 items-center justify-center rounded-xl border ${domain.accentBorder} ${domain.accentBg} ${domain.accentText} transition group-hover:scale-105`}
              >
                <EmergencyIcon category={domain.id} className="h-5 w-5" />
              </span>
              <span className="text-xs font-semibold text-ash-100">
                {domain.id === "road_accident" ? "Accident" : domain.shortLabel}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Real Browser Location Sharing Card */}
      <section
        aria-labelledby="location-sharing-heading"
        className="rounded-2xl border border-charcoal-750 bg-charcoal-900 p-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                geo.status === "active"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                  : "border-charcoal-700 bg-charcoal-850 text-ash-400"
              }`}
            >
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="location-sharing-heading"
                className="text-sm font-semibold text-ash-100"
              >
                Location Sharing
              </h2>
              <p className="mt-0.5 text-xs text-ash-400">
                {geo.status === "active" && geo.coords
                  ? `GPS locked (±${geo.coords.accuracyMeters}m)`
                  : geo.status === "requesting"
                    ? "Requesting device GPS..."
                    : "Device GPS is off until you enable it."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              geo.status === "active" ? geo.clearLocation() : geo.requestLocation()
            }
            className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              geo.status === "active"
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20"
                : "border-charcoal-700 bg-charcoal-850 text-ash-200 hover:border-emerald-500/40 hover:text-emerald-300"
            }`}
          >
            {geo.status === "active"
              ? "Clear"
              : geo.status === "requesting"
                ? "Locating…"
                : "Share GPS"}
          </button>
        </div>

        {geo.status === "active" && geo.coords && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 font-mono text-[11px] text-emerald-300">
            <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {geo.coords.latitude.toFixed(5)}, {geo.coords.longitude.toFixed(5)}
            </span>
          </div>
        )}

        {geo.error && (
          <p className="mt-3 rounded-xl border border-ember-500/30 bg-ember-500/10 px-3 py-2 text-xs text-ember-300">
            {geo.error}
          </p>
        )}
      </section>

      {/* Safety Tips Preview */}
      <section className="space-y-2.5" aria-labelledby="safety-tips-heading">
        <div className="flex items-center justify-between">
          <h2
            id="safety-tips-heading"
            className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ash-300"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>Safety Guidance</span>
          </h2>
          <Link
            to="/citizen/safety"
            className="inline-flex items-center gap-0.5 text-xs font-medium text-emerald-300 transition hover:text-emerald-200"
          >
            <span>View all</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="space-y-2">
          {previewTips.map((tip) => (
            <Link
              key={tip.id}
              to={`/citizen/safety?category=${tip.category}`}
              className="flex items-center justify-between gap-3 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-3.5 transition hover:border-emerald-500/35 hover:bg-charcoal-850"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-ash-100">
                  {tip.title}
                </div>
                <div className="mt-0.5 truncate text-xs text-ash-400">
                  {tip.summary}
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-ash-500" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* Accessible SOS Modal — honest, no fake dispatch */}
      {sosModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sos-dialog-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
        >
          <div className="w-full max-w-[390px] rounded-3xl border border-coral-500/40 bg-charcoal-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-coral-500/40 bg-coral-500/15 text-coral-400">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 id="sos-dialog-title" className="text-base font-semibold text-ash-100">
                    Emergency Assistance
                  </h3>
                  <p className="text-[11px] text-ash-400">No live dispatch connected</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSosModalOpen(false)}
                aria-label="Close SOS dialog"
                className="rounded-full p-1.5 text-ash-400 transition hover:bg-charcoal-800 hover:text-ash-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-ash-300">
              CareCall&apos;s backend dispatch gateway is not yet configured. No responder
              has been notified by tapping SOS. For immediate life-safety emergencies,
              place a direct phone call to local emergency services.
            </p>

            <div className="mt-5 space-y-2.5">
              <a
                href="tel:112"
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-coral-500 to-ember-500 px-4 py-3 text-sm font-semibold text-ash-100 shadow-glow-coral transition hover:brightness-110"
              >
                <PhoneCall className="h-4 w-4" aria-hidden="true" />
                <span>Call Local Emergency (112)</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  setSosModalOpen(false);
                  navigate("/citizen/report");
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-violet-500/40 bg-violet-500/15 px-4 py-3 text-sm font-medium text-violet-200 transition hover:bg-violet-500/25"
              >
                <span>Prepare Incident Report</span>
              </button>
              <button
                type="button"
                onClick={() => setSosModalOpen(false)}
                className="w-full rounded-2xl border border-charcoal-700 bg-charcoal-850 px-4 py-2.5 text-xs font-medium text-ash-300 transition hover:bg-charcoal-800"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
