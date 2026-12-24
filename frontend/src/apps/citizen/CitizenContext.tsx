import { createContext, useContext, type ReactNode } from "react";
import { useBackendStatus, type BackendStatusSnapshot } from "@/shared/hooks/useBackendStatus";
import { useGeolocation } from "@/shared/hooks/useGeolocation";

interface CitizenContextValue {
  backend: BackendStatusSnapshot;
  geo: ReturnType<typeof useGeolocation>;
}

const CitizenContext = createContext<CitizenContextValue | null>(null);

export function CitizenProvider({ children }: { children: ReactNode }) {
  const backend = useBackendStatus();
  const geo = useGeolocation();

  return (
    <CitizenContext.Provider value={{ backend, geo }}>
      {children}
    </CitizenContext.Provider>
  );
}

export function useCitizenContext(): CitizenContextValue {
  const ctx = useContext(CitizenContext);
  if (!ctx) {
    throw new Error("useCitizenContext must be used inside CitizenProvider");
  }
  return ctx;
}
