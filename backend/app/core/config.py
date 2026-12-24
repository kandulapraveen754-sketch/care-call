from functools import lru_cache
from urllib.parse import urlparse

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = "CareCall API"
    app_version: str = "0.1.0"
    environment: str = "development"
    debug: bool = True

    host: str = "127.0.0.1"
    port: int = 8000
    api_v1_prefix: str = "/api/v1"

    # Stored as comma-separated string in .env for straightforward deployment config
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Supabase project configuration (public URL + publishable key only; no hardcoded secrets)
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    # Server-side only (never expose in frontend/.env or API responses)
    supabase_secret_key: str = ""
    supabase_storage_bucket: str = "incident-photos"

    # External service slots (not configured by default)
    # DATABASE_URL should point to the Supabase Postgres pooler URI (server-side only).
    database_url: str = ""
    ai_provider_api_key: str = ""
    dispatch_gateway_url: str = ""
    dispatch_gateway_api_key: str = ""
    # Optional public road routing endpoint (OSRM-compatible; no API key required by default).
    routing_base_url: str = "https://router.project-osrm.org"
    # Set REQUIRE_AUTH=true in production so all Rescue Relay mutations require a Supabase JWT.
    require_auth: bool = False

    @field_validator("api_v1_prefix")
    @classmethod
    def normalize_prefix(cls, value: str) -> str:
        cleaned = value.strip().rstrip("/")
        return cleaned if cleaned.startswith("/") else f"/{cleaned}"

    @field_validator("supabase_url")
    @classmethod
    def normalize_supabase_url(cls, value: str) -> str:
        return value.strip().rstrip("/")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def supabase_project_host(self) -> str | None:
        if not self.supabase_url:
            return None
        parsed = urlparse(self.supabase_url)
        return parsed.hostname or None

    @property
    def is_supabase_configured(self) -> bool:
        return bool(self.supabase_project_host and self.supabase_publishable_key.strip())

    @property
    def is_database_configured(self) -> bool:
        return bool(self.database_url.strip())

    @property
    def is_ai_configured(self) -> bool:
        return bool(self.ai_provider_api_key.strip())

    @property
    def is_dispatch_configured(self) -> bool:
        return bool(self.dispatch_gateway_url.strip() and self.dispatch_gateway_api_key.strip())


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
