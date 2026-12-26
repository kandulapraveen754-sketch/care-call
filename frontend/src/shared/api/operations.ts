import { apiRequest } from "./client";
import type {
  ApiResult,
  AssessmentHistoryItem,
  ConflictAssessment,
  DispatchGatewayStatusResponse,
  DispatchListResponse,
  DispatchRequestRecord,
  DispatchServiceType,
  EmergencyCategory,
  HelperAvailabilityStatus,
  HelperListResponse,
  HelperRecord,
  IncidentDetailResponse,
  IncidentRecord,
  IncidentSeverity,
  IncidentStatsResponse,
  IncidentStatus,
  NearbyHelpersResponse,
  RelayProgressStatus,
  RelayTaskListResponse,
  RelayTaskRecord,
  RelayTaskStatus,
} from "./types";

export interface IncidentUpdatePayload {
  status?: IncidentStatus;
  severity?: IncidentSeverity;
}

export interface HelperRegisterPayload {
  display_name: string;
  role_label: string;
  skills?: string;
  latitude?: number;
  longitude?: number;
}

export interface HelperAvailabilityPayload {
  availability: HelperAvailabilityStatus;
  latitude?: number;
  longitude?: number;
  skills?: string;
}

export interface RelayTaskCreatePayload {
  incident_id?: string;
  title: string;
  category: EmergencyCategory;
  instructions?: string;
}

export function updateIncident(
  incidentId: string,
  payload: IncidentUpdatePayload,
): Promise<ApiResult<IncidentRecord>> {
  return apiRequest<IncidentRecord>(
    `/incidents/${encodeURIComponent(incidentId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function fetchIncidentStats(): Promise<ApiResult<IncidentStatsResponse>> {
  return apiRequest<IncidentStatsResponse>("/incidents/stats");
}

export function fetchIncidentDetail(
  incidentId: string,
): Promise<ApiResult<IncidentDetailResponse>> {
  return apiRequest<IncidentDetailResponse>(
    `/incidents/${encodeURIComponent(incidentId)}`,
  );
}

export function fetchRelayTasks(): Promise<ApiResult<RelayTaskListResponse>> {
  return apiRequest<RelayTaskListResponse>("/relay/tasks");
}

export function createRelayTask(
  payload: RelayTaskCreatePayload,
): Promise<ApiResult<RelayTaskRecord>> {
  return apiRequest<RelayTaskRecord>("/relay/tasks", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function offerRelayTask(
  taskId: string,
  helperId: string,
): Promise<ApiResult<RelayTaskRecord>> {
  return apiRequest<RelayTaskRecord>(
    `/relay/tasks/${encodeURIComponent(taskId)}/offer`,
    {
      method: "POST",
      body: JSON.stringify({ helper_id: helperId }),
    },
  );
}

export function respondRelayTask(
  taskId: string,
  helperId: string,
  decision: "accept" | "reject",
  responseNote?: string,
): Promise<ApiResult<RelayTaskRecord>> {
  return apiRequest<RelayTaskRecord>(
    `/relay/tasks/${encodeURIComponent(taskId)}/respond`,
    {
      method: "POST",
      body: JSON.stringify({
        helper_id: helperId,
        decision,
        response_note: responseNote || undefined,
      }),
    },
  );
}

export function updateRelayTaskStatus(
  taskId: string,
  status: RelayTaskStatus,
): Promise<ApiResult<RelayTaskRecord>> {
  return apiRequest<RelayTaskRecord>(
    `/relay/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status }),
    },
  );
}

export function createCitizenAssistanceRequest(payload: {
  incident_id: string;
  title?: string;
  instructions?: string;
  helper_id?: string;
}): Promise<ApiResult<RelayTaskRecord>> {
  return apiRequest<RelayTaskRecord>("/relay/requests", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchHelperTasks(
  helperId: string,
): Promise<ApiResult<RelayTaskRecord[]>> {
  return apiRequest<RelayTaskRecord[]>(
    `/helpers/${encodeURIComponent(helperId)}/tasks`,
  );
}

export function updateRelayTaskProgress(
  taskId: string,
  helperId: string,
  progressStatus: RelayProgressStatus,
  responseNote?: string,
): Promise<ApiResult<RelayTaskRecord>> {
  return apiRequest<RelayTaskRecord>(
    `/relay/tasks/${encodeURIComponent(taskId)}/progress`,
    {
      method: "PATCH",
      body: JSON.stringify({
        helper_id: helperId,
        progress_status: progressStatus,
        response_note: responseNote || undefined,
      }),
    },
  );
}

export function deleteRelayTask(
  taskId: string,
): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/relay/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function fetchHelpers(): Promise<ApiResult<HelperListResponse>> {
  return apiRequest<HelperListResponse>("/helpers");
}

export function registerHelper(
  payload: HelperRegisterPayload,
): Promise<ApiResult<HelperRecord>> {
  return apiRequest<HelperRecord>("/helpers/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateHelperVerification(
  helperId: string,
  verified: boolean,
): Promise<ApiResult<HelperRecord>> {
  return apiRequest<HelperRecord>(
    `/helpers/${encodeURIComponent(helperId)}/verification`,
    {
      method: "PATCH",
      body: JSON.stringify({ verified }),
    },
  );
}

export function updateHelperAvailability(
  helperId: string,
  payload: HelperAvailabilityPayload,
): Promise<ApiResult<HelperRecord>> {
  return apiRequest<HelperRecord>(
    `/helpers/${encodeURIComponent(helperId)}/availability`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function findNearbyHelpers(
  lat: number,
  lng: number,
  radiusKm: number,
  verifiedOnly = true,
): Promise<ApiResult<NearbyHelpersResponse>> {
  const qs = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    radius_km: String(radiusKm),
    verified_only: String(verifiedOnly),
  });
  return apiRequest<NearbyHelpersResponse>(`/helpers/nearby?${qs.toString()}`);
}

export function fetchAssessmentHistory(
  incidentId: string,
): Promise<ApiResult<AssessmentHistoryItem[]>> {
  return apiRequest<AssessmentHistoryItem[]>(
    `/incidents/${encodeURIComponent(incidentId)}/conflicts/history`,
  );
}

export function analyzeWitnessConflicts(
  incidentId: string,
): Promise<ApiResult<ConflictAssessment>> {
  return apiRequest<ConflictAssessment>(
    `/incidents/${encodeURIComponent(incidentId)}/conflicts/analyze`,
    { method: "POST" },
  );
}

export function fetchDispatchStatus(): Promise<ApiResult<DispatchGatewayStatusResponse>> {
  return apiRequest<DispatchGatewayStatusResponse>("/dispatch/status");
}

export function fetchIncidentDispatches(
  incidentId: string,
): Promise<ApiResult<DispatchListResponse>> {
  return apiRequest<DispatchListResponse>(
    `/incidents/${encodeURIComponent(incidentId)}/dispatch`,
  );
}

export function createDispatchRequest(payload: {
  incident_id: string;
  service_type: DispatchServiceType;
  summary?: string;
  coordinator_confirmed: true;
  idempotency_key?: string;
}): Promise<ApiResult<DispatchRequestRecord>> {
  return apiRequest<DispatchRequestRecord>("/dispatch/requests", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function reconcileStaleDispatch(
  dispatchId: string,
  reason: string,
): Promise<ApiResult<DispatchRequestRecord>> {
  return apiRequest<DispatchRequestRecord>(
    `/dispatch/requests/${encodeURIComponent(dispatchId)}/reconcile`,
    {
      method: "POST",
      body: JSON.stringify({
        reason,
        confirm_stale_failure: true,
      }),
    },
  );
}
