"""Health-check endpoint for verifying backend and database availability."""

from fastapi import APIRouter, status
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.core.database import check_database_connection
from app.schemas.health import HealthResponse

router = APIRouter(tags=["Health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Check service and database health",
    responses={
        status.HTTP_200_OK: {"description": "Service and database are healthy."},
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "description": "Database is unavailable or not configured.",
            "model": HealthResponse,
        },
    },
)
def health_check() -> HealthResponse | JSONResponse:
    """Return live backend status, database connectivity, and environment."""
    is_connected, db_status = check_database_connection()

    payload = HealthResponse(
        status="healthy" if is_connected else "unhealthy",
        application=settings.APP_NAME,
        database=db_status,
        environment=settings.ENVIRONMENT,
    )

    if not is_connected:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=payload.model_dump(),
        )

    return payload
