import logging
import socket

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import InterfaceError, OperationalError

from app.api.router import api_router
from app.core.config import get_settings

logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    """Construct and configure the CareCall FastAPI application."""
    settings = get_settings()

    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "Shared REST API foundation for CareCall — powering both the mobile citizen app "
            "and desktop emergency coordination dashboard."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @application.exception_handler(InterfaceError)
    @application.exception_handler(OperationalError)
    @application.exception_handler(TimeoutError)
    @application.exception_handler(socket.gaierror)
    @application.exception_handler(ConnectionError)
    async def handle_transient_db_error(
        request: Request,
        exc: Exception,
    ) -> JSONResponse:
        """Surface dropped/timed-out DB sockets honestly as retryable HTTP 503 (never raw 500)."""
        logger.warning(
            "Transient database connectivity error on %s %s: %s",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "detail": "Temporary database connection interruption. Please retry.",
            },
        )

    application.include_router(api_router, prefix=settings.api_v1_prefix)

    @application.get("/", tags=["Root"])
    def root() -> dict[str, str]:
        return {
            "service": settings.app_name,
            "version": settings.app_version,
            "docs": "/docs",
            "health": f"{settings.api_v1_prefix}/health",
        }

    return application


app = create_app()
