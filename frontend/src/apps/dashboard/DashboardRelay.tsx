import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Loader2,
  Plus,
  Route,
  Send,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "@/shared/api/client";
import {
  createRelayTask,
  deleteRelayTask,
  offerRelayTask,
  respondRelayTask,
  updateRelayTaskProgress,
  updateRelayTaskStatus,
} from "@/shared/api/operations";
import type {
  EmergencyCategory,
  RelayProgressStatus,
  RelayTaskRecord,
} from "@/shared/api/types";
import { EMERGENCY_DOMAINS } from "@/shared/constants/emergency";
import { useDashboardContext } from "./DashboardContext";

const RELAY_LANES = [
  { key: "queued" as const, title: "Queued / Pending Consent", accent: "text-ember-400", border: "border-ember-500/25" },
  { key: "active" as const, title: "Active (Consented)", accent: "text-violet-400", border: "border-violet-500/25" },
  { key: "completed" as const, title: "Completed", accent: "text-emerald-400", border: "border-emerald-500/25" },
];

const CONSENT_BADGE = {
  unassigned: "border-charcoal-700 bg-charcoal-950 text-ash-400",
  pending_consent: "border-ember-500/40 bg-ember-500/10 text-ember-300",
  accepted: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  rejected: "border-coral-500/40 bg-coral-500/10 text-coral-300",
  withdrawn: "border-charcoal-700 bg-charcoal-950 text-ash-400",
};

export function DashboardRelay() {
  const { incidents, relayTasks, helpers, syncAll, recordEvent } = useDashboardContext();

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<EmergencyCategory>("medical");
  const [incidentId, setIncidentId] = useState("");
  const [instructions, setInstructions] = useState("");
  const [creating, setCreating] = useState(false);

  const [offerChoice, setOfferChoice] = useState<Record<string, string>>({});
  const [noteChoice, setNoteChoice] = useState<Record<string, string>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const allHelpers = helpers?.items ?? [];
  const eligibleHelpers = allHelpers.filter(
    (h) => h.verified && h.availability === "available",
  );
  const helperName = (id: string | null) =>
    id ? allHelpers.find((h) => h.id === id)?.display_name ?? id.slice(0, 8) : "—";

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      setFeedback({ ok: false, message: "Task title must be at least 3 characters." });
      return;
    }
    setCreating(true);
    setFeedback(null);
    try {
      const res = await createRelayTask({
        title: title.trim(),
        category,
        incident_id: incidentId || undefined,
        instructions: instructions.trim() || undefined,
      });
      setTitle("");
      setInstructions("");
      setIncidentId("");
      setShowCreate(false);
      setFeedback({
        ok: true,
        message: `Task '${res.data.title}' queued. Offer it to a verified available helper for consent.`,
      });
      recordEvent("POST /relay/tasks", "Relay task queued", res.data.title, "ember");
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to create relay task.",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleOffer = async (taskId: string) => {
    const helperId = offerChoice[taskId];
    if (!helperId) {
      setFeedback({ ok: false, message: "Select a verified available helper first." });
      return;
    }
    setBusyTaskId(taskId);
    setFeedback(null);
    try {
      await offerRelayTask(taskId, helperId);
      setFeedback({
        ok: true,
        message: `Task offered to ${helperName(helperId)} — awaiting explicit consent.`,
      });
      recordEvent(
        "POST /relay/offer",
        "Consent offer sent",
        `Task ${taskId.slice(0, 8)} → ${helperName(helperId)}`,
        "violet",
      );
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to offer task.",
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleRespond = async (
    task: RelayTaskRecord,
    decision: "accept" | "reject",
  ) => {
    if (!task.offered_helper_id) return;
    setBusyTaskId(task.id);
    setFeedback(null);
    try {
      await respondRelayTask(
        task.id,
        task.offered_helper_id,
        decision,
        noteChoice[task.id],
      );
      setFeedback({
        ok: true,
        message:
          decision === "accept"
            ? `${helperName(task.offered_helper_id)} accepted task '${task.title}'.`
            : `${helperName(task.offered_helper_id)} declined task '${task.title}'.`,
      });
      recordEvent(
        "POST /relay/respond",
        decision === "accept" ? "Task accepted by helper" : "Task declined by helper",
        `${task.title} (${helperName(task.offered_helper_id)})`,
        decision === "accept" ? "emerald" : "ember",
      );
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to submit consent response.",
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleProgress = async (
    task: RelayTaskRecord,
    next: RelayProgressStatus,
  ) => {
    if (!task.assigned_helper_id) return;
    setBusyTaskId(task.id);
    setFeedback(null);
    try {
      await updateRelayTaskProgress(task.id, task.assigned_helper_id, next);
      setFeedback({
        ok: true,
        message: `Updated '${task.title}' progress to '${next.replace("_", " ")}'.`,
      });
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to update task progress.",
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setBusyTaskId(taskId);
    setFeedback(null);
    try {
      await deleteRelayTask(taskId);
      setFeedback({ ok: true, message: "Relay task deleted." });
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to delete task.",
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleComplete = async (taskId: string) => {
    setBusyTaskId(taskId);
    setFeedback(null);
    try {
      await updateRelayTaskStatus(taskId, "completed");
      setFeedback({
        ok: true,
        message: "Task marked completed and assigned helper returned to available.",
      });
      recordEvent(
        "PATCH /relay/tasks",
        "Relay task completed",
        `Task ${taskId.slice(0, 8)} completed.`,
        "emerald",
      );
      await syncAll();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof ApiError ? err.detail : "Failed to update task status.",
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ash-100">
            Rescue Relay Task Management
          </h1>
          <p className="mt-1 text-xs text-ash-400">
            Consent-based community helper coordination stored in{" "}
            <span className="font-mono text-ash-300">public.relay_tasks</span>. Only
            verified available helpers can receive task offers.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showCreate ? "Cancel" : "Create Relay Task"}</span>
        </button>
      </div>

      {/* Honest non-official-dispatch notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-ember-500/35 bg-ember-500/10 px-4 py-2.5 text-xs text-ember-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ember-400" aria-hidden="true" />
        <span>
          <strong className="text-ash-100">Community coordination only — NOT official emergency dispatch.</strong>{" "}
          All assignments require explicit helper consent. Call 112 for official police, fire, or medical dispatch.
        </span>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            feedback.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-coral-500/35 bg-coral-500/10 text-coral-200"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={(e) => void handleCreateTask(e)}
          className="grid grid-cols-12 gap-3 rounded-2xl border border-emerald-500/30 bg-charcoal-900 p-4"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Task title (e.g. Check scene safety & share landmark) *"
            required
            className="col-span-12 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 md:col-span-4"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as EmergencyCategory)}
            aria-label="Task category"
            className="col-span-6 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 md:col-span-2"
          >
            {EMERGENCY_DOMAINS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.shortLabel}
              </option>
            ))}
          </select>
          <select
            value={incidentId}
            onChange={(e) => setIncidentId(e.target.value)}
            aria-label="Link incident"
            className="col-span-6 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 md:col-span-3"
          >
            <option value="">No linked incident (optional)</option>
            {(incidents?.items ?? []).map((inc) => (
              <option key={inc.id} value={inc.id}>
                INC-{inc.id.slice(0, 8)} ({inc.category})
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={creating}
            className="col-span-12 inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-violet-500 px-3 py-2 text-xs font-semibold text-ash-100 disabled:opacity-50 md:col-span-3"
          >
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>Queue Task</span>
          </button>
          <input
            type="text"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Optional safety instructions for helper (never ask helpers to enter active hazards)"
            className="col-span-12 rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100"
          />
        </form>
      )}

      <div className="grid grid-cols-12 gap-5">
        {/* 3-Column Relay Kanban */}
        <section
          aria-label="Rescue Relay lanes"
          className="col-span-12 grid grid-cols-1 gap-4 md:grid-cols-3 xl:col-span-9"
        >
          {RELAY_LANES.map((lane) => {
            const laneItems = (relayTasks?.items ?? []).filter(
              (item) => item.status === lane.key,
            );
            return (
              <div
                key={lane.key}
                className={`flex min-h-[380px] flex-col rounded-2xl border bg-charcoal-900 p-4 ${lane.border}`}
              >
                <div className="flex items-center justify-between border-b border-charcoal-800 pb-3">
                  <div className="flex items-center gap-2">
                    <Route className={`h-4 w-4 ${lane.accent}`} aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-ash-100">{lane.title}</h2>
                  </div>
                  <span className="rounded-full border border-charcoal-750 bg-charcoal-950 px-2 py-0.5 font-mono text-[11px] text-ash-400">
                    {laneItems.length}
                  </span>
                </div>

                {laneItems.length === 0 ? (
                  <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-charcoal-750 bg-charcoal-950/50 p-5 text-center">
                    <Clock3 className="mb-2 h-5 w-5 text-ash-500" aria-hidden="true" />
                    <p className="text-xs text-ash-400">0 tasks in this lane</p>
                  </div>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {laneItems.map((task) => {
                      const isBusy = busyTaskId === task.id;
                      return (
                        <li
                          key={task.id}
                          className="space-y-2.5 rounded-xl border border-charcoal-800 bg-charcoal-950/75 p-3 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-ash-100">{task.title}</span>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${CONSENT_BADGE[task.consent_status]}`}
                            >
                              {task.consent_status.replace("_", " ")}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-2 font-mono text-[10px] text-ash-500">
                            <span>{task.category}</span>
                            {task.incident_id && (
                              <span className="text-violet-300">
                                INC-{task.incident_id.slice(0, 8)}
                              </span>
                            )}
                          </div>

                          {task.instructions && (
                            <p className="text-[11px] text-ash-300">{task.instructions}</p>
                          )}

                          {task.response_note && (
                            <p className="rounded-lg border border-charcoal-800 bg-charcoal-900 px-2.5 py-1.5 text-[11px] text-ash-300">
                              Note: {task.response_note}
                            </p>
                          )}

                          {/* Queued & unassigned/rejected: Offer to verified available helper */}
                          {task.status === "queued" &&
                            task.consent_status !== "pending_consent" && (
                              <div className="space-y-2 border-t border-charcoal-800 pt-2">
                                <select
                                  value={offerChoice[task.id] ?? ""}
                                  onChange={(e) =>
                                    setOfferChoice((prev) => ({
                                      ...prev,
                                      [task.id]: e.target.value,
                                    }))
                                  }
                                  aria-label="Select helper to offer task"
                                  className="w-full rounded-lg border border-charcoal-700 bg-charcoal-900 px-2 py-1.5 text-[11px] text-ash-100"
                                >
                                  <option value="">Choose verified available helper…</option>
                                  {allHelpers.map((h) => {
                                    const eligible =
                                      h.verified && h.availability === "available";
                                    return (
                                      <option key={h.id} value={h.id} disabled={!eligible}>
                                        {h.display_name} —{" "}
                                        {!h.verified
                                          ? "unverified (blocked)"
                                          : h.availability}
                                      </option>
                                    );
                                  })}
                                </select>
                                <button
                                  type="button"
                                  disabled={isBusy || eligibleHelpers.length === 0}
                                  onClick={() => void handleOffer(task.id)}
                                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
                                >
                                  <Send className="h-3 w-3" aria-hidden="true" />
                                  <span>Offer for Consent</span>
                                </button>
                              </div>
                            )}

                          {/* Pending consent: explicit accept or reject */}
                          {task.status === "queued" &&
                            task.consent_status === "pending_consent" && (
                              <div className="space-y-2 border-t border-charcoal-800 pt-2">
                                <div className="text-[11px] text-ember-300">
                                  Offered to:{" "}
                                  <strong>{helperName(task.offered_helper_id)}</strong>
                                </div>
                                <input
                                  type="text"
                                  value={noteChoice[task.id] ?? ""}
                                  onChange={(e) =>
                                    setNoteChoice((prev) => ({
                                      ...prev,
                                      [task.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Optional helper response note…"
                                  className="w-full rounded-lg border border-charcoal-700 bg-charcoal-900 px-2 py-1 text-[11px] text-ash-100"
                                />
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleRespond(task, "accept")}
                                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                                  >
                                    <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                                    <span>Accept</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleRespond(task, "reject")}
                                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-coral-500/40 bg-coral-500/15 px-2 py-1.5 text-[11px] font-semibold text-coral-200 hover:bg-coral-500/25 disabled:opacity-40"
                                  >
                                    <ThumbsDown className="h-3 w-3" aria-hidden="true" />
                                    <span>Decline</span>
                                  </button>
                                </div>
                              </div>
                            )}

                          {/* Active: assigned helper + live progress controls */}
                          {task.status === "active" && (
                            <div className="space-y-2 border-t border-charcoal-800 pt-2">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-emerald-300">
                                  Helper:{" "}
                                  <strong>{helperName(task.assigned_helper_id)}</strong>
                                </span>
                                <span className="rounded-full border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 font-mono text-[9px] uppercase text-violet-200">
                                  {task.progress_status.replace("_", " ")}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                {task.progress_status === "accepted" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleProgress(task, "en_route")}
                                    className="rounded-lg border border-ember-500/40 bg-ember-500/15 py-1.5 text-[10px] font-semibold text-ember-200 disabled:opacity-40"
                                  >
                                    En Route
                                  </button>
                                )}
                                {(task.progress_status === "accepted" || task.progress_status === "en_route") && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleProgress(task, "arrived")}
                                    className="rounded-lg border border-violet-500/40 bg-violet-500/15 py-1.5 text-[10px] font-semibold text-violet-200 disabled:opacity-40"
                                  >
                                    Arrived
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleComplete(task.id)}
                                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 py-1.5 text-[10px] font-semibold text-emerald-200 disabled:opacity-40"
                                >
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Complete</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleProgress(task, "cancelled")}
                                  className="rounded-lg border border-coral-500/40 bg-coral-500/15 py-1.5 text-[10px] font-semibold text-coral-200 disabled:opacity-40"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}

                          {task.status === "completed" && task.assigned_helper_id && (
                            <div className="border-t border-charcoal-800 pt-2 text-[11px] text-ash-400">
                              Completed by {helperName(task.assigned_helper_id)}
                            </div>
                          )}

                          {task.status !== "active" && (
                            <div className="flex justify-end border-t border-charcoal-800/70 pt-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteTask(task.id)}
                                className="inline-flex items-center gap-1 text-[10px] text-ash-500 hover:text-coral-300 disabled:opacity-40"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </section>

        {/* Live Helper Availability Rail */}
        <aside className="col-span-12 space-y-4 rounded-2xl border border-charcoal-800 bg-charcoal-900 p-4 xl:col-span-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-ember-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ash-100">Helper Roster</h2>
            </div>
            <Link
              to="/dashboard/helpers"
              className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200"
            >
              Manage
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {[
              { label: "Available", value: helpers?.counts.available ?? 0, dot: "bg-emerald-400" },
              { label: "En Route", value: helpers?.counts.en_route ?? 0, dot: "bg-ember-400" },
              { label: "Assigned", value: helpers?.counts.assigned ?? 0, dot: "bg-violet-400" },
              { label: "Offline", value: helpers?.counts.offline ?? 0, dot: "bg-ash-500" },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-charcoal-800 bg-charcoal-950/60 p-2.5"
              >
                <div className="flex items-center gap-1.5 text-[10px] text-ash-400">
                  <span className={`h-1.5 w-1.5 rounded-full ${item.dot}`} />
                  <span>{item.label}</span>
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-ash-100">
                  {item.value}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2 border-t border-charcoal-800 pt-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ash-500">
              Eligible (Verified &amp; Available): {eligibleHelpers.length}
            </div>
            {eligibleHelpers.length === 0 ? (
              <p className="text-[11px] leading-relaxed text-ash-500">
                No verified helpers are currently marked available. Register &amp; verify
                a helper in Helper Availability first.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {eligibleHelpers.map((h) => (
                  <li
                    key={h.id}
                    className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-2 text-[11px]"
                  >
                    <div className="font-semibold text-ash-100">{h.display_name}</div>
                    <div className="text-ash-400">{h.role}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
