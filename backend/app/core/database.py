"""SQLAlchemy database engine, session management, and health checks."""

import logging
from collections.abc import Generator

from fastapi import HTTPException, status
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    """Base declarative class for future SQLAlchemy ORM models."""


def create_db_engine(database_url: str) -> Engine | None:
    """Create a pooled SQLAlchemy engine for PostgreSQL or return None if invalid/empty."""
    if not database_url:
        logger.warning("DATABASE_URL is not configured; database features unavailable.")
        return None

    try:
        return create_engine(
            database_url,
            pool_pre_ping=True,
            pool_size=settings.DB_POOL_SIZE,
            max_overflow=settings.DB_MAX_OVERFLOW,
            pool_timeout=settings.DB_POOL_TIMEOUT,
            pool_recycle=settings.DB_POOL_RECYCLE,
            echo=settings.DB_ECHO,
            connect_args={"connect_timeout": 5}
            if database_url.startswith("postgresql")
            else {},
        )
    except (ArgumentError, SQLAlchemyError, ModuleNotFoundError) as exc:
        logger.error("Failed to initialize SQLAlchemy engine: %s", exc.__class__.__name__)
        return None


engine: Engine | None = create_db_engine(settings.normalized_database_url)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db() -> Generator[Session, None, None]:
    """Provide a transactional database session per request."""
    if engine is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is not configured.",
        )

    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_connection(target_engine: Engine | None = None) -> tuple[bool, str]:
    """Verify active database connectivity with a lightweight SELECT 1 probe."""
    active_engine = target_engine if target_engine is not None else engine

    if active_engine is None:
        return False, "disconnected"

    try:
        with active_engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True, "connected"
    except SQLAlchemyError as exc:
        logger.error("Database connectivity check failed: %s", exc.__class__.__name__)
        return False, "disconnected"
