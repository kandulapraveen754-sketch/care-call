"""Dispatch Gateway provider interface, async httpx adapter, and HMAC webhook security.

Safety invariants:
- Default mode is "disabled" — zero outbound dispatches happen without explicit authorization.
- Credentials alone NEVER mark the gateway "ready"; a real provider ACK is required first.
- Sandbox mode is strictly isolated and ALWAYS tagged sandbox_only=True.
- accepted / en_route / arrived / completed statuses are NEVER set locally; they require
  a verified provider ACK or HMAC-SHA256 verified webhook with monotonic state validation.
- Secrets (API key, webhook secret, caller phone numbers) are NEVER logged or returned.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Protocol

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.config import Settings
from app.schemas.dispatch import DispatchMode, DispatchServiceType, DispatchStatus

logger = logging.getLogger(__name__)

SANDBOX_DISCLAIMER = (
    "SANDBOX TEST ONLY — NO REAL EMERGENCY UNIT HAS BEEN DISPATCHED. "
    "In a real emergency, call your local emergency number (112) directly."
)
UNCONFIRMED_DISCLAIMER = (
    "No emergency unit confirmation received. "
    "If anyone is in immediate danger, call your local emergency number (112) directly."
)
PROVIDER_REJECTED_DISCLAIMER = (
    "Provider verified that this dispatch request was rejected — no unit is assigned. "
    "Call your local emergency number (112) directly."
)
PROVIDER_CANCELLED_DISCLAIMER = (
    "Provider verified that this dispatch request was cancelled. "
    "If emergency help is still needed, call your local emergency number (112) directly."
)
PRODUCTION_CONFIRMED_DISCLAIMER = (
    "Status reflects verified provider acknowledgement received by CareCall. "
    "Follow coordinator instructions and local emergency guidance."
)

# Strictly monotonic provider-confirmed state transitions (prevents stale out-of-order regressions).
PROVIDER_ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "pending": {"submitted", "acknowledged", "accepted", "rejected", "failed", "cancelled"},
    "submitted": {"acknowledged", "accepted", "en_route", "arrived", "completed", "rejected", "failed", "cancelled"},
    "acknowledged": {"accepted", "en_route", "arrived", "completed", "rejected", "cancelled"},
    "accepted": {"en_route", "arrived", "completed", "cancelled"},
    "en_route": {"arrived", "completed", "cancelled"},
    "arrived": {"completed", "cancelled"},
    "completed": set(),
    "rejected": set(),
    "failed": set(),
    "cancelled": set(),
}

# Statuses that represent genuine external unit progress — never fabricated locally.
VERIFIED_UNIT_STATUSES = {"acknowledged", "accepted", "en_route", "arrived", "completed"}

ACTIVE_DISPATCH_STATUSES = (
    "pending",
    "submitted",
    "acknowledged",
    "accepted",
    "en_route",
    "arrived",
)


class DispatchNotConfiguredError(RuntimeError):
    """Raised when dispatch gateway is disabled, incomplete, or unsafe."""


class DispatchUpstreamError(RuntimeError):
    """Raised on provider HTTP errors or network failures."""

    def __init__(self, message: str, *, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class DispatchTimeoutError(RuntimeError):
    """Raised when the dispatch provider call exceeds the configured timeout."""


class DispatchValidationError(RuntimeError):
    """Raised when the dispatch provider returns malformed or invalid JSON."""


class DispatchConflictError(RuntimeError):
    """Raised on duplicate active dispatch or illegal state regression."""


class DispatchAuthError(RuntimeError):
    """Raised when webhook signature verification fails."""


class _ProviderAckPayload(BaseModel):
    """Strict schema required from an external dispatch provider ACK."""

    model_config = ConfigDict(extra="ignore")

    external_reference_id: str = Field(..., min_length=1, max_length=128)
    status: DispatchStatus
    detail: str | None = Field(default=None, max_length=400)


@dataclass(frozen=True)
class ProviderDispatchPayload:
    dispatch_request_id: str
    incident_id: str
    service_type: DispatchServiceType
    mode: str
    idempotency_key: str
    summary: str | None
    latitude: float | None
    longitude: float | None


@dataclass(frozen=True)
class ProviderDispatchAck:
    external_reference_id: str
    status: DispatchStatus
    detail: str | None
    received_at: datetime


class DispatchProviderAdapter(Protocol):
    async def submit_dispatch(
        self,
        payload: ProviderDispatchPayload,
        settings: Settings,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> ProviderDispatchAck: ...


@dataclass
class _DispatchVerificationState:
    verified_ok: bool = False
    verified_mode: str | None = None
    verified_provider: str | None = None
    last_verified_at: datetime | None = None
    last_error_code: str | None = None


_verification_state = _DispatchVerificationState()


def reset_dispatch_verification_state() -> None:
    """Reset runtime verification state (for automated tests)."""
    _verification_state.verified_ok = False
    _verification_state.verified_mode = None
    _verification_state.verified_provider = None
    _verification_state.last_verified_at = None
    _verification_state.last_error_code = None


def _record_success(mode: str, provider: str) -> None:
    _verification_state.verified_ok = True
    _verification_state.verified_mode = mode
    _verification_state.verified_provider = provider
    _verification_state.last_verified_at = datetime.now(timezone.utc)
    _verification_state.last_error_code = None


def _record_failure(error_code: str) -> None:
    _verification_state.verified_ok = False
    _verification_state.last_error_code = error_code


def build_disclaimer(
    mode: str,
    provider_confirmed: bool,
    status: str | None = None,
) -> str:
    if mode == "sandbox":
        return SANDBOX_DISCLAIMER
    if provider_confirmed and status == "rejected":
        return PROVIDER_REJECTED_DISCLAIMER
    if provider_confirmed and status == "cancelled":
        return PROVIDER_CANCELLED_DISCLAIMER
    if not provider_confirmed:
        return UNCONFIRMED_DISCLAIMER
    return PRODUCTION_CONFIRMED_DISCLAIMER


def ensure_dispatch_configured(settings: Settings) -> None:
    """Fail honestly whenever dispatch is disabled, incomplete, or unsafe."""
    if settings.dispatch_gateway_mode == "disabled":
        raise DispatchNotConfiguredError(
            "Dispatch gateway is disabled (DISPATCH_GATEWAY_MODE=disabled). "
            "No official emergency unit will be dispatched. Call 112 directly in an emergency."
        )
    if not settings.require_auth:
        raise DispatchNotConfiguredError(
            f"Dispatch mode '{settings.dispatch_gateway_mode}' requires REQUIRE_AUTH=true "
            "with verified coordinator authentication."
        )
    if not settings.dispatch_gateway_provider.strip():
        raise DispatchNotConfiguredError("DISPATCH_GATEWAY_PROVIDER is not configured.")
    if not settings.is_dispatch_url_safe:
        raise DispatchNotConfiguredError(
            "DISPATCH_GATEWAY_URL must use HTTPS (localhost HTTP is allowed only for local sandbox tests)."
        )
    if not settings.dispatch_gateway_api_key.strip():
        raise DispatchNotConfiguredError("DISPATCH_GATEWAY_API_KEY is not configured.")
    if not settings.dispatch_webhook_secret.strip():
        raise DispatchNotConfiguredError("DISPATCH_WEBHOOK_SECRET is not configured.")


def get_dispatch_readiness(settings: Settings) -> tuple[bool, str, str, DispatchMode]:
    """Return honest (configured, status, description, mode) — never 'ready' from env vars alone."""
    mode = DispatchMode(settings.dispatch_gateway_mode)
    if not settings.is_dispatch_configured:
        if mode in {DispatchMode.SANDBOX, DispatchMode.PRODUCTION} and not settings.require_auth:
            reason = (
                f"Dispatch mode '{mode.value}' is blocked because REQUIRE_AUTH=false. "
                "Enable REQUIRE_AUTH=true with verified coordinator accounts."
            )
        elif mode == DispatchMode.DISABLED:
            reason = "No dispatch gateway configured. Real emergency dispatch is disabled."
        else:
            reason = (
                f"Dispatch gateway mode is '{mode.value}', but required URL (HTTPS), provider name, "
                "API key, or webhook secret is missing or invalid."
            )
        return (False, "not_configured", reason, mode)

    provider = settings.dispatch_gateway_provider.strip()
    if (
        _verification_state.verified_ok
        and _verification_state.verified_mode == mode.value
        and _verification_state.verified_provider == provider
    ):
        if mode == DispatchMode.SANDBOX:
            return (
                True,
                "ready",
                f"SANDBOX dispatch gateway verified ({provider}). TEST ONLY — real emergency dispatch is disabled.",
                mode,
            )
        return (
            True,
            "ready",
            f"Authorized production dispatch gateway verified ({provider}). Coordinator confirmation required.",
            mode,
        )

    if _verification_state.last_error_code:
        return (
            True,
            "degraded",
            f"Dispatch gateway ({mode.value}: {provider}) last call failed ({_verification_state.last_error_code}).",
            mode,
        )

    return (
        True,
        "pending_verification",
        f"Dispatch gateway ({mode.value}: {provider}) credentials are present, awaiting a verified provider ACK before marking ready.",
        mode,
    )


def can_transition_status(current: str, target: str) -> bool:
    allowed = PROVIDER_ALLOWED_TRANSITIONS.get(current, set())
    return target in allowed


def compute_webhook_signature(secret: str, timestamp: str, raw_body: bytes) -> str:
    """Compute hex HMAC-SHA256 signature over '<timestamp>.<raw_body>'."""
    msg = f"{timestamp}.".encode("utf-8") + raw_body
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_webhook_signature(
    *,
    secret: str,
    timestamp_header: str | None,
    signature_header: str | None,
    raw_body: bytes,
    max_skew_seconds: int = 300,
    now_epoch: int | None = None,
) -> None:
    """Verify HMAC-SHA256 webhook signature and timestamp replay window."""
    if not secret.strip():
        raise DispatchAuthError("Webhook secret is not configured.")
    if not timestamp_header or not signature_header:
        raise DispatchAuthError("Missing webhook signature or timestamp headers.")

    ts_clean = timestamp_header.strip()
    if not ts_clean.isdigit():
        raise DispatchAuthError("Invalid webhook timestamp format.")

    ts_int = int(ts_clean)
    current = int(time.time()) if now_epoch is None else int(now_epoch)
    if abs(current - ts_int) > max_skew_seconds:
        raise DispatchAuthError("Webhook timestamp is outside the allowed replay window.")

    sig = signature_header.strip()
    if sig.lower().startswith("sha256="):
        sig = sig[7:].strip()

    expected = compute_webhook_signature(secret.strip(), ts_clean, raw_body)
    if not hmac.compare_digest(sig.lower(), expected.lower()):
        raise DispatchAuthError("Invalid webhook signature.")


class HttpDispatchGatewayAdapter:
    """Generic async HTTPS REST adapter for authorized CAD/dispatch providers."""

    async def submit_dispatch(
        self,
        payload: ProviderDispatchPayload,
        settings: Settings,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> ProviderDispatchAck:
        ensure_dispatch_configured(settings)

        endpoint = f"{settings.dispatch_gateway_url}/dispatches"
        provider = settings.dispatch_gateway_provider.strip()
        timeout = httpx.Timeout(
            connect=5.0,
            read=settings.dispatch_timeout_seconds,
            write=5.0,
            pool=5.0,
        )
        headers = {
            "Authorization": f"Bearer {settings.dispatch_gateway_api_key.strip()}",
            "Idempotency-Key": payload.idempotency_key,
            "X-CareCall-Mode": payload.mode,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        body = {
            "dispatch_request_id": payload.dispatch_request_id,
            "incident_id": payload.incident_id,
            "service_type": payload.service_type.value,
            "mode": payload.mode,
            "summary": payload.summary,
            "location": (
                {"latitude": payload.latitude, "longitude": payload.longitude}
                if payload.latitude is not None and payload.longitude is not None
                else None
            ),
        }

        owns_client = client is None
        active_client = client if client is not None else httpx.AsyncClient(timeout=timeout)
        try:
            response = await active_client.post(
                endpoint,
                json=body,
                headers=headers,
                timeout=timeout,
            )
        except httpx.TimeoutException as exc:
            _record_failure("timeout")
            logger.warning(
                "Dispatch provider timeout (provider=%s, mode=%s, service=%s)",
                provider,
                payload.mode,
                payload.service_type.value,
            )
            raise DispatchTimeoutError(
                "Dispatch provider timed out. No unit confirmation received — call 112 directly."
            ) from exc
        except httpx.HTTPError as exc:
            _record_failure("network_error")
            logger.warning(
                "Dispatch provider transport error (provider=%s, mode=%s, error=%s)",
                provider,
                payload.mode,
                type(exc).__name__,
            )
            raise DispatchUpstreamError(
                "Unable to reach dispatch provider. Call 112 directly if urgent.",
                status_code=503,
            ) from exc
        finally:
            if owns_client:
                await active_client.aclose()

        if response.status_code in {401, 403}:
            _record_failure("auth_error")
            logger.warning(
                "Dispatch provider rejected credentials (provider=%s, status=%s)",
                provider,
                response.status_code,
            )
            raise DispatchUpstreamError(
                "Dispatch provider authentication failed.",
                status_code=502,
            )

        if response.status_code == 409:
            _record_failure("conflict")
            raise DispatchConflictError(
                "Dispatch provider reported a duplicate active dispatch request."
            )

        if response.status_code == 429 or response.status_code >= 500:
            _record_failure(f"http_{response.status_code}")
            raise DispatchUpstreamError(
                "Dispatch provider is temporarily unavailable. Call 112 directly if urgent.",
                status_code=503,
            )

        if response.status_code < 200 or response.status_code >= 300:
            _record_failure(f"http_{response.status_code}")
            raise DispatchUpstreamError(
                f"Dispatch provider returned HTTP {response.status_code}.",
                status_code=502,
            )

        try:
            raw_json = response.json()
        except ValueError as exc:
            _record_failure("invalid_json")
            raise DispatchValidationError(
                "Dispatch provider returned non-JSON response."
            ) from exc

        if not isinstance(raw_json, dict):
            _record_failure("invalid_envelope")
            raise DispatchValidationError(
                "Dispatch provider response must be a JSON object."
            )

        try:
            parsed = _ProviderAckPayload.model_validate(raw_json)
        except ValidationError as exc:
            _record_failure("invalid_schema")
            raise DispatchValidationError(
                "Dispatch provider response failed schema validation."
            ) from exc

        # Do not accept 'pending' or 'failed' as a verified positive ACK.
        if parsed.status in {DispatchStatus.FAILED, DispatchStatus.PENDING}:
            _record_failure(f"unconfirmed_{parsed.status.value}")
            raise DispatchValidationError(
                "Dispatch provider did not confirm receipt of the dispatch request."
            )

        _record_success(payload.mode, provider)
        logger.info(
            "Dispatch provider ACK received (provider=%s, mode=%s, service=%s, status=%s)",
            provider,
            payload.mode,
            payload.service_type.value,
            parsed.status.value,
        )
        return ProviderDispatchAck(
            external_reference_id=parsed.external_reference_id.strip(),
            status=parsed.status,
            detail=parsed.detail.strip() if parsed.detail else None,
            received_at=datetime.now(timezone.utc),
        )


default_dispatch_adapter = HttpDispatchGatewayAdapter()


def get_dispatch_adapter() -> DispatchProviderAdapter:
    return default_dispatch_adapter
