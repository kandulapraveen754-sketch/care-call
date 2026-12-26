"""Typed Pydantic schemas for CareCall's Dispatch Gateway."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class DispatchServiceType(str, Enum):
    MEDICAL = "medical"
    FIRE = "fire"
    POLICE = "police"


class DispatchMode(str, Enum):
    DISABLED = "disabled"
    SANDBOX = "sandbox"
    PRODUCTION = "production"


class DispatchStatus(str, Enum):
    PENDING = "pending"
    SUBMITTED = "submitted"
    ACKNOWLEDGED = "acknowledged"
    ACCEPTED = "accepted"
    EN_ROUTE = "en_route"
    ARRIVED = "arrived"
    COMPLETED = "completed"
    REJECTED = "rejected"
    FAILED = "failed"
    CANCELLED = "cancelled"


class DispatchEventSource(str, Enum):
    COORDINATOR_API = "coordinator_api"
    PROVIDER_ACK = "provider_ack"
    PROVIDER_WEBHOOK = "provider_webhook"
    SYSTEM_ERROR = "system_error"


class DispatchRequestCreate(BaseModel):
    """Coordinator-confirmed request to submit an incident to an authorized dispatch gateway."""

    model_config = ConfigDict(extra="forbid")

    incident_id: str = Field(..., min_length=1, max_length=64)
    service_type: DispatchServiceType
    summary: str | None = Field(default=None, max_length=500)
    coordinator_confirmed: Literal[True]
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("summary")
    @classmethod
    def clean_summary(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if any((ord(ch) < 32 and ch not in "\n\r\t") or ord(ch) == 127 for ch in cleaned):
            raise ValueError("Summary contains invalid control characters.")
        return cleaned or None

    @field_validator("idempotency_key")
    @classmethod
    def validate_idempotency_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        allowed = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_:")
        if len(cleaned) < 8 or any(ch not in allowed for ch in cleaned):
            raise ValueError("Idempotency key must be >= 8 chars using letters, digits, '-', '_', or ':'.")
        return cleaned


class DispatchReconcileRequest(BaseModel):
    """Coordinator-only request to mark a stale 'pending' dispatch row as failed (never retries)."""

    model_config = ConfigDict(extra="forbid")

    reason: str = Field(..., min_length=5, max_length=300)
    confirm_stale_failure: Literal[True]

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Reason must contain at least 5 non-whitespace characters.")
        if any((ord(ch) < 32 and ch not in "\n\r\t") or ord(ch) == 127 for ch in cleaned):
            raise ValueError("Reason contains invalid control characters.")
        return cleaned


class DispatchEventRecord(BaseModel):
    """Immutable append-only audit event for a dispatch request."""

    id: str
    dispatch_request_id: str
    incident_id: str
    source: DispatchEventSource
    event_type: str
    previous_status: str | None = None
    new_status: str | None = None
    external_event_id: str | None = None
    provider_verified: bool = False
    detail: str | None = None
    actor_id: str | None = None
    created_at: datetime


class DispatchRequestRecord(BaseModel):
    """Persisted dispatch request with honest mode and provider-verification markers."""

    id: str
    incident_id: str
    service_type: DispatchServiceType
    mode: Literal["sandbox", "production"]
    provider_name: str
    idempotency_key: str
    external_reference_id: str | None = None
    status: DispatchStatus
    provider_confirmed: bool = False
    sandbox_only: bool = True
    summary: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    requested_by: str | None = None
    last_error: str | None = None
    last_provider_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    disclaimer: str
    events: list[DispatchEventRecord] = Field(default_factory=list)


class DispatchListResponse(BaseModel):
    """List of real persisted dispatch requests for an incident."""

    configured: bool
    mode: DispatchMode
    source: str
    items: list[DispatchRequestRecord] = Field(default_factory=list)
    message: str


class DispatchGatewayStatusResponse(BaseModel):
    """Honest, secret-free status snapshot for the Dispatch Gateway."""

    configured: bool
    mode: DispatchMode
    provider: str | None = None
    status: Literal["ready", "pending_verification", "degraded", "not_configured"]
    live_production_dispatch_enabled: bool = False
    require_auth: bool = False
    description: str


class DispatchWebhookPayload(BaseModel):
    """Strictly validated inbound provider webhook body (after HMAC verification)."""

    model_config = ConfigDict(extra="forbid")

    external_reference_id: str = Field(..., min_length=1, max_length=128)
    external_event_id: str = Field(..., min_length=1, max_length=128)
    status: Literal[
        "acknowledged",
        "accepted",
        "en_route",
        "arrived",
        "completed",
        "rejected",
        "cancelled",
    ]
    detail: str | None = Field(default=None, max_length=400)
    occurred_at: datetime | None = None
