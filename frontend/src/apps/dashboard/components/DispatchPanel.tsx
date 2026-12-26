import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Siren,
} from "lucide-react";
import { ApiError } from "@/shared/api/client";
import {
  createDispatchRequest,
  fetchDispatchStatus,
  fetchIncidentDispatches,
  reconcileStaleDispatch,
} from "@/shared/api/operations";
import type {
  DispatchGatewayStatusResponse,
  DispatchRequestRecord,
  DispatchServiceType,
} from "@/shared/api/types";
import { useAuth } from "@/shared/auth/AuthContext";

interface DispatchPanelProps {
  incidentId: string | null;
  defaultCategory: "medical" | "fire" | "road_accident" | null;
  onEvent?: (source: string, title: string, detail: string, tone: "emerald" | "ember" | "coral" | "violet") => void;
}

const VERIFIED_PROGRESS_STATUSES = new Set([
  "acknowledged",
  "accepted",
  "en_route",
  "arrived",
  "completed",
]);

function defaultServiceForCategory(
  category: "medical" | "fire" | "road_accident" | null,
): DispatchServiceType {
  if (category === "fire") return "fire";
  return "medical";
}

function statusBadgeClass(status: string, sandbox: boolean): string {
  if (status === "ready" && !sandbox) {
    return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
  }
  if (status === "ready" && sandbox) {
    return "border-violet-500/45 bg-violet-500/15 text-violet-200";
  }
  if (status === "pending_verification") {
    return "border-ember-500/40 bg-ember-500/10 text-ember-200";
  }
  if (status === "degraded") {
    return "border-coral-500/45 bg-coral-500/10 text-coral-200";
  }
  return "border-charcoal-700 bg-charcoal-950 text-ash-400";
}

export function DispatchPanel({
  incidentId,
  defaultCategory,
  onEvent,
}: DispatchPanelProps) {
  const { profile } = useAuth();
  const [gateway, setGateway] = useState<DispatchGatewayStatusResponse | null>(null);
  const [items, setItems] = useState<DispatchRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [serviceType, setServiceType] = useState<DispatchServiceType>(
    defaultServiceForCategory(defaultCategory),
  );
  const [summary, setSummary] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [humanChecked, setHumanChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  useEffect(() => {
    setServiceType(defaultServiceForCategory(defaultCategory));
    setConfirmOpen(false);
    setHumanChecked(false);
    setSubmitResult(null);
  }, [incidentId, defaultCategory]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const statusRes = await fetchDispatchStatus();
      setGateway(statusRes.data);
      if (incidentId) {
        try {
          const listRes = await fetchIncidentDispatches(incidentId);
          setItems(listRes.data.items);
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            setItems([]);
            setError(err.detail);
          } else {
            setItems([]);
            setError(
              err instanceof Error
                ? err.message
                : "Could not load persisted dispatch requests.",
            );
          }
        }
      } else {
        setItems([]);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to inspect Dispatch Gateway status.",
      );
    } finally {
      setLoading(false);
    }
  }, [incidentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const isCoordinator = profile?.role === "coordinator";
  const isSandbox = gateway?.mode === "sandbox";
  const isProduction = gateway?.mode === "production";
  // Both sandbox and production dispatch require verified coordinator authentication.
  const requiresLogin = Boolean(gateway?.require_auth || isSandbox || isProduction);
  const roleBlocked = requiresLogin && !isCoordinator;

  const canInitiate = Boolean(
    incidentId && gateway?.configured && gateway.mode !== "disabled" && !roleBlocked,
  );

  const handleReconcileStale = async (dispatchId: string) => {
    setReconcilingId(dispatchId);
    setSubmitResult(null);
    try {
      await reconcileStaleDispatch(
        dispatchId,
        "Coordinator marked stale pending request failed after no provider callback.",
      );
      setSubmitResult({
        ok: true,
        message: "Stale pending request marked failed (no automatic retry performed).",
      });
      onEvent?.(
        "Dispatch Gateway",
        "Stale pending reconciled",
        `Request ${dispatchId.slice(0, 8)} marked failed`,
        "ember",
      );
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.detail
          : "Could not reconcile stale pending request.";
      setSubmitResult({ ok: false, message: msg });
    } finally {
      setReconcilingId(null);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!incidentId || !humanChecked || !canInitiate) return;
    setSubmitting(true);
    setSubmitResult(null);
    try {
      const res = await createDispatchRequest({
        incident_id: incidentId,
        service_type: serviceType,
        summary: summary.trim() || undefined,
        coordinator_confirmed: true,
      });
      setSubmitResult({
        ok: true,
        message:
          res.data.mode === "sandbox"
            ? `Sandbox request recorded (ref: ${res.data.external_reference_id ?? "none"}). NO real unit dispatched.`
            : `Provider acknowledged (${res.data.status}, ref: ${res.data.external_reference_id ?? "none"}).`,
      });
      onEvent?.(
        "Dispatch Gateway",
        res.data.mode === "sandbox" ? "Sandbox dispatch ACK" : "Dispatch provider ACK",
        `${res.data.service_type} • ${res.data.status}`,
        res.data.mode === "sandbox" ? "violet" : "emerald",
      );
      setConfirmOpen(false);
      setHumanChecked(false);
      setSummary("");
      await loadData();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.detail
          : "Dispatch request failed. Call 112 directly if urgent.";
      setSubmitResult({ ok: false, message: msg });
      onEvent?.("Dispatch Gateway", "Dispatch request failed", msg, "coral");
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Honest Gateway Status Header */}
      <div className="space-y-2 rounded-xl border border-charcoal-800 bg-charcoal-950/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ash-100">
            <Siren className="h-3.5 w-3.5 text-coral-400" aria-hidden="true" />
            <span>Authorized Dispatch Gateway</span>
          </span>
          <div className="flex items-center gap-1.5">
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider ${statusBadgeClass(
                gateway?.status ?? "not_configured",
                Boolean(isSandbox),
              )}`}
            >
              {gateway ? `${gateway.status} • ${gateway.mode}` : "checking"}
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              aria-label="Refresh dispatch status"
              className="rounded-lg border border-charcoal-750 bg-charcoal-900 p-1 text-ash-400 hover:text-ash-100 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
        <p className="text-[11px] leading-relaxed text-ash-400">
          {gateway?.description ??
            "Official emergency dispatch is disabled until an authorized provider is configured."}
        </p>
      </div>

      {/* Explicit Sandbox Isolation Banner */}
      {isSandbox && (
        <div className="rounded-xl border border-violet-500/45 bg-violet-500/10 p-3 text-[11px] leading-relaxed text-violet-100">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <div>
              <strong className="uppercase tracking-wide">
                Sandbox Mode — No Real Emergency Dispatch
              </strong>
              <p className="mt-0.5 text-violet-200/90">
                Requests go strictly to an authorized test sandbox and never alert real
                ambulances, fire brigades, or police. In a real emergency, call{" "}
                <strong>112</strong> directly.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Disabled / Unconfigured Warning */}
      {gateway && (!gateway.configured || gateway.mode === "disabled") && (
        <div className="rounded-xl border border-ember-500/35 bg-ember-500/10 p-3 text-[11px] leading-relaxed text-ember-100">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ember-400" aria-hidden="true" />
            <p>
              Official dispatch is currently <strong>disabled</strong>. CareCall never
              simulates ambulance, fire, or police acceptance. Call{" "}
              <strong>112</strong> directly for immediate emergencies.
            </p>
          </div>
        </div>
      )}

      {/* Coordinator Authorization Notice */}
      {roleBlocked && (
        <div className="rounded-xl border border-coral-500/35 bg-coral-500/10 p-3 text-[11px] text-coral-200">
          <div className="flex items-start gap-2">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-coral-400" aria-hidden="true" />
            <span>
              Coordinator authentication is required to submit or inspect authorized
              dispatch requests.
            </span>
          </div>
        </div>
      )}

      {/* Explicit Coordinator Dispatch Form + Two-Step Confirmation */}
      {incidentId && gateway?.configured && gateway.mode !== "disabled" && !roleBlocked && (
        <div className="space-y-2.5 rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ash-400">
            Explicit Coordinator Request
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(["medical", "fire", "police"] as const).map((svc) => (
              <button
                key={svc}
                type="button"
                onClick={() => setServiceType(svc)}
                className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium capitalize transition ${
                  serviceType === svc
                    ? "border-coral-500/50 bg-coral-500/15 text-coral-200"
                    : "border-charcoal-750 bg-charcoal-900 text-ash-400 hover:text-ash-200"
                }`}
              >
                {svc}
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            maxLength={500}
            placeholder="Optional coordinator summary for the provider (defaults to incident description)..."
            className="w-full rounded-lg border border-charcoal-700 bg-charcoal-900 px-2.5 py-1.5 text-[11px] text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
          />

          {!confirmOpen ? (
            <button
              type="button"
              disabled={!canInitiate || submitting}
              onClick={() => {
                setHumanChecked(false);
                setConfirmOpen(true);
              }}
              className="w-full rounded-lg border border-coral-500/45 bg-coral-500/15 px-3 py-2 text-[11px] font-semibold text-coral-100 transition hover:bg-coral-500/25 disabled:opacity-40"
            >
              {isSandbox
                ? `Prepare ${serviceType.toUpperCase()} Sandbox Test`
                : `Prepare ${serviceType.toUpperCase()} Dispatch Request`}
            </button>
          ) : (
            <div className="space-y-2 rounded-lg border border-coral-500/45 bg-coral-500/10 p-2.5">
              <p className="text-[11px] font-semibold text-ash-100">
                Confirm {isSandbox ? "SANDBOX TEST" : "PRODUCTION"} {serviceType.toUpperCase()} request
              </p>
              <label className="flex items-start gap-2 text-[11px] text-ash-200">
                <input
                  type="checkbox"
                  checked={humanChecked}
                  onChange={(e) => setHumanChecked(e.target.checked)}
                  className="mt-0.5 rounded border-charcoal-600 bg-charcoal-950"
                />
                <span>
                  {isSandbox
                    ? "I understand this submits a sandbox test only and dispatches no real emergency unit."
                    : "I have reviewed this incident and confirm submitting an authorized dispatch request."}
                </span>
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setConfirmOpen(false);
                    setHumanChecked(false);
                  }}
                  className="flex-1 rounded-lg border border-charcoal-700 bg-charcoal-900 px-2.5 py-1.5 text-[11px] font-medium text-ash-300 hover:bg-charcoal-850"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!humanChecked || submitting}
                  onClick={() => void handleConfirmSubmit()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-coral-500 px-2.5 py-1.5 text-[11px] font-semibold text-ash-100 hover:bg-coral-400 disabled:opacity-40"
                >
                  {submitting && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                  <span>{isSandbox ? "Send Sandbox Test" : "Confirm Dispatch"}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {submitResult && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-xl border p-2.5 text-[11px] ${
            submitResult.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-coral-500/40 bg-coral-500/10 text-coral-200"
          }`}
        >
          {submitResult.ok ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-coral-400" />
          )}
          <span>{submitResult.message}</span>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-coral-500/35 bg-coral-500/10 p-2.5 text-[11px] text-coral-200">
          {error}
        </p>
      )}

      {/* Real Persisted Dispatch Requests & Append-Only Audit History */}
      {!incidentId ? (
        <p className="py-4 text-center text-[11px] text-ash-500">
          Select an incident to inspect dispatch records.
        </p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/40 p-4 text-center text-[11px] text-ash-500">
          No dispatch requests recorded for this incident.
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((rec) => {
            const showUnitProgress =
              rec.provider_confirmed && VERIFIED_PROGRESS_STATUSES.has(rec.status);
            return (
              <div
                key={rec.id}
                className="space-y-2 rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold capitalize text-ash-100">
                      {rec.service_type}
                    </span>
                    <span
                      className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                        rec.sandbox_only
                          ? "border-violet-500/40 bg-violet-500/15 text-violet-200"
                          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                      }`}
                    >
                      {rec.mode}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-ash-300">
                    {showUnitProgress
                      ? rec.status
                      : rec.provider_confirmed &&
                          (rec.status === "rejected" || rec.status === "cancelled")
                        ? `${rec.status} (provider verified)`
                        : `${rec.status} (unconfirmed)`}
                  </span>
                </div>

                {rec.provider_confirmed && rec.external_reference_id && (
                  <div className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-300">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    <span>Ref: {rec.external_reference_id}</span>
                  </div>
                )}

                {rec.status === "pending" && !roleBlocked && (
                  <button
                    type="button"
                    disabled={reconcilingId === rec.id}
                    onClick={() => void handleReconcileStale(rec.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-ember-500/40 bg-ember-500/10 px-2 py-1 text-[10px] font-medium text-ember-200 hover:bg-ember-500/20 disabled:opacity-50"
                  >
                    {reconcilingId === rec.id && (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    )}
                    <span>Mark Stale Pending Failed</span>
                  </button>
                )}

                {rec.last_error && (
                  <p className="text-[10px] text-coral-300">{rec.last_error}</p>
                )}

                <p className="text-[10px] leading-relaxed text-ash-500">{rec.disclaimer}</p>

                {rec.events.length > 0 && (
                  <div className="space-y-1 border-t border-charcoal-800 pt-2">
                    <div className="text-[9px] font-semibold uppercase tracking-wider text-ash-500">
                      Audit Events ({rec.events.length})
                    </div>
                    {rec.events.map((evt) => (
                      <div
                        key={evt.id}
                        className="flex items-start justify-between gap-2 text-[10px] text-ash-400"
                      >
                        <span className="truncate">
                          {evt.event_type}
                          {evt.provider_verified ? " • verified" : ""}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] text-ash-500">
                          {new Date(evt.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
