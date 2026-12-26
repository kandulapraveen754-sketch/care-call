import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Inbox,
  Loader2,
  Route,
  Search,
  ShieldAlert,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { analyzeWitnessConflicts } from "@/shared/api/operations";
import { getIncidentPhotoUrl } from "@/shared/api/incidents";
import type {
  EmergencyCategory,
  IncidentSeverity,
  IncidentStatus,
} from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { DispatchPanel } from "./components/DispatchPanel";
import { IntelligencePanel } from "./components/IntelligencePanel";
import { InteractiveIncidentMap } from "./components/InteractiveIncidentMap";
import { useDashboardContext } from "./DashboardContext";

type DetailTab = "details" | "witnesses" | "timeline" | "relay" | "dispatch";
type CategoryFilter = "all" | EmergencyCategory;

export function DashboardOverview() {
  const {
    backend,
    stats,
    statsError,
    incidents,
    relayTasks,
    helpers,
    selectedIncidentId,
    setSelectedIncidentId,
    selectedDetail,
    loadingDetail,
    loadingData,
    updateSelectedIncident,
    syncAll,
    incidentError,
    geo,
    events,
    recordEvent,
  } = useDashboardContext();

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [detailTab, setDetailTab] = useState<DetailTab>("details");
  const [savingUpdate, setSavingUpdate] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleRunAi = async () => {
    if (!selectedIncidentId) return;
    setAnalyzingAi(true);
    setAiError(null);
    try {
      const res = await analyzeWitnessConflicts(selectedIncidentId);
      recordEvent(
        "AI Intelligence",
        "Evidence analysis completed",
        `${res.data.conflict_count} conflict(s), ${res.data.duplicate_reports?.length ?? 0} duplicate flag(s)`,
        res.data.conflict_count > 0 ? "ember" : "emerald",
      );
      await syncAll();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Failed to run AI analysis.");
    } finally {
      setAnalyzingAi(false);
    }
  };

  const handleFieldUpdate = async (patch: {
    status?: IncidentStatus;
    severity?: IncidentSeverity;
  }) => {
    setSavingUpdate(true);
    setUpdateFeedback(null);
    try {
      await updateSelectedIncident(patch);
      setUpdateFeedback({ ok: true, message: "Saved to PostgreSQL." });
    } catch (err) {
      setUpdateFeedback({
        ok: false,
        message: err instanceof Error ? err.message : "Failed to update incident.",
      });
    } finally {
      setSavingUpdate(false);
    }
  };

  const filteredIncidents = (incidents?.items ?? []).filter((item) => {
    const matchCategory = categoryFilter === "all" || item.category === categoryFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchSearch =
      !q ||
      item.description.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q) ||
      (item.location_text ?? "").toLowerCase().includes(q);
    return matchCategory && matchSearch;
  });

  const selectedIncident =
    incidents?.items.find((item) => item.id === selectedIncidentId) ?? null;

  const evidenceCap = backend.capabilities.find((c) => c.key === "evidence_intelligence");

  const handleToggleGeo = () => {
    if (geo.status === "active") {
      geo.clearLocation();
      recordEvent("Map", "Operator GPS cleared", "Removed browser coordinates from map.", "ember");
    } else {
      geo.requestLocation();
      recordEvent("Map", "Operator GPS requested", "Awaiting browser permission.", "emerald");
    }
  };

  const kpiCards = [
    {
      label: "Active Incidents",
      value: stats ? stats.active_incidents : "—",
      sub: stats ? `total: ${stats.total_incidents}` : "GET /incidents/stats",
      color: "text-coral-400",
      border: "border-charcoal-800 hover:border-coral-500/35",
    },
    {
      label: "Critical / High",
      value: stats ? stats.critical_or_high : "—",
      sub: "verified severity",
      color: "text-ember-400",
      border: "border-charcoal-800 hover:border-ember-500/35",
    },
    {
      label: "Witness Reports",
      value: stats ? stats.witness_reports : "—",
      sub: "persisted statements",
      color: "text-ash-100",
      border: "border-charcoal-800 hover:border-charcoal-600",
    },
    {
      label: "AI Conflicts",
      value: stats ? stats.detected_conflicts : "—",
      sub: evidenceCap?.configured ? "latest / incident" : "engine pending",
      color: "text-violet-300",
      border: "border-charcoal-800 hover:border-violet-500/35",
    },
    {
      label: "Open Relay Tasks",
      value: stats ? stats.open_relay_tasks : "—",
      sub: relayTasks?.configured ? "live board" : "storage pending",
      color: "text-emerald-300",
      border: "border-charcoal-800 hover:border-emerald-500/35",
    },
    {
      label: "Available Helpers",
      value: stats ? stats.available_helpers : "—",
      sub: helpers?.configured ? "verified roster" : "registry pending",
      color: "text-emerald-400",
      border: "border-charcoal-800 hover:border-emerald-500/35",
    },
  ];

  const relayQueued = (relayTasks?.items ?? []).filter((t) => t.status === "queued").length;
  const relayActive = (relayTasks?.items ?? []).filter((t) => t.status === "active").length;
  const relayDone = (relayTasks?.items ?? []).filter((t) => t.status === "completed").length;
  const relayPendingConsent = (relayTasks?.items ?? []).filter(
    (t) => t.status === "queued" && t.consent_status === "pending_consent",
  ).length;
  const relayHelperName = (id: string | null) =>
    id ? (helpers?.items.find((h) => h.id === id)?.display_name ?? id.slice(0, 8)) : "Unassigned";

  return (
    <div className="space-y-4">
      {/* Top Overview Heading + Honest Source Tag */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ash-100">
            Command Overview
          </h1>
          <p className="text-xs text-ash-400">
            Live operational layout showing strictly real backend counts — zero fabricated
            incidents, witnesses, or helpers.
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] ${
            stats?.configured
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
              : loadingData && !stats
                ? "border-violet-500/35 bg-violet-500/10 text-violet-300"
                : statsError
                  ? "border-coral-500/35 bg-coral-500/10 text-coral-300"
                  : "border-ember-500/35 bg-ember-500/10 text-ember-300"
          }`}
        >
          {loadingData && !stats ? (
            <Loader2 className="h-3 w-3 animate-spin text-violet-300" aria-hidden="true" />
          ) : (
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                stats?.configured
                  ? "bg-emerald-400"
                  : statsError
                    ? "bg-coral-400"
                    : "bg-ember-400"
              }`}
            />
          )}
          <span>
            {stats?.configured
              ? "Live Database Connected"
              : loadingData && !stats
                ? "Connecting to Database…"
                : statsError
                  ? "Database Status Unavailable"
                  : "Database Not Configured (source: none)"}
          </span>
        </span>
      </div>

      {/* Real Incident Statistics Strip (Full-Width 6 columns on xl) */}
      <section
        aria-label="Real incident statistics"
        className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6"
      >
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className={`rounded-2xl border bg-charcoal-900 px-4 py-3.5 transition ${card.border}`}
          >
            <div className="text-[11px] font-medium text-ash-400">{card.label}</div>
            <div className={`mt-1.5 text-2xl font-semibold tabular-nums ${card.color}`}>
              {card.value}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-ash-500">
              {card.sub}
            </div>
          </div>
        ))}
      </section>

      {backend.errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-coral-500/35 bg-coral-500/10 px-4 py-2.5 text-xs text-coral-200"
        >
          <strong className="font-semibold text-coral-100">Backend unreachable:</strong>{" "}
          {backend.errorMessage}
        </div>
      )}

      {/* Main 3-Column Full-Width Operations Workspace */}
      <div className="grid grid-cols-12 gap-4 xl:h-[540px]">
        {/* Left: Active Incident List */}
        <section
          aria-label="Active incident list"
          className="col-span-12 flex min-h-[360px] flex-col overflow-hidden rounded-2xl border border-charcoal-800 bg-charcoal-900 xl:col-span-3 xl:min-h-0"
        >
          <div className="space-y-2.5 border-b border-charcoal-800 p-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-200">
                Active Incidents
              </h2>
              <span className="rounded-full border border-charcoal-750 bg-charcoal-950 px-2 py-0.5 font-mono text-[10px] text-ash-400">
                {filteredIncidents.length}
              </span>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ash-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID or landmark…"
                aria-label="Search active incidents"
                className="w-full rounded-lg border border-charcoal-750 bg-charcoal-950 py-1.5 pl-8 pr-2.5 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                  categoryFilter === "all"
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
                  onClick={() => setCategoryFilter(domain.id)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                    categoryFilter === domain.id
                      ? `${domain.accentBg} ${domain.accentText}`
                      : "text-ash-400 hover:text-ash-200"
                  }`}
                >
                  {domain.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {loadingData && !incidents ? (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-violet-500/30 bg-violet-500/5 p-4 text-center">
                <Loader2 className="mb-2 h-5 w-5 animate-spin text-violet-400" aria-hidden="true" />
                <p className="text-xs font-medium text-violet-200">Loading incidents…</p>
                <p className="mt-1 text-[11px] text-ash-400">
                  Fetching persisted records from PostgreSQL.
                </p>
              </div>
            ) : incidentError ? (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-coral-500/35 bg-coral-500/5 p-4 text-center">
                <ShieldAlert className="mb-2 h-5 w-5 text-coral-400" aria-hidden="true" />
                <p className="text-xs font-medium text-coral-200">Query failed</p>
                <p className="mt-1 text-[11px] text-ash-400">{incidentError}</p>
              </div>
            ) : filteredIncidents.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-4 text-center">
                <Inbox className="mb-2 h-6 w-6 text-ash-500" aria-hidden="true" />
                <p className="text-xs font-semibold text-ash-200">
                  No active incidents
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-ash-500">
                  {incidents?.configured
                    ? "0 records match your active filter."
                    : "Connect DATABASE_URL to stream real citizen incidents here."}
                </p>
              </div>
            ) : (
              <ul className="space-y-2">
                {filteredIncidents.map((item) => {
                  const selected = item.id === selectedIncidentId;
                  const meta = EMERGENCY_DOMAINS.find((d) => d.id === item.category);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedIncidentId(item.id)}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          selected
                            ? "border-violet-500/50 bg-violet-500/12"
                            : "border-charcoal-800 bg-charcoal-950/60 hover:border-charcoal-700"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta?.accentText ?? "text-ash-200"}`}>
                            <EmergencyIcon category={item.category} className="h-3.5 w-3.5" />
                            <span>{meta?.shortLabel ?? item.category}</span>
                          </span>
                          <span className="font-mono text-[10px] text-ash-500">
                            {item.status}
                          </span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs text-ash-200">
                          {item.description}
                        </p>
                        <div className="mt-1.5 truncate font-mono text-[10px] text-ash-500">
                          {item.location_text ?? item.id}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Center: Large Interactive Incident Map */}
        <section className="col-span-12 min-h-[420px] xl:col-span-5 xl:min-h-0">
          <InteractiveIncidentMap
            incidents={incidents?.items ?? []}
            selectedIncidentId={selectedIncidentId}
            onSelectIncident={(id) => {
              setSelectedIncidentId(id);
              setDetailTab("details");
            }}
            layer={categoryFilter}
            onLayerChange={setCategoryFilter}
            geoStatus={geo.status}
            geoCoords={geo.coords}
            geoError={geo.error}
            onToggleGeo={handleToggleGeo}
            configured={incidents?.configured ?? false}
            heightClass="h-full min-h-[360px]"
          />
        </section>

        {/* Right: Selected Incident Details Inspector */}
        <section
          aria-label="Selected incident details"
          className="col-span-12 flex min-h-[380px] flex-col overflow-hidden rounded-2xl border border-charcoal-800 bg-charcoal-900 xl:col-span-4 xl:min-h-0"
        >
          <div className="border-b border-charcoal-800 px-4 pt-3.5">
            <div className="flex items-center justify-between gap-2 pb-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ash-200">
                Incident Inspector
              </h2>
              <span className="font-mono text-[10px] text-ash-500">
                {selectedIncident ? selectedIncident.id : "None selected"}
              </span>
            </div>

            <div className="flex gap-1" role="tablist" aria-label="Incident inspector tabs">
              {[
                { key: "details" as const, label: "Details" },
                { key: "witnesses" as const, label: "Witnesses & AI" },
                { key: "timeline" as const, label: "Timeline" },
                { key: "relay" as const, label: "Relay" },
                { key: "dispatch" as const, label: "Dispatch" },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={detailTab === tab.key}
                  onClick={() => setDetailTab(tab.key)}
                  className={`border-b-2 px-2.5 pb-2 pt-1 text-[11px] font-medium transition ${
                    detailTab === tab.key
                      ? "border-violet-400 text-ash-100"
                      : "border-transparent text-ash-400 hover:text-ash-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {detailTab === "details" && (
              selectedIncident ? (
                <div className="space-y-3 text-xs">
                  <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3">
                    <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-ash-500">
                      <span>Incident Description</span>
                      <span className="font-mono text-ash-400">
                        {new Date(selectedIncident.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-ash-100">
                      {selectedIncident.description}
                    </p>
                  </div>

                  {/* Real status & severity update controls */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="block text-[10px] uppercase tracking-wider text-ash-500">
                        Status
                      </span>
                      <select
                        disabled={savingUpdate}
                        value={selectedIncident.status}
                        onChange={(e) =>
                          void handleFieldUpdate({
                            status: e.target.value as IncidentStatus,
                          })
                        }
                        className="w-full rounded-lg border border-charcoal-700 bg-charcoal-950 px-2.5 py-1.5 text-xs text-ash-100 focus:border-violet-500"
                      >
                        <option value="received">received</option>
                        <option value="triaging">triaging</option>
                        <option value="assigned">assigned</option>
                        <option value="resolved">resolved</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block text-[10px] uppercase tracking-wider text-ash-500">
                        Severity
                      </span>
                      <select
                        disabled={savingUpdate}
                        value={selectedIncident.severity ?? ""}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          void handleFieldUpdate({
                            severity: e.target.value as IncidentSeverity,
                          });
                        }}
                        className="w-full rounded-lg border border-charcoal-700 bg-charcoal-950 px-2.5 py-1.5 text-xs text-ash-100 focus:border-violet-500"
                      >
                        <option value="" disabled>
                          unassigned
                        </option>
                        <option value="low">low</option>
                        <option value="moderate">moderate</option>
                        <option value="high">high</option>
                        <option value="critical">critical</option>
                      </select>
                    </label>
                  </div>

                  {savingUpdate && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-violet-300">
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      <span>Updating PostgreSQL…</span>
                    </div>
                  )}
                  {updateFeedback && (
                    <div
                      role="status"
                      className={`inline-flex items-center gap-1.5 text-[11px] ${
                        updateFeedback.ok ? "text-emerald-300" : "text-coral-300"
                      }`}
                    >
                      {updateFeedback.ok ? (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{updateFeedback.message}</span>
                    </div>
                  )}

                  <dl className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-2.5">
                      <dt className="text-[10px] text-ash-500">Category</dt>
                      <dd className="mt-0.5 font-medium text-ash-200">
                        {selectedIncident.category}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-2.5">
                      <dt className="text-[10px] text-ash-500">Callback</dt>
                      <dd className="mt-0.5 truncate text-ash-200">
                        {selectedIncident.caller_contact ?? "Not provided"}
                      </dd>
                    </div>
                    <div className="col-span-2 rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-2.5">
                      <dt className="text-[10px] text-ash-500">Location / GPS</dt>
                      <dd className="mt-0.5 text-ash-200">
                        {selectedIncident.location_text ?? "No address text provided"}
                      </dd>
                      {selectedIncident.latitude !== null &&
                        selectedIncident.longitude !== null && (
                          <dd className="mt-0.5 font-mono text-[10px] text-emerald-300">
                            {selectedIncident.latitude.toFixed(5)},{" "}
                            {selectedIncident.longitude.toFixed(5)}
                          </dd>
                        )}
                    </div>
                  </dl>

                  {selectedIncident.has_photo && (
                    <div className="space-y-1.5 rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-2.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-ash-400">
                        <span className="inline-flex items-center gap-1.5">
                          <ImageIcon className="h-3 w-3 text-violet-400" aria-hidden="true" />
                          <span>Attached Scene Photo</span>
                        </span>
                        <span className="font-mono normal-case text-emerald-300">
                          {selectedIncident.photo_storage_path?.startsWith("public.")
                            ? "PostgreSQL"
                            : "Supabase Storage"}
                        </span>
                      </div>
                      <img
                        src={getIncidentPhotoUrl(selectedIncident.id)}
                        alt="Reported incident scene"
                        className="max-h-44 w-full rounded-lg border border-charcoal-800 object-cover"
                      />
                      {selectedIncident.photo_storage_path && (
                        <div className="truncate font-mono text-[10px] text-ash-500">
                          {selectedIncident.photo_storage_path}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-5 text-center">
                  <AlertTriangle className="mb-2 h-6 w-6 text-ember-400/80" aria-hidden="true" />
                  <p className="text-xs font-semibold text-ash-200">
                    No incident selected
                  </p>
                  <p className="mt-1 max-w-[260px] text-[11px] leading-relaxed text-ash-500">
                    Select an item from the Active Incident List or a real map pin to
                    inspect coordinates, severity, and assignment details.
                  </p>
                </div>
              )
            )}

            {detailTab === "witnesses" && (
              <div className="space-y-3">
                <IntelligencePanel
                  compact
                  assessment={selectedDetail?.conflict_assessment ?? null}
                  history={selectedDetail?.assessment_history ?? []}
                  assessmentCount={selectedDetail?.assessment_count}
                  analyzing={analyzingAi}
                  disabled={!selectedIncidentId}
                  error={aiError}
                  onRunAnalysis={() => void handleRunAi()}
                />
                <div className="flex items-center justify-between border-t border-charcoal-800 pt-2.5 text-[11px]">
                  <span className="text-ash-400">
                    {selectedDetail?.witness_reports.length ?? 0} linked witness report(s)
                  </span>
                  <Link
                    to="/dashboard/reports"
                    className="inline-flex items-center gap-1 font-medium text-coral-300 hover:text-coral-200"
                  >
                    <span>Full workspace</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )}

            {detailTab === "timeline" && (
              <div className="space-y-2.5">
                {loadingDetail ? (
                  <div className="flex items-center gap-2 p-3 text-xs text-ash-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Loading timeline…</span>
                  </div>
                ) : selectedDetail && selectedDetail.timeline.length > 0 ? (
                  selectedDetail.timeline.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-emerald-300">{ev.event_type}</span>
                        <span className="text-ash-500">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-ash-100">{ev.title}</div>
                      {ev.detail && (
                        <p className="mt-0.5 text-[11px] text-ash-400">{ev.detail}</p>
                      )}
                    </div>
                  ))
                ) : events.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-5 text-center">
                    <Clock className="mb-2 h-5 w-5 text-ember-400/80" aria-hidden="true" />
                    <p className="text-xs font-semibold text-ash-200">No timeline events</p>
                    <p className="mt-1 text-[11px] text-ash-500">
                      Persisted incident events will appear here when a case is active.
                    </p>
                  </div>
                ) : (
                  events.slice(0, 5).map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-violet-300">{ev.source}</span>
                        <span className="text-ash-500">
                          {ev.timestamp.toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-ash-100">{ev.title}</div>
                      <p className="mt-0.5 text-[11px] text-ash-400">{ev.detail}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === "relay" && (
              selectedDetail && selectedDetail.relay_tasks.length > 0 ? (
                <div className="space-y-2.5">
                  <ul className="space-y-2">
                    {selectedDetail.relay_tasks.map((rt) => (
                      <li
                        key={rt.id}
                        className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-ash-100">{rt.title}</span>
                          <span className="shrink-0 rounded-full border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 font-mono text-[9px] uppercase text-violet-200">
                            {rt.progress_status.replace("_", " ")}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ash-400">
                          <span>consent: {rt.consent_status.replace("_", " ")}</span>
                          <span className="text-emerald-300">
                            {rt.assigned_helper_id
                              ? relayHelperName(rt.assigned_helper_id)
                              : rt.offered_helper_id
                                ? `offered: ${relayHelperName(rt.offered_helper_id)}`
                                : "unassigned"}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Link
                    to="/dashboard/relay"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 hover:text-emerald-200"
                  >
                    <span>Manage on Rescue Relay board</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-5 text-center">
                  <Route className="mb-2 h-5 w-5 text-emerald-400/80" aria-hidden="true" />
                  <p className="text-xs font-semibold text-ash-200">
                    0 community relay tasks linked
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-ash-500">
                    No voluntary community helper tasks exist for this incident yet. Open Rescue Relay to coordinate consent-based assistance.
                  </p>
                  <Link
                    to="/dashboard/relay"
                    className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 hover:text-emerald-200"
                  >
                    <span>Open Rescue Relay</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              )
            )}
            {detailTab === "dispatch" && (
              <DispatchPanel
                incidentId={selectedIncidentId}
                defaultCategory={selectedIncident?.category ?? null}
                onEvent={recordEvent}
              />
            )}
          </div>
        </section>
      </div>

      {/* Bottom Operations Row: Rescue Relay Management + Helper Availability */}
      <div className="grid grid-cols-12 gap-4">
        <section
          aria-label="Rescue Relay task management summary"
          className="col-span-12 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-4 xl:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Route className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ash-100">
                Rescue Relay Task Management
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to="/dashboard/relay"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
              >
                <span>Open Board</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-3">
            {[
              {
                label: "Queued",
                count: relayQueued,
                sub: `${relayPendingConsent} pending consent`,
                tone: "text-ember-400 border-ember-500/25",
              },
              {
                label: "Active",
                count: relayActive,
                sub: `${relayActive} consented`,
                tone: "text-violet-300 border-violet-500/25",
              },
              {
                label: "Completed",
                count: relayDone,
                sub: `${relayDone} finished`,
                tone: "text-emerald-400 border-emerald-500/25",
              },
            ].map((lane) => (
              <div
                key={lane.label}
                className={`rounded-xl border bg-charcoal-950/60 px-3.5 py-3 ${lane.tone}`}
              >
                <div className="text-[11px] text-ash-400">{lane.label}</div>
                <div className="mt-1 text-xl font-semibold tabular-nums">{lane.count}</div>
                <div className="mt-0.5 text-[10px] text-ash-500">{lane.sub}</div>
              </div>
            ))}
          </div>
        </section>

        <section
          aria-label="Helper availability and task status"
          className="col-span-12 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-4 xl:col-span-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-ember-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ash-100">
                Helper Availability &amp; Status
              </h2>
            </div>
            <Link
              to="/dashboard/helpers"
              className="inline-flex items-center gap-1 text-xs font-medium text-ember-300 hover:text-ember-200"
            >
              <span>Roster</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-3 grid grid-cols-4 gap-2">
            {[
              { label: "Available", value: helpers?.counts.available ?? 0, dot: "bg-emerald-400" },
              { label: "En Route", value: helpers?.counts.en_route ?? 0, dot: "bg-ember-400" },
              { label: "Assigned", value: helpers?.counts.assigned ?? 0, dot: "bg-violet-400" },
              { label: "Offline", value: helpers?.counts.offline ?? 0, dot: "bg-ash-500" },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 px-2.5 py-2.5 text-center"
              >
                <div className="flex items-center justify-center gap-1 text-[10px] text-ash-400">
                  <span className={`h-1.5 w-1.5 rounded-full ${item.dot}`} />
                  <span className="truncate">{item.label}</span>
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-ash-100">
                  {item.value}
                </div>
              </div>
            ))}
          </div>

          <p className="mt-2.5 text-[11px] text-ash-500">
            {helpers?.message ?? "No helper registry configured yet."}
          </p>
        </section>
      </div>
    </div>
  );
}
