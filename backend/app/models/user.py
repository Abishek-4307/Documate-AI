"""SQLAlchemy ORM model for DocuMate AI users."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import Boolean, DateTime, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


class User(Base):
    """Registered user account stored in PostgreSQL."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    full_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )
    email: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        index=True,
        nullable=False,
    )
    hashed_password: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
    )
    is_verified: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )
    password_reset_token_hash: Mapped[str | None] = mapped_column(
        String(64),
        index=True,
        nullable=True,
    )
    password_reset_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        onupdate=utc_now,
        nullable=False,
    )

    documents = relationship(
        "Document",
        back_populates="owner",
        cascade="all, delete-orphan",
    )
    chat_sessions = relationship(
        "ChatSession",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    ai_config = relationship(
        "UserAiConfig",
        back_populates="owner",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    translation_history_preference = relationship(
        "TranslationHistoryPreference",
        back_populates="owner",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    translation_history_records = relationship(
        "TranslationHistoryRecord",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    research_sessions = relationship(
        "ResearchSession",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    ai_workflows = relationship(
        "AiWorkflow",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    workflow_executions = relationship(
        "WorkflowExecution",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    document_folders = relationship(
        "DocumentFolder",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    activity_logs = relationship(
        "UserActivityLog",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

