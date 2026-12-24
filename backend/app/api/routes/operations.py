from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import (
    AuthenticatedActor,
    ensure_coordinator,
    ensure_helper_owner_or_coordinator,
    get_optional_actor,
)
from app.core.config import Settings, get_settings
from app.core.storage import delete_photo_from_supabase_storage
from app.db.repository import (
    AnalysisInProgressError,
    create_citizen_assistance_request_db,
    create_relay_task_db,
    delete_helper_db,
    delete_incident_db,
    delete_relay_task_db,
    find_nearby_helpers_db,
    get_helper_by_id_db,
    get_incident_detail_db,
    get_incident_stats_db,
    list_assessment_history_db,
    list_helper_tasks_db,
    list_helpers_db,
    list_relay_tasks_db,
    offer_relay_task_db,
    register_helper_db,
    respond_relay_task_db,
    run_and_persist_intelligence_db,
    set_helper_verification_db,
    update_helper_availability_db,
    update_incident_db,
    update_relay_task_progress_db,
    update_relay_task_status_db,
)
from app.db.session import get_db_session
from app.schemas.incident import IncidentRecord, IncidentUpdateRequest
from app.schemas.operations import (
    AssessmentHistoryItem,
    CitizenAssistanceRequest,
    ConflictAssessment,
    HelperAvailabilityUpdateRequest,
    HelperListResponse,
    HelperRecord,
    HelperRegisterRequest,
    HelperVerificationUpdateRequest,
    IncidentDetailResponse,
    IncidentStatsResponse,
    NearbyHelpersResponse,
    RelayTaskCreateRequest,
    RelayTaskListResponse,
    RelayTaskOfferRequest,
    RelayTaskProgressUpdateRequest,
    RelayTaskRecord,
    RelayTaskRespondRequest,
    RelayTaskStatusUpdateRequest,
)

router = APIRouter(tags=["Operations"])


def _parse_uuid(raw: str, label: str = "ID") -> UUID:
    try:
        return UUID(raw)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label} UUID.",
        ) from exc


# ---------------------------------------------------------------------------
# Incidents Operations
# ---------------------------------------------------------------------------
@router.get(
    "/incidents/stats",
    response_model=IncidentStatsResponse,
    summary="Compute real incident statistics across CareCall",
)
async def get_incident_stats(
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> IncidentStatsResponse:
    if not settings.is_database_configured or session is None:
        return IncidentStatsResponse(
            configured=False,
            source="none",
            message=(
                "Database is not configured. Counts reflect 0 persisted records — "
                "no simulated statistics are generated."
            ),
        )
    return await get_incident_stats_db(session)


@router.get(
    "/incidents/{incident_id}",
    response_model=IncidentDetailResponse,
    summary="Fetch full incident dossier including witnesses, conflicts, timeline, and relay tasks",
)
async def get_incident_detail(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> IncidentDetailResponse:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Incident storage is not configured yet.",
        )
    parsed_id = _parse_uuid(incident_id, "incident")
    detail = await get_incident_detail_db(session, parsed_id)
    if detail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    return detail


@router.patch(
    "/incidents/{incident_id}",
    response_model=IncidentRecord,
    summary="Update incident status or severity in PostgreSQL",
)
async def update_incident(
    incident_id: str,
    payload: IncidentUpdateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> IncidentRecord:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Incident updates are disabled.",
        )
    if payload.status is None and payload.severity is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least one field to update (status or severity).",
        )
    parsed_id = _parse_uuid(incident_id, "incident")
    updated = await update_incident_db(session, parsed_id, payload)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    return updated


@router.delete(
    "/incidents/{incident_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an incident (e.g., removing labelled sample test data)",
)
async def delete_incident(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> None:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_id = _parse_uuid(incident_id, "incident")
    detail = await get_incident_detail_db(session, parsed_id)
    if detail is None or detail.incident is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    storage_path = detail.incident.photo_storage_path
    deleted = await delete_incident_db(session, parsed_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    if storage_path and storage_path.startswith(f"{settings.supabase_storage_bucket}/"):
        await delete_photo_from_supabase_storage(settings, storage_path)


@router.get(
    "/incidents/{incident_id}/conflicts/history",
    response_model=list[AssessmentHistoryItem],
    summary="List immutable historical conflict assessment snapshots for an incident",
)
async def get_conflict_assessment_history(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> list[AssessmentHistoryItem]:
    _ = actor
    if not settings.is_database_configured or session is None:
        return []
    parsed_id = _parse_uuid(incident_id, "incident")
    history = await list_assessment_history_db(session, parsed_id)
    if history is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    return history


@router.post(
    "/incidents/{incident_id}/conflicts/analyze",
    response_model=ConflictAssessment,
    summary="Coordinator-only: run evidence-based AI incident intelligence across all linked witness reports",
)
async def analyze_witness_conflicts(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> ConflictAssessment:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. AI evidence analysis requires persisted reports.",
        )
    parsed_id = _parse_uuid(incident_id, "incident")
    try:
        assessment = await run_and_persist_intelligence_db(
            session,
            parsed_id,
            trigger_source="manual",
            actor_id=actor.user_id if actor is not None else None,
            reject_if_running=True,
        )
    except AnalysisInProgressError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if assessment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    return assessment


# ---------------------------------------------------------------------------
# Rescue Relay — Helper Registration, Verification & Discovery
# ---------------------------------------------------------------------------
@router.post(
    "/helpers/register",
    response_model=HelperRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Register a community helper (always starts unverified and offline)",
)
async def register_helper(
    payload: HelperRegisterRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> HelperRecord:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Helper registration is disabled.",
        )
    try:
        return await register_helper_db(
            session,
            payload,
            profile_id=actor.user_id if actor is not None else None,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not register helper (a profile may already be registered).",
        ) from exc


@router.get(
    "/helpers/nearby",
    response_model=NearbyHelpersResponse,
    summary="Discover available helpers within radius using Haversine distance",
)
async def get_nearby_helpers(
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(default=10.0, gt=0, le=200),
    verified_only: bool = Query(default=True),
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> NearbyHelpersResponse:
    if not settings.is_database_configured or session is None:
        return NearbyHelpersResponse(
            configured=False,
            latitude=lat,
            longitude=lng,
            radius_km=radius_km,
            items=[],
            message="Helper registry is not configured yet.",
        )
    return await find_nearby_helpers_db(
        session,
        latitude=lat,
        longitude=lng,
        radius_km=radius_km,
        verified_only=verified_only,
        routing_base_url=settings.routing_base_url,
    )


@router.get(
    "/helpers",
    response_model=HelperListResponse,
    summary="List registered helpers (masks exact GPS coordinates from non-coordinators)",
)
async def list_helpers(
    verified_only: bool = Query(default=False),
    availability: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> HelperListResponse:
    if not settings.is_database_configured or session is None:
        return HelperListResponse(
            configured=False,
            source="none",
            items=[],
            message="Helper registry is not configured yet. No fake responders are returned.",
        )
    include_coords = (
        actor.role == "coordinator"
        if actor is not None
        else (not settings.require_auth)
    )
    return await list_helpers_db(
        session,
        verified_only=verified_only,
        availability=availability,
        include_coords=include_coords,
    )


@router.get(
    "/helpers/{helper_id}/tasks",
    response_model=list[RelayTaskRecord],
    summary="List incoming consent offers and assigned Rescue Relay tasks for a helper",
)
async def get_helper_tasks(
    helper_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> list[RelayTaskRecord]:
    if not settings.is_database_configured or session is None:
        return []
    parsed_id = _parse_uuid(helper_id, "helper")
    existing = await get_helper_by_id_db(session, parsed_id)
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Helper not found.")
    ensure_helper_owner_or_coordinator(actor, existing.profile_id, settings)
    tasks = await list_helper_tasks_db(session, parsed_id)
    assert tasks is not None
    return tasks


@router.patch(
    "/helpers/{helper_id}/verification",
    response_model=HelperRecord,
    summary="Coordinator-only: verify or revoke a helper profile",
)
async def update_helper_verification(
    helper_id: str,
    payload: HelperVerificationUpdateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> HelperRecord:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_id = _parse_uuid(helper_id, "helper")
    updated = await set_helper_verification_db(session, parsed_id, payload.verified)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Helper not found.")
    return updated


@router.patch(
    "/helpers/{helper_id}/availability",
    response_model=HelperRecord,
    summary="Update helper availability, skills, and optional real GPS position",
)
async def update_helper_availability(
    helper_id: str,
    payload: HelperAvailabilityUpdateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> HelperRecord:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Helper updates are disabled.",
        )
    parsed_id = _parse_uuid(helper_id, "helper")
    existing = await get_helper_by_id_db(session, parsed_id)
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Helper not found.")
    ensure_helper_owner_or_coordinator(actor, existing.profile_id, settings)
    try:
        updated = await update_helper_availability_db(session, parsed_id, payload)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    assert updated is not None
    return updated


@router.delete(
    "/helpers/{helper_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a helper record (coordinator/cleanup)",
)
async def delete_helper(
    helper_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> None:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_id = _parse_uuid(helper_id, "helper")
    deleted = await delete_helper_db(session, parsed_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Helper not found.")


# ---------------------------------------------------------------------------
# Rescue Relay — Consent-Based Task Assignment & Status Tracking
# ---------------------------------------------------------------------------
@router.get(
    "/relay/tasks",
    response_model=RelayTaskListResponse,
    summary="List Rescue Relay coordination tasks",
)
async def list_relay_tasks(
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> RelayTaskListResponse:
    if not settings.is_database_configured or session is None:
        return RelayTaskListResponse(
            configured=False,
            source="none",
            items=[],
            message="Rescue Relay task storage is not configured yet.",
        )
    return await list_relay_tasks_db(session)


@router.post(
    "/relay/tasks",
    response_model=RelayTaskRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new queued Rescue Relay task (unassigned until helper consent)",
)
async def create_relay_task(
    payload: RelayTaskCreateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RelayTaskRecord:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Rescue Relay tasks cannot be created yet.",
        )
    try:
        return await create_relay_task_db(
            session,
            payload,
            created_by=actor.user_id if actor is not None else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid incident UUID.") from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/relay/tasks/{task_id}/offer",
    response_model=RelayTaskRecord,
    summary="Offer a task for explicit consent to a verified, available helper",
)
async def offer_relay_task(
    task_id: str,
    payload: RelayTaskOfferRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RelayTaskRecord:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_task_id = _parse_uuid(task_id, "task")
    parsed_helper_id = _parse_uuid(payload.helper_id, "helper")
    try:
        return await offer_relay_task_db(session, parsed_task_id, parsed_helper_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post(
    "/relay/tasks/{task_id}/respond",
    response_model=RelayTaskRecord,
    summary="Explicit helper consent response: accept or reject a pending task offer",
)
async def respond_relay_task(
    task_id: str,
    payload: RelayTaskRespondRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RelayTaskRecord:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_task_id = _parse_uuid(task_id, "task")
    parsed_helper_id = _parse_uuid(payload.helper_id, "helper")
    helper = await get_helper_by_id_db(session, parsed_helper_id)
    if helper is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Helper not found.")
    ensure_helper_owner_or_coordinator(actor, helper.profile_id, settings)
    try:
        return await respond_relay_task_db(
            session,
            parsed_task_id,
            parsed_helper_id,
            payload.decision,
            payload.response_note,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post(
    "/relay/requests",
    response_model=RelayTaskRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Citizen request for voluntary nearby community assistance linked to an incident",
)
async def create_citizen_assistance_request(
    payload: CitizenAssistanceRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RelayTaskRecord:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Assistance requests cannot be saved yet.",
        )
    parsed_incident_id = _parse_uuid(payload.incident_id, "incident")
    parsed_helper_id = _parse_uuid(payload.helper_id, "helper") if payload.helper_id else None
    try:
        return await create_citizen_assistance_request_db(
            session,
            incident_id=parsed_incident_id,
            title=payload.title,
            instructions=payload.instructions,
            helper_id=parsed_helper_id,
            created_by=actor.user_id if actor is not None else None,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.patch(
    "/relay/tasks/{task_id}/progress",
    response_model=RelayTaskRecord,
    summary="Assigned helper updates task progress (en_route, arrived, completed, cancelled)",
)
async def update_relay_task_progress(
    task_id: str,
    payload: RelayTaskProgressUpdateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RelayTaskRecord:
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_task_id = _parse_uuid(task_id, "task")
    parsed_helper_id = _parse_uuid(payload.helper_id, "helper")
    helper = await get_helper_by_id_db(session, parsed_helper_id)
    if helper is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Helper not found.")
    ensure_helper_owner_or_coordinator(actor, helper.profile_id, settings)
    try:
        return await update_relay_task_progress_db(
            session,
            parsed_task_id,
            parsed_helper_id,
            payload.progress_status,
            payload.response_note,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.patch(
    "/relay/tasks/{task_id}",
    response_model=RelayTaskRecord,
    summary="Update a Rescue Relay task status (enforces consent and releases helper on completion)",
)
async def update_relay_task(
    task_id: str,
    payload: RelayTaskStatusUpdateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RelayTaskRecord:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Task updates are disabled.",
        )
    parsed_id = _parse_uuid(task_id, "task")
    try:
        updated = await update_relay_task_status_db(session, parsed_id, payload.status)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Relay task not found.")
    return updated


@router.delete(
    "/relay/tasks/{task_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a Rescue Relay task (coordinator/cleanup)",
)
async def delete_relay_task(
    task_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> None:
    ensure_coordinator(actor, settings)
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    parsed_id = _parse_uuid(task_id, "task")
    deleted = await delete_relay_task_db(session, parsed_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Relay task not found.")
