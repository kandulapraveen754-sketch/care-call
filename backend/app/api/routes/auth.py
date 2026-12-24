"""Authentication & authoritative profile endpoints backed by Supabase Auth + PostgreSQL."""

from __future__ import annotations

from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import AuthenticatedActor, get_optional_actor
from app.core.config import Settings, get_settings
from app.db.models import HelperORM
from app.db.session import get_db_session
from app.schemas.operations import HelperAvailabilityStatus, HelperRecord

router = APIRouter(prefix="/auth", tags=["Authentication"])


class AuthStatusResponse(BaseModel):
    supabase_configured: bool
    require_auth: bool


class AuthMeResponse(BaseModel):
    user_id: str
    email: str | None = None
    display_name: str = ""
    role: str = "citizen"
    verified: bool = False
    helper_id: str | None = None
    helper_verified: bool = False
    helper_availability: str | None = None
    require_auth: bool = False


class RegisterHelperAccountRequest(BaseModel):
    display_name: str = Field(..., min_length=2, max_length=120)
    role_label: str = Field(..., min_length=2, max_length=80)
    skills: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class RegisterHelperAccountResponse(BaseModel):
    profile: AuthMeResponse
    helper: HelperRecord


async def _load_auth_me(
    actor: AuthenticatedActor,
    settings: Settings,
    session: AsyncSession,
) -> AuthMeResponse:
    row = (
        await session.execute(
            text(
                """
                SELECT
                  p.display_name,
                  p.role::text AS role,
                  p.verified,
                  h.id::text AS helper_id,
                  h.verified AS helper_verified,
                  h.availability::text AS helper_availability
                FROM public.profiles p
                LEFT JOIN public.helpers h ON h.profile_id = p.id
                WHERE p.id = :uid
                LIMIT 1
                """
            ),
            {"uid": actor.user_id},
        )
    ).mappings().one_or_none()

    if row is None:
        return AuthMeResponse(
            user_id=str(actor.user_id),
            email=actor.email,
            display_name="",
            role=actor.role,
            verified=actor.verified,
            require_auth=settings.require_auth,
        )

    return AuthMeResponse(
        user_id=str(actor.user_id),
        email=actor.email,
        display_name=str(row["display_name"] or ""),
        role=str(row["role"]),
        verified=bool(row["verified"]),
        helper_id=row["helper_id"],
        helper_verified=bool(row["helper_verified"]) if row["helper_id"] else False,
        helper_availability=row["helper_availability"],
        require_auth=settings.require_auth,
    )


@router.get(
    "/status",
    response_model=AuthStatusResponse,
    summary="Public auth configuration flags (exposes zero secrets)",
)
def get_auth_status(settings: Settings = Depends(get_settings)) -> AuthStatusResponse:
    return AuthStatusResponse(
        supabase_configured=settings.is_supabase_configured,
        require_auth=settings.require_auth,
    )


@router.get(
    "/me",
    response_model=AuthMeResponse,
    summary="Verify Bearer JWT and return authoritative PostgreSQL profile & role",
)
async def get_auth_me(
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> AuthMeResponse:
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Sign in to fetch your profile.",
        )
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )
    return await _load_auth_me(actor, settings, session)


@router.post(
    "/register-helper",
    response_model=RegisterHelperAccountResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Link a helper profile to the signed-in user (always unverified & offline; never grants coordinator)",
)
async def register_helper_for_current_user(
    payload: RegisterHelperAccountRequest,
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
    actor: AuthenticatedActor | None = Depends(get_optional_actor),
) -> RegisterHelperAccountResponse:
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in first to register a volunteer helper profile.",
        )
    if not settings.is_database_configured or session is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="DATABASE_URL is not configured.",
        )

    existing_id = (
        await session.execute(
            text("SELECT id FROM public.helpers WHERE profile_id = :uid LIMIT 1"),
            {"uid": actor.user_id},
        )
    ).scalar_one_or_none()
    if existing_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Your account already has a linked volunteer helper profile.",
        )

    from datetime import datetime, timezone

    now = datetime.now(timezone.utc)
    has_coords = payload.latitude is not None and payload.longitude is not None
    helper_row = HelperORM(
        id=uuid4(),
        profile_id=actor.user_id,
        display_name=payload.display_name.strip(),
        role_label=payload.role_label.strip(),
        skills=payload.skills.strip() if payload.skills else None,
        latitude=payload.latitude if has_coords else None,
        longitude=payload.longitude if has_coords else None,
        location_updated_at=now if has_coords else None,
        # Strictly force lowest-privilege defaults — never allow self-verification!
        availability=HelperAvailabilityStatus.OFFLINE.value,
        verified=False,
        last_seen_at=now,
    )
    session.add(helper_row)

    # Ensure profile exists and safely upgrade ONLY 'citizen' -> 'helper' (never to coordinator).
    await session.execute(
        text(
            """
            UPDATE public.profiles
            SET
              role = CASE WHEN role = 'citizen' THEN 'helper'::public.app_role ELSE role END,
              display_name = CASE WHEN coalesce(display_name, '') = '' THEN :name ELSE display_name END
            WHERE id = :uid
            """
        ),
        {"uid": actor.user_id, "name": payload.display_name.strip()},
    )
    await session.commit()
    await session.refresh(helper_row)

    profile = await _load_auth_me(actor, settings, session)
    helper = HelperRecord(
        id=str(helper_row.id),
        display_name=helper_row.display_name,
        role=helper_row.role_label,
        availability=HelperAvailabilityStatus(helper_row.availability),
        verified=bool(helper_row.verified),
        active_task_id=None,
        location_shared=has_coords,
        latitude=helper_row.latitude if has_coords else None,
        longitude=helper_row.longitude if has_coords else None,
        location_updated_at=helper_row.location_updated_at,
        skills=helper_row.skills,
        last_seen_at=helper_row.last_seen_at,
    )
    return RegisterHelperAccountResponse(profile=profile, helper=helper)
