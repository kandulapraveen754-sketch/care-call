"""AI triage integration boundary.

No mock classifications or fabricated severity scores are produced here.
Connect a verified AI provider before enabling triage endpoints.
"""

from app.core.config import Settings


class ServiceNotConfiguredError(RuntimeError):
    """Raised when an external integration required for an operation is unset."""


def ensure_ai_triage_configured(settings: Settings) -> None:
    """Verify AI provider credentials exist before attempting triage."""
    if not settings.is_ai_configured:
        raise ServiceNotConfiguredError(
            "AI triage provider is not configured. Set AI_PROVIDER_API_KEY in backend/.env "
            "and wire a verified provider client before running triage."
        )
