export type EmergencyCategory = "road_accident" | "fire" | "medical";

export type IncidentSeverity = "critical" | "high" | "moderate" | "low";

export type IncidentStatus = "received" | "triaging" | "assigned" | "resolved";

export type RelayTaskStatus = "queued" | "active" | "completed";

export type ConsentStatus =
  | "unassigned"
  | "pending_consent"
  | "accepted"
  | "rejected"
  | "withdrawn";

export type RelayProgressStatus =
  | "queued"
  | "accepted"
  | "en_route"
  | "arrived"
  | "completed"
  | "cancelled"
  | "rejected";

export type HelperAvailabilityStatus =
  | "available"
  | "assigned"
  | "en_route"
  | "offline";

export interface HealthResponse {
  status: "ok";
  service: string;
  version: string;
  environment: string;
  timestamp: string;
}

export interface CapabilityItem {
  key: string;
  label: string;
  configured: boolean;
  status: "ready" | "pending_verification" | "degraded" | "not_configured";
  description: string;
  mode?: string | null;
}

export interface CapabilitiesResponse {
  environment: string;
  capabilities: CapabilityItem[];
}

export interface IncidentRecord {
  id: string;
  category: EmergencyCategory;
  description: string;
  location_text: string | null;
  latitude: number | null;
  longitude: number | null;
  caller_contact: string | null;
  severity: IncidentSeverity | null;
  status: IncidentStatus;
  has_photo: boolean;
  photo_storage_path: string | null;
  created_at: string;
}

export interface IncidentPhotoResponse {
  incident_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  uploaded_at: string;
  storage_backend: string;
  storage_path: string | null;
  storage_note: string | null;
}

export interface IncidentListResponse {
  configured: boolean;
  source: string;
  items: IncidentRecord[];
  message: string;
}

export interface IncidentStatsResponse {
  configured: boolean;
  source: string;
  total_incidents: number;
  active_incidents: number;
  critical_or_high: number;
  by_category: Record<EmergencyCategory, number>;
  witness_reports: number;
  detected_conflicts: number;
  open_relay_tasks: number;
  available_helpers: number;
  message: string;
}

export interface WitnessReportRecord {
  id: string;
  incident_id: string;
  category: EmergencyCategory;
  statement: string;
  location_text: string | null;
  latitude: number | null;
  longitude: number | null;
  reported_at: string;
}

export interface SourceReference {
  ref_id: string;
  source_type: string;
  record_id: string;
  category: EmergencyCategory;
  excerpt: string;
  location_text: string | null;
  timestamp: string;
}

export interface ContradictionFinding {
  kind: string;
  field: string;
  summary: string;
  source_refs: string[];
  evidence: string[];
}

export interface DuplicateFinding {
  source_ref_a: string;
  source_ref_b: string;
  similarity: number;
  kind: string;
  summary: string;
}

export interface ConsistentFactFinding {
  field: string;
  summary: string;
  source_refs: string[];
  evidence: string[];
}

export interface MissingInfoItem {
  field: string;
  reason: string;
  suggested_question: string;
}

export interface AssessmentHistoryItem {
  id: string;
  status: string;
  conflict_count: number;
  duplicate_count: number;
  missing_count: number;
  consistent_count: number;
  source_count: number;
  model_version: string | null;
  analysis_mode: string;
  confidence_score: number | null;
  confidence_label: "low" | "medium" | "high" | null;
  trigger_source: string;
  analyzed_at: string;
}

export interface ConflictAssessment {
  assessment_id?: string | null;
  status: string;
  configured: boolean;
  conflict_count: number;
  summary: string;
  discrepancies: string[];
  analysis_mode?: string;
  model_version?: string | null;
  trigger_source?: string;
  trigger_witness_id?: string | null;
  confidence_score?: number | null;
  confidence_label?: "low" | "medium" | "high" | null;
  confidence_rationale?: string;
  contradictions?: ContradictionFinding[];
  duplicate_reports?: DuplicateFinding[];
  missing_information?: MissingInfoItem[];
  consistent_facts?: ConsistentFactFinding[];
  source_references?: SourceReference[];
  requires_human_review?: boolean;
  disclaimer?: string;
  analyzed_at?: string | null;
}

export interface WitnessReportSubmitResponse extends WitnessReportRecord {
  auto_analysis_status: "completed" | "skipped_in_flight" | "failed" | "not_run";
  auto_analysis_error?: string | null;
  conflict_assessment?: ConflictAssessment | null;
}

export interface TimelineEventRecord {
  id: string;
  incident_id: string;
  event_type: string;
  title: string;
  detail: string;
  timestamp: string;
}

export interface RelayTaskRecord {
  id: string;
  incident_id: string | null;
  title: string;
  category: EmergencyCategory;
  status: RelayTaskStatus;
  consent_status: ConsentStatus;
  progress_status: RelayProgressStatus;
  progress_updated_at: string | null;
  offered_helper_id: string | null;
  assigned_helper_id: string | null;
  instructions: string | null;
  response_note: string | null;
  responded_at: string | null;
  created_at: string;
}

export interface RelayTaskListResponse {
  configured: boolean;
  source: string;
  items: RelayTaskRecord[];
  message: string;
}

export interface HelperRecord {
  id: string;
  display_name: string;
  role: string;
  availability: HelperAvailabilityStatus;
  verified: boolean;
  active_task_id: string | null;
  location_shared?: boolean;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: string | null;
  skills: string | null;
  last_seen_at: string | null;
}

export interface NearbyPublicHelperRecord {
  id: string;
  display_name: string;
  role: string;
  availability: HelperAvailabilityStatus;
  verified: boolean;
  skills: string | null;
  distance_km: number;
  straight_line_km?: number | null;
  estimated_minutes?: number | null;
  route_source?: "osrm_road" | "haversine_fallback" | string;
  routing_note?: string;
}

export interface NearbyHelpersResponse {
  configured: boolean;
  latitude: number;
  longitude: number;
  radius_km: number;
  route_provider?: string;
  routing_disclaimer?: string;
  items: NearbyPublicHelperRecord[];
  message: string;
}

export interface HelperListResponse {
  configured: boolean;
  source: string;
  items: HelperRecord[];
  counts: Record<HelperAvailabilityStatus, number>;
  verified_count: number;
  unverified_count: number;
  message: string;
}

export interface IncidentDetailResponse {
  configured: boolean;
  incident: IncidentRecord | null;
  witness_reports: WitnessReportRecord[];
  conflict_assessment: ConflictAssessment;
  assessment_history?: AssessmentHistoryItem[];
  assessment_count?: number;
  timeline: TimelineEventRecord[];
  relay_tasks: RelayTaskRecord[];
  message: string;
}

export interface ApiResult<T> {
  data: T;
  latencyMs: number;
}

export type DispatchServiceType = "medical" | "fire" | "police";
export type DispatchMode = "disabled" | "sandbox" | "production";
export type DispatchStatus =
  | "pending"
  | "submitted"
  | "acknowledged"
  | "accepted"
  | "en_route"
  | "arrived"
  | "completed"
  | "rejected"
  | "failed"
  | "cancelled";

export interface DispatchEventRecord {
  id: string;
  dispatch_request_id: string;
  incident_id: string;
  source: "coordinator_api" | "provider_ack" | "provider_webhook" | "system_error";
  event_type: string;
  previous_status: string | null;
  new_status: string | null;
  external_event_id: string | null;
  provider_verified: boolean;
  detail: string | null;
  actor_id: string | null;
  created_at: string;
}

export interface DispatchRequestRecord {
  id: string;
  incident_id: string;
  service_type: DispatchServiceType;
  mode: "sandbox" | "production";
  provider_name: string;
  idempotency_key: string;
  external_reference_id: string | null;
  status: DispatchStatus;
  provider_confirmed: boolean;
  sandbox_only: boolean;
  summary: string | null;
  latitude: number | null;
  longitude: number | null;
  requested_by: string | null;
  last_error: string | null;
  last_provider_at: string | null;
  created_at: string;
  updated_at: string;
  disclaimer: string;
  events: DispatchEventRecord[];
}

export interface DispatchListResponse {
  configured: boolean;
  mode: DispatchMode;
  source: string;
  items: DispatchRequestRecord[];
  message: string;
}

export interface DispatchGatewayStatusResponse {
  configured: boolean;
  mode: DispatchMode;
  provider: string | null;
  status: "ready" | "pending_verification" | "degraded" | "not_configured";
  live_production_dispatch_enabled: boolean;
  require_auth: boolean;
  description: string;
}
