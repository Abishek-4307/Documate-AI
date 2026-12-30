"""Phase 18 production configuration, Supabase SSL, cookie policy, and CORS tests."""

from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import pool

from app.core.config import Settings, settings
from app.core.database import create_db_engine
from main import create_application


def test_production_settings_validation_and_warnings() -> None:
    fernet_key = Fernet.generate_key().decode("ascii")

    # Incomplete production settings report clear non-secret issues
    incomplete = Settings(
        ENVIRONMENT="production",
        DEBUG=True,
        SECRET_KEY="short",
        AI_ENCRYPTION_KEY="",
        DATABASE_URL="",
        ALLOWED_ORIGINS="*,http://insecure.example.com",
        AUTH_COOKIE_SECURE=False,
    )
    issues = incomplete.production_config_issues()
    assert len(issues) == 6
    assert any("SECRET_KEY" in i for i in issues)
    assert any("AI_ENCRYPTION_KEY" in i for i in issues)
    assert any("DATABASE_URL" in i for i in issues)
    assert any("DEBUG=True" in i for i in issues)
    assert any("AUTH_COOKIE_SECURE=False" in i for i in issues)
    assert any("non-HTTPS" in i for i in issues)
    assert "*" not in incomplete.cors_origins

    # Clean production configuration produces zero readiness issues
    ready = Settings(
        ENVIRONMENT="production",
        DEBUG=False,
        SECRET_KEY="a" * 48,
        AI_ENCRYPTION_KEY=fernet_key,
        DATABASE_URL="postgres://user:pw@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
        ALLOWED_ORIGINS="https://app.example.com/",
        AUTH_COOKIE_SAMESITE="lax",
        AUTH_COOKIE_DOMAIN=" .example.com ",
    )
    assert ready.production_config_issues() == []
    assert ready.cors_origins == ["https://app.example.com"]
    assert ready.cookie_secure is True
    assert ready.normalized_cookie_domain == ".example.com"


def test_cookie_samesite_none_requires_secure_flag() -> None:
    with pytest.raises(ValidationError):
        Settings(
            ENVIRONMENT="development",
            AUTH_COOKIE_SAMESITE="none",
            AUTH_COOKIE_SECURE=False,
        )

    valid_cross_site = Settings(
        ENVIRONMENT="production",
        AUTH_COOKIE_SAMESITE="none",
        AUTH_COOKIE_SECURE=True,
    )
    assert valid_cross_site.AUTH_COOKIE_SAMESITE == "none"
    assert valid_cross_site.cookie_secure is True


def test_supabase_effective_database_url_and_null_pool() -> None:
    # Auto-adds sslmode=require for remote production Supabase hosts
    supabase_prod = Settings(
        ENVIRONMENT="production",
        DATABASE_URL="postgres://postgres.ref:pw@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    )
    effective = supabase_prod.effective_database_url
    assert effective.startswith("postgresql://")
    assert "sslmode=require" in effective

    # Preserves explicit sslmode in URL unless DB_SSLMODE overrides
    explicit_url = Settings(
        ENVIRONMENT="production",
        DATABASE_URL="postgresql://postgres:pw@db.ref.supabase.co:5432/postgres?sslmode=verify-full",
    )
    assert "sslmode=verify-full" in explicit_url.effective_database_url

    # Leaves localhost untouched when DB_SSLMODE is empty
    local_dev = Settings(
        ENVIRONMENT="development",
        DATABASE_URL="postgresql://postgres:pw@localhost:5433/documate_ai",
    )
    assert "sslmode=" not in local_dev.effective_database_url

    # Supports NullPool mode for PgBouncer Transaction Pooler (port 6543)
    with patch.object(settings, "DB_USE_NULL_POOL", True), patch.object(
        settings, "DB_SSLMODE", "require"
    ):
        pg_engine = create_db_engine(
            "postgresql://postgres:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres"
        )
        assert pg_engine is not None
        assert isinstance(pg_engine.pool, pool.NullPool)
        pg_engine.dispose()


def test_production_app_hides_docs_and_enforces_cors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "ALLOWED_ORIGINS", "https://app.example.com")
    monkeypatch.setattr(settings, "PRODUCTION_STRICT_STARTUP", False)

    prod_app = create_application()
    with TestClient(prod_app) as client:
        assert client.get("/docs").status_code == 404
        assert client.get("/redoc").status_code == 404
        assert client.get("/openapi.json").status_code == 404

        ok_preflight = client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://app.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert ok_preflight.status_code == 200
        assert (
            ok_preflight.headers.get("access-control-allow-origin")
            == "https://app.example.com"
        )
        assert ok_preflight.headers.get("access-control-allow-credentials") == "true"

        bad_preflight = client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://evil.example.net",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert "access-control-allow-origin" not in bad_preflight.headers


def test_auth_cookie_domain_set_and_clear(monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi import Response
    from app.api.v1.auth import _clear_auth_cookie, _set_auth_cookie

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "AUTH_COOKIE_SECURE", True)
    monkeypatch.setattr(settings, "AUTH_COOKIE_SAMESITE", "lax")
    monkeypatch.setattr(settings, "AUTH_COOKIE_DOMAIN", ".example.com")

    res_set = Response()
    _set_auth_cookie(res_set, "tok123", 1800)
    set_header = res_set.headers.get("set-cookie", "")
    assert "Domain=.example.com" in set_header
    assert "HttpOnly" in set_header
    assert "Secure" in set_header
    assert "SameSite=lax" in set_header

    res_clear = Response()
    _clear_auth_cookie(res_clear)
    clear_header = res_clear.headers.get("set-cookie", "")
    assert "Domain=.example.com" in clear_header
    assert "Max-Age=0" in clear_header
