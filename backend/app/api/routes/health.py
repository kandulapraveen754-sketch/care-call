from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings
from app.core.storage import check_storage_bucket
from app.core.supabase import check_supabase_connection
from app.db.session import check_database_health
from app.schemas.health import (
    CapabilitiesResponse,
    CapabilityItem,
    DatabaseHealthResponse,
    HealthResponse,
    SupabaseHealthResponse,
)

router = APIRouter(prefix="/health", tags=["Health"])


@router.get("", response_model=HealthResponse, summary="Check API liveness")
def get_health(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return live server health metadata."""
    return HealthResponse(
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=datetime.now(timezone.utc),
    )


@router.get(
    "/capabilities",
    response_model=CapabilitiesResponse,
    summary="Report real subsystem configuration status",
)
def get_capabilities(settings: Settings = Depends(get_settings)) -> CapabilitiesResponse:
    """Report which CareCall integrations are configured without faking availability."""
    capabilities = [
        CapabilityItem(
            key="api",
            label="Coordination API",
            configured=True,
            status="ready",
            description="FastAPI REST service is running and accepting health and read queries.",
        ),
        CapabilityItem(
            key="supabase",
            label="Supabase Auth & Project Link",
            configured=settings.is_supabase_configured,
            status="ready" if settings.is_supabase_configured else "not_configured",
            description=(
                f"Supabase project URL and publishable key configured ({settings.supabase_project_host})."
                if settings.is_supabase_configured
                else "No SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY configured in backend/.env."
            ),
        ),
        CapabilityItem(
            key="database",
            label="Incident Persistence",
            configured=settings.is_database_configured,
            status="ready" if settings.is_database_configured else "not_configured",
            description=(
                "Database URL is present; persistence adapter pending schema setup."
                if settings.is_database_configured
                else "No DATABASE_URL configured. Incident storage is disabled."
            ),
        ),
        CapabilityItem(
            key="evidence_intelligence",
            label="Evidence Rules Engine",
            configured=settings.is_database_configured,
            status="ready" if settings.is_database_configured else "not_configured",
            description=(
                "Deterministic witness comparison (carecall-evidence-rules-v1) auto-runs on each saved witness report — no external LLM configured."
                if settings.is_database_configured
                else "Requires DATABASE_URL to compare persisted witness reports."
            ),
        ),
        CapabilityItem(
            key="ai_triage",
            label="External LLM Triage",
            configured=settings.is_ai_configured,
            status="ready" if settings.is_ai_configured else "not_configured",
            description=(
                "AI provider key is present; triage adapter pending provider wiring."
                if settings.is_ai_configured
                else "No AI_PROVIDER_API_KEY configured. External LLM triage is disabled."
            ),
        ),
        CapabilityItem(
            key="dispatch_gateway",
            label="Emergency Dispatch Gateway",
            configured=settings.is_dispatch_configured,
            status="ready" if settings.is_dispatch_configured else "not_configured",
            description=(
                "Dispatch gateway credentials are present; integration pending certification."
                if settings.is_dispatch_configured
                else "No dispatch gateway configured. Real emergency dispatch is disabled."
            ),
        ),
    ]
    return CapabilitiesResponse(
        environment=settings.environment,
        capabilities=capabilities,
    )


@router.get(
    "/supabase",
    response_model=SupabaseHealthResponse,
    summary="Safely verify Supabase URL and publishable key (no tables required)",
)
async def get_supabase_health(
    settings: Settings = Depends(get_settings),
) -> SupabaseHealthResponse:
    """Perform a read-only Auth settings check without exposing keys or touching tables."""
    return await check_supabase_connection(settings)


@router.get(
    "/database",
    response_model=DatabaseHealthResponse,
    summary="Verify PostgreSQL connectivity, CareCall tables, and RLS flags",
)
async def get_database_health(
    settings: Settings = Depends(get_settings),
) -> DatabaseHealthResponse:
    """Run SELECT 1 and inspect pg_tables rowsecurity for all expected CareCall tables."""
    return await check_database_health(settings)


@router.get(
    "/storage",
    summary="Verify Supabase Storage bucket readiness for incident photos",
)
async def get_storage_health(
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    result = await check_storage_bucket(settings)
    return {
        "configured": result.configured,
        "secret_key_set": result.secret_key_set,
        "bucket": result.bucket,
        "bucket_exists": result.bucket_exists,
        "status": result.status,
        "message": result.message,
    }
