"""Real PostgreSQL repository functions for CareCall (zero mock data)."""

import asyncio
import math
from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import exists, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    ConflictAssessmentORM,
    HelperORM,
    IncidentORM,
    IncidentPhotoORM,
    RelayTaskORM,
    TimelineEventORM,
    WitnessReportORM,
)
from app.schemas.incident import (
    EmergencyCategory,
    IncidentCreateRequest,
    IncidentListResponse,
    IncidentPhotoResponse,
    IncidentRecord,
    IncidentSeverity,
    IncidentStatus,
    IncidentUpdateRequest,
)
from app.schemas.operations import (
    AssessmentHistoryItem,
    ConflictAssessment,
    ConsentStatus,
    ConsistentFactFinding,
    ContradictionFinding,
    DuplicateFinding,
    HelperAvailabilityStatus,
    HelperAvailabilityUpdateRequest,
    HelperListResponse,
    HelperRecord,
    HelperRegisterRequest,
    IncidentDetailResponse,
    IncidentStatsResponse,
    MissingInfoItem,
    NearbyHelpersResponse,
    NearbyPublicHelperRecord,
    RelayProgressStatus,
    RelayTaskCreateRequest,
    RelayTaskListResponse,
    RelayTaskRecord,
    RelayTaskStatus,
    SourceReference,
    TimelineEventRecord,
    WitnessReportCreateRequest,
    WitnessReportRecord,
)
from app.services.intelligence_agent import analyze_incident_intelligence
from app.services.routing import compute_road_route


class AnalysisInProgressError(RuntimeError):
    """Raised when a manual analysis request overlaps an already-running job for the same incident."""


# Per-incident single-flight locks & witness generation counters prevent overlapping jobs
# and coalesce rapid bursts while guaranteeing every newly saved witness is analyzed.
_analysis_locks: dict[UUID, asyncio.Lock] = {}
_witness_gen: dict[UUID, int] = {}
_analyzed_gen: dict[UUID, int] = {}


def _get_analysis_lock(incident_id: UUID) -> asyncio.Lock:
    lock = _analysis_locks.get(incident_id)
    if lock is None:
        lock = asyncio.Lock()
        _analysis_locks[incident_id] = lock
    return lock


def _to_incident_record(row: IncidentORM, has_photo: bool = False) -> IncidentRecord:
    return IncidentRecord(
        id=str(row.id),
        category=EmergencyCategory(row.category),
        description=row.description,
        location_text=row.location_text,
        latitude=row.latitude,
        longitude=row.longitude,
        caller_contact=row.caller_contact,
        severity=IncidentSeverity(row.severity) if row.severity else None,
        status=IncidentStatus(row.status),
        has_photo=has_photo or bool(row.photo_storage_path),
        photo_storage_path=row.photo_storage_path,
        created_at=row.created_at,
    )


def _to_witness_record(row: WitnessReportORM) -> WitnessReportRecord:
    return WitnessReportRecord(
        id=str(row.id),
        incident_id=str(row.incident_id),
        category=EmergencyCategory(row.category),
        statement=row.statement,
        location_text=row.location_text,
        latitude=row.latitude,
        longitude=row.longitude,
        reported_at=row.reported_at,
    )


def _to_timeline_record(row: TimelineEventORM) -> TimelineEventRecord:
    return TimelineEventRecord(
        id=str(row.id),
        incident_id=str(row.incident_id),
        event_type=row.event_type,
        title=row.title,
        detail=row.detail,
        timestamp=row.created_at,
    )


def _to_relay_record(row: RelayTaskORM) -> RelayTaskRecord:
    return RelayTaskRecord(
        id=str(row.id),
        incident_id=str(row.incident_id) if row.incident_id else None,
        title=row.title,
        category=EmergencyCategory(row.category),
        status=RelayTaskStatus(row.status),
        consent_status=ConsentStatus(row.consent_status or "unassigned"),
        progress_status=RelayProgressStatus(row.progress_status or "queued"),
        progress_updated_at=row.progress_updated_at,
        offered_helper_id=str(row.offered_helper_id) if row.offered_helper_id else None,
        assigned_helper_id=str(row.assigned_helper_id) if row.assigned_helper_id else None,
        instructions=row.instructions,
        response_note=row.response_note,
        responded_at=row.responded_at,
        created_at=row.created_at,
    )


def _to_helper_record(row: HelperORM, *, include_coords: bool = True) -> HelperRecord:
    has_coords = row.latitude is not None and row.longitude is not None
    return HelperRecord(
        id=str(row.id),
        display_name=row.display_name,
        role=row.role_label,
        availability=HelperAvailabilityStatus(row.availability),
        verified=bool(row.verified),
        active_task_id=str(row.active_task_id) if row.active_task_id else None,
        location_shared=has_coords,
        latitude=row.latitude if (include_coords and has_coords) else None,
        longitude=row.longitude if (include_coords and has_coords) else None,
        location_updated_at=row.location_updated_at if include_coords else None,
        skills=row.skills,
        last_seen_at=row.last_seen_at,
    )


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


async def list_incidents_db(session: AsyncSession) -> IncidentListResponse:
    # Single roundtrip returning incidents + has_photo boolean.
    has_photo_expr = exists().where(IncidentPhotoORM.incident_id == IncidentORM.id)
    rows = (
        await session.execute(
            select(IncidentORM, has_photo_expr.label("has_photo"))
            .order_by(IncidentORM.created_at.desc())
            .limit(200)
        )
    ).all()
    items = [_to_incident_record(row, has_photo=bool(has_photo)) for row, has_photo in rows]
    return IncidentListResponse(
        configured=True,
        source="postgresql",
        items=items,
        message=f"Loaded {len(items)} persisted incident(s) from PostgreSQL.",
    )


async def create_incident_db(
    session: AsyncSession,
    payload: IncidentCreateRequest,
) -> IncidentRecord:
    new_id = uuid4()
    row = IncidentORM(
        id=new_id,
        category=payload.category.value,
        description=payload.description.strip(),
        location_text=payload.location_text.strip() if payload.location_text else None,
        latitude=payload.latitude,
        longitude=payload.longitude,
        caller_contact=payload.caller_contact.strip() if payload.caller_contact else None,
        status=IncidentStatus.RECEIVED.value,
    )
    session.add(row)
    session.add(
        TimelineEventORM(
            id=uuid4(),
            incident_id=new_id,
            event_type="incident_created",
            title="Incident reported",
            detail=f"Category: {payload.category.value}",
        )
    )
    await session.commit()
    await session.refresh(row)
    return _to_incident_record(row)


async def create_witness_report_db(
    session: AsyncSession,
    incident_id: UUID,
    payload: WitnessReportCreateRequest,
    reported_by: UUID | None = None,
) -> WitnessReportRecord | None:
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        return None
    row = WitnessReportORM(
        id=uuid4(),
        incident_id=incident_id,
        category=payload.category.value,
        statement=payload.statement.strip(),
        location_text=payload.location_text.strip() if payload.location_text else None,
        latitude=payload.latitude,
        longitude=payload.longitude,
        reported_by=reported_by,
    )
    session.add(row)
    session.add(
        TimelineEventORM(
            id=uuid4(),
            incident_id=incident_id,
            event_type="witness_report_added",
            title="Witness report attached",
            detail=payload.statement.strip()[:140],
            actor_id=reported_by,
        )
    )
    await session.commit()
    await session.refresh(row)
    _witness_gen[incident_id] = _witness_gen.get(incident_id, 0) + 1
    return _to_witness_record(row)


async def get_incident_stats_db(session: AsyncSession) -> IncidentStatsResponse:
    # Single SQL roundtrip instead of 7 sequential cross-region queries.
    row = (
        await session.execute(
            text(
                """
                SELECT
                  (SELECT count(*) FROM public.incidents) AS total_incidents,
                  (SELECT count(*) FROM public.incidents WHERE status <> 'resolved') AS active_incidents,
                  (SELECT count(*) FROM public.incidents WHERE severity IN ('critical', 'high')) AS critical_or_high,
                  (SELECT count(*) FROM public.incidents WHERE category = 'medical') AS medical_count,
                  (SELECT count(*) FROM public.incidents WHERE category = 'fire') AS fire_count,
                  (SELECT count(*) FROM public.incidents WHERE category = 'road_accident') AS road_accident_count,
                  (SELECT count(*) FROM public.witness_reports) AS witness_reports,
                  (
                    SELECT coalesce(sum(latest.conflict_count), 0)
                    FROM (
                      SELECT DISTINCT ON (incident_id) conflict_count
                      FROM public.conflict_assessments
                      ORDER BY incident_id, analyzed_at DESC, id DESC
                    ) AS latest
                  ) AS detected_conflicts,
                  (SELECT count(*) FROM public.relay_tasks WHERE status <> 'completed') AS open_relay_tasks,
                  (SELECT count(*) FROM public.helpers WHERE verified = true AND availability = 'available') AS available_helpers
                """
            )
        )
    ).one()

    return IncidentStatsResponse(
        configured=True,
        source="postgresql",
        total_incidents=int(row.total_incidents),
        active_incidents=int(row.active_incidents),
        critical_or_high=int(row.critical_or_high),
        by_category={
            EmergencyCategory.MEDICAL.value: int(row.medical_count),
            EmergencyCategory.FIRE.value: int(row.fire_count),
            EmergencyCategory.ROAD_ACCIDENT.value: int(row.road_accident_count),
        },
        witness_reports=int(row.witness_reports),
        detected_conflicts=int(row.detected_conflicts),
        open_relay_tasks=int(row.open_relay_tasks),
        available_helpers=int(row.available_helpers),
        message="Live statistics computed from PostgreSQL.",
    )


async def get_incident_detail_db(
    session: AsyncSession,
    incident_id: UUID,
) -> IncidentDetailResponse | None:
    # Single PostgreSQL roundtrip for the entire incident dossier.
    row = (
        await session.execute(
            text(
                """
                SELECT
                  i.id,
                  i.category,
                  i.description,
                  i.location_text,
                  i.latitude,
                  i.longitude,
                  i.caller_contact,
                  i.severity,
                  i.status,
                  i.photo_storage_path,
                  i.created_at,
                  EXISTS (
                    SELECT 1 FROM public.incident_photos p WHERE p.incident_id = i.id
                  ) AS has_photo,
                  COALESCE(
                    (
                      SELECT jsonb_agg(
                        jsonb_build_object(
                          'id', w.id::text,
                          'incident_id', w.incident_id::text,
                          'category', w.category::text,
                          'statement', w.statement,
                          'location_text', w.location_text,
                          'latitude', w.latitude,
                          'longitude', w.longitude,
                          'reported_at', w.reported_at
                        )
                        ORDER BY w.reported_at DESC
                      )
                      FROM public.witness_reports w
                      WHERE w.incident_id = i.id
                    ),
                    '[]'::jsonb
                  ) AS witnesses,
                  COALESCE(
                    (
                      SELECT jsonb_agg(
                        jsonb_build_object(
                          'id', e.id::text,
                          'incident_id', e.incident_id::text,
                          'event_type', e.event_type,
                          'title', e.title,
                          'detail', e.detail,
                          'timestamp', e.created_at
                        )
                        ORDER BY e.created_at DESC
                      )
                      FROM public.incident_timeline_events e
                      WHERE e.incident_id = i.id
                    ),
                    '[]'::jsonb
                  ) AS timeline,
                  COALESCE(
                    (
                      SELECT jsonb_agg(
                        jsonb_build_object(
                          'id', t.id::text,
                          'incident_id', t.incident_id::text,
                          'title', t.title,
                          'category', t.category::text,
                          'status', t.status::text,
                          'assigned_helper_id', t.assigned_helper_id::text,
                          'offered_helper_id', t.offered_helper_id::text,
                          'consent_status', t.consent_status,
                          'progress_status', coalesce(t.progress_status, 'queued'),
                          'progress_updated_at', t.progress_updated_at,
                          'instructions', t.instructions,
                          'response_note', t.response_note,
                          'responded_at', t.responded_at,
                          'created_at', t.created_at
                        )
                        ORDER BY t.created_at DESC
                      )
                      FROM public.relay_tasks t
                      WHERE t.incident_id = i.id
                    ),
                    '[]'::jsonb
                  ) AS relay_tasks,
                  (
                    SELECT jsonb_build_object(
                      'id', c.id::text,
                      'status', c.status,
                      'conflict_count', c.conflict_count,
                      'summary', c.summary,
                      'discrepancies', c.discrepancies,
                      'model_version', c.model_version,
                      'analysis_mode', c.analysis_mode,
                      'confidence_score', c.confidence_score,
                      'confidence_label', c.confidence_label,
                      'intelligence_payload', c.intelligence_payload,
                      'analyzed_at', c.analyzed_at
                    )
                    FROM public.conflict_assessments c
                    WHERE c.incident_id = i.id
                    ORDER BY c.analyzed_at DESC, c.id DESC
                    LIMIT 1
                  ) AS latest_conflict,
                  (
                    SELECT count(*)::int
                    FROM public.conflict_assessments c
                    WHERE c.incident_id = i.id
                  ) AS assessment_count,
                  COALESCE(
                    (
                      SELECT jsonb_agg(h_obj)
                      FROM (
                        SELECT jsonb_build_object(
                          'id', c.id::text,
                          'status', c.status,
                          'conflict_count', c.conflict_count,
                          'duplicate_count', jsonb_array_length(coalesce(c.intelligence_payload->'duplicate_reports', '[]'::jsonb)),
                          'missing_count', jsonb_array_length(coalesce(c.intelligence_payload->'missing_information', '[]'::jsonb)),
                          'consistent_count', jsonb_array_length(coalesce(c.intelligence_payload->'consistent_facts', '[]'::jsonb)),
                          'source_count', jsonb_array_length(coalesce(c.intelligence_payload->'source_references', '[]'::jsonb)),
                          'model_version', c.model_version,
                          'analysis_mode', c.analysis_mode,
                          'confidence_score', c.confidence_score,
                          'confidence_label', c.confidence_label,
                          'trigger_source', coalesce(c.intelligence_payload->>'trigger_source', 'manual'),
                          'analyzed_at', c.analyzed_at
                        ) AS h_obj
                        FROM public.conflict_assessments c
                        WHERE c.incident_id = i.id
                        ORDER BY c.analyzed_at DESC, c.id DESC
                        LIMIT 50
                      ) AS hist_sub
                    ),
                    '[]'::jsonb
                  ) AS assessment_history
                FROM public.incidents i
                WHERE i.id = :incident_id
                """
            ),
            {"incident_id": incident_id},
        )
    ).mappings().one_or_none()

    if row is None:
        return None

    incident_record = IncidentRecord(
        id=str(row["id"]),
        category=EmergencyCategory(row["category"]),
        description=row["description"],
        location_text=row["location_text"],
        latitude=row["latitude"],
        longitude=row["longitude"],
        caller_contact=row["caller_contact"],
        severity=IncidentSeverity(row["severity"]) if row["severity"] else None,
        status=IncidentStatus(row["status"]),
        has_photo=bool(row["has_photo"]) or bool(row["photo_storage_path"]),
        photo_storage_path=row["photo_storage_path"],
        created_at=row["created_at"],
    )

    witness_records = [WitnessReportRecord(**w) for w in (row["witnesses"] or [])]
    timeline_records = [TimelineEventRecord(**e) for e in (row["timeline"] or [])]
    task_records = [RelayTaskRecord(**t) for t in (row["relay_tasks"] or [])]

    latest_conflict = row["latest_conflict"]
    if latest_conflict:
        payload = latest_conflict.get("intelligence_payload") or {}
        conflict = ConflictAssessment(
            assessment_id=latest_conflict.get("id"),
            status=latest_conflict["status"],
            configured=True,
            conflict_count=latest_conflict["conflict_count"],
            summary=latest_conflict["summary"],
            discrepancies=list(latest_conflict.get("discrepancies") or []),
            analysis_mode=latest_conflict.get("analysis_mode") or "deterministic_evidence_v1",
            model_version=latest_conflict.get("model_version"),
            trigger_source=payload.get("trigger_source", "manual"),
            trigger_witness_id=payload.get("trigger_witness_id"),
            confidence_score=latest_conflict.get("confidence_score"),
            confidence_label=latest_conflict.get("confidence_label"),
            confidence_rationale=payload.get("confidence_rationale", ""),
            contradictions=[
                ContradictionFinding(**c) for c in payload.get("contradictions", [])
            ],
            duplicate_reports=[
                DuplicateFinding(**d) for d in payload.get("duplicate_reports", [])
            ],
            missing_information=[
                MissingInfoItem(**m) for m in payload.get("missing_information", [])
            ],
            consistent_facts=[
                ConsistentFactFinding(**f) for f in payload.get("consistent_facts", [])
            ],
            source_references=[
                SourceReference(**s) for s in payload.get("source_references", [])
            ],
            requires_human_review=bool(payload.get("requires_human_review", True)),
            disclaimer=payload.get(
                "disclaimer",
                "Advisory AI output grounded only in submitted reports — NOT verified truth. Human coordinator review is required.",
            ),
            analyzed_at=latest_conflict.get("analyzed_at"),
        )
    else:
        conflict = ConflictAssessment(
            status="not_analyzed",
            configured=True,
            conflict_count=0,
            summary="No AI intelligence analysis has been run for this incident yet.",
            discrepancies=[],
        )

    history_records = [
        AssessmentHistoryItem(**h) for h in (row["assessment_history"] or [])
    ]

    return IncidentDetailResponse(
        configured=True,
        incident=incident_record,
        witness_reports=witness_records,
        conflict_assessment=conflict,
        assessment_history=history_records,
        assessment_count=int(row["assessment_count"] or 0),
        timeline=timeline_records,
        relay_tasks=task_records,
        message="Incident dossier loaded from PostgreSQL.",
    )


async def update_incident_db(
    session: AsyncSession,
    incident_id: UUID,
    payload: IncidentUpdateRequest,
) -> IncidentRecord | None:
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        return None

    changes: list[str] = []
    if payload.status is not None and payload.status.value != incident.status:
        changes.append(f"Status: {incident.status} -> {payload.status.value}")
        incident.status = payload.status.value
    if payload.severity is not None and payload.severity.value != incident.severity:
        prev = incident.severity or "unassigned"
        changes.append(f"Severity: {prev} -> {payload.severity.value}")
        incident.severity = payload.severity.value

    if changes:
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=incident_id,
                event_type="incident_updated",
                title="Incident updated by coordinator",
                detail="; ".join(changes),
            )
        )
        await session.commit()
        await session.refresh(incident)

    has_photo = (
        await session.execute(
            select(IncidentPhotoORM.id).where(IncidentPhotoORM.incident_id == incident_id)
        )
    ).scalar_one_or_none() is not None
    return _to_incident_record(incident, has_photo=has_photo)


async def save_incident_photo_db(
    session: AsyncSession,
    incident_id: UUID,
    filename: str,
    content_type: str,
    data: bytes,
    storage_backend: str = "postgresql_fallback",
    storage_path: str | None = None,
) -> IncidentPhotoResponse | None:
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        return None

    existing = (
        await session.execute(
            select(IncidentPhotoORM).where(IncidentPhotoORM.incident_id == incident_id)
        )
    ).scalar_one_or_none()

    safe_name = filename.strip()[:200] or "incident-photo"
    resolved_path = storage_path or f"public.incident_photos/{incident_id}"

    # Always associate the persisted storage path directly on the incident record.
    incident.photo_storage_path = resolved_path

    if existing is not None:
        existing.filename = safe_name
        existing.content_type = content_type
        existing.size_bytes = len(data)
        existing.storage_backend = storage_backend
        existing.storage_path = resolved_path
        existing.data = data
        existing.uploaded_at = datetime.now(timezone.utc)
        photo = existing
    else:
        photo = IncidentPhotoORM(
            id=uuid4(),
            incident_id=incident_id,
            filename=safe_name,
            content_type=content_type,
            size_bytes=len(data),
            storage_backend=storage_backend,
            storage_path=resolved_path,
            data=data,
        )
        session.add(photo)
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=incident_id,
                event_type="photo_attached",
                title="Incident photo attached",
                detail=f"{safe_name} ({len(data)} bytes) via {storage_backend}: {resolved_path}",
            )
        )

    await session.commit()
    await session.refresh(photo)
    return IncidentPhotoResponse(
        incident_id=str(photo.incident_id),
        filename=photo.filename,
        content_type=photo.content_type,
        size_bytes=photo.size_bytes,
        uploaded_at=photo.uploaded_at,
        storage_backend=photo.storage_backend,
        storage_path=photo.storage_path,
    )


async def get_incident_photo_db(
    session: AsyncSession,
    incident_id: UUID,
) -> tuple[bytes, str, str, str, str | None] | None:
    photo = (
        await session.execute(
            select(IncidentPhotoORM).where(IncidentPhotoORM.incident_id == incident_id)
        )
    ).scalar_one_or_none()
    if photo is None:
        return None
    return (
        photo.data,
        photo.content_type,
        photo.filename,
        photo.storage_backend,
        photo.storage_path,
    )


async def list_witness_reports_db(
    session: AsyncSession,
    incident_id: UUID,
) -> list[WitnessReportRecord] | None:
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        return None
    rows = (
        await session.execute(
            select(WitnessReportORM)
            .where(WitnessReportORM.incident_id == incident_id)
            .order_by(WitnessReportORM.reported_at.desc())
        )
    ).scalars().all()
    return [_to_witness_record(r) for r in rows]


async def list_assessment_history_db(
    session: AsyncSession,
    incident_id: UUID,
) -> list[AssessmentHistoryItem] | None:
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        return None
    rows = (
        await session.execute(
            text(
                """
                SELECT
                  c.id::text AS id,
                  c.status,
                  c.conflict_count,
                  jsonb_array_length(coalesce(c.intelligence_payload->'duplicate_reports', '[]'::jsonb)) AS duplicate_count,
                  jsonb_array_length(coalesce(c.intelligence_payload->'missing_information', '[]'::jsonb)) AS missing_count,
                  jsonb_array_length(coalesce(c.intelligence_payload->'consistent_facts', '[]'::jsonb)) AS consistent_count,
                  jsonb_array_length(coalesce(c.intelligence_payload->'source_references', '[]'::jsonb)) AS source_count,
                  c.model_version,
                  c.analysis_mode,
                  c.confidence_score,
                  c.confidence_label,
                  coalesce(c.intelligence_payload->>'trigger_source', 'manual') AS trigger_source,
                  c.analyzed_at
                FROM public.conflict_assessments c
                WHERE c.incident_id = :incident_id
                ORDER BY c.analyzed_at DESC, c.id DESC
                LIMIT 100
                """
            ),
            {"incident_id": incident_id},
        )
    ).mappings().all()
    return [AssessmentHistoryItem(**dict(r)) for r in rows]


async def run_and_persist_intelligence_db(
    session: AsyncSession,
    incident_id: UUID,
    *,
    trigger_source: str = "manual",
    trigger_witness_id: str | None = None,
    actor_id: UUID | None = None,
    reject_if_running: bool = False,
) -> ConflictAssessment | None:
    """Run evidence analysis against ALL linked witness reports and append a new DB row.

    Uses a per-incident asyncio lock to prevent overlapping jobs. Previous assessment rows
    in public.conflict_assessments are NEVER overwritten or deleted.
    """
    lock = _get_analysis_lock(incident_id)
    if reject_if_running and lock.locked():
        raise AnalysisInProgressError(
            "An AI intelligence analysis is already running for this incident. "
            "Wait for it to finish before starting another run."
        )

    requested_gen = _witness_gen.get(incident_id, 0)
    async with lock:
        # Coalesce redundant automatic runs if a newer serialized job already analyzed this generation.
        if (
            trigger_source == "witness_report_auto"
            and requested_gen > 0
            and _analyzed_gen.get(incident_id, 0) >= requested_gen
        ):
            latest_detail = await get_incident_detail_db(session, incident_id)
            if latest_detail and latest_detail.conflict_assessment.status != "not_analyzed":
                return latest_detail.conflict_assessment

        snapshot_gen = _witness_gen.get(incident_id, 0)

        incident = await session.get(IncidentORM, incident_id)
        if incident is None:
            return None

        witness_rows = (
            await session.execute(
                select(WitnessReportORM)
                .where(WitnessReportORM.incident_id == incident_id)
                .order_by(WitnessReportORM.reported_at.asc())
            )
        ).scalars().all()
        has_photo = (
            await session.execute(
                select(IncidentPhotoORM.id).where(IncidentPhotoORM.incident_id == incident_id)
            )
        ).scalar_one_or_none() is not None

        incident_record = _to_incident_record(incident, has_photo=has_photo)
        witness_records = [_to_witness_record(w) for w in witness_rows]
        assessment = analyze_incident_intelligence(
            incident_record,
            witness_records,
            trigger_source=trigger_source,
            trigger_witness_id=trigger_witness_id,
        )

        payload = {
            "trigger_source": assessment.trigger_source,
            "trigger_witness_id": assessment.trigger_witness_id,
            "confidence_rationale": assessment.confidence_rationale,
            "contradictions": [c.model_dump(mode="json") for c in assessment.contradictions],
            "duplicate_reports": [d.model_dump(mode="json") for d in assessment.duplicate_reports],
            "missing_information": [m.model_dump(mode="json") for m in assessment.missing_information],
            "consistent_facts": [f.model_dump(mode="json") for f in assessment.consistent_facts],
            "source_references": [s.model_dump(mode="json") for s in assessment.source_references],
            "requires_human_review": assessment.requires_human_review,
            "disclaimer": assessment.disclaimer,
        }

        row = ConflictAssessmentORM(
            id=uuid4(),
            incident_id=incident_id,
            status=assessment.status,
            conflict_count=assessment.conflict_count,
            summary=assessment.summary,
            discrepancies=assessment.discrepancies,
            model_version=assessment.model_version,
            analysis_mode=assessment.analysis_mode,
            confidence_score=assessment.confidence_score,
            confidence_label=assessment.confidence_label,
            intelligence_payload=payload,
        )
        session.add(row)

        trigger_label = (
            f"auto-triggered by WR-{trigger_witness_id[:8]}"
            if trigger_source == "witness_report_auto" and trigger_witness_id
            else "auto-triggered by witness report"
            if trigger_source == "witness_report_auto"
            else "manual coordinator run"
        )
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=incident_id,
                event_type="intelligence_analyzed",
                title=(
                    "AI evidence auto-analysis completed (advisory)"
                    if trigger_source == "witness_report_auto"
                    else "AI evidence analysis completed (advisory)"
                ),
                detail=(
                    f"{len(witness_records) + 1} source(s) compared ({trigger_label}) • "
                    f"{assessment.conflict_count} conflict(s), "
                    f"{len(assessment.duplicate_reports)} duplicate flag(s), "
                    f"{len(assessment.consistent_facts)} consistent fact(s), "
                    f"{len(assessment.missing_information)} missing detail(s) • "
                    f"confidence: {assessment.confidence_label} ({assessment.confidence_score})"
                ),
                actor_id=actor_id,
            )
        )
        await session.commit()
        await session.refresh(row)
        _analyzed_gen[incident_id] = max(_analyzed_gen.get(incident_id, 0), snapshot_gen)
        assessment.assessment_id = str(row.id)
        assessment.analyzed_at = row.analyzed_at
        return assessment


async def delete_incident_db(
    session: AsyncSession,
    incident_id: UUID,
) -> bool:
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        return False
    await session.delete(incident)
    await session.commit()
    return True


async def list_relay_tasks_db(session: AsyncSession) -> RelayTaskListResponse:
    rows = (
        await session.execute(
            select(RelayTaskORM).order_by(RelayTaskORM.created_at.desc()).limit(200)
        )
    ).scalars().all()
    items = [_to_relay_record(r) for r in rows]
    return RelayTaskListResponse(
        configured=True,
        source="postgresql",
        items=items,
        message=f"Loaded {len(items)} Rescue Relay task(s) from PostgreSQL.",
    )


DEFAULT_VOLUNTEER_SAFETY_NOTE = (
    "Voluntary community assistance only — NOT official emergency dispatch. "
    "Do NOT enter active fire, traffic, or unstable scenes. Maintain safe distance and call 112."
)

ALLOWED_PROGRESS_TRANSITIONS: dict[str, set[str]] = {
    "accepted": {"en_route", "arrived", "completed", "cancelled"},
    "en_route": {"arrived", "completed", "cancelled"},
    "arrived": {"completed", "cancelled"},
}


async def create_relay_task_db(
    session: AsyncSession,
    payload: RelayTaskCreateRequest,
    created_by: UUID | None = None,
) -> RelayTaskRecord:
    incident_uuid = UUID(payload.incident_id) if payload.incident_id else None
    if incident_uuid is not None:
        inc = await session.get(IncidentORM, incident_uuid)
        if inc is None:
            raise LookupError("Linked incident not found.")

    row = RelayTaskORM(
        id=uuid4(),
        incident_id=incident_uuid,
        title=payload.title.strip(),
        category=payload.category.value,
        status=RelayTaskStatus.QUEUED.value,
        consent_status=ConsentStatus.UNASSIGNED.value,
        progress_status=RelayProgressStatus.QUEUED.value,
        instructions=(payload.instructions.strip() if payload.instructions else DEFAULT_VOLUNTEER_SAFETY_NOTE),
        assigned_helper_id=None,
        offered_helper_id=None,
        created_by=created_by,
    )
    session.add(row)
    if incident_uuid is not None:
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=incident_uuid,
                event_type="relay_task_created",
                title="Rescue Relay task queued",
                detail=f"{row.title} (unassigned — awaiting verified helper consent)",
                actor_id=created_by,
            )
        )
    await session.commit()
    await session.refresh(row)
    return _to_relay_record(row)


async def create_citizen_assistance_request_db(
    session: AsyncSession,
    incident_id: UUID,
    title: str,
    instructions: str | None = None,
    helper_id: UUID | None = None,
    created_by: UUID | None = None,
) -> RelayTaskRecord:
    """Create a voluntary citizen assistance request linked to a real incident.

    Never auto-assigns a helper without explicit consent; never assigns unverified
    or unavailable helpers; prevents duplicate active/pending requests.
    """
    incident = await session.get(IncidentORM, incident_id)
    if incident is None:
        raise LookupError("Incident not found.")

    now = datetime.now(timezone.utc)
    clean_title = title.strip()
    clean_instructions = instructions.strip() if instructions and instructions.strip() else DEFAULT_VOLUNTEER_SAFETY_NOTE

    offered_helper: HelperORM | None = None
    if helper_id is not None:
        offered_helper = await session.get(HelperORM, helper_id)
        if offered_helper is None:
            raise LookupError("Selected helper not found.")
        if not offered_helper.verified:
            raise PermissionError("Unverified helpers cannot receive Rescue Relay assistance requests.")
        if offered_helper.availability != HelperAvailabilityStatus.AVAILABLE.value:
            raise RuntimeError(
                f"Helper is currently '{offered_helper.availability}' and cannot accept new requests."
            )
        if offered_helper.active_task_id is not None:
            raise RuntimeError("Helper already has an active Rescue Relay assignment.")

        dup_offered = (
            await session.execute(
                select(RelayTaskORM.id).where(
                    RelayTaskORM.incident_id == incident_id,
                    RelayTaskORM.status != RelayTaskStatus.COMPLETED.value,
                    (RelayTaskORM.offered_helper_id == helper_id)
                    | (RelayTaskORM.assigned_helper_id == helper_id),
                )
            )
        ).first()
        if dup_offered is not None:
            raise RuntimeError("This helper already has an open assistance request for this incident.")
    else:
        dup_open = (
            await session.execute(
                select(RelayTaskORM.id).where(
                    RelayTaskORM.incident_id == incident_id,
                    RelayTaskORM.status == RelayTaskStatus.QUEUED.value,
                    RelayTaskORM.consent_status == ConsentStatus.UNASSIGNED.value,
                )
            )
        ).first()
        if dup_open is not None:
            raise RuntimeError(
                "An unassigned volunteer assistance request is already open for this incident."
            )

    row = RelayTaskORM(
        id=uuid4(),
        incident_id=incident_id,
        title=clean_title,
        category=incident.category,
        status=RelayTaskStatus.QUEUED.value,
        consent_status=(
            ConsentStatus.PENDING_CONSENT.value if offered_helper is not None else ConsentStatus.UNASSIGNED.value
        ),
        progress_status=RelayProgressStatus.QUEUED.value,
        progress_updated_at=now,
        offered_helper_id=offered_helper.id if offered_helper is not None else None,
        assigned_helper_id=None,
        instructions=clean_instructions,
        created_by=created_by,
    )
    session.add(row)
    session.add(
        TimelineEventORM(
            id=uuid4(),
            incident_id=incident_id,
            event_type="relay_task_offered" if offered_helper else "relay_task_created",
            title=(
                "Citizen requested nearby volunteer (pending consent)"
                if offered_helper
                else "Citizen requested voluntary assistance"
            ),
            detail=(
                f"{clean_title} offered to verified helper {offered_helper.display_name} — awaiting explicit consent."
                if offered_helper
                else f"{clean_title} queued for verified helper consent."
            ),
            actor_id=created_by,
        )
    )
    await session.commit()
    await session.refresh(row)
    return _to_relay_record(row)


async def list_helper_tasks_db(
    session: AsyncSession,
    helper_id: UUID,
) -> list[RelayTaskRecord] | None:
    helper = await session.get(HelperORM, helper_id)
    if helper is None:
        return None
    rows = (
        await session.execute(
            select(RelayTaskORM)
            .where(
                (RelayTaskORM.offered_helper_id == helper_id)
                | (RelayTaskORM.assigned_helper_id == helper_id)
            )
            .order_by(RelayTaskORM.created_at.desc())
            .limit(100)
        )
    ).scalars().all()
    return [_to_relay_record(r) for r in rows]


async def offer_relay_task_db(
    session: AsyncSession,
    task_id: UUID,
    helper_id: UUID,
) -> RelayTaskRecord:
    task = await session.get(RelayTaskORM, task_id)
    if task is None:
        raise LookupError("Relay task not found.")
    if task.status == RelayTaskStatus.COMPLETED.value:
        raise RuntimeError("Completed tasks cannot be offered.")
    if task.status == RelayTaskStatus.ACTIVE.value and task.assigned_helper_id is not None:
        raise RuntimeError("Task is already accepted by an assigned helper.")

    helper = await session.get(HelperORM, helper_id)
    if helper is None:
        raise LookupError("Helper not found.")
    if not helper.verified:
        raise PermissionError(
            "Unverified helpers cannot receive Rescue Relay task offers or assignments."
        )
    if helper.availability != HelperAvailabilityStatus.AVAILABLE.value:
        raise RuntimeError(
            f"Helper is currently '{helper.availability}' and must be 'available' to receive offers."
        )
    if helper.active_task_id is not None:
        raise RuntimeError("Helper already has an active Rescue Relay assignment.")
    if task.incident_id is not None:
        dup_active = (
            await session.execute(
                select(RelayTaskORM.id).where(
                    RelayTaskORM.incident_id == task.incident_id,
                    RelayTaskORM.id != task.id,
                    RelayTaskORM.status == RelayTaskStatus.ACTIVE.value,
                    RelayTaskORM.assigned_helper_id == helper.id,
                )
            )
        ).first()
        if dup_active is not None:
            raise RuntimeError("Helper is already actively assigned to this incident.")

    task.offered_helper_id = helper.id
    task.consent_status = ConsentStatus.PENDING_CONSENT.value
    task.progress_status = RelayProgressStatus.QUEUED.value
    task.progress_updated_at = datetime.now(timezone.utc)
    task.response_note = None
    task.responded_at = None
    if task.incident_id is not None:
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=task.incident_id,
                event_type="relay_task_offered",
                title="Task offered for helper consent",
                detail=f"{task.title} offered to verified helper {helper.display_name}",
            )
        )
    await session.commit()
    await session.refresh(task)
    return _to_relay_record(task)


async def respond_relay_task_db(
    session: AsyncSession,
    task_id: UUID,
    helper_id: UUID,
    decision: str,
    response_note: str | None = None,
) -> RelayTaskRecord:
    task = await session.get(RelayTaskORM, task_id)
    if task is None:
        raise LookupError("Relay task not found.")
    helper = await session.get(HelperORM, helper_id)
    if helper is None:
        raise LookupError("Helper not found.")
    if not helper.verified:
        raise PermissionError("Unverified helpers cannot accept or act on Rescue Relay tasks.")
    if task.consent_status != ConsentStatus.PENDING_CONSENT.value or task.offered_helper_id != helper.id:
        raise RuntimeError("No pending task offer exists for this helper.")

    now = datetime.now(timezone.utc)
    clean_note = response_note.strip() if response_note else None
    task.response_note = clean_note
    task.responded_at = now
    task.progress_updated_at = now
    helper.last_seen_at = now

    if decision == "accept":
        if helper.availability != HelperAvailabilityStatus.AVAILABLE.value:
            raise RuntimeError("Helper is no longer available to accept this task.")
        if helper.active_task_id is not None:
            raise RuntimeError("Helper already has an active Rescue Relay assignment.")
        if task.assigned_helper_id is not None or task.status == RelayTaskStatus.ACTIVE.value:
            raise RuntimeError("Task has already been accepted.")

        task.consent_status = ConsentStatus.ACCEPTED.value
        task.status = RelayTaskStatus.ACTIVE.value
        task.progress_status = RelayProgressStatus.ACCEPTED.value
        task.assigned_helper_id = helper.id
        helper.active_task_id = task.id
        helper.availability = HelperAvailabilityStatus.ASSIGNED.value
        if task.incident_id is not None:
            session.add(
                TimelineEventORM(
                    id=uuid4(),
                    incident_id=task.incident_id,
                    event_type="relay_task_accepted",
                    title="Helper consented and accepted task",
                    detail=f"{helper.display_name} accepted '{task.title}'"
                    + (f" — {clean_note}" if clean_note else ""),
                )
            )
    else:
        task.consent_status = ConsentStatus.REJECTED.value
        task.progress_status = RelayProgressStatus.REJECTED.value
        task.offered_helper_id = None
        if task.incident_id is not None:
            session.add(
                TimelineEventORM(
                    id=uuid4(),
                    incident_id=task.incident_id,
                    event_type="relay_task_rejected",
                    title="Helper declined task offer",
                    detail=f"{helper.display_name} declined '{task.title}'"
                    + (f" — {clean_note}" if clean_note else ""),
                )
            )

    await session.commit()
    await session.refresh(task)
    return _to_relay_record(task)


async def update_relay_task_progress_db(
    session: AsyncSession,
    task_id: UUID,
    helper_id: UUID,
    next_progress: RelayProgressStatus,
    response_note: str | None = None,
) -> RelayTaskRecord:
    """Advance an accepted task through accepted -> en_route -> arrived -> completed/cancelled."""
    task = await session.get(RelayTaskORM, task_id)
    if task is None:
        raise LookupError("Relay task not found.")
    helper = await session.get(HelperORM, helper_id)
    if helper is None:
        raise LookupError("Helper not found.")
    if not helper.verified:
        raise PermissionError("Unverified helpers cannot update Rescue Relay task progress.")
    if task.assigned_helper_id != helper.id:
        raise PermissionError("Only the assigned helper can update progress on this task.")

    current = task.progress_status or "queued"
    target = next_progress.value
    allowed = ALLOWED_PROGRESS_TRANSITIONS.get(current, set())
    if target not in allowed:
        raise RuntimeError(
            f"Invalid progress transition '{current}' -> '{target}'. "
            f"Allowed next step(s): {', '.join(sorted(allowed)) or 'none'}."
        )

    now = datetime.now(timezone.utc)
    task.progress_status = target
    task.progress_updated_at = now
    if response_note is not None:
        task.response_note = response_note.strip() or task.response_note
    helper.last_seen_at = now

    if target == "en_route":
        helper.availability = HelperAvailabilityStatus.EN_ROUTE.value
    elif target == "arrived":
        helper.availability = HelperAvailabilityStatus.ASSIGNED.value
    elif target == "completed":
        task.status = RelayTaskStatus.COMPLETED.value
        if helper.active_task_id == task.id:
            helper.active_task_id = None
            helper.availability = (
                HelperAvailabilityStatus.AVAILABLE.value
                if helper.verified
                else HelperAvailabilityStatus.OFFLINE.value
            )
    elif target == "cancelled":
        task.status = RelayTaskStatus.QUEUED.value
        task.consent_status = ConsentStatus.WITHDRAWN.value
        task.assigned_helper_id = None
        task.offered_helper_id = None
        if helper.active_task_id == task.id:
            helper.active_task_id = None
            helper.availability = (
                HelperAvailabilityStatus.AVAILABLE.value
                if helper.verified
                else HelperAvailabilityStatus.OFFLINE.value
            )

    if task.incident_id is not None:
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=task.incident_id,
                event_type=f"relay_task_{target}",
                title=f"Helper status: {target.replace('_', ' ')}",
                detail=f"{helper.display_name} updated '{task.title}': {current} -> {target}"
                + (f" — {response_note.strip()}" if response_note and response_note.strip() else ""),
            )
        )

    await session.commit()
    await session.refresh(task)
    return _to_relay_record(task)


async def update_relay_task_status_db(
    session: AsyncSession,
    task_id: UUID,
    new_status: RelayTaskStatus,
) -> RelayTaskRecord | None:
    row = await session.get(RelayTaskORM, task_id)
    if row is None:
        return None
    prev_status = row.status
    if prev_status == RelayTaskStatus.COMPLETED.value and new_status != RelayTaskStatus.COMPLETED:
        raise RuntimeError("Completed Rescue Relay tasks cannot be reopened.")
    if new_status == RelayTaskStatus.ACTIVE and row.consent_status != ConsentStatus.ACCEPTED.value:
        raise RuntimeError("Tasks cannot move to 'active' without explicit helper consent.")

    now = datetime.now(timezone.utc)
    row.status = new_status.value
    row.progress_updated_at = now

    if new_status == RelayTaskStatus.COMPLETED:
        row.progress_status = RelayProgressStatus.COMPLETED.value
        if row.assigned_helper_id is not None:
            helper = await session.get(HelperORM, row.assigned_helper_id)
            if helper is not None and helper.active_task_id == row.id:
                helper.active_task_id = None
                helper.availability = (
                    HelperAvailabilityStatus.AVAILABLE.value
                    if helper.verified
                    else HelperAvailabilityStatus.OFFLINE.value
                )
                helper.last_seen_at = now
    elif new_status == RelayTaskStatus.QUEUED and prev_status == RelayTaskStatus.ACTIVE.value:
        row.progress_status = RelayProgressStatus.CANCELLED.value
        row.consent_status = ConsentStatus.WITHDRAWN.value
        if row.assigned_helper_id is not None:
            helper = await session.get(HelperORM, row.assigned_helper_id)
            if helper is not None and helper.active_task_id == row.id:
                helper.active_task_id = None
                helper.availability = (
                    HelperAvailabilityStatus.AVAILABLE.value
                    if helper.verified
                    else HelperAvailabilityStatus.OFFLINE.value
                )
        row.assigned_helper_id = None
        row.offered_helper_id = None

    if row.incident_id is not None and prev_status != new_status.value:
        session.add(
            TimelineEventORM(
                id=uuid4(),
                incident_id=row.incident_id,
                event_type="relay_task_status_updated",
                title="Rescue Relay task status updated",
                detail=f"{row.title}: {prev_status} -> {new_status.value}",
            )
        )

    await session.commit()
    await session.refresh(row)
    return _to_relay_record(row)


async def delete_relay_task_db(session: AsyncSession, task_id: UUID) -> bool:
    row = await session.get(RelayTaskORM, task_id)
    if row is None:
        return False
    if row.assigned_helper_id is not None:
        helper = await session.get(HelperORM, row.assigned_helper_id)
        if helper is not None and helper.active_task_id == row.id:
            helper.active_task_id = None
            helper.availability = HelperAvailabilityStatus.AVAILABLE.value
    await session.delete(row)
    await session.commit()
    return True


async def register_helper_db(
    session: AsyncSession,
    payload: HelperRegisterRequest,
    profile_id: UUID | None = None,
) -> HelperRecord:
    now = datetime.now(timezone.utc)
    has_coords = payload.latitude is not None and payload.longitude is not None
    row = HelperORM(
        id=uuid4(),
        profile_id=profile_id,
        display_name=payload.display_name.strip(),
        role_label=payload.role_label.strip(),
        skills=payload.skills.strip() if payload.skills else None,
        latitude=payload.latitude if has_coords else None,
        longitude=payload.longitude if has_coords else None,
        location_updated_at=now if has_coords else None,
        # Strictly force lowest-privilege defaults on registration (no self-verification!).
        availability=HelperAvailabilityStatus.OFFLINE.value,
        verified=False,
        last_seen_at=now,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _to_helper_record(row)


async def get_helper_by_id_db(session: AsyncSession, helper_id: UUID) -> HelperORM | None:
    return await session.get(HelperORM, helper_id)


async def set_helper_verification_db(
    session: AsyncSession,
    helper_id: UUID,
    verified: bool,
) -> HelperRecord | None:
    row = await session.get(HelperORM, helper_id)
    if row is None:
        return None
    row.verified = verified
    if not verified:
        if row.active_task_id is None:
            row.availability = HelperAvailabilityStatus.OFFLINE.value
        # Withdraw any pending consent offers so revoked helpers never receive stale requests.
        pending = (
            await session.execute(
                select(RelayTaskORM).where(
                    RelayTaskORM.offered_helper_id == helper_id,
                    RelayTaskORM.consent_status == ConsentStatus.PENDING_CONSENT.value,
                )
            )
        ).scalars().all()
        now = datetime.now(timezone.utc)
        for task in pending:
            task.offered_helper_id = None
            task.consent_status = ConsentStatus.WITHDRAWN.value
            task.progress_status = RelayProgressStatus.QUEUED.value
            task.progress_updated_at = now
            if task.incident_id is not None:
                session.add(
                    TimelineEventORM(
                        id=uuid4(),
                        incident_id=task.incident_id,
                        event_type="relay_offer_withdrawn",
                        title="Pending helper offer withdrawn",
                        detail=f"Verification revoked for {row.display_name}; task returned to unassigned queue.",
                    )
                )
    await session.commit()
    await session.refresh(row)
    return _to_helper_record(row)


async def list_helpers_db(
    session: AsyncSession,
    verified_only: bool = False,
    availability: str | None = None,
    *,
    include_coords: bool = True,
) -> HelperListResponse:
    stmt = select(HelperORM)
    if verified_only:
        stmt = stmt.where(HelperORM.verified.is_(True))
    if availability:
        stmt = stmt.where(HelperORM.availability == availability)
    rows = (await session.execute(stmt.order_by(HelperORM.verified.desc(), HelperORM.display_name))).scalars().all()

    counts = {
        HelperAvailabilityStatus.AVAILABLE.value: 0,
        HelperAvailabilityStatus.ASSIGNED.value: 0,
        HelperAvailabilityStatus.EN_ROUTE.value: 0,
        HelperAvailabilityStatus.OFFLINE.value: 0,
    }
    verified_count = 0
    unverified_count = 0
    for row in rows:
        counts[str(row.availability)] = counts.get(str(row.availability), 0) + 1
        if row.verified:
            verified_count += 1
        else:
            unverified_count += 1

    items = [_to_helper_record(r, include_coords=include_coords) for r in rows]
    return HelperListResponse(
        configured=True,
        source="postgresql",
        items=items,
        counts=counts,
        verified_count=verified_count,
        unverified_count=unverified_count,
        message=f"Loaded {len(items)} helper(s) ({verified_count} verified, {unverified_count} unverified).",
    )


async def find_nearby_helpers_db(
    session: AsyncSession,
    latitude: float,
    longitude: float,
    radius_km: float = 10.0,
    verified_only: bool = True,
    routing_base_url: str = "https://router.project-osrm.org",
) -> NearbyHelpersResponse:
    stmt = select(HelperORM).where(
        HelperORM.availability == HelperAvailabilityStatus.AVAILABLE.value,
        HelperORM.active_task_id.is_(None),
        HelperORM.latitude.is_not(None),
        HelperORM.longitude.is_not(None),
    )
    if verified_only:
        stmt = stmt.where(HelperORM.verified.is_(True))

    rows = (await session.execute(stmt)).scalars().all()
    candidates: list[tuple[float, HelperORM]] = []
    for row in rows:
        straight = _haversine_km(latitude, longitude, float(row.latitude), float(row.longitude))
        if straight <= radius_km:
            candidates.append((straight, row))

    candidates.sort(key=lambda pair: pair[0])

    # Cap parallel OSRM lookups to top 10 closest candidates to avoid hammering the public demo server.
    async def _enrich(straight: float, row: HelperORM, use_osrm: bool) -> NearbyPublicHelperRecord:
        if use_osrm:
            est = await compute_road_route(
                routing_base_url,
                float(row.latitude),
                float(row.longitude),
                latitude,
                longitude,
            )
            return NearbyPublicHelperRecord(
                id=str(row.id),
                display_name=row.display_name,
                role=row.role_label,
                availability=HelperAvailabilityStatus(row.availability),
                verified=bool(row.verified),
                skills=row.skills,
                distance_km=est.distance_km,
                straight_line_km=est.straight_line_km,
                estimated_minutes=est.estimated_minutes,
                route_source=est.route_source,
                routing_note=est.routing_note,
            )
        rounded = round(straight, 2)
        return NearbyPublicHelperRecord(
            id=str(row.id),
            display_name=row.display_name,
            role=row.role_label,
            availability=HelperAvailabilityStatus(row.availability),
            verified=bool(row.verified),
            skills=row.skills,
            distance_km=rounded,
            straight_line_km=rounded,
            estimated_minutes=None,
            route_source="haversine_fallback",
            routing_note="Straight-line Haversine distance (beyond road-route batch cap — no live traffic data).",
        )

    matches = list(
        await asyncio.gather(
            *(_enrich(straight, row, idx < 10) for idx, (straight, row) in enumerate(candidates))
        )
    )
    matches.sort(key=lambda item: item.distance_km)

    road_count = sum(1 for m in matches if m.route_source == "osrm_road")
    provider_label = (
        "osrm_road"
        if matches and road_count == len(matches)
        else "osrm_with_haversine_fallback"
        if road_count > 0
        else "haversine_fallback"
    )
    return NearbyHelpersResponse(
        configured=True,
        latitude=round(latitude, 4),
        longitude=round(longitude, 4),
        radius_km=radius_km,
        route_provider=provider_label,
        items=matches,
        message=(
            f"Found {len(matches)} available {'verified ' if verified_only else ''}helper(s) "
            f"within {radius_km:g} km ({road_count} via OSRM road route, "
            f"{len(matches) - road_count} via Haversine fallback; no live traffic data)."
        ),
    )


async def update_helper_availability_db(
    session: AsyncSession,
    helper_id: UUID,
    payload: HelperAvailabilityUpdateRequest,
) -> HelperRecord | None:
    row = await session.get(HelperORM, helper_id)
    if row is None:
        return None
    if not row.verified and payload.availability != HelperAvailabilityStatus.OFFLINE:
        raise PermissionError(
            "Unverified helpers must remain 'offline' until verified by a coordinator."
        )
    if row.active_task_id is not None and payload.availability in (
        HelperAvailabilityStatus.AVAILABLE,
        HelperAvailabilityStatus.OFFLINE,
    ):
        raise RuntimeError(
            "Complete or cancel your active Rescue Relay task before changing availability."
        )

    now = datetime.now(timezone.utc)
    row.availability = payload.availability.value
    if payload.latitude is not None and payload.longitude is not None:
        row.latitude = payload.latitude
        row.longitude = payload.longitude
        row.location_updated_at = now
    if payload.skills is not None:
        row.skills = payload.skills.strip() or None
    row.last_seen_at = now
    await session.commit()
    await session.refresh(row)
    return _to_helper_record(row)


async def delete_helper_db(session: AsyncSession, helper_id: UUID) -> bool:
    row = await session.get(HelperORM, helper_id)
    if row is None:
        return False
    await session.delete(row)
    await session.commit()
    return True
