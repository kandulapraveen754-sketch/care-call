from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Live API health check payload."""

    status: Literal["ok"] = "ok"
    service: str
    version: str
    environment: str
    timestamp: datetime


class CapabilityItem(BaseModel):
    """Honest runtime status for each platform subsystem."""

    key: str
    label: str
    configured: bool
    status: Literal["ready", "pending_verification", "degraded", "not_configured"]
    description: str
    mode: str | None = None


class CapabilitiesResponse(BaseModel):
    """Snapshot of which CareCall subsystems are genuinely configured."""

    environment: str
    capabilities: list[CapabilityItem] = Field(default_factory=list)


class SupabaseHealthResponse(BaseModel):
    """Safe, key-free Supabase connectivity check result."""

    configured: bool
    reachable: bool
    status: Literal["connected", "not_configured", "invalid_config", "unauthorized", "error"]
    project_host: str | None = None
    message: str


class TableStatusItem(BaseModel):
    """Live existence and RLS status of a single PostgreSQL table."""

    name: str
    exists: bool
    rls_enabled: bool


class DatabaseHealthResponse(BaseModel):
    """Real PostgreSQL connectivity, table existence, and RLS audit."""

    configured: bool
    connected: bool
    status: Literal["connected", "schema_incomplete", "not_configured", "error"]
    tables: list[TableStatusItem] = Field(default_factory=list)
    missing_tables: list[str] = Field(default_factory=list)
    rls_disabled_tables: list[str] = Field(default_factory=list)
    message: str
