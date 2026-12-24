import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";

export type RealtimeStatus =
  | "connecting"
  | "live"
  | "reconnecting"
  | "fallback"
  | "disabled";

const REALTIME_TABLES = [
  "incidents",
  "witness_reports",
  "conflict_assessments",
  "helpers",
  "relay_tasks",
] as const;

const DEBOUNCE_MS = 400;
const FALLBACK_POLL_MS = 15000;
const RECONNECT_DELAYS_MS = [3000, 6000, 12000, 30000];

interface UseCareCallRealtimeOptions {
  /** Called whenever a confirmed DB change event arrives (or fallback sync ticks). */
  onRefreshNeeded: (table: string, eventType: string) => void;
  enabled?: boolean;
}

export interface RealtimeSnapshot {
  status: RealtimeStatus;
  lastEventAt: Date | null;
  eventCount: number;
  lastTable: string | null;
}

/**
 * Subscribes to Supabase Realtime postgres_changes on all 5 core CareCall tables.
 *
 * Security & Honesty invariants:
 * - Existing strict RLS policies are NEVER weakened. Raw socket payloads are NOT
 *   injected directly into UI state; instead, confirmed changes trigger a debounced
 *   backend fetch so the dashboard only displays PostgreSQL-confirmed records.
 * - Handles channel cleanup, event deduplication, exponential reconnect, and a gentle
 *   visible-tab fallback refresh (15s) when Realtime is disconnected or unauthenticated.
 */
export function useCareCallRealtime({
  onRefreshNeeded,
  enabled = true,
}: UseCareCallRealtimeOptions): RealtimeSnapshot {
  const [status, setStatus] = useState<RealtimeStatus>(
    supabase && enabled ? "connecting" : "disabled",
  );
  const [lastEventAt, setLastEventAt] = useState<Date | null>(null);
  const [eventCount, setEventCount] = useState(0);
  const [lastTable, setLastTable] = useState<string | null>(null);

  const callbackRef = useRef(onRefreshNeeded);
  callbackRef.current = onRefreshNeeded;

  const seenKeysRef = useRef<Map<string, number>>(new Map());
  const debounceTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const statusRef = useRef<RealtimeStatus>(status);
  statusRef.current = status;

  useEffect(() => {
    if (!enabled || !supabase) {
      setStatus("disabled");
      return;
    }

    const client = supabase;
    let active = true;
    let channel: RealtimeChannel | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const scheduleRefresh = (table: string, eventType: string, dedupKey: string) => {
      const now = Date.now();
      // Prune stale dedup keys older than 10s
      for (const [k, ts] of seenKeysRef.current.entries()) {
        if (now - ts > 10000) seenKeysRef.current.delete(k);
      }
      if (seenKeysRef.current.has(dedupKey)) {
        return;
      }
      seenKeysRef.current.set(dedupKey, now);

      setLastEventAt(new Date());
      setLastTable(table);
      setEventCount((c) => c + 1);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (active) {
          callbackRef.current(table, eventType);
        }
      }, DEBOUNCE_MS);
    };

    const subscribe = () => {
      if (!active) return;
      if (channel) {
        void client.removeChannel(channel);
        channel = null;
      }

      setStatus(attempt === 0 ? "connecting" : "reconnecting");

      const nextChannel = client.channel("carecall-ops-realtime");
      for (const table of REALTIME_TABLES) {
        nextChannel.on(
          "postgres_changes",
          { event: "*", schema: "public", table },
          (payload) => {
            const record = (payload.new ?? payload.old ?? {}) as Record<string, unknown>;
            const rowId = String(record.id ?? "");
            const key = `${table}:${payload.eventType}:${rowId}:${payload.commit_timestamp ?? ""}`;
            scheduleRefresh(table, payload.eventType, key);
          },
        );
      }

      nextChannel.subscribe((channelStatus) => {
        if (!active) return;
        if (channelStatus === "SUBSCRIBED") {
          attempt = 0;
          setStatus("live");
          return;
        }
        if (
          channelStatus === "CHANNEL_ERROR" ||
          channelStatus === "TIMED_OUT" ||
          channelStatus === "CLOSED"
        ) {
          setStatus("fallback");
          const delay =
            RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
          attempt += 1;
          reconnectTimerRef.current = window.setTimeout(() => {
            if (active) subscribe();
          }, delay);
        }
      });

      channel = nextChannel;
    };

    subscribe();

    // Gentle visible-tab fallback sync: ensures local unauthenticated dev (strict RLS)
    // and any momentarily dropped sockets still refresh confirmed PostgreSQL data automatically.
    const pollId = window.setInterval(() => {
      if (!active || document.visibilityState !== "visible") return;
      // Always refresh silently as fallback when Realtime isn't live; skip redundant poll when live
      // unless unauthenticated (RLS blocks postgres_changes for anon by design).
      if (statusRef.current !== "live") {
        callbackRef.current("poll_fallback", "REFRESH");
      } else {
        void client.auth.getSession().then(({ data }) => {
          if (active && !data.session) {
            callbackRef.current("rls_sync_fallback", "REFRESH");
          }
        });
      }
    }, FALLBACK_POLL_MS);

    return () => {
      active = false;
      clearTimers();
      window.clearInterval(pollId);
      if (channel) {
        void client.removeChannel(channel);
      }
    };
  }, [enabled]);

  return { status, lastEventAt, eventCount, lastTable };
}
