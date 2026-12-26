import { useState } from "react";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Play, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "@/shared/api/client";
import { analyzeTriage } from "@/shared/api/incidents";
import type { EmergencyCategory } from "@/shared/api/types";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { useDashboardContext } from "./DashboardContext";

export function DashboardIntelligence() {
  const { backend, stats, recordEvent } = useDashboardContext();
  const [category, setCategory] = useState<EmergencyCategory>("medical");
  const [sampleText, setSampleText] = useState("");
  const [testing, setTesting] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    ok: boolean;
    status: number;
    message: string;
  } | null>(null);

  const aiCap = backend.capabilities.find((c) => c.key === "ai_triage");
  const evidenceCap = backend.capabilities.find((c) => c.key === "evidence_intelligence");

  const handleProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sampleText.trim().length < 5) return;

    setTesting(true);
    setProbeResult(null);
    try {
      await analyzeTriage({ category, description: sampleText.trim() });
      setProbeResult({
        ok: true,
        status: 200,
        message: "AI triage endpoint returned a live response.",
      });
      recordEvent(
        "POST /triage/analyze",
        "AI triage probe succeeded",
        "Provider returned a live response.",
        "emerald",
      );
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      const message =
        err instanceof ApiError
          ? err.detail
          : "Unable to reach /api/v1/triage/analyze.";
      setProbeResult({ ok: false, status, message });
      recordEvent(
        "POST /triage/analyze",
        `AI triage returned HTTP ${status || "ERR"}`,
        message,
        "ember",
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ash-100">
          AI Incident Intelligence
        </h1>
        <p className="mt-1 text-sm text-ash-400">
          Active deterministic evidence-rules engine (auto-triggered on witness reports)
          alongside the unconfigured external LLM triage boundary.
        </p>
      </div>

      {/* Active Deterministic Evidence Engine Card */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-violet-500/35 bg-violet-500/10 p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-300" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ash-100">
              Evidence Rules Engine (Active)
            </h2>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                evidenceCap?.status === "ready"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : evidenceCap?.status === "degraded"
                    ? "border-coral-500/40 bg-coral-500/10 text-coral-300"
                    : "border-ember-500/40 bg-ember-500/10 text-ember-300"
              }`}
            >
              {evidenceCap?.status === "ready"
                ? "ready • deterministic_evidence_v1"
                : (evidenceCap?.status ?? "not_configured")}
            </span>
          </div>
          <p className="text-xs text-ash-300">
            {evidenceCap?.description ??
              "Automatically compares all linked witness reports for contradictions, consistent facts, duplicates, and missing information — no external LLM configured."}
          </p>
          <p className="font-mono text-[11px] text-ash-400">
            Persisted incidents: {stats?.total_incidents ?? "—"} • Witness reports:{" "}
            {stats?.witness_reports ?? "—"} • Latest conflicts across incidents:{" "}
            {stats?.detected_conflicts ?? "—"}
          </p>
        </div>
        <Link
          to="/dashboard/reports"
          className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/45 bg-violet-500/20 px-4 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/30"
        >
          <span>Open Evidence Workspace</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </section>

      <div className="grid grid-cols-12 gap-5">
        {/* Status & Capability Guardrails */}
        <section className="col-span-5 space-y-4 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ash-100">External LLM Triage</h2>
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                aiCap?.status === "ready"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : aiCap?.status === "degraded"
                    ? "border-coral-500/40 bg-coral-500/10 text-coral-300"
                    : "border-ember-500/35 bg-ember-500/10 text-ember-300"
              }`}
            >
              {aiCap?.status ?? "not_configured"}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-ash-400">
            {aiCap?.description ??
              "Start the FastAPI backend to inspect AI triage configuration."}
          </p>

          <div className="space-y-2 border-t border-charcoal-800 pt-4 text-xs">
            <div className="font-semibold uppercase tracking-wider text-ash-500 text-[10px]">
              Required Before Live Triage
            </div>
            {[
              "Set AI_PROVIDER_API_KEY in backend/.env",
              "Wire a verified provider adapter in backend/app/services/ai_triage.py",
              "Define human-in-the-loop review rules before displaying severity output",
              "Log model version and audit trail alongside every triage recommendation",
            ].map((item) => (
              <div
                key={item}
                className="flex items-start gap-2 rounded-xl border border-charcoal-800 bg-charcoal-950/60 px-3 py-2 text-ash-300"
              >
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-400" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Honest Endpoint Verification Form */}
        <section className="col-span-7 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-5">
          <h2 className="text-sm font-semibold text-ash-100">
            Verify Triage Endpoint Behavior
          </h2>
          <p className="mt-1 text-xs text-ash-400">
            Calls the real <span className="font-mono text-ash-300">POST /api/v1/triage/analyze</span>{" "}
            endpoint and renders its exact response status.
          </p>

          <form onSubmit={(e) => void handleProbe(e)} className="mt-4 space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {EMERGENCY_DOMAINS.map((domain) => (
                <button
                  key={domain.id}
                  type="button"
                  onClick={() => setCategory(domain.id)}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                    category === domain.id
                      ? `${domain.accentBorder} ${domain.accentBg} ${domain.accentText}`
                      : "border-charcoal-750 bg-charcoal-950 text-ash-400 hover:text-ash-200"
                  }`}
                >
                  {domain.shortLabel}
                </button>
              ))}
            </div>

            <div>
              <label
                htmlFor="triage-probe-text"
                className="mb-1.5 block text-xs font-medium text-ash-200"
              >
                Test prompt (validated, never stored)
              </label>
              <textarea
                id="triage-probe-text"
                rows={4}
                value={sampleText}
                onChange={(e) => setSampleText(e.target.value)}
                placeholder="Enter at least 5 characters to probe POST /api/v1/triage/analyze..."
                className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3.5 py-2.5 text-sm text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
              />
            </div>

            <button
              type="submit"
              disabled={testing || sampleText.trim().length < 5}
              className="inline-flex items-center gap-2 rounded-xl border border-violet-500/45 bg-violet-500/15 px-4 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{testing ? "Calling Endpoint…" : "Probe /triage/analyze"}</span>
            </button>
          </form>

          {probeResult && (
            <div
              role="status"
              className={`mt-4 flex items-start gap-3 rounded-xl border p-4 text-xs leading-relaxed ${
                probeResult.ok
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-ember-500/40 bg-ember-500/10 text-ember-200"
              }`}
            >
              {probeResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ember-400" />
              )}
              <div>
                <div className="font-semibold text-ash-100">
                  HTTP {probeResult.status || "ERROR"}
                </div>
                <p className="mt-0.5">{probeResult.message}</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
