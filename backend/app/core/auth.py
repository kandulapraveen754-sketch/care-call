"""Supabase JWT authentication & role authorization helpers for Rescue Relay.

Security invariants:
- Whenever an Authorization header is sent, the token is ALWAYS verified strictly against
  Supabase Auth (/auth/v1/user) and the user's real role is loaded from public.profiles.
- Invalid or expired tokens ALWAYS fail with HTTP 401.
- Non-coordinator tokens calling coordinator endpoints ALWAYS fail with HTTP 403.
- In production (or whenever REQUIRE_AUTH=true), missing tokens fail with HTTP 401.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

import httpx
from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.db.session import get_db_session


@dataclass
class AuthenticatedActor:
    user_id: UUID
    email: str | None
    role: str
    verified: bool


async def get_optional_actor(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
    session: AsyncSession | None = Depends(get_db_session),
) -> AuthenticatedActor | None:
    """Resolve and verify Bearer token against Supabase Auth when supplied."""
    if not authorization:
        if settings.require_auth:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required. Provide a valid Supabase Bearer token.",
            )
        return None

    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Authorization header format. Expected 'Bearer <token>'.",
        )

    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase Auth is not configured on this backend.",
        )

    token = parts[1].strip()
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(
                f"{settings.supabase_url}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": settings.supabase_publishable_key.strip(),
                },
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to reach Supabase Auth to verify token.",
        ) from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        )

    user_json = resp.json()
    try:
        user_id = UUID(str(user_json["id"]))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed user identifier in auth response.",
        ) from exc

    role = "citizen"
    verified = False
    if session is not None:
        row = (
            await session.execute(
                text("SELECT role::text AS role, verified FROM public.profiles WHERE id = :uid"),
                {"uid": user_id},
            )
        ).fetchone()
        if row is not None:
            role = str(row.role)
            verified = bool(row.verified)

    return AuthenticatedActor(
        user_id=user_id,
        email=user_json.get("email"),
        role=role,
        verified=verified,
    )


def ensure_coordinator(actor: AuthenticatedActor | None, settings: Settings) -> None:
    """Enforce coordinator role when authenticated or REQUIRE_AUTH=true."""
    if actor is not None:
        if actor.role != "coordinator":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Coordinator role required for this action.",
            )
        return
    if settings.require_auth:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Coordinator authentication required.",
        )


def ensure_helper_owner_or_coordinator(
    actor: AuthenticatedActor | None,
    helper_profile_id: UUID | None,
    settings: Settings,
) -> None:
    """Allow only the owning helper profile or a coordinator when authenticated."""
    if actor is not None:
        if actor.role == "coordinator":
            return
        if helper_profile_id is not None and actor.user_id == helper_profile_id:
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to act on behalf of this helper.",
        )
    if settings.require_auth:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
