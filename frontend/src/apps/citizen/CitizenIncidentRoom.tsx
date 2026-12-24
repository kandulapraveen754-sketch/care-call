import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crosshair,
  FileWarning,
  Image as ImageIcon,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Users,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "@/shared/api/client";
import {
  fetchIncidents,
  getIncidentPhotoUrl,
  submitWitnessReport,
} from "@/shared/api/incidents";
import {
  createCitizenAssistanceRequest,
  fetchIncidentDetail,
  findNearbyHelpers,
} from "@/shared/api/operations";
import type {
  EmergencyCategory,
  IncidentDetailResponse,
  IncidentListResponse,
  NearbyPublicHelperRecord,
} from "@/shared/api/types";
import { EmergencyIcon } from "@/shared/components/EmergencyIcon";
import { EmptyState } from "@/shared/components/EmptyState";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { useCitizenContext } from "./CitizenContext";

export function CitizenIncidentRoom() {
  const { backend, geo } = useCitizenContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("id");

  const [incidents, setIncidents] = useState<IncidentListResponse | null>(null);
  const [detail, setDetail] = useState<IncidentDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showWitnessForm, setShowWitnessForm] = useState(false);
  const [witnessCategory, setWitnessCategory] = useState<EmergencyCategory>("medical");
  const [witnessStatement, setWitnessStatement] = useState("");
  const [witnessLocation, setWitnessLocation] = useState("");
  const [savingWitness, setSavingWitness] = useState(false);
  const [witnessFeedback, setWitnessFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [nearbyHelpers, setNearbyHelpers] = useState<NearbyPublicHelperRecord[] | null>(null);
  const [searchingNearby, setSearchingNearby] = useState(false);
  const [requestingHelperId, setRequestingHelperId] = useState<string | null>(null);
  const [relayFeedback, setRelayFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const loadRoom = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchIncidents();
      setIncidents(result.data);
      if (!selectedId && result.data.items.length > 0) {
        setSearchParams({ id: result.data.items[0].id }, { replace: true });
      }
    } catch (err) {
      setIncidents(null);
      setError(err instanceof Error ? err.message : "Could not reach incident API.");
    } finally {
      setLoading(false);
    }
  }, [selectedId, setSearchParams]);

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetchIncidentDetail(id);
      setDetail(res.data);
    } catch {
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadRoom();
  }, [loadRoom]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const handleSync = async () => {
    await Promise.all([
      backend.refresh(),
      loadRoom(),
      selectedId ? loadDetail(selectedId) : Promise.resolve(),
    ]);
  };

  const handleAddWitness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeIncident) return;
    if (witnessStatement.trim().length < 5) {
      setWitnessFeedback({
        ok: false,
        message: "Please enter at least 5 characters for your witness observation.",
      });
      return;
    }

    setSavingWitness(true);
    setWitnessFeedback(null);
    try {
      const saved = await submitWitnessReport(activeIncident.id, {
        category: witnessCategory,
        statement: witnessStatement.trim(),
        location_text: witnessLocation.trim() || undefined,
        latitude: geo.coords?.latitude,
        longitude: geo.coords?.longitude,
      });
      setWitnessStatement("");
      setWitnessLocation("");
      setShowWitnessForm(false);
      if (saved.data.auto_analysis_status === "completed") {
        setWitnessFeedback({
          ok: true,
          message: `Witness report saved (${saved.data.id.slice(0, 8)}). Incident assessment was automatically refreshed.`,
        });
      } else if (saved.data.auto_analysis_status === "failed") {
        setWitnessFeedback({
          ok: false,
          message: `Witness report saved (${saved.data.id.slice(0, 8)}), but automatic review could not complete right now.`,
        });
      } else {
        setWitnessFeedback({
          ok: true,
          message: `Witness report saved (${saved.data.id.slice(0, 8)}).`,
        });
      }
      await loadDetail(activeIncident.id);
    } catch (err) {
      setWitnessFeedback({
        ok: false,
        message:
          err instanceof Error ? err.message : "Failed to save witness report.",
      });
    } finally {
      setSavingWitness(false);
    }
  };

  const activeIncident = detail?.incident ?? null;
  const activeDomain = activeIncident
    ? EMERGENCY_DOMAINS.find((d) => d.id === activeIncident.category)
    : null;

  const handleFindNearby = async () => {
    if (!activeIncident) return;
    const lat = activeIncident.latitude ?? geo.coords?.latitude;
    const lng = activeIncident.longitude ?? geo.coords?.longitude;
    if (lat === undefined || lat === null || lng === undefined || lng === null) {
      setRelayFeedback({
        ok: false,
        message: "No GPS coordinates attached to this incident yet. Enable device GPS on Home first.",
      });
      return;
    }
    setSearchingNearby(true);
    setRelayFeedback(null);
    try {
      const res = await findNearbyHelpers(lat, lng, 10, true);
      setNearbyHelpers(res.data.items);
      if (res.data.items.length === 0) {
        setRelayFeedback({
          ok: true,
          message: "No verified available helpers found within 10 km. You can still post an open assistance request.",
        });
      }
    } catch (err) {
      setRelayFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not search nearby helpers.",
      });
    } finally {
      setSearchingNearby(false);
    }
  };

  const handleRequestAssistance = async (helperId?: string) => {
    if (!activeIncident) return;
    setRequestingHelperId(helperId ?? "open");
    setRelayFeedback(null);
    try {
      await createCitizenAssistanceRequest({
        incident_id: activeIncident.id,
        helper_id: helperId,
      });
      await loadDetail(activeIncident.id);
      setRelayFeedback({
        ok: true,
        message: helperId
          ? "Voluntary assistance request sent — awaiting explicit helper consent."
          : "Open assistance request queued for nearby verified helpers.",
      });
    } catch (err) {
      setRelayFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Could not send assistance request.",
      });
    } finally {
      setRequestingHelperId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-ash-100">Live Incident Room</h1>
          <p className="text-xs text-ash-400">
            Real persisted incident status and timeline from PostgreSQL
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSync()}
          aria-label="Sync incident room"
          className="inline-flex items-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-900 px-3 py-1.5 text-xs font-medium text-ash-200 transition hover:border-emerald-500/40"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading || loadingDetail ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>Sync</span>
        </button>
      </div>

      {/* Real channel telemetry strip */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-charcoal-750 bg-charcoal-900 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-ash-400">
            <Radio className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>API Channel</span>
          </div>
          <div className="mt-1 text-xs font-semibold text-ash-100">
            {backend.connection === "online"
              ? `Connected (${backend.latencyMs ?? 0}ms)`
              : backend.connection === "checking"
                ? "Checking…"
                : "Offline"}
          </div>
        </div>

        <div className="rounded-2xl border border-charcoal-750 bg-charcoal-900 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-ash-400">
            <Crosshair className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
            <span>Device GPS</span>
          </div>
          <div className="mt-1 text-xs font-semibold text-ash-100">
            {geo.status === "active" && geo.coords
              ? `±${geo.coords.accuracyMeters}m`
              : "Not shared"}
          </div>
        </div>
      </div>

      {error ? (
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6 text-coral-400" />}
          badge="API Error"
          title="Incident room unavailable"
          description={error}
        />
      ) : incidents && incidents.items.length === 0 ? (
        <EmptyState
          icon={<Radio className="h-6 w-6 text-violet-400" />}
          badge="0 Active Incidents"
          title="No persisted incidents yet"
          description="Submit a real report using the Emergency Report form to track its status and timeline here."
        />
      ) : (
        <>
          {/* Incident switcher when multiple real reports exist */}
          {incidents && incidents.items.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {incidents.items.map((item) => {
                const domain = EMERGENCY_DOMAINS.find((d) => d.id === item.category);
                const active = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSearchParams({ id: item.id })}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                      active
                        ? `${domain?.accentBorder ?? "border-violet-500/40"} ${domain?.accentBg ?? "bg-violet-500/15"} ${domain?.accentText ?? "text-ash-100"}`
                        : "border-charcoal-750 bg-charcoal-900 text-ash-400"
                    }`}
                  >
                    <EmergencyIcon category={item.category} className="h-3 w-3" />
                    <span>{item.id.slice(0, 8)}</span>
                  </button>
                );
              })}
            </div>
          )}

          {activeIncident && (
            <div className="space-y-3 rounded-2xl border border-charcoal-750 bg-charcoal-900 p-4">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    activeDomain?.accentBorder ?? "border-charcoal-700"
                  } ${activeDomain?.accentBg ?? "bg-charcoal-850"} ${
                    activeDomain?.accentText ?? "text-ash-200"
                  }`}
                >
                  <EmergencyIcon category={activeIncident.category} className="h-3.5 w-3.5" />
                  <span>{activeDomain?.label ?? activeIncident.category}</span>
                </span>
                <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] uppercase text-emerald-300">
                  {activeIncident.status}
                </span>
              </div>

              <p className="text-xs leading-relaxed text-ash-100">
                {activeIncident.description}
              </p>

              <dl className="space-y-1.5 border-t border-charcoal-800 pt-2.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-ash-500">ID</dt>
                  <dd className="truncate font-mono text-ash-300">{activeIncident.id}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ash-500">Location</dt>
                  <dd className="text-right text-ash-200">
                    {activeIncident.location_text || "Not provided"}
                  </dd>
                </div>
                {activeIncident.latitude !== null && activeIncident.longitude !== null && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-ash-500">GPS</dt>
                    <dd className="font-mono text-emerald-300">
                      {activeIncident.latitude.toFixed(5)},{" "}
                      {activeIncident.longitude.toFixed(5)}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-ash-500">Severity</dt>
                  <dd className="font-mono text-ash-200">
                    {activeIncident.severity ?? "pending triage"}
                  </dd>
                </div>
              </dl>

              {activeIncident.has_photo && (
                <div className="space-y-1 border-t border-charcoal-800 pt-2.5">
                  <div className="flex items-center gap-1 text-[11px] text-ash-400">
                    <ImageIcon className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                    <span>Attached Photo</span>
                  </div>
                  <img
                    src={getIncidentPhotoUrl(activeIncident.id)}
                    alt="Persisted incident scene"
                    className="max-h-44 w-full rounded-xl border border-charcoal-800 object-cover"
                  />
                </div>
              )}

              {/* Voluntary Rescue Relay Assistance */}
              <div className="space-y-2.5 border-t border-charcoal-800 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Volunteer Assistance ({detail?.relay_tasks.length ?? 0})</span>
                  </span>
                  <button
                    type="button"
                    disabled={searchingNearby}
                    onClick={() => void handleFindNearby()}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    {searchingNearby ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <MapPin className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>Find Nearby Helpers</span>
                  </button>
                </div>

                <div className="flex items-start gap-1.5 rounded-xl border border-ember-500/30 bg-ember-500/8 px-2.5 py-2 text-[10px] leading-relaxed text-ember-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember-400" aria-hidden="true" />
                  <span>
                    Voluntary community help only — NOT official emergency dispatch. Call 112 for official response. Do not direct volunteers into hazardous scenes.
                  </span>
                </div>

                {relayFeedback && (
                  <div
                    role="status"
                    className={`rounded-xl border px-3 py-2 text-[11px] ${
                      relayFeedback.ok
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                        : "border-coral-500/35 bg-coral-500/10 text-coral-200"
                    }`}
                  >
                    {relayFeedback.message}
                  </div>
                )}

                {nearbyHelpers && nearbyHelpers.length > 0 && (
                  <ul className="space-y-1.5">
                    {nearbyHelpers.map((h) => (
                      <li
                        key={h.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-charcoal-950/70 px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-ash-100">{h.display_name}</div>
                          <div className="text-[10px] text-ash-400">
                            {h.role} • {h.distance_km} km{" "}
                            {h.route_source === "osrm_road" ? "road" : "straight-line"}
                            {h.estimated_minutes !== null && h.estimated_minutes !== undefined
                              ? ` • ~${h.estimated_minutes} min est. (no live traffic)`
                              : " (no live traffic)"}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={requestingHelperId !== null}
                          onClick={() => void handleRequestAssistance(h.id)}
                          className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 disabled:opacity-40"
                        >
                          {requestingHelperId === h.id ? "Sending…" : "Request"}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <button
                  type="button"
                  disabled={requestingHelperId !== null}
                  onClick={() => void handleRequestAssistance(undefined)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-[11px] font-medium text-ash-200 hover:border-emerald-500/40 disabled:opacity-50"
                >
                  <Send className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  <span>
                    {requestingHelperId === "open"
                      ? "Sending Request…"
                      : "Request Open Voluntary Assistance"}
                  </span>
                </button>

                {detail && detail.relay_tasks.length > 0 && (
                  <ul className="space-y-1.5">
                    {detail.relay_tasks.map((rt) => (
                      <li
                        key={rt.id}
                        className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 px-3 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ash-100">{rt.title}</span>
                          <span className="rounded-full border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 font-mono text-[9px] uppercase text-violet-200">
                            {rt.progress_status.replace("_", " ")}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-ash-400">
                          consent: {rt.consent_status.replace("_", " ")} • task: {rt.status}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Linked Witness Reports + Add Witness Report */}
              <div className="space-y-2.5 border-t border-charcoal-800 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ash-400">
                    Witness Reports ({detail?.witness_reports.length ?? 0})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setWitnessCategory(activeIncident.category);
                      setShowWitnessForm((v) => !v);
                      setWitnessFeedback(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-violet-500/35 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/25"
                  >
                    <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
                    <span>{showWitnessForm ? "Cancel" : "Add Witness Report"}</span>
                  </button>
                </div>

                {witnessFeedback && (
                  <div
                    role="status"
                    className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] ${
                      witnessFeedback.ok
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                        : "border-coral-500/35 bg-coral-500/10 text-coral-200"
                    }`}
                  >
                    {witnessFeedback.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{witnessFeedback.message}</span>
                  </div>
                )}

                {showWitnessForm && (
                  <form
                    onSubmit={(e) => void handleAddWitness(e)}
                    className="space-y-2.5 rounded-xl border border-violet-500/30 bg-charcoal-950/80 p-3"
                  >
                    <div className="grid grid-cols-3 gap-1.5">
                      {EMERGENCY_DOMAINS.map((domain) => (
                        <button
                          key={domain.id}
                          type="button"
                          onClick={() => setWitnessCategory(domain.id)}
                          className={`rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                            witnessCategory === domain.id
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
                      value={witnessStatement}
                      onChange={(e) => setWitnessStatement(e.target.value)}
                      placeholder="Describe only what you directly observed (injuries, flames, vehicles, landmark)..."
                      aria-label="Witness observation"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                    <input
                      type="text"
                      value={witnessLocation}
                      onChange={(e) => setWitnessLocation(e.target.value)}
                      placeholder="Optional landmark / side of street"
                      aria-label="Witness landmark"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3 py-1.5 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                    <p className="text-[10px] text-ash-500">
                      {geo.coords
                        ? `Current GPS will be attached (±${geo.coords.accuracyMeters}m).`
                        : "Enable GPS on Home if you want coordinates attached."}
                    </p>
                    <button
                      type="submit"
                      disabled={savingWitness}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-coral-500 px-3 py-2 text-xs font-semibold text-ash-100 transition hover:brightness-110 disabled:opacity-50"
                    >
                      {savingWitness ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Saving…</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Submit Witness Report</span>
                        </>
                      )}
                    </button>
                  </form>
                )}

                {detail && detail.witness_reports.length > 0 ? (
                  <ul className="space-y-1.5">
                    {detail.witness_reports.map((wr) => (
                      <li
                        key={wr.id}
                        className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 px-3 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                          <span className="text-violet-300">
                            WR-{wr.id.slice(0, 8)} • {wr.category}
                          </span>
                          <span className="text-ash-500">
                            {new Date(wr.reported_at).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="mt-1 text-ash-200">{wr.statement}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-ash-500">
                    No additional witness reports linked yet.
                  </p>
                )}
              </div>

              {/* Real PostgreSQL Timeline */}
              <div className="space-y-2 border-t border-charcoal-800 pt-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ash-400">
                  <Clock className="h-3.5 w-3.5 text-ember-400" aria-hidden="true" />
                  <span>Incident Timeline</span>
                </div>
                {detail && detail.timeline.length > 0 ? (
                  <ol className="space-y-2">
                    {detail.timeline.map((ev) => (
                      <li
                        key={ev.id}
                        className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 px-3 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ash-100">{ev.title}</span>
                          <span className="font-mono text-[10px] text-ash-500">
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        {ev.detail && (
                          <p className="mt-0.5 text-ash-400">{ev.detail}</p>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-[11px] text-ash-500">No timeline entries yet.</p>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <Link
        to="/citizen/report"
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-coral-500/40 bg-coral-500/15 px-4 py-3 text-sm font-semibold text-coral-200 transition hover:bg-coral-500/25"
      >
        <FileWarning className="h-4 w-4" aria-hidden="true" />
        <span>Submit New Emergency Report</span>
      </Link>
    </div>
  );
}
