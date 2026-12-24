"""SQLAlchemy 2 ORM models matching backend/supabase/migrations/001_carecall_initial_schema.sql."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    DateTime,
    Enum as SAEnum,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """Declarative base for CareCall PostgreSQL models."""


class IncidentORM(Base):
    __tablename__ = "incidents"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    category: Mapped[str] = mapped_column(
        SAEnum("road_accident", "fire", "medical", name="emergency_category", create_type=False),
        nullable=False,
    )
    description: Mapped[str] = mapped_column(Text, nullable=False)
    location_text: Mapped[str | None] = mapped_column(String(300), nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    caller_contact: Mapped[str | None] = mapped_column(String(120), nullable=True)
    severity: Mapped[str | None] = mapped_column(
        SAEnum("critical", "high", "moderate", "low", name="incident_severity", create_type=False),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        SAEnum("received", "triaging", "assigned", "resolved", name="incident_status", create_type=False),
        nullable=False,
        default="received",
    )
    photo_storage_path: Mapped[str | None] = mapped_column(String(400), nullable=True)
    reported_by: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class IncidentPhotoORM(Base):
    __tablename__ = "incident_photos"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    incident_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("incidents.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    filename: Mapped[str] = mapped_column(String(200), nullable=False)
    content_type: Mapped[str] = mapped_column(String(50), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    storage_backend: Mapped[str] = mapped_column(
        String(40), nullable=False, default="postgresql_fallback"
    )
    storage_path: Mapped[str | None] = mapped_column(String(400), nullable=True)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WitnessReportORM(Base):
    __tablename__ = "witness_reports"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    incident_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    category: Mapped[str] = mapped_column(
        SAEnum("road_accident", "fire", "medical", name="emergency_category", create_type=False),
        nullable=False,
    )
    statement: Mapped[str] = mapped_column(Text, nullable=False)
    location_text: Mapped[str | None] = mapped_column(String(300), nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    reported_by: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), nullable=True)
    reported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TimelineEventORM(Base):
    __tablename__ = "incident_timeline_events"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    incident_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    detail: Mapped[str] = mapped_column(Text, nullable=False, default="")
    actor_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class HelperORM(Base):
    __tablename__ = "helpers"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    profile_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), unique=True, nullable=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    role_label: Mapped[str] = mapped_column(String(80), nullable=False)
    availability: Mapped[str] = mapped_column(
        SAEnum(
            "available",
            "assigned",
            "en_route",
            "offline",
            name="helper_availability_status",
            create_type=False,
        ),
        nullable=False,
        default="offline",
    )
    active_task_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), nullable=True)
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    location_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    skills: Mapped[str | None] = mapped_column(String(300), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RelayTaskORM(Base):
    __tablename__ = "relay_tasks"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    incident_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("incidents.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(
        SAEnum("road_accident", "fire", "medical", name="emergency_category", create_type=False),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        SAEnum("queued", "active", "completed", name="relay_task_status", create_type=False),
        nullable=False,
        default="queued",
    )
    assigned_helper_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("helpers.id", ondelete="SET NULL"), nullable=True
    )
    offered_helper_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("helpers.id", ondelete="SET NULL"), nullable=True
    )
    consent_status: Mapped[str] = mapped_column(String(30), nullable=False, default="unassigned")
    progress_status: Mapped[str] = mapped_column(String(30), nullable=False, default="queued")
    progress_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    instructions: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    response_note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ConflictAssessmentORM(Base):
    __tablename__ = "conflict_assessments"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    incident_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(60), nullable=False)
    conflict_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    discrepancies: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    model_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    analysis_mode: Mapped[str] = mapped_column(
        String(80), nullable=False, default="deterministic_evidence_v1"
    )
    confidence_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence_label: Mapped[str | None] = mapped_column(String(20), nullable=True)
    intelligence_payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    analyzed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
