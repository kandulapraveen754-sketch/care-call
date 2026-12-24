import { useCallback, useEffect, useRef, useState } from "react";
import { fetchCapabilities, fetchHealth } from "../api/health";
import type { CapabilityItem, HealthResponse } from "../api/types";

export type ConnectionState = "checking" | "online" | "offline";

export interface BackendStatusSnapshot {
  connection: ConnectionState;
  health: HealthResponse | null;
  capabilities: CapabilityItem[];
  latencyMs: number | null;
  errorMessage: string | null;
  lastCheckedAt: Date | null;
  refresh: () => Promise<void>;
}

export function useBackendStatus(): BackendStatusSnapshot {
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilityItem[]>([]);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);

  const mountedRef = useRef(true);
  const inflightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (inflightRef.current) {
      return inflightRef.current;
    }

    const job = (async () => {
      if (mountedRef.current) {
        setConnection((prev) => (prev === "online" ? prev : "checking"));
        setErrorMessage(null);
      }

      const [healthRes, capRes] = await Promise.allSettled([
        fetchHealth(),
        fetchCapabilities(),
      ]);

      if (!mountedRef.current) return;

      if (healthRes.status === "fulfilled") {
        setHealth(healthRes.value.data);
        setLatencyMs(healthRes.value.latencyMs);
        setConnection("online");
        setErrorMessage(null);
      } else {
        setConnection("offline");
        setLatencyMs(null);
        setErrorMessage(
          healthRes.reason instanceof Error
            ? healthRes.reason.message
            : "Backend API is currently unreachable.",
        );
      }

      if (capRes.status === "fulfilled") {
        setCapabilities(capRes.value.data.capabilities);
      } else if (healthRes.status !== "fulfilled") {
        setCapabilities([]);
      }

      setLastCheckedAt(new Date());
    })().finally(() => {
      inflightRef.current = null;
    });

    inflightRef.current = job;
    return job;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    connection,
    health,
    capabilities,
    latencyMs,
    errorMessage,
    lastCheckedAt,
    refresh,
  };
}
