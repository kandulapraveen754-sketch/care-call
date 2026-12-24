from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field

from app.schemas.incident import EmergencyCategory, IncidentRecord


class IncidentStatsResponse(BaseModel):
    """Aggregate statistics computed strictly from real persisted records."""

    configured: bool
    source: str
    total_incidents: int = 0
    active_incidents: int = 0
    critical_or_high: int = 0
    by_category: dict[str, int] = Field(
        default_factory=lambda: {
            EmergencyCategory.MEDICAL.value: 0,
            EmergencyCategory.FIRE.value: 0,
            EmergencyCategory.ROAD_ACCIDENT.value: 0,
        }
    )
    witness_reports: int = 0
    detected_conflicts: int = 0
    open_relay_tasks: int = 0
    available_helpers: int = 0
    message: str


class WitnessReportRecord(BaseModel):
    """Persisted witness statement attached to an incident."""

    id: str
    incident_id: str
    category: EmergencyCategory
    statement: str
    location_text: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    reported_at: datetime


class SourceReference(BaseModel):
    """Exact PostgreSQL source record cited by the AI intelligence agent."""

    ref_id: str
    source_type: str  # "incident" | "witness_report"
    record_id: str
    category: EmergencyCategory
    excerpt: str
    location_text: str | None = None
    timestamp: datetime


class ContradictionFinding(BaseModel):
    """Grounded contradiction detected strictly between cited reports."""

    kind: str  # "category" | "polarity" | "count" | "location_distance"
    field: str
    summary: str
    source_refs: list[str] = Field(default_factory=list)
    evidence: list[str] = Field(default_factory=list)


class DuplicateFinding(BaseModel):
    """Potential exact or near-duplicate witness report pair."""

    source_ref_a: str
    source_ref_b: str
    similarity: float
    kind: str  # "exact_duplicate" | "near_duplicate"
    summary: str


class ConsistentFactFinding(BaseModel):
    """Grounded fact corroborated independently across multiple cited reports."""

    field: str  # "category" | "gps_coordinates" | "location_text" | "injuries" | ...
    summary: str
    source_refs: list[str] = Field(default_factory=list)
    evidence: list[str] = Field(default_factory=list)


class MissingInfoItem(BaseModel):
    """Critical emergency detail absent across all submitted reports."""

    field: str
    reason: str
    suggested_question: str


class AssessmentHistoryItem(BaseModel):
    """Immutable historical snapshot of a conflict assessment run."""

    id: str
    status: str
    conflict_count: int = 0
    duplicate_count: int = 0
    missing_count: int = 0
    consistent_count: int = 0
    source_count: int = 0
    model_version: str | None = None
    analysis_mode: str = "deterministic_evidence_v1"
    confidence_score: float | None = None
    confidence_label: str | None = None
    trigger_source: str = "manual"
    analyzed_at: datetime


class ConflictAssessment(BaseModel):
    """Evidence-based AI incident intelligence & conflict assessment."""

    assessment_id: str | None = None
    status: str
    configured: bool
    conflict_count: int = 0
    summary: str
    discrepancies: list[str] = Field(default_factory=list)
    analysis_mode: str = "deterministic_evidence_v1"
    model_version: str | None = None
    trigger_source: str = "manual"  # "witness_report_auto" | "manual"
    trigger_witness_id: str | None = None
    confidence_score: float | None = None
    confidence_label: str | None = None  # "low" | "medium" | "high"
    confidence_rationale: str = ""
    contradictions: list[ContradictionFinding] = Field(default_factory=list)
    duplicate_reports: list[DuplicateFinding] = Field(default_factory=list)
    missing_information: list[MissingInfoItem] = Field(default_factory=list)
    consistent_facts: list[ConsistentFactFinding] = Field(default_factory=list)
    source_references: list[SourceReference] = Field(default_factory=list)
    requires_human_review: bool = True
    disclaimer: str = (
        "Advisory AI output grounded only in submitted reports — NOT verified truth. "
        "Human coordinator review is required."
    )
    analyzed_at: datetime | None = None


class WitnessReportSubmitResponse(WitnessReportRecord):
    """Returned when a witness report is saved, including automatic re-analysis outcome."""

    auto_analysis_status: str = "not_run"  # "completed" | "skipped_in_flight" | "failed"
    auto_analysis_error: str | None = None
    conflict_assessment: ConflictAssessment | None = None


class TimelineEventRecord(BaseModel):
    """Persisted chronological event belonging to an incident."""

    id: str
    incident_id: str
    event_type: str
    title: str
    detail: str
    timestamp: datetime


class RelayTaskStatus(str, Enum):
    QUEUED = "queued"
    ACTIVE = "active"
    COMPLETED = "completed"


class ConsentStatus(str, Enum):
    UNASSIGNED = "unassigned"
    PENDING_CONSENT = "pending_consent"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"


class RelayProgressStatus(str, Enum):
    QUEUED = "queued"
    ACCEPTED = "accepted"
    EN_ROUTE = "en_route"
    ARRIVED = "arrived"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    REJECTED = "rejected"


class RelayTaskRecord(BaseModel):
    """Persisted Rescue Relay coordination task."""

    id: str
    incident_id: str | None = None
    title: str
    category: EmergencyCategory
    status: RelayTaskStatus
    consent_status: ConsentStatus = ConsentStatus.UNASSIGNED
    progress_status: RelayProgressStatus = RelayProgressStatus.QUEUED
    progress_updated_at: datetime | None = None
    offered_helper_id: str | None = None
    assigned_helper_id: str | None = None
    instructions: str | None = None
    response_note: str | None = None
    responded_at: datetime | None = None
    created_at: datetime


class RelayTaskListResponse(BaseModel):
    configured: bool
    source: str
    items: list[RelayTaskRecord] = Field(default_factory=list)
    message: str


class HelperAvailabilityStatus(str, Enum):
    AVAILABLE = "available"
    ASSIGNED = "assigned"
    EN_ROUTE = "en_route"
    OFFLINE = "offline"


class HelperRecord(BaseModel):
    """Community helper record with honest verification & availability state."""

    id: str
    display_name: str
    role: str
    availability: HelperAvailabilityStatus
    verified: bool = False
    active_task_id: str | None = None
    location_shared: bool = False
    latitude: float | None = None
    longitude: float | None = None
    location_updated_at: datetime | None = None
    skills: str | None = None
    last_seen_at: datetime | None = None


class NearbyPublicHelperRecord(BaseModel):
    """Privacy-preserving nearby helper summary (NEVER exposes raw GPS coordinates)."""

    id: str
    display_name: str
    role: str
    availability: HelperAvailabilityStatus
    verified: bool = True
    skills: str | None = None
    distance_km: float
    straight_line_km: float | None = None
    estimated_minutes: float | None = None
    route_source: str = "haversine_fallback"  # "osrm_road" | "haversine_fallback"
    routing_note: str = "Straight-line Haversine distance (no live traffic data)."


class NearbyHelpersResponse(BaseModel):
    configured: bool
    latitude: float
    longitude: float
    radius_km: float
    route_provider: str = "osrm_with_haversine_fallback"
    routing_disclaimer: str = (
        "Travel times are static road estimates (no live traffic data). "
        "Falls back to straight-line Haversine distance when routing is unavailable."
    )
    items: list[NearbyPublicHelperRecord] = Field(default_factory=list)
    message: str


class HelperListResponse(BaseModel):
    configured: bool
    source: str
    items: list[HelperRecord] = Field(default_factory=list)
    counts: dict[str, int] = Field(
        default_factory=lambda: {
            HelperAvailabilityStatus.AVAILABLE.value: 0,
            HelperAvailabilityStatus.ASSIGNED.value: 0,
            HelperAvailabilityStatus.EN_ROUTE.value: 0,
            HelperAvailabilityStatus.OFFLINE.value: 0,
        }
    )
    verified_count: int = 0
    unverified_count: int = 0
    message: str


class IncidentDetailResponse(BaseModel):
    """Full shared dossier for a selected incident."""

    configured: bool
    incident: IncidentRecord | None = None
    witness_reports: list[WitnessReportRecord] = Field(default_factory=list)
    conflict_assessment: ConflictAssessment
    assessment_history: list[AssessmentHistoryItem] = Field(default_factory=list)
    assessment_count: int = 0
    timeline: list[TimelineEventRecord] = Field(default_factory=list)
    relay_tasks: list[RelayTaskRecord] = Field(default_factory=list)
    message: str


class WitnessReportCreateRequest(BaseModel):
    """Validated input schema to attach a witness report to an incident."""

    category: EmergencyCategory
    statement: str = Field(..., min_length=5, max_length=2000)
    location_text: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class RelayTaskCreateRequest(BaseModel):
    """Validated input schema to create a Rescue Relay task."""

    incident_id: str | None = None
    title: str = Field(..., min_length=3, max_length=200)
    category: EmergencyCategory
    instructions: str | None = Field(default=None, max_length=1000)


class CitizenAssistanceRequest(BaseModel):
    """Citizen request for voluntary nearby community assistance linked to an incident."""

    incident_id: str
    title: str = Field(
        default="Voluntary nearby assistance & safe-zone check",
        min_length=3,
        max_length=200,
    )
    instructions: str | None = Field(default=None, max_length=1000)
    helper_id: str | None = None


class RelayTaskProgressUpdateRequest(BaseModel):
    """Helper-submitted progress update for an accepted Rescue Relay task."""

    helper_id: str
    progress_status: RelayProgressStatus
    response_note: str | None = Field(default=None, max_length=500)


class RelayTaskOfferRequest(BaseModel):
    """Coordinator request offering a task for explicit helper consent."""

    helper_id: str


class RelayTaskRespondRequest(BaseModel):
    """Explicit helper accept/reject response to a pending task offer."""

    helper_id: str
    decision: str = Field(..., pattern="^(accept|reject)$")
    response_note: str | None = Field(default=None, max_length=500)


class RelayTaskStatusUpdateRequest(BaseModel):
    """Validated input schema to update a Rescue Relay task status."""

    status: RelayTaskStatus


class HelperRegisterRequest(BaseModel):
    """Register a community helper (ALWAYS starts unverified and offline)."""

    display_name: str = Field(..., min_length=2, max_length=120)
    role_label: str = Field(..., min_length=2, max_length=80)
    skills: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class HelperVerificationUpdateRequest(BaseModel):
    """Coordinator-only request to set helper verification status."""

    verified: bool


class HelperAvailabilityUpdateRequest(BaseModel):
    """Validated input schema to update helper availability and optional GPS."""

    availability: HelperAvailabilityStatus
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    skills: str | None = Field(default=None, max_length=300)
