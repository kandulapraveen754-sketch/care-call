import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { fetchIncidents } from "@/shared/api/incidents";
import {
  fetchHelpers,
  fetchIncidentDetail,
  fetchIncidentStats,
  fetchRelayTasks,
  updateIncident,
  type IncidentUpdatePayload,
} from "@/shared/api/operations";
import type {
  HelperListResponse,
  IncidentDetailResponse,
  IncidentListResponse,
  IncidentStatsResponse,
  RelayTaskListResponse,
} from "@/shared/api/types";
import {
  useBackendStatus,
  type BackendStatusSnapshot,
} from "@/shared/hooks/useBackendStatus";
import {
  useCareCallRealtime,
  type RealtimeSnapshot,
} from "@/shared/hooks/useCareCallRealtime";
import { useGeolocation } from "@/shared/hooks/useGeolocation";
import {
  useSessionEvents,
  type SessionEvent,
  type SessionEventTone,
} from "@/shared/hooks/useSessionEvents";

interface DashboardContextValue {
  backend: BackendStatusSnapshot;
  realtime: RealtimeSnapshot;
  stats: IncidentStatsResponse | null;
  statsError: string | null;
  incidents: IncidentListResponse | null;
  relayTasks: RelayTaskListResponse | null;
  helpers: HelperListResponse | null;
  selectedIncidentId: string | null;
  setSelectedIncidentId: (id: string | null) => void;
  selectedDetail: IncidentDetailResponse | null;
  detailError: string | null;
  loadingDetail: boolean;
  incidentError: string | null;
  loadingData: boolean;
  syncAll: () => Promise<void>;
  updateSelectedIncident: (payload: IncidentUpdatePayload) => Promise<void>;
  geo: ReturnType<typeof useGeolocation>;
  events: SessionEvent[];
  recordEvent: (
    source: string,
    title: string,
    detail: string,
    tone?: SessionEventTone,
  ) => void;
  clearEvents: () => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function DashboardProvider({ children }: { children: ReactNode }) {
  const backend = useBackendStatus();
  const geo = useGeolocation();
  const { events, recordEvent, clearEvents } = useSessionEvents();

  const [stats, setStats] = useState<IncidentStatsResponse | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<IncidentListResponse | null>(null);
  const [relayTasks, setRelayTasks] = useState<RelayTaskListResponse | null>(null);
  const [helpers, setHelpers] = useState<HelperListResponse | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<IncidentDetailResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [incidentError, setIncidentError] = useState<string | null>(null);
  // Start true so initial render shows honest loading states instead of "source: unavailable".
  const [loadingData, setLoadingData] = useState(true);

  const mountedRef = useRef(true);
  const inflightLoadRef = useRef<Promise<void> | null>(null);
  const detailGenRef = useRef(0);
  const inflightDetailRef = useRef<{ id: string; promise: Promise<void> } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadOperationsData = useCallback(async () => {
    if (inflightLoadRef.current) {
      return inflightLoadRef.current;
    }

    const job = (async () => {
      if (mountedRef.current) {
        setLoadingData(true);
      }

      // Fetch independently so one slow/failing endpoint never wipes out other live data.
      // Safe GET retries + in-flight deduplication happen automatically in apiRequest().
      const [statsRes, incRes, relayRes, helperRes] = await Promise.allSettled([
        fetchIncidentStats(),
        fetchIncidents(),
        fetchRelayTasks(),
        fetchHelpers(),
      ]);

      if (!mountedRef.current) return;

      if (statsRes.status === "fulfilled") {
        setStats(statsRes.value.data);
        setStatsError(null);
      } else {
        setStatsError(
          statsRes.reason instanceof Error
            ? statsRes.reason.message
            : "Unable to load incident statistics.",
        );
      }

      if (incRes.status === "fulfilled") {
        setIncidents(incRes.value.data);
        setIncidentError(null);
        setSelectedIncidentId((prev) => {
          if (prev && incRes.value.data.items.some((item) => item.id === prev)) {
            return prev;
          }
          return incRes.value.data.items[0]?.id ?? null;
        });
      } else {
        const msg =
          incRes.reason instanceof Error
            ? incRes.reason.message
            : "Unable to load incidents.";
        setIncidentError(msg);
        recordEvent("GET /incidents", "Incident fetch failed", msg, "coral");
      }

      if (relayRes.status === "fulfilled") {
        setRelayTasks(relayRes.value.data);
      }
      if (helperRes.status === "fulfilled") {
        setHelpers(helperRes.value.data);
      }

      if (incRes.status === "fulfilled") {
        const incCount = incRes.value.data.items.length;
        const taskCount =
          relayRes.status === "fulfilled" ? relayRes.value.data.items.length : 0;
        const helperCount =
          helperRes.status === "fulfilled" ? helperRes.value.data.items.length : 0;
        recordEvent(
          "Operations Sync",
          "Shared telemetry refreshed",
          `${incCount} incident(s), ${taskCount} relay task(s), ${helperCount} helper(s) (source: ${incRes.value.data.source}).`,
          incRes.value.data.configured ? "emerald" : "violet",
        );
      }

      setLoadingData(false);
    })().finally(() => {
      inflightLoadRef.current = null;
    });

    inflightLoadRef.current = job;
    return job;
  }, [recordEvent]);

  const loadDetail = useCallback(async (id: string) => {
    if (inflightDetailRef.current && inflightDetailRef.current.id === id) {
      return inflightDetailRef.current.promise;
    }

    const gen = ++detailGenRef.current;
    if (mountedRef.current) {
      setLoadingDetail(true);
      setDetailError(null);
    }

    const promise = (async () => {
      try {
        const res = await fetchIncidentDetail(id);
        if (mountedRef.current && gen === detailGenRef.current) {
          setSelectedDetail(res.data);
        }
      } catch (err) {
        if (mountedRef.current && gen === detailGenRef.current) {
          setSelectedDetail(null);
          setDetailError(
            err instanceof Error ? err.message : "Failed to load incident details.",
          );
        }
      } finally {
        if (mountedRef.current && gen === detailGenRef.current) {
          setLoadingDetail(false);
        }
      }
    })().finally(() => {
      if (inflightDetailRef.current?.promise === promise) {
        inflightDetailRef.current = null;
      }
    });

    inflightDetailRef.current = { id, promise };
    return promise;
  }, []);

  useEffect(() => {
    void loadOperationsData();
  }, [loadOperationsData]);

  useEffect(() => {
    if (!selectedIncidentId) {
      setSelectedDetail(null);
      setDetailError(null);
      return;
    }
    void loadDetail(selectedIncidentId);
  }, [selectedIncidentId, loadDetail]);

  const syncAll = useCallback(async () => {
    await Promise.all([
      backend.refresh(),
      loadOperationsData(),
      selectedIncidentId ? loadDetail(selectedIncidentId) : Promise.resolve(),
    ]);
  }, [backend, loadOperationsData, loadDetail, selectedIncidentId]);

  const updateSelectedIncident = useCallback(
    async (payload: IncidentUpdatePayload) => {
      if (!selectedIncidentId) return;
      const updated = await updateIncident(selectedIncidentId, payload);
      recordEvent(
        "PATCH /incidents",
        "Incident updated",
        `${updated.data.id.slice(0, 8)} → status: ${updated.data.status}, severity: ${updated.data.severity ?? "unassigned"}`,
        "emerald",
      );
      await Promise.all([loadOperationsData(), loadDetail(selectedIncidentId)]);
    },
    [selectedIncidentId, loadOperationsData, loadDetail, recordEvent],
  );

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedIncidentId;

  const realtime = useCareCallRealtime({
    enabled: true,
    onRefreshNeeded: useCallback(
      (table: string, eventType: string) => {
        void loadOperationsData();
        const currentId = selectedIdRef.current;
        if (currentId) {
          void loadDetail(currentId);
        }
        if (eventType !== "REFRESH") {
          recordEvent(
            `Realtime (${table})`,
            `Confirmed DB ${eventType.toLowerCase()}`,
            `Synced dashboard from PostgreSQL after ${table} change.`,
            "emerald",
          );
        }
      },
      [loadOperationsData, loadDetail, recordEvent],
    ),
  });

  return (
    <DashboardContext.Provider
      value={{
        backend,
        realtime,
        stats,
        statsError,
        incidents,
        relayTasks,
        helpers,
        selectedIncidentId,
        setSelectedIncidentId,
        selectedDetail,
        detailError,
        loadingDetail,
        incidentError,
        loadingData,
        syncAll,
        updateSelectedIncident,
        geo,
        events,
        recordEvent,
        clearEvents,
      }}
    >
      {children}
    </DashboardContext.Provider>
  );
}

export function useDashboardContext(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) {
    throw new Error("useDashboardContext must be used inside DashboardProvider");
  }
  return ctx;
}
