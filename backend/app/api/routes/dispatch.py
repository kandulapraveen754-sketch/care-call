"""Coordinator-only Dispatch Gateway API routes and HMAC-verified provider webhooks.

Security invariants:
- Never auto-dispatches from citizen incident creation or AI triage output.
- All dispatch creation and read routes enforce coordinator role.
- Production mode ALWAYS requires a verified Supabase coordinator JWT even if REQUIRE_AUTH=false.
- Inbound webhooks reject missing, invalid, or expired HMAC-SHA256 signatures with HTTP 401.
- Stale or out-of-order status regressions are rejected with HTTP 409.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthenticatedActor, ensure_coordinator, get_optional_actor
from app.core.config import Settings, get_settings
from app.db.session import get_db_session
from app.schemas.dispatch import (
    DispatchEventRecord,
    DispatchEventSource,
    DispatchGatewayStatusResponse,
    DispatchListResponse,
    DispatchMode,
    DispatchReconcileRequest,
    DispatchRequestCreate,
    DispatchRequestRecord,
    DispatchServiceType,
    DispatchStatus,
    DispatchWebhookPayload,
)
from app.services.dispatch_gateway import (
    ACTIVE_DISPATCH_STATUSES,
    VERIFIED_UNIT_STATUSES,
    DispatchAuthError,
    DispatchConflictError,
    DispatchNotConfiguredError,
    DispatchProviderAdapter,
    DispatchTimeoutError,
    DispatchUpstreamError,
    DispatchValidationError,
    ProviderDispatchPayload,
    build_disclaimer,
    can_transition_status,
    ensure_dispatch_configured,
    get_dispatch_adapter,
    get_dispatch_readiness,
    verify_webhook_signature,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Dispatch Gateway"])

MAX_WEBHOOK_BYTES = 64 * 1024  # 64 KB hard limit before HMAC / JSON parsing
PROVIDER_VERIFIED_TERMINAL_STATUSES = {"rejected", "cancelled"}


def _row_to_event(row) -> DispatchEventRecord:
    return DispatchEventRecord(
        id=str(row.id),
        dispatch_request_id=str(row.dispatch_request_id),
        incident_id=str(row.incident_id),
        source=DispatchEventSource(row.source),
        event_type=str(row.event_type),
        previous_status=row.previous_status,
        new_status=row.new_status,
        external_event_id=row.external_event_id,
        provider_verified=bool(row.provider_verified),
        detail=row.detail,
        actor_id=str(row.actor_id) if row.actor_id else None,
        created_at=row.created_at,
    )


def _row_to_request(row, events: list[DispatchEventRecord] | None = None) -> DispatchRequestRecord:
    mode_val = str(row.mode)
    confirmed = bool(row.provider_confirmed)
    return DispatchRequestRecord(
        id=str(row.id),
        incident_id=str(row.incident_id),
        service_type=DispatchServiceType(row.service_type),
        mode=mode_val,  # type: ignore[arg-type]
        provider_name=str(row.provider_name),
        idempotency_key=str(row.idempotency_key),
        external_reference_id=row.external_reference_id,
        status=DispatchStatus(row.status),
        provider_confirmed=confirmed,
        sandbox_only=mode_val != "production",
        summary=row.summary,
        latitude=row.latitude,
        longitude=row.longitude,
        requested_by=str(row.requested_by) if row.requested_by else None,
        last_error=row.last_error,
        last_provider_at=row.last_provider_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
        disclaimer=build_disclaimer(mode_val, confirmed, status=str(row.status)),
        events=events or [],
    )


def _enforce_dispatch_coordinator(actor: AuthenticatedActor | None, settings: Settings) -> None:
    """Enforce coordinator authorization; BOTH sandbox and production ALWAYS require a verified JWT."""
    if settings.dispatch_gateway_mode in {"sandbox", "production"}:
        if actor is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=(
                    f"Verified coordinator authentication is required for "
                    f"{settings.dispatch_gateway_mode} dispatch."
                ),
            )
        if actor.role != "coordinator":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Coordinator role required for {settings.dispatch_gateway_mode} dispatch.",
            )
        return
    ensure_coordinator(actor, settings)


async def _load_events_for_request(
    session: AsyncSession,
    dispatch_request_id: UUID,
) -> list[DispatchEventRecord]:
    rows = (
        await session.execute(
            text(
                """
                SELECT id, dispatch_request_id, incident_id, source, event_type,
                       previous_status, new_status, external_event_id, provider_verified,
                       detail, actor_id, created_at
                FROM public.dispatch_events
                WHERE dispatch_request_id = :rid
                ORDER BY created_at ASC
                """
            ),
            {"rid": dispatch_request_id},
        )
    ).fetchall()
    return [_row_to_event(r) for r in rows]


async def _insert_event(
    session: AsyncSession,
    *,
    dispatch_request_id: UUID,
    incident_id: UUID,
    source: str,
    event_type: str,
    previous_status: str | None,
    new_status: str | None,
    external_event_id: str | None = None,
    provider_verified: bool = False,
    detail: str | None = None,
    actor_id: UUID | None = None,
) -> None:
    await session.execute(
        text(
            """
            INSERT INTO public.dispatch_events (
                dispatch_request_id, incident_id, source, event_type,
                previous_status, new_status, external_event_id,
                provider_verified, detail, actor_id
            ) VALUES (
                :rid, :iid, :source, :event_type,
                :prev_status, :new_status, :ext_id,
                :verified, :detail, :actor_id
            )
            """
        ),
        {
            "rid": dispatch_request_id,
            "iid": incident_id,
            "source": source,
            "event_type": event_type,
            "prev_status": previous_status,
            "new_status": new_status,
            "ext_id": external_event_id,
            "verified": provider_verified,
            "detail": detail,
            "actor_id": actor_id,
        },
    )


@router.get(
    "/dispatch/status",
    response_model=DispatchGatewayStatusResponse,
    summary="Inspect honest Dispatch Gateway readiness (no secrets exposed)",
)
def get_dispatch_status(
    settings: Settings = Depends(get_settings),
) -> DispatchGatewayStatusResponse:
    configured, status_label, description, mode = get_dispatch_readiness(settings)
    return DispatchGatewayStatusResponse(
        configured=configured,
        mode=mode,
        provider=settings.dispatch_gateway_provider.strip() or None,
        status=status_label,  # type: ignore[arg-type]
        live_production_dispatch_enabled=(
            configured and mode == DispatchMode.PRODUCTION and status_label == "ready"
        ),
        require_auth=settings.require_auth,
        description=description,
    )


@router.post(
    "/dispatch/requests",
    response_model=DispatchRequestRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Coordinator-only explicit dispatch submission to an authorized gateway",
)
async def create_dispatch_request(
    payload: DispatchRequestCreate,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
    adapter: DispatchProviderAdapter = Depends(get_dispatch_adapter),
) -> DispatchRequestRecord:
    _enforce_dispatch_coordinator(actor, settings)

    try:
        ensure_dispatch_configured(settings)
    except DispatchNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    if session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is not configured for dispatch audit persistence.",
        )

    try:
        incident_uuid = UUID(payload.incident_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid incident_id UUID format.",
        ) from exc

    incident_row = (
        await session.execute(
            text(
                """
                SELECT id, description, latitude, longitude
                FROM public.incidents
                WHERE id = :iid
                """
            ),
            {"iid": incident_uuid},
        )
    ).fetchone()
    if incident_row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Incident not found.",
        )

    mode_val = settings.dispatch_gateway_mode
    provider_name = settings.dispatch_gateway_provider.strip()
    idem_key = payload.idempotency_key or f"cc-{incident_uuid.hex[:12]}-{payload.service_type.value}-{uuid4().hex[:12]}"

    # Idempotency check: reject duplicate idempotency_key or active dispatch for same (incident, service, mode).
    dup_key = (
        await session.execute(
            text("SELECT id FROM public.dispatch_requests WHERE idempotency_key = :ikey"),
            {"ikey": idem_key},
        )
    ).fetchone()
    if dup_key is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate idempotency_key: a dispatch request with this key already exists.",
        )

    active_row = (
        await session.execute(
            text(
                """
                SELECT id FROM public.dispatch_requests
                WHERE incident_id = :iid
                  AND service_type = :svc
                  AND mode = :mode
                  AND status = ANY(:active_statuses)
                LIMIT 1
                """
            ),
            {
                "iid": incident_uuid,
                "svc": payload.service_type.value,
                "mode": mode_val,
                "active_statuses": list(ACTIVE_DISPATCH_STATUSES),
            },
        )
    ).fetchone()
    if active_row is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"An active {mode_val} {payload.service_type.value} dispatch request "
                "already exists for this incident."
            ),
        )

    actor_id = actor.user_id if actor is not None else None
    summary_text = payload.summary or str(incident_row.description)[:500]

    # Persist pending audit record BEFORE making outbound provider call.
    try:
        inserted = (
            await session.execute(
                text(
                    """
                    INSERT INTO public.dispatch_requests (
                        incident_id, service_type, mode, provider_name,
                        idempotency_key, status, provider_confirmed,
                        summary, latitude, longitude, requested_by
                    ) VALUES (
                        :iid, :svc, :mode, :provider,
                        :ikey, 'pending', false,
                        :summary, :lat, :lng, :actor_id
                    )
                    RETURNING id, incident_id, service_type, mode, provider_name,
                              idempotency_key, external_reference_id, status,
                              provider_confirmed, summary, latitude, longitude,
                              requested_by, last_error, last_provider_at,
                              created_at, updated_at
                    """
                ),
                {
                    "iid": incident_uuid,
                    "svc": payload.service_type.value,
                    "mode": mode_val,
                    "provider": provider_name,
                    "ikey": idem_key,
                    "summary": summary_text,
                    "lat": incident_row.latitude,
                    "lng": incident_row.longitude,
                    "actor_id": actor_id,
                },
            )
        ).fetchone()
        dispatch_uuid = inserted.id
        await _insert_event(
            session,
            dispatch_request_id=dispatch_uuid,
            incident_id=incident_uuid,
            source="coordinator_api",
            event_type="dispatch_requested",
            previous_status=None,
            new_status="pending",
            provider_verified=False,
            detail=f"Coordinator requested {mode_val} {payload.service_type.value} dispatch via {provider_name}.",
            actor_id=actor_id,
        )
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate active dispatch request or idempotency key conflict.",
        ) from exc

    # Call external dispatch provider adapter.
    try:
        ack = await adapter.submit_dispatch(
            ProviderDispatchPayload(
                dispatch_request_id=str(dispatch_uuid),
                incident_id=str(incident_uuid),
                service_type=payload.service_type,
                mode=mode_val,
                idempotency_key=idem_key,
                summary=summary_text,
                latitude=incident_row.latitude,
                longitude=incident_row.longitude,
            ),
            settings,
        )
    except (
        DispatchNotConfiguredError,
        DispatchTimeoutError,
        DispatchUpstreamError,
        DispatchValidationError,
        DispatchConflictError,
    ) as exc:
        err_msg = str(exc)
        if isinstance(exc, DispatchTimeoutError):
            http_code = status.HTTP_504_GATEWAY_TIMEOUT
            event_type = "provider_timeout"
        elif isinstance(exc, DispatchNotConfiguredError):
            http_code = status.HTTP_503_SERVICE_UNAVAILABLE
            event_type = "provider_not_configured"
        elif isinstance(exc, DispatchConflictError):
            http_code = status.HTTP_409_CONFLICT
            event_type = "provider_conflict"
        elif isinstance(exc, DispatchValidationError):
            http_code = status.HTTP_502_BAD_GATEWAY
            event_type = "provider_invalid_response"
        else:
            http_code = exc.status_code
            event_type = "provider_error"

        await session.execute(
            text(
                """
                UPDATE public.dispatch_requests
                SET status = 'failed',
                    provider_confirmed = false,
                    last_error = :err,
                    updated_at = :now
                WHERE id = :rid
                """
            ),
            {"err": err_msg[:400], "now": datetime.now(timezone.utc), "rid": dispatch_uuid},
        )
        await _insert_event(
            session,
            dispatch_request_id=dispatch_uuid,
            incident_id=incident_uuid,
            source="system_error",
            event_type=event_type,
            previous_status="pending",
            new_status="failed",
            provider_verified=False,
            detail=err_msg[:400],
            actor_id=actor_id,
        )
        await session.commit()
        raise HTTPException(status_code=http_code, detail=err_msg) from exc

    confirmed = ack.status.value in VERIFIED_UNIT_STATUSES
    updated = (
        await session.execute(
            text(
                """
                UPDATE public.dispatch_requests
                SET status = :new_status,
                    external_reference_id = :ext_ref,
                    provider_confirmed = :confirmed,
                    last_error = null,
                    last_provider_at = :prov_at,
                    updated_at = :now
                WHERE id = :rid
                RETURNING id, incident_id, service_type, mode, provider_name,
                          idempotency_key, external_reference_id, status,
                          provider_confirmed, summary, latitude, longitude,
                          requested_by, last_error, last_provider_at,
                          created_at, updated_at
                """
            ),
            {
                "new_status": ack.status.value,
                "ext_ref": ack.external_reference_id,
                "confirmed": confirmed,
                "prov_at": ack.received_at,
                "now": ack.received_at,
                "rid": dispatch_uuid,
            },
        )
    ).fetchone()
    await _insert_event(
        session,
        dispatch_request_id=dispatch_uuid,
        incident_id=incident_uuid,
        source="provider_ack",
        event_type=f"provider_{ack.status.value}",
        previous_status="pending",
        new_status=ack.status.value,
        provider_verified=True,
        detail=ack.detail or f"Provider acknowledged reference {ack.external_reference_id}.",
        actor_id=actor_id,
    )
    await session.commit()
    events = await _load_events_for_request(session, dispatch_uuid)
    return _row_to_request(updated, events=events)


@router.get(
    "/incidents/{incident_id}/dispatch",
    response_model=DispatchListResponse,
    summary="List persisted dispatch requests and audit history for an incident (coordinator-only)",
)
async def list_incident_dispatch_requests(
    incident_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> DispatchListResponse:
    _enforce_dispatch_coordinator(actor, settings)
    mode = DispatchMode(settings.dispatch_gateway_mode)

    if session is None:
        return DispatchListResponse(
            configured=settings.is_dispatch_configured,
            mode=mode,
            source="none",
            items=[],
            message="Database is not configured.",
        )

    try:
        incident_uuid = UUID(incident_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid incident_id UUID format.",
        ) from exc

    rows = (
        await session.execute(
            text(
                """
                SELECT id, incident_id, service_type, mode, provider_name,
                       idempotency_key, external_reference_id, status,
                       provider_confirmed, summary, latitude, longitude,
                       requested_by, last_error, last_provider_at,
                       created_at, updated_at
                FROM public.dispatch_requests
                WHERE incident_id = :iid
                ORDER BY created_at DESC
                """
            ),
            {"iid": incident_uuid},
        )
    ).fetchall()

    items: list[DispatchRequestRecord] = []
    for row in rows:
        events = await _load_events_for_request(session, row.id)
        items.append(_row_to_request(row, events=events))

    return DispatchListResponse(
        configured=settings.is_dispatch_configured,
        mode=mode,
        source="postgresql",
        items=items,
        message=f"Loaded {len(items)} dispatch request(s) from PostgreSQL.",
    )


@router.get(
    "/dispatch/requests/{dispatch_id}",
    response_model=DispatchRequestRecord,
    summary="Fetch a single dispatch request and its append-only audit events",
)
async def get_dispatch_request(
    dispatch_id: str,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> DispatchRequestRecord:
    _enforce_dispatch_coordinator(actor, settings)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is not configured.",
        )
    try:
        rid = UUID(dispatch_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid dispatch_id UUID format.",
        ) from exc

    row = (
        await session.execute(
            text(
                """
                SELECT id, incident_id, service_type, mode, provider_name,
                       idempotency_key, external_reference_id, status,
                       provider_confirmed, summary, latitude, longitude,
                       requested_by, last_error, last_provider_at,
                       created_at, updated_at
                FROM public.dispatch_requests
                WHERE id = :rid
                """
            ),
            {"rid": rid},
        )
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dispatch request not found.")
    events = await _load_events_for_request(session, rid)
    return _row_to_request(row, events=events)


@router.post(
    "/dispatch/requests/{dispatch_id}/reconcile",
    response_model=DispatchRequestRecord,
    summary="Coordinator-only: mark a stale 'pending' dispatch row failed (never retries provider)",
)
async def reconcile_stale_pending_dispatch(
    dispatch_id: str,
    payload: DispatchReconcileRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> DispatchRequestRecord:
    _enforce_dispatch_coordinator(actor, settings)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is not configured.",
        )

    try:
        rid = UUID(dispatch_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid dispatch_id UUID format.",
        ) from exc

    row = (
        await session.execute(
            text(
                """
                SELECT id, incident_id, status, created_at
                FROM public.dispatch_requests
                WHERE id = :rid
                """
            ),
            {"rid": rid},
        )
    ).fetchone()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dispatch request not found.",
        )

    if str(row.status) != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Only 'pending' dispatch requests can be reconciled as stale (current: '{row.status}').",
        )

    now = datetime.now(timezone.utc)
    created_at = row.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    age_seconds = (now - created_at).total_seconds()
    min_age = settings.dispatch_stale_pending_seconds
    if age_seconds < min_age:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Dispatch request is not yet stale ({int(age_seconds)}s old; "
                f"minimum {min_age}s required before marking failed)."
            ),
        )

    actor_id = actor.user_id if actor is not None else None
    note = f"Stale pending reconciled as failed by coordinator: {payload.reason}"
    updated = (
        await session.execute(
            text(
                """
                UPDATE public.dispatch_requests
                SET status = 'failed',
                    provider_confirmed = false,
                    last_error = :err,
                    updated_at = :now
                WHERE id = :rid AND status = 'pending'
                RETURNING id, incident_id, service_type, mode, provider_name,
                          idempotency_key, external_reference_id, status,
                          provider_confirmed, summary, latitude, longitude,
                          requested_by, last_error, last_provider_at,
                          created_at, updated_at
                """
            ),
            {"err": note[:400], "now": now, "rid": rid},
        )
    ).fetchone()
    if updated is None:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Dispatch request status changed concurrently and is no longer 'pending'.",
        )

    await _insert_event(
        session,
        dispatch_request_id=rid,
        incident_id=row.incident_id,
        source="coordinator_api",
        event_type="coordinator_reconciled_stale",
        previous_status="pending",
        new_status="failed",
        provider_verified=False,
        detail=note[:400],
        actor_id=actor_id,
    )
    await session.commit()
    events = await _load_events_for_request(session, rid)
    return _row_to_request(updated, events=events)


@router.post(
    "/dispatch/webhooks/{provider_name}",
    status_code=status.HTTP_200_OK,
    summary="Receive HMAC-SHA256 verified status updates from an authorized dispatch provider",
)
async def receive_dispatch_webhook(
    provider_name: str,
    request: Request,
    x_dispatch_signature: str | None = Header(default=None),
    x_dispatch_timestamp: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> dict[str, object]:
    # Reject webhooks immediately whenever dispatch gateway mode is disabled.
    if settings.dispatch_gateway_mode == "disabled":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Dispatch gateway is disabled (DISPATCH_GATEWAY_MODE=disabled).",
        )

    if not settings.dispatch_webhook_secret.strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Dispatch webhook secret is not configured.",
        )

    expected_provider = settings.dispatch_gateway_provider.strip()
    if not expected_provider or provider_name.strip().lower() != expected_provider.lower():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Webhook provider does not match configured dispatch provider.",
        )

    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > MAX_WEBHOOK_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Webhook payload exceeds maximum allowed size (64 KB).",
        )

    raw_body = await request.body()
    if len(raw_body) > MAX_WEBHOOK_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Webhook payload exceeds maximum allowed size (64 KB).",
        )

    try:
        verify_webhook_signature(
            secret=settings.dispatch_webhook_secret,
            timestamp_header=x_dispatch_timestamp,
            signature_header=x_dispatch_signature,
            raw_body=raw_body,
            max_skew_seconds=settings.dispatch_webhook_max_skew_seconds,
        )
    except DispatchAuthError as exc:
        logger.warning("Rejected dispatch webhook (provider=%s, reason=%s)", provider_name, str(exc))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    try:
        payload = DispatchWebhookPayload.model_validate_json(raw_body)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid dispatch webhook JSON payload.",
        ) from exc

    if session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is not configured.",
        )

    # Filter strictly by configured mode so sandbox webhooks can never mutate production rows.
    configured_mode = settings.dispatch_gateway_mode
    row = (
        await session.execute(
            text(
                """
                SELECT id, incident_id, status, provider_name
                FROM public.dispatch_requests
                WHERE external_reference_id = :ext_ref
                  AND lower(provider_name) = lower(:provider)
                  AND mode = :mode
                LIMIT 1
                """
            ),
            {
                "ext_ref": payload.external_reference_id,
                "provider": provider_name.strip(),
                "mode": configured_mode,
            },
        )
    ).fetchone()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Referenced dispatch request not found.",
        )

    # Deduplicate replayed webhook events idempotently.
    existing_evt = (
        await session.execute(
            text(
                """
                SELECT id FROM public.dispatch_events
                WHERE dispatch_request_id = :rid AND external_event_id = :evt_id
                """
            ),
            {"rid": row.id, "evt_id": payload.external_event_id},
        )
    ).fetchone()
    if existing_evt is not None:
        return {"ok": True, "duplicate": True, "status": str(row.status)}

    current_status = str(row.status)
    target_status = payload.status
    if target_status != current_status and not can_transition_status(current_status, target_status):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Illegal dispatch state transition from '{current_status}' to '{target_status}'.",
        )

    # Always use server UTC clock for updated_at; keep payload.occurred_at only for last_provider_at.
    server_now = datetime.now(timezone.utc)
    provider_at = payload.occurred_at or server_now
    confirmed = (
        target_status in VERIFIED_UNIT_STATUSES
        or target_status in PROVIDER_VERIFIED_TERMINAL_STATUSES
    )

    try:
        await session.execute(
            text(
                """
                UPDATE public.dispatch_requests
                SET status = :new_status,
                    provider_confirmed = :confirmed,
                    last_provider_at = :prov_at,
                    updated_at = :now
                WHERE id = :rid
                """
            ),
            {
                "new_status": target_status,
                "confirmed": confirmed,
                "prov_at": provider_at,
                "now": server_now,
                "rid": row.id,
            },
        )
        await _insert_event(
            session,
            dispatch_request_id=row.id,
            incident_id=row.incident_id,
            source="provider_webhook",
            event_type=f"webhook_{target_status}",
            previous_status=current_status,
            new_status=target_status,
            external_event_id=payload.external_event_id,
            provider_verified=True,
            detail=payload.detail or f"Verified webhook update to {target_status}.",
        )
        await session.commit()
    except IntegrityError:
        await session.rollback()
        latest = (
            await session.execute(
                text("SELECT status FROM public.dispatch_requests WHERE id = :rid"),
                {"rid": row.id},
            )
        ).fetchone()
        return {
            "ok": True,
            "duplicate": True,
            "status": str(latest.status) if latest is not None else current_status,
        }

    return {"ok": True, "duplicate": False, "status": target_status}
