"""Async SQLAlchemy engine, session management, and live schema/RLS health probe."""

from collections.abc import AsyncIterator
from functools import lru_cache

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import Settings, get_settings
from app.schemas.health import DatabaseHealthResponse, TableStatusItem

EXPECTED_TABLES = [
    "profiles",
    "incidents",
    "incident_photos",
    "witness_reports",
    "incident_timeline_events",
    "helpers",
    "relay_tasks",
    "conflict_assessments",
]


def normalize_async_database_url(raw_url: str) -> str:
    """Convert postgres:// or postgresql:// URI into SQLAlchemy asyncpg format."""
    cleaned = raw_url.strip()
    if cleaned.startswith("postgres://"):
        return "postgresql+asyncpg://" + cleaned[len("postgres://") :]
    if cleaned.startswith("postgresql://") and "+asyncpg" not in cleaned:
        return "postgresql+asyncpg://" + cleaned[len("postgresql://") :]
    return cleaned


@lru_cache
def _create_engine(database_url: str) -> AsyncEngine:
    return create_async_engine(
        normalize_async_database_url(database_url),
        # Validate pooled sockets against Supabase Supavisor idle disconnects so
        # requests never crash with InterfaceError: connection is closed (HTTP 500).
        pool_pre_ping=True,
        pool_recycle=60,
        pool_size=8,
        max_overflow=8,
        pool_timeout=20,
        connect_args={
            "statement_cache_size": 0,  # Required for Supabase PgBouncer transaction pooler
            "timeout": 15,
            "command_timeout": 20,
        },
    )


def get_session_factory(settings: Settings | None = None) -> async_sessionmaker[AsyncSession] | None:
    """Return an async session factory when DATABASE_URL is configured, else None."""
    active_settings = settings or get_settings()
    if not active_settings.is_database_configured:
        return None
    engine = _create_engine(active_settings.database_url)
    return async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db_session() -> AsyncIterator[AsyncSession | None]:
    """FastAPI dependency yielding an AsyncSession when DATABASE_URL is set, else None."""
    factory = get_session_factory()
    if factory is None:
        yield None
        return
    async with factory() as session:
        yield session


async def check_database_health(settings: Settings) -> DatabaseHealthResponse:
    """Verify live Postgres connectivity, expected CareCall tables, and RLS flags."""
    if not settings.is_database_configured:
        return DatabaseHealthResponse(
            configured=False,
            connected=False,
            status="not_configured",
            tables=[],
            missing_tables=EXPECTED_TABLES,
            rls_disabled_tables=[],
            message=(
                "DATABASE_URL is not set in backend/.env. Add your Supabase Postgres "
                "pooler URI and apply backend/supabase/migrations/001_carecall_initial_schema.sql."
            ),
        )

    factory = get_session_factory(settings)
    if factory is None:
        return DatabaseHealthResponse(
            configured=False,
            connected=False,
            status="not_configured",
            tables=[],
            missing_tables=EXPECTED_TABLES,
            rls_disabled_tables=[],
            message="Database session factory is unavailable.",
        )

    try:
        async with factory() as session:
            await session.execute(text("SELECT 1"))
            rows = await session.execute(
                text(
                    """
                    SELECT tablename, rowsecurity
                    FROM pg_tables
                    WHERE schemaname = 'public'
                      AND tablename = ANY(:names)
                    """
                ),
                {"names": EXPECTED_TABLES},
            )
            found = {row.tablename: bool(row.rowsecurity) for row in rows.fetchall()}
    except Exception as exc:
        return DatabaseHealthResponse(
            configured=True,
            connected=False,
            status="error",
            tables=[],
            missing_tables=EXPECTED_TABLES,
            rls_disabled_tables=[],
            message=f"Database connection failed: {exc.__class__.__name__}. Verify DATABASE_URL and network access.",
        )

    table_items: list[TableStatusItem] = []
    missing: list[str] = []
    rls_disabled: list[str] = []

    for name in EXPECTED_TABLES:
        exists = name in found
        rls_enabled = found.get(name, False)
        if not exists:
            missing.append(name)
        elif not rls_enabled:
            rls_disabled.append(name)
        table_items.append(
            TableStatusItem(name=name, exists=exists, rls_enabled=rls_enabled)
        )

    if missing or rls_disabled:
        status_label = "schema_incomplete"
        message = (
            f"Connected to PostgreSQL, but schema/RLS needs attention: "
            f"{len(missing)} missing table(s), {len(rls_disabled)} table(s) without RLS."
        )
    else:
        status_label = "connected"
        message = f"Connected to PostgreSQL; all {len(EXPECTED_TABLES)} CareCall tables exist with RLS enabled."

    return DatabaseHealthResponse(
        configured=True,
        connected=True,
        status=status_label,
        tables=table_items,
        missing_tables=missing,
        rls_disabled_tables=rls_disabled,
        message=message,
    )
