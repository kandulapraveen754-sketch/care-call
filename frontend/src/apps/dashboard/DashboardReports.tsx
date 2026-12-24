import { useState } from "react";
import {
  CheckCircle2,
  Database,
  Inbox,
  Loader2,
  MessageSquarePlus,
  Search,
  Send,
  ShieldAlert,
} from "lucide-react";
import { ApiError } from "@/shared/api/client";
import { submitWitnessReport } from "@/shared/api/incidents";
import { analyzeWitnessConflicts } from "@/shared/api/operations";
import type { EmergencyCategory } from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EmptyState } from "@/shared/components/EmptyState";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import {
  IntelligencePanel,
  type IntelligenceStatusBanner,
} from "./components/IntelligencePanel";
import { useDashboardContext } from "./DashboardContext";

type ReportFilter = "all" | EmergencyCategory;

export function DashboardReports() {
  const {
    incidents,
    selectedIncidentId,
    setSelectedIncidentId,
    selectedDetail,
    detailError,
    incidentError,
    loadingData,
    syncAll,
    recordEvent,
  } = useDashboardContext();

  const [filter, setFilter] = useState<ReportFilter>("all");
  const [query, setQuery] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [autoBanner, setAutoBanner] = useState<IntelligenceStatusBanner | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [newCategory, setNewCategory] = useState<EmergencyCategory>("medical");
  const [newStatement, setNewStatement] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [savingWitness, setSavingWitness] = useState(false);
  const [witnessFeedback, setWitnessFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const items = (incidents?.items ?? []).filter((item) => {
    const matchesCategory = filter === "all" || item.category === filter;
    const normalizedQuery = query.trim().toLowerCase();
    const matchesText =
      !normalizedQuery ||
      item.description.toLowerCase().includes(normalizedQuery) ||
      item.id.toLowerCase().includes(normalizedQuery) ||
      (item.location_text ?? "").toLowerCase().includes(normalizedQuery);
    return matchesCategory && matchesText;
  });

  const selectedIncident =
    incidents?.items.find((item) => item.id === selectedIncidentId) ?? null;

  const handleRunAnalysis = async () => {
    if (!selectedIncidentId) return;
    setAnalyzing(true);
    setAiError(null);
    setAutoBanner({
      state: "processing",
      message: "Running evidence analysis across all linked witness reports…",
    });
    try {
      const res = await analyzeWitnessConflicts(selectedIncidentId);
      setAutoBanner({
        state: "success",
        message: `Manual analysis saved: ${res.data.conflict_count} conflict(s), ${res.data.consistent_facts?.length ?? 0} consistent fact(s), ${res.data.duplicate_reports?.length ?? 0} duplicate flag(s).`,
      });
      recordEvent(
        "AI Intelligence",
        "Evidence analysis persisted",
        `${res.data.conflict_count} conflict(s), ${res.data.consistent_facts?.length ?? 0} consistent fact(s), ${res.data.duplicate_reports?.length ?? 0} duplicate flag(s), confidence: ${res.data.confidence_label ?? "n/a"}`,
        res.data.conflict_count > 0 ? "ember" : "emerald",
      );
      await syncAll();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.detail
          : "Unable to run AI evidence analysis.";
      setAiError(message);
      setAutoBanner({
        state: "error",
        message,
      });
      recordEvent("AI Intelligence", "Analysis failed", message, "coral");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAddWitness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncidentId) return;
    if (newStatement.trim().length < 5) {
      setWitnessFeedback({
        ok: false,
        message: "Witness statement must be at least 5 characters.",
      });
      return;
    }

    setSavingWitness(true);
    setWitnessFeedback(null);
    setAiError(null);
    setAutoBanner({
      state: "processing",
      message: "Saving witness report and auto-running conflict assessment across all linked reports…",
    });
    try {
      const saved = await submitWitnessReport(selectedIncidentId, {
        category: newCategory,
        statement: newStatement.trim(),
        location_text: newLocation.trim() || undefined,
      });
      setNewStatement("");
      setNewLocation("");
      setShowAddForm(false);

      const autoStatus = saved.data.auto_analysis_status;
      const latest = saved.data.conflict_assessment;
      if (autoStatus === "completed" && latest) {
        setWitnessFeedback({
          ok: true,
          message: `Witness WR-${saved.data.id.slice(0, 8)} saved — assessment auto-updated (${latest.conflict_count} conflict(s), ${latest.consistent_facts?.length ?? 0} consistent fact(s)).`,
        });
        setAutoBanner({
          state: "success",
          message: `Auto-analysis completed for WR-${saved.data.id.slice(0, 8)}: ${latest.conflict_count} conflict(s), ${latest.consistent_facts?.length ?? 0} consistent fact(s), ${latest.duplicate_reports?.length ?? 0} duplicate flag(s), confidence ${latest.confidence_label ?? "n/a"}.`,
        });
        recordEvent(
          "AI Auto-Analysis",
          "Witness-triggered assessment saved",
          `WR-${saved.data.id.slice(0, 8)} → ${latest.conflict_count} conflict(s), ${latest.consistent_facts?.length ?? 0} consistent fact(s).`,
          latest.conflict_count > 0 ? "ember" : "emerald",
        );
      } else if (autoStatus === "failed") {
        const errDetail =
          saved.data.auto_analysis_error ??
          "Automatic re-analysis failed. You can retry manually.";
        setWitnessFeedback({
          ok: false,
          message: `Witness WR-${saved.data.id.slice(0, 8)} saved, but auto-analysis failed: ${errDetail}`,
        });
        setAutoBanner({
          state: "error",
          message: errDetail,
        });
        recordEvent("AI Auto-Analysis", "Auto-analysis failed", errDetail, "coral");
      } else {
        setWitnessFeedback({
          ok: true,
          message: `Witness report WR-${saved.data.id.slice(0, 8)} saved to PostgreSQL.`,
        });
        setAutoBanner(null);
      }

      recordEvent(
        "POST /witness-reports",
        "Witness report added",
        `Linked WR-${saved.data.id.slice(0, 8)} to INC-${selectedIncidentId.slice(0, 8)}.`,
        "emerald",
      );
      await syncAll();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.detail : "Failed to save witness report.";
      setWitnessFeedback({
        ok: false,
        message: msg,
      });
      setAutoBanner({
        state: "error",
        message: `Witness report was not saved: ${msg}`,
      });
    } finally {
      setSavingWitness(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ash-100">
            Witness Reports &amp; AI Incident Intelligence
          </h1>
          <p className="mt-1 text-xs text-ash-400">
            Link multiple witness observations to a single incident and run
            evidence-based contradiction, duplicate, and missing-information analysis.
          </p>
        </div>

        <span className="inline-flex items-center gap-2 rounded-full border border-charcoal-700 bg-charcoal-900 px-3 py-1 font-mono text-[11px] text-ash-300">
          {loadingData && !incidents ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" aria-hidden="true" />
          ) : (
            <Database className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          )}
          <span>
            source: {loadingData && !incidents ? "loading…" : (incidents?.source ?? "unavailable")}
          </span>
        </span>
      </div>

      {/* 3-Column Full-Width Operations Workspace */}
      <div className="grid grid-cols-12 gap-4">
        {/* Left: Select Incident */}
        <section className="col-span-12 flex flex-col overflow-hidden rounded-2xl border border-charcoal-800 bg-charcoal-900 xl:col-span-3">
          <div className="space-y-2.5 border-b border-charcoal-800 p-3.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-200">
              Incidents ({items.length})
            </h2>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ash-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ID or landmark…"
                aria-label="Search incidents"
                className="w-full rounded-lg border border-charcoal-750 bg-charcoal-950 py-1.5 pl-8 pr-2.5 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setFilter("all")}
                className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                  filter === "all"
                    ? "bg-charcoal-750 text-ash-100"
                    : "text-ash-400 hover:text-ash-200"
                }`}
              >
                All
              </button>
              {EMERGENCY_DOMAINS.map((domain) => (
                <button
                  key={domain.id}
                  type="button"
                  onClick={() => setFilter(domain.id)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                    filter === domain.id
                      ? `${domain.accentBg} ${domain.accentText}`
                      : "text-ash-400 hover:text-ash-200"
                  }`}
                >
                  {domain.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[620px] flex-1 overflow-y-auto p-3">
            {loadingData && !incidents ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-violet-500/30 bg-violet-500/5 p-5 text-center">
                <Loader2 className="mb-2 h-5 w-5 animate-spin text-violet-400" aria-hidden="true" />
                <p className="text-xs font-medium text-violet-200">Loading incidents…</p>
                <p className="mt-1 text-[11px] text-ash-400">
                  Fetching persisted records from PostgreSQL.
                </p>
              </div>
            ) : incidentError ? (
              <EmptyState
                icon={<ShieldAlert className="h-5 w-5 text-coral-400" />}
                badge="Error"
                title="Could not load incidents"
                description={incidentError}
              />
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Inbox className="h-5 w-5 text-coral-400" />}
                badge="0 Incidents"
                title="No incidents stored"
                description="Submit a report in the Citizen App to inspect linked witness accounts here."
              />
            ) : (
              <ul className="space-y-2">
                {items.map((item) => {
                  const selected = item.id === selectedIncidentId;
                  const meta = EMERGENCY_DOMAINS.find((d) => d.id === item.category);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedIncidentId(item.id);
                          setAiError(null);
                          setAutoBanner(null);
                          setWitnessFeedback(null);
                        }}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          selected
                            ? "border-violet-500/50 bg-violet-500/12"
                            : "border-charcoal-800 bg-charcoal-950/60 hover:border-charcoal-700"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className={`inline-flex items-center gap-1 font-semibold ${meta?.accentText ?? "text-ash-200"}`}>
                            <EmergencyIcon category={item.category} className="h-3.5 w-3.5" />
                            <span>INC-{item.id.slice(0, 8)}</span>
                          </span>
                          <span className="font-mono text-[10px] text-emerald-300">
                            {item.status}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-ash-200">
                          {item.description}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Center: Linked Witness Reports */}
        <section className="col-span-12 space-y-4 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-4 xl:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ash-100">
                Linked Witness Reports ({selectedDetail?.witness_reports.length ?? 0})
              </h2>
              <p className="text-[11px] text-ash-400">
                {selectedIncident
                  ? `INC-${selectedIncident.id.slice(0, 8)} • ${selectedIncident.category}`
                  : "Select an incident to inspect"}
              </p>
            </div>
            {selectedIncident && (
              <button
                type="button"
                onClick={() => {
                  setNewCategory(selectedIncident.category);
                  setShowAddForm((v) => !v);
                  setWitnessFeedback(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-coral-500/40 bg-coral-500/15 px-3 py-1.5 text-xs font-semibold text-coral-200 transition hover:bg-coral-500/25"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showAddForm ? "Cancel" : "Log Witness"}</span>
              </button>
            )}
          </div>

          {witnessFeedback && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                witnessFeedback.ok
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  : "border-coral-500/35 bg-coral-500/10 text-coral-200"
              }`}
            >
              {witnessFeedback.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{witnessFeedback.message}</span>
            </div>
          )}

          {showAddForm && selectedIncident && (
            <form
              onSubmit={(e) => void handleAddWitness(e)}
              className="space-y-3 rounded-xl border border-coral-500/30 bg-charcoal-950/70 p-3.5"
            >
              <div className="grid grid-cols-3 gap-1.5">
                {EMERGENCY_DOMAINS.map((domain) => (
                  <button
                    key={domain.id}
                    type="button"
                    onClick={() => setNewCategory(domain.id)}
                    className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                      newCategory === domain.id
                        ? `${domain.accentBorder} ${domain.accentBg} ${domain.accentText}`
                        : "border-charcoal-750 bg-charcoal-900 text-ash-400"
                    }`}
                  >
                    {domain.shortLabel}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                value={newStatement}
                onChange={(e) => setNewStatement(e.target.value)}
                placeholder="Witness statement (exact observations only)…"
                aria-label="New witness statement"
                className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
              />
              <input
                type="text"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder="Optional landmark / location text"
                aria-label="New witness landmark"
                className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3 py-1.5 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={savingWitness}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-coral-500 to-ember-500 px-3 py-2 text-xs font-semibold text-ash-100 transition hover:brightness-110 disabled:opacity-50"
              >
                {savingWitness ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Save Witness Report</span>
                  </>
                )}
              </button>
            </form>
          )}

          {selectedIncident && (
            <div className="rounded-xl border border-charcoal-750 bg-charcoal-950/60 p-3">
              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="text-ember-300">
                  PRIMARY [INC-{selectedIncident.id.slice(0, 8)}] •{" "}
                  {selectedIncident.category}
                </span>
                <span className="text-ash-500">
                  {new Date(selectedIncident.created_at).toLocaleTimeString()}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-ash-100">
                {selectedIncident.description}
              </p>
              {selectedIncident.location_text && (
                <p className="mt-1 text-[11px] text-ash-400">
                  Location: {selectedIncident.location_text}
                </p>
              )}
            </div>
          )}

          {selectedDetail && selectedDetail.witness_reports.length > 0 ? (
            <ul className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
              {selectedDetail.witness_reports.map((wr) => (
                <li
                  key={wr.id}
                  className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="text-violet-300">
                      [WR-{wr.id.slice(0, 8)}] • {wr.category}
                    </span>
                    <span className="text-ash-500">
                      {new Date(wr.reported_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ash-200">
                    {wr.statement}
                  </p>
                  {wr.location_text && (
                    <p className="mt-1 text-[11px] text-ash-400">
                      Location: {wr.location_text}
                    </p>
                  )}
                  {wr.latitude !== null && wr.longitude !== null && (
                    <p className="mt-0.5 font-mono text-[10px] text-emerald-300">
                      GPS: {wr.latitude.toFixed(5)}, {wr.longitude.toFixed(5)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<Inbox className="h-5 w-5 text-ash-500" />}
              badge="0 Witnesses"
              title="No linked witness reports"
              description="Add witness reports from the Citizen Incident Room or using the Log Witness button above."
            />
          )}
        </section>

        {/* Right: AI Incident Intelligence & Conflict Detection */}
        <section className="col-span-12 max-h-[700px] overflow-y-auto rounded-2xl border border-violet-500/25 bg-charcoal-900 p-4 xl:col-span-5">
          <IntelligencePanel
            assessment={selectedDetail?.conflict_assessment ?? null}
            history={selectedDetail?.assessment_history ?? []}
            assessmentCount={selectedDetail?.assessment_count}
            analyzing={analyzing || savingWitness}
            disabled={!selectedIncidentId}
            error={aiError ?? detailError}
            statusBanner={autoBanner}
            onRunAnalysis={() => void handleRunAnalysis()}
          />
        </section>
      </div>
    </div>
  );
}
