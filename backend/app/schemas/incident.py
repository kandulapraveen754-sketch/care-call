from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field


class EmergencyCategory(str, Enum):
    """Supported emergency domains for CareCall."""

    ROAD_ACCIDENT = "road_accident"
    FIRE = "fire"
    MEDICAL = "medical"


class IncidentSeverity(str, Enum):
    """Severity levels for future verified triage output."""

    CRITICAL = "critical"
    HIGH = "high"
    MODERATE = "moderate"
    LOW = "low"


class IncidentStatus(str, Enum):
    """Lifecycle states for real persisted incidents."""

    RECEIVED = "received"
    TRIAGING = "triaging"
    ASSIGNED = "assigned"
    RESOLVED = "resolved"


class IncidentCreateRequest(BaseModel):
    """Validated intake schema for future citizen emergency reports."""

    category: EmergencyCategory
    description: str = Field(..., min_length=5, max_length=2000)
    location_text: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    caller_contact: str | None = Field(default=None, max_length=120)


class IncidentRecord(BaseModel):
    """Representation of a persisted emergency incident record."""

    id: str
    category: EmergencyCategory
    description: str
    location_text: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    caller_contact: str | None = None
    severity: IncidentSeverity | None = None
    status: IncidentStatus
    has_photo: bool = False
    photo_storage_path: str | None = None
    created_at: datetime


class IncidentUpdateRequest(BaseModel):
    """Validated coordinator update payload for an existing incident."""

    status: IncidentStatus | None = None
    severity: IncidentSeverity | None = None


class IncidentPhotoResponse(BaseModel):
    """Metadata returned after storing an optional incident photo."""

    incident_id: str
    filename: str
    content_type: str
    size_bytes: int
    uploaded_at: datetime
    storage_backend: str = "postgresql_fallback"
    storage_path: str | None = None
    storage_note: str | None = None


class IncidentListResponse(BaseModel):
    """List response explicitly exposing whether backing storage is configured."""

    configured: bool
    source: str
    items: list[IncidentRecord] = Field(default_factory=list)
    message: str


class TriageRequest(BaseModel):
    """Validated input schema for future AI-assisted triage."""

    category: EmergencyCategory
    description: str = Field(..., min_length=5, max_length=2000)
