import { API_BASE_URL, API_V1_PREFIX, ApiError, apiRequest } from "./client";
import type {
  ApiResult,
  EmergencyCategory,
  IncidentListResponse,
  IncidentPhotoResponse,
  IncidentRecord,
  WitnessReportRecord,
  WitnessReportSubmitResponse,
} from "./types";

export interface WitnessReportCreatePayload {
  category: EmergencyCategory;
  statement: string;
  location_text?: string;
  latitude?: number;
  longitude?: number;
}

export function fetchWitnessReports(
  incidentId: string,
): Promise<ApiResult<WitnessReportRecord[]>> {
  return apiRequest<WitnessReportRecord[]>(
    `/incidents/${encodeURIComponent(incidentId)}/witness-reports`,
  );
}

export function submitWitnessReport(
  incidentId: string,
  payload: WitnessReportCreatePayload,
): Promise<ApiResult<WitnessReportSubmitResponse>> {
  return apiRequest<WitnessReportSubmitResponse>(
    `/incidents/${encodeURIComponent(incidentId)}/witness-reports`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export interface IncidentCreatePayload {
  category: EmergencyCategory;
  description: string;
  location_text?: string;
  latitude?: number;
  longitude?: number;
  caller_contact?: string;
}

export interface TriageAnalyzePayload {
  category: EmergencyCategory;
  description: string;
}

export function fetchIncidents(): Promise<ApiResult<IncidentListResponse>> {
  return apiRequest<IncidentListResponse>("/incidents");
}

export function submitIncident(
  payload: IncidentCreatePayload,
): Promise<ApiResult<IncidentRecord>> {
  return apiRequest<IncidentRecord>("/incidents", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getIncidentPhotoUrl(incidentId: string): string {
  return `${API_BASE_URL}${API_V1_PREFIX}/incidents/${encodeURIComponent(incidentId)}/photo`;
}

export function uploadIncidentPhoto(
  incidentId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ApiResult<IncidentPhotoResponse>> {
  const formData = new FormData();
  formData.append("file", file);

  const url = `${API_BASE_URL}${API_V1_PREFIX}/incidents/${encodeURIComponent(incidentId)}/photo`;
  const startedAt = performance.now();

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.timeout = 30000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      const latencyMs = Math.round(performance.now() - startedAt);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as IncidentPhotoResponse;
          if (onProgress) onProgress(100);
          resolve({ data, latencyMs });
        } catch {
          reject(new ApiError(xhr.status, "Invalid JSON response from photo upload."));
        }
        return;
      }

      let detail = `Photo upload failed with HTTP ${xhr.status}`;
      try {
        const body = JSON.parse(xhr.responseText) as { detail?: string };
        if (body.detail) detail = body.detail;
      } catch {
        // retain fallback error message
      }
      reject(new ApiError(xhr.status, detail));
    };

    xhr.onerror = () => {
      reject(new ApiError(0, "Network error while uploading photo."));
    };

    xhr.ontimeout = () => {
      reject(new ApiError(0, "Photo upload timed out."));
    };

    xhr.send(formData);
  });
}

export function analyzeTriage(
  payload: TriageAnalyzePayload,
): Promise<ApiResult<Record<string, unknown>>> {
  return apiRequest<Record<string, unknown>>("/triage/analyze", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
