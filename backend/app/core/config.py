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

    # External service slots (server-side only; never expose keys in frontend/.env or API responses)
    # DATABASE_URL should point to the Supabase Postgres pooler URI (server-side only).
    database_url: str = ""
    # Gemini API via its OpenAI-compatible REST endpoint
    ai_provider_api_key: str = ""
    ai_provider_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai"
    ai_provider_model: str = "gemini-2.5-flash"
    ai_timeout_seconds: float = 15.0
    ai_max_output_tokens: int = 600
    # Emergency Dispatch Gateway (server-side ONLY; disabled by default until authorized)
    dispatch_gateway_mode: str = "disabled"  # disabled | sandbox | production
    dispatch_gateway_provider: str = ""
    dispatch_gateway_url: str = ""
    dispatch_gateway_api_key: str = ""
    dispatch_webhook_secret: str = ""
    dispatch_timeout_seconds: float = 12.0
    dispatch_webhook_max_skew_seconds: int = 300
    dispatch_stale_pending_seconds: int = 120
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

    @field_validator("ai_provider_base_url")
    @classmethod
    def normalize_ai_base_url(cls, value: str) -> str:
        return value.strip().rstrip("/")

    @field_validator("ai_timeout_seconds")
    @classmethod
    def clamp_ai_timeout(cls, value: float) -> float:
        return max(5.0, min(30.0, float(value)))

    @field_validator("ai_max_output_tokens")
    @classmethod
    def clamp_ai_max_tokens(cls, value: int) -> int:
        return max(200, min(1200, int(value)))

    @field_validator("dispatch_gateway_mode")
    @classmethod
    def normalize_dispatch_mode(cls, value: str) -> str:
        cleaned = value.strip().lower()
        return cleaned if cleaned in {"disabled", "sandbox", "production"} else "disabled"

    @field_validator("dispatch_gateway_url")
    @classmethod
    def normalize_dispatch_url(cls, value: str) -> str:
        return value.strip().rstrip("/")

    @field_validator("dispatch_timeout_seconds")
    @classmethod
    def clamp_dispatch_timeout(cls, value: float) -> float:
        return max(5.0, min(30.0, float(value)))

    @field_validator("dispatch_webhook_max_skew_seconds")
    @classmethod
    def clamp_webhook_skew(cls, value: int) -> int:
        return max(30, min(900, int(value)))

    @field_validator("dispatch_stale_pending_seconds")
    @classmethod
    def clamp_stale_pending_seconds(cls, value: int) -> int:
        return max(30, min(3600, int(value)))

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
    def is_ai_base_url_safe(self) -> bool:
        url = self.ai_provider_base_url
        if not url:
            return False
        parsed = urlparse(url)
        if parsed.scheme == "https" and parsed.hostname:
            return True
        if (
            self.environment.lower() != "production"
            and parsed.scheme == "http"
            and parsed.hostname in {"127.0.0.1", "localhost"}
        ):
            return True
        return False

    @property
    def is_ai_configured(self) -> bool:
        return bool(
            self.ai_provider_api_key.strip()
            and self.is_ai_base_url_safe
            and self.ai_provider_model.strip()
        )

    @property
    def is_dispatch_url_safe(self) -> bool:
        url = self.dispatch_gateway_url
        if not url:
            return False
        parsed = urlparse(url)
        if parsed.scheme == "https" and parsed.hostname:
            return True
        if (
            self.environment.lower() != "production"
            and self.dispatch_gateway_mode == "sandbox"
            and parsed.scheme == "http"
            and parsed.hostname in {"127.0.0.1", "localhost"}
        ):
            return True
        return False

    @property
    def is_dispatch_configured(self) -> bool:
        if self.dispatch_gateway_mode not in {"sandbox", "production"}:
            return False
        if not (
            self.dispatch_gateway_provider.strip()
            and self.is_dispatch_url_safe
            and self.dispatch_gateway_api_key.strip()
            and self.dispatch_webhook_secret.strip()
        ):
            return False
        # Both sandbox and production dispatch require strict authentication.
        if not self.require_auth:
            return False
        return True


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
