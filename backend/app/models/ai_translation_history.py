"""SQLAlchemy ORM models for Phase 13 Task 8 persistent translation history & preferences."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    JSON,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


class TranslationHistoryPreference(Base):
    """Per-user opt-in/opt-out setting for recording AI translation & analysis history."""

    __tablename__ = "translation_history_preferences"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    history_enabled: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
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

    owner = relationship("User", back_populates="translation_history_preference")


class TranslationHistoryRecord(Base):
    """Persistent user-scoped record of AI translation, translated PDF, and analysis results."""

    __tablename__ = "translation_history_records"
    __table_args__ = (
        Index("ix_translation_history_user_created", "user_id", "created_at"),
        Index(
            "ix_translation_history_user_op_created",
            "user_id",
            "operation_type",
            "created_at",
        ),
        Index(
            "ix_translation_history_user_doc_created",
            "user_id",
            "document_id",
            "created_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("documents.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    translated_document_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("documents.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    document_ids: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    operation_type: Mapped[str] = mapped_column(
        String(40),
        index=True,
        nullable=False,
    )
    source_filename: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )
    source_language: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
    )
    target_language: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
    )
    analysis_language: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(24),
        index=True,
        nullable=False,
    )
    model_used: Mapped[str | None] = mapped_column(
        String(120),
        nullable=True,
    )
    settings_payload: Mapped[dict] = mapped_column(
        JSON,
        default=dict,
        nullable=False,
    )
    result_payload: Mapped[dict | None] = mapped_column(
        JSON,
        nullable=True,
    )
    error_message: Mapped[str | None] = mapped_column(
        String(300),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        index=True,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        onupdate=utc_now,
        nullable=False,
    )

    owner = relationship("User", back_populates="translation_history_records")
