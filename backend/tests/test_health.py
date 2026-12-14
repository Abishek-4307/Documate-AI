"""Unit and API tests for Phase 1 endpoints, CORS, and database error handling."""

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.database import check_database_connection, create_db_engine
from main import app

client = TestClient(app)


def test_root_endpoint() -> None:
    """GET / should return the running confirmation message."""
    response = client.get("/")
    assert response.status_code == 200
    assert response.json() == {"message": "DocuMate AI Backend is Running"}


def test_health_endpoint_when_db_connected() -> None:
    """GET /api/v1/health should return 200 healthy when database check passes."""
    with patch(
        "app.api.v1.health.check_database_connection",
        return_value=(True, "connected"),
    ):
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "application": "DocuMate AI",
        "database": "connected",
        "environment": "development",
    }


def test_health_endpoint_when_db_unavailable() -> None:
    """GET /api/v1/health should return 503 unhealthy when database is unreachable."""
    with patch(
        "app.api.v1.health.check_database_connection",
        return_value=(False, "disconnected"),
    ):
        response = client.get("/api/v1/health")

    assert response.status_code == 503
    assert response.json() == {
        "status": "unhealthy",
        "application": "DocuMate AI",
        "database": "disconnected",
        "environment": "development",
    }


def test_invalid_database_configuration_handled_gracefully() -> None:
    """Invalid database URLs should not crash engine creation or health check."""
    invalid_engine = create_db_engine("not-a-valid-database-url")
    assert invalid_engine is None

    unreachable_engine = create_db_engine(
        "postgresql://invalid:invalid@127.0.0.1:59999/nonexistent"
    )
    assert unreachable_engine is not None
    ok, status_text = check_database_connection(unreachable_engine)
    assert ok is False
    assert status_text == "disconnected"
    unreachable_engine.dispose()


def test_cors_headers_for_allowed_origin() -> None:
    """CORS preflight and requests from localhost:5173 should include expected headers."""
    response = client.options(
        "/api/v1/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_openapi_swagger_docs_available_in_development() -> None:
    """Swagger UI and OpenAPI schema should be reachable in development."""
    docs_response = client.get("/docs")
    assert docs_response.status_code == 200

    schema_response = client.get("/openapi.json")
    assert schema_response.status_code == 200
    assert schema_response.json()["info"]["title"] == "DocuMate AI"
