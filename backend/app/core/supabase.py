"""Safe Supabase connectivity helpers for the FastAPI backend.

Only uses SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for a read-only Auth settings probe.
Does not invent database tables, query user records, or expose key material in responses.
"""

import httpx

from app.core.config import Settings
from app.schemas.health import SupabaseHealthResponse


def _looks_like_secret_key(key: str) -> bool:
    return key.startswith("sb_secret_") or "service_role" in key.lower()


async def check_supabase_connection(settings: Settings) -> SupabaseHealthResponse:
    """Verify Supabase URL + publishable key safely without touching database tables."""
    key = settings.supabase_publishable_key.strip()

    if key and _looks_like_secret_key(key):
        return SupabaseHealthResponse(
            configured=False,
            reachable=False,
            status="invalid_config",
            project_host=settings.supabase_project_host,
            message=(
                "Refused to use a secret/service_role key in SUPABASE_PUBLISHABLE_KEY. "
                "Use the Publishable Key for this check, and keep secret keys server-only."
            ),
        )

    if not settings.is_supabase_configured:
        return SupabaseHealthResponse(
            configured=False,
            reachable=False,
            status="not_configured",
            project_host=None,
            message=(
                "Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in backend/.env "
                "to enable backend Supabase verification."
            ),
        )

    probe_url = f"{settings.supabase_url}/auth/v1/settings"
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(
                probe_url,
                headers={"apikey": key, "Accept": "application/json"},
            )
    except httpx.HTTPError:
        return SupabaseHealthResponse(
            configured=True,
            reachable=False,
            status="error",
            project_host=settings.supabase_project_host,
            message="Unable to reach the configured Supabase project URL.",
        )

    if response.status_code == 200:
        return SupabaseHealthResponse(
            configured=True,
            reachable=True,
            status="connected",
            project_host=settings.supabase_project_host,
            message="Supabase project is reachable and accepted the publishable key.",
        )

    if response.status_code in (401, 403):
        return SupabaseHealthResponse(
            configured=True,
            reachable=True,
            status="unauthorized",
            project_host=settings.supabase_project_host,
            message=f"Supabase rejected the publishable key (HTTP {response.status_code}).",
        )

    return SupabaseHealthResponse(
        configured=True,
        reachable=False,
        status="error",
        project_host=settings.supabase_project_host,
        message=f"Unexpected HTTP {response.status_code} from Supabase Auth settings endpoint.",
    )
