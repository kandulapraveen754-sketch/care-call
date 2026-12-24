import { apiRequest } from "./client";
import type { ApiResult, CapabilitiesResponse, HealthResponse } from "./types";

export function fetchHealth(): Promise<ApiResult<HealthResponse>> {
  return apiRequest<HealthResponse>("/health");
}

export function fetchCapabilities(): Promise<ApiResult<CapabilitiesResponse>> {
  return apiRequest<CapabilitiesResponse>("/health/capabilities");
}
