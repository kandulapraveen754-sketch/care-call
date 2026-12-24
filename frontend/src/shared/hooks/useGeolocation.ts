import { useCallback, useState } from "react";

export type GeolocationStatus =
  | "idle"
  | "requesting"
  | "active"
  | "denied"
  | "unavailable"
  | "error";

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  capturedAt: Date;
}

export function useGeolocation() {
  const [status, setStatus] = useState<GeolocationStatus>("idle");
  const [coords, setCoords] = useState<GeoCoordinates | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setStatus("unavailable");
      setCoords(null);
      setError("Geolocation is not supported by this browser.");
      return;
    }

    setStatus("requesting");
    setError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCoords({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: Math.round(position.coords.accuracy),
          capturedAt: new Date(position.timestamp),
        });
        setStatus("active");
        setError(null);
      },
      (geoError) => {
        setCoords(null);
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setStatus("denied");
          setError("Location permission was denied. You can enter a landmark manually.");
        } else if (geoError.code === geoError.TIMEOUT) {
          setStatus("error");
          setError("Location request timed out. Try again or enter an address manually.");
        } else {
          setStatus("error");
          setError("Unable to retrieve current GPS position.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0,
      },
    );
  }, []);

  const clearLocation = useCallback(() => {
    setStatus("idle");
    setCoords(null);
    setError(null);
  }, []);

  return {
    status,
    coords,
    error,
    requestLocation,
    clearLocation,
  };
}
