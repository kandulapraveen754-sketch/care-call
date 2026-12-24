import { useCallback, useState } from "react";

export type SessionEventTone = "emerald" | "violet" | "ember" | "coral";

export interface SessionEvent {
  id: string;
  timestamp: Date;
  source: string;
  title: string;
  detail: string;
  tone: SessionEventTone;
}

export function useSessionEvents() {
  const [events, setEvents] = useState<SessionEvent[]>([]);

  const recordEvent = useCallback(
    (source: string, title: string, detail: string, tone: SessionEventTone = "violet") => {
      setEvents((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date(),
          source,
          title,
          detail,
          tone,
        },
        ...prev.slice(0, 49),
      ]);
    },
    [],
  );

  const clearEvents = useCallback(() => {
    setEvents([]);
  }, []);

  return { events, recordEvent, clearEvents };
}
