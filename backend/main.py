"""FastAPI application entry point for DocuMate AI."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_v1_router
from app.core.config import settings
from app.core.database import engine
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.schemas.health import RootResponse
from app.services.storage_service import (
    begin_request_temp_scope,
    cleanup_request_temp_files,
)

configure_logging(settings.LOG_LEVEL)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Manage application startup and shutdown lifecycle hooks."""
    logger.info(
        "Starting %s v%s in %s mode",
        settings.APP_NAME,
        settings.APP_VERSION,
        settings.ENVIRONMENT,
    )
    if settings.is_production:
        issues = settings.production_config_issues()
        for issue in issues:
            logger.warning("Production readiness check: %s", issue)
        if issues and settings.PRODUCTION_STRICT_STARTUP:
            raise RuntimeError(
                "Refusing to start in strict production mode with configuration issues: "
                + "; ".join(issues)
            )
        if settings.DOCUMENT_STORAGE_BACKEND == "local":
            logger.warning(
                "DOCUMENT_STORAGE_BACKEND=local uses ephemeral container storage on Render Free; "
                "set DOCUMENT_STORAGE_BACKEND=supabase for persistent cloud PDF storage."
            )

    yield

    if engine is not None:
        engine.dispose()
        logger.info("Database engine disposed cleanly.")


def create_application() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    app = FastAPI(
        title=settings.APP_NAME,
        description="Backend API for DocuMate AI — AI-Powered PDF Management Platform.",
        version=settings.APP_VERSION,
        docs_url="/docs" if not settings.is_production else None,
        redoc_url="/redoc" if not settings.is_production else None,
        openapi_url="/openapi.json" if not settings.is_production else None,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
    )

    @app.middleware("http")
    async def add_security_headers(request, call_next):
        temp_token = begin_request_temp_scope()
        try:
            response = await call_next(request)
        finally:
            cleanup_request_temp_files(temp_token)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault(
            "Referrer-Policy", "strict-origin-when-cross-origin"
        )
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        path = request.url.path
        if path.startswith("/api/v1/auth") or path.startswith("/api/v1/ai-chat/config"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    register_exception_handlers(app)

    @app.get("/", response_model=RootResponse, tags=["Root"], summary="Root status")
    def read_root() -> RootResponse:
        """Return a simple confirmation that the backend service is running."""
        return RootResponse(message="DocuMate AI Backend is Running")

    app.include_router(api_v1_router, prefix="/api/v1")

    return app


app = create_application()
