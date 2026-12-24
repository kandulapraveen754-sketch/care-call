import logging
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthenticatedActor, get_optional_actor
from app.core.config import Settings, get_settings
from app.core.storage import (
    download_photo_from_supabase_storage,
    upload_photo_to_supabase_storage,
)
from app.db.repository import (
    create_incident_db,
    create_witness_report_db,
    get_incident_photo_db,
    list_incidents_db,
    list_witness_reports_db,
    run_and_persist_intelligence_db,
    save_incident_photo_db,
)
from app.db.session import get_db_session
from app.schemas.incident import (
    IncidentCreateRequest,
    IncidentListResponse,
    IncidentPhotoResponse,
    IncidentRecord,
    TriageAssessmentResponse,
    TriageRequest,
)
from app.schemas.operations import (
    WitnessReportCreateRequest,
    WitnessReportRecord,
    WitnessReportSubmitResponse,
)
from app.services.ai_triage import (
    ServiceNotConfiguredError,
    TriageTimeoutError,
    TriageUpstreamError,
    TriageValidationError,
    run_ai_triage,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Incidents"])

MAX_PHOTO_BYTES = 3 * 1024 * 1024  # 3 MB
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}


def _detect_image_type(data: bytes) -> str | None:
    """Validate actual image file signatures (magic bytes), never trust client MIME alone."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.get(
    "/incidents",
    response_model=IncidentListResponse,
    summary="List persisted emergency incidents",
)
async def list_incidents(
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> IncidentListResponse:
    """Return persisted incidents, or an honest empty response when storage is unconfigured."""
    if not settings.is_database_configured or session is None:
        return IncidentListResponse(
            configured=False,
            source="none",
            items=[],
            message=(
                "Incident database is not configured yet. "
                "No placeholder or simulated emergency records are returned."
            ),
        )

    return await list_incidents_db(session)


@router.post(
    "/incidents",
    response_model=IncidentRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Submit an emergency incident",
)
async def create_incident(
    payload: IncidentCreateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> IncidentRecord:
    """Persist an incident when PostgreSQL is configured, else fail honestly with 503."""
    if not settings.is_database_configured or session is None:
        missing = ["DATABASE_URL"]
        if not settings.is_dispatch_configured:
            missing.append("DISPATCH_GATEWAY_URL / DISPATCH_GATEWAY_API_KEY")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                f"Live emergency submission is not active in this environment. "
                f"Missing configuration: {', '.join(missing)}. "
                "In a real emergency, call your local emergency number directly."
            ),
        )

    return await create_incident_db(session, payload)


@router.post(
    "/incidents/{incident_id}/photo",
    response_model=IncidentPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload an optional validated photo for an incident",
)
async def upload_incident_photo(
    incident_id: str,
    file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> IncidentPhotoResponse:
    """Validate and persist a JPEG, PNG, or WebP photo (max 3 MB) in PostgreSQL."""
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Photo uploads are disabled.",
        )

    try:
        parsed_id = UUID(incident_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid incident UUID.",
        ) from exc

    data = await file.read(MAX_PHOTO_BYTES + 1)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Photo exceeds maximum allowed size of 3 MB.",
        )

    detected_type = _detect_image_type(data)
    if detected_type is None or detected_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only valid JPEG, PNG, or WebP image files are accepted.",
        )

    storage_result = await upload_photo_to_supabase_storage(
        settings=settings,
        incident_id=str(parsed_id),
        filename=file.filename or "incident-photo.jpg",
        content_type=detected_type,
        data=data,
    )

    backend_kind = "supabase_storage" if storage_result.ok else "postgresql_fallback"
    resolved_path = (
        storage_result.object_path
        if storage_result.ok
        else f"public.incident_photos/{parsed_id}"
    )

    result = await save_incident_photo_db(
        session=session,
        incident_id=parsed_id,
        filename=file.filename or "incident-photo",
        content_type=detected_type,
        data=data,
        storage_backend=backend_kind,
        storage_path=resolved_path,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Incident not found.",
        )

    if storage_result.ok:
        result.storage_note = f"Stored in private Supabase Storage ({storage_result.object_path})."
    else:
        result.storage_note = (
            f"{storage_result.reason} Photo was safely saved in PostgreSQL "
            f"({resolved_path}) so no image data was lost."
        )
    return result


@router.get(
    "/incidents/{incident_id}/photo",
    summary="Fetch the persisted photo for an incident",
)
async def get_incident_photo(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> Response:
    """Serve stored image bytes safely with nosniff headers."""
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Photo storage is not configured.",
        )

    try:
        parsed_id = UUID(incident_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid incident UUID.",
        ) from exc

    photo = await get_incident_photo_db(session, parsed_id)
    if photo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No photo attached to this incident.",
        )

    data, content_type, _filename, storage_backend, storage_path = photo
    if storage_backend == "supabase_storage" and storage_path:
        remote = await download_photo_from_supabase_storage(settings, storage_path)
        if remote is not None:
            data, remote_type = remote
            if remote_type:
                content_type = remote_type

    return Response(
        content=data,
        media_type=content_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "X-CareCall-Storage-Backend": storage_backend,
            "Cache-Control": "private, max-age=300",
        },
    )


@router.get(
    "/incidents/{incident_id}/witness-reports",
    response_model=list[WitnessReportRecord],
    summary="List all witness reports linked to an incident",
)
async def list_witness_reports(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> list[WitnessReportRecord]:
    """Return real persisted witness reports linked to the given incident."""
    _ = actor
    if not settings.is_database_configured or session is None:
        return []

    try:
        parsed_id = UUID(incident_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid incident UUID.",
        ) from exc

    records = await list_witness_reports_db(session, parsed_id)
    if records is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Incident not found.",
        )
    return records


@router.post(
    "/incidents/{incident_id}/witness-reports",
    response_model=WitnessReportSubmitResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Attach a witness report and automatically trigger a fresh AI conflict assessment",
)
async def add_witness_report(
    incident_id: str,
    payload: WitnessReportCreateRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> WitnessReportSubmitResponse:
    """Persist a witness report, then automatically re-run evidence analysis across ALL linked reports.

    If automatic analysis fails, the already-saved witness report is preserved and the
    response honestly reports auto_analysis_status='failed' with error details.
    """
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured. Witness reports cannot be persisted yet.",
        )

    try:
        parsed_id = UUID(incident_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid incident UUID.",
        ) from exc

    actor_id = actor.user_id if actor is not None else None
    record = await create_witness_report_db(
        session,
        parsed_id,
        payload,
        reported_by=actor_id,
    )
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Incident not found.",
        )

    auto_status = "completed"
    auto_error: str | None = None
    assessment = None
    try:
        assessment = await run_and_persist_intelligence_db(
            session,
            parsed_id,
            trigger_source="witness_report_auto",
            trigger_witness_id=record.id,
            actor_id=actor_id,
            reject_if_running=False,
        )
        if assessment is None:
            auto_status = "failed"
            auto_error = "Incident was removed before automatic analysis completed."
    except Exception as exc:
        await session.rollback()
        logger.exception("Auto-analysis failed after saving witness report %s", record.id)
        auto_status = "failed"
        auto_error = f"Witness report saved, but automatic re-analysis failed: {type(exc).__name__}"

    return WitnessReportSubmitResponse(
        **record.model_dump(),
        auto_analysis_status=auto_status,
        auto_analysis_error=auto_error,
        conflict_assessment=assessment,
    )


@router.post(
    "/triage/analyze",
    response_model=TriageAssessmentResponse,
    status_code=status.HTTP_200_OK,
    summary="Analyze emergency description with Gemini OpenAI-compatible AI triage",
)
async def analyze_triage(
    payload: TriageRequest,
    settings: Settings = Depends(get_settings),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> TriageAssessmentResponse:
    """Return a structured, human-review-required triage assessment or honest HTTP error."""
    _ = actor
    try:
        return await run_ai_triage(payload, settings)
    except ServiceNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except TriageTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from exc
    except TriageUpstreamError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail=str(exc),
        ) from exc
    except TriageValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
