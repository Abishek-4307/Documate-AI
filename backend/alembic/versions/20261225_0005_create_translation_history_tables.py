"""create translation history and preferences tables

Revision ID: 20261225_0005
Revises: 20261219_0004
Create Date: 2026-12-25 08:40:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "20261225_0005"
down_revision: Union[str, Sequence[str], None] = "20261219_0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create translation_history_preferences and translation_history_records tables."""
    op.create_table(
        "translation_history_preferences",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("history_enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id"),
    )

    op.create_table(
        "translation_history_records",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("translated_document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("document_ids", sa.JSON(), nullable=True),
        sa.Column("operation_type", sa.String(length=40), nullable=False),
        sa.Column("source_filename", sa.String(length=255), nullable=True),
        sa.Column("source_language", sa.String(length=64), nullable=True),
        sa.Column("target_language", sa.String(length=32), nullable=True),
        sa.Column("analysis_language", sa.String(length=32), nullable=True),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("model_used", sa.String(length=120), nullable=True),
        sa.Column("settings_payload", sa.JSON(), nullable=False),
        sa.Column("result_payload", sa.JSON(), nullable=True),
        sa.Column("error_message", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["document_id"], ["documents.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["translated_document_id"], ["documents.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_translation_history_records_user_id"),
        "translation_history_records",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_translation_history_records_document_id"),
        "translation_history_records",
        ["document_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_translation_history_records_translated_document_id"),
        "translation_history_records",
        ["translated_document_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_translation_history_records_operation_type"),
        "translation_history_records",
        ["operation_type"],
        unique=False,
    )
    op.create_index(
        op.f("ix_translation_history_records_status"),
        "translation_history_records",
        ["status"],
        unique=False,
    )
    op.create_index(
        op.f("ix_translation_history_records_created_at"),
        "translation_history_records",
        ["created_at"],
        unique=False,
    )
    op.create_index(
        "ix_translation_history_user_created",
        "translation_history_records",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_translation_history_user_op_created",
        "translation_history_records",
        ["user_id", "operation_type", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_translation_history_user_doc_created",
        "translation_history_records",
        ["user_id", "document_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    """Drop translation_history_records and translation_history_preferences tables."""
    op.drop_index(
        "ix_translation_history_user_doc_created",
        table_name="translation_history_records",
    )
    op.drop_index(
        "ix_translation_history_user_op_created",
        table_name="translation_history_records",
    )
    op.drop_index(
        "ix_translation_history_user_created",
        table_name="translation_history_records",
    )
    op.drop_index(
        op.f("ix_translation_history_records_created_at"),
        table_name="translation_history_records",
    )
    op.drop_index(
        op.f("ix_translation_history_records_status"),
        table_name="translation_history_records",
    )
    op.drop_index(
        op.f("ix_translation_history_records_operation_type"),
        table_name="translation_history_records",
    )
    op.drop_index(
        op.f("ix_translation_history_records_translated_document_id"),
        table_name="translation_history_records",
    )
    op.drop_index(
        op.f("ix_translation_history_records_document_id"),
        table_name="translation_history_records",
    )
    op.drop_index(
        op.f("ix_translation_history_records_user_id"),
        table_name="translation_history_records",
    )
    op.drop_table("translation_history_records")
    op.drop_table("translation_history_preferences")
