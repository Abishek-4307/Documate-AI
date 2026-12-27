"""create multi-document research tables

Revision ID: 20261227_0006
Revises: 20261225_0005
Create Date: 2026-12-27 20:25:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "20261227_0006"
down_revision: Union[str, Sequence[str], None] = "20261225_0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create research_sessions, research_session_documents, and research_messages tables."""
    op.create_table(
        "research_sessions",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_research_sessions_user_id"),
        "research_sessions",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_research_sessions_last_activity_at"),
        "research_sessions",
        ["last_activity_at"],
        unique=False,
    )
    op.create_index(
        "ix_research_sessions_user_activity",
        "research_sessions",
        ["user_id", "last_activity_at"],
        unique=False,
    )
    op.create_index(
        "ix_research_sessions_user_status_activity",
        "research_sessions",
        ["user_id", "status", "last_activity_at"],
        unique=False,
    )

    op.create_table(
        "research_session_documents",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("session_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["session_id"], ["research_sessions.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["document_id"], ["documents.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "session_id",
            "document_id",
            name="uq_research_session_docs_session_doc",
        ),
    )
    op.create_index(
        op.f("ix_research_session_documents_session_id"),
        "research_session_documents",
        ["session_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_research_session_documents_document_id"),
        "research_session_documents",
        ["document_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_research_session_documents_user_id"),
        "research_session_documents",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "ix_research_session_docs_user_doc",
        "research_session_documents",
        ["user_id", "document_id"],
        unique=False,
    )
    op.create_index(
        "ix_research_session_docs_session_added",
        "research_session_documents",
        ["session_id", "added_at"],
        unique=False,
    )

    op.create_table(
        "research_messages",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("session_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("role", sa.String(length=20), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("citations", sa.JSON(), nullable=True),
        sa.Column("response_metadata", sa.JSON(), nullable=True),
        sa.Column("model_used", sa.String(length=120), nullable=True),
        sa.Column("insufficient_evidence", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["session_id"], ["research_sessions.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_research_messages_session_id"),
        "research_messages",
        ["session_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_research_messages_user_id"),
        "research_messages",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "ix_research_messages_session_created",
        "research_messages",
        ["session_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    """Drop multi-document research tables and indexes in reverse dependency order."""
    op.drop_index(
        "ix_research_messages_session_created",
        table_name="research_messages",
    )
    op.drop_index(
        op.f("ix_research_messages_user_id"),
        table_name="research_messages",
    )
    op.drop_index(
        op.f("ix_research_messages_session_id"),
        table_name="research_messages",
    )
    op.drop_table("research_messages")

    op.drop_index(
        "ix_research_session_docs_session_added",
        table_name="research_session_documents",
    )
    op.drop_index(
        "ix_research_session_docs_user_doc",
        table_name="research_session_documents",
    )
    op.drop_index(
        op.f("ix_research_session_documents_user_id"),
        table_name="research_session_documents",
    )
    op.drop_index(
        op.f("ix_research_session_documents_document_id"),
        table_name="research_session_documents",
    )
    op.drop_index(
        op.f("ix_research_session_documents_session_id"),
        table_name="research_session_documents",
    )
    op.drop_table("research_session_documents")

    op.drop_index(
        "ix_research_sessions_user_status_activity",
        table_name="research_sessions",
    )
    op.drop_index(
        "ix_research_sessions_user_activity",
        table_name="research_sessions",
    )
    op.drop_index(
        op.f("ix_research_sessions_last_activity_at"),
        table_name="research_sessions",
    )
    op.drop_index(
        op.f("ix_research_sessions_user_id"),
        table_name="research_sessions",
    )
    op.drop_table("research_sessions")
