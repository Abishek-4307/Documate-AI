"""add personal document folders, favorites, document origin, and user activity logs

Revision ID: 20261228_0008
Revises: 20261227_0007
Create Date: 2026-12-28 20:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "20261228_0008"
down_revision: Union[str, Sequence[str], None] = "20261227_0007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create document_folders, user_activity_logs, and extend documents table."""
    op.create_table(
        "document_folders",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "name", name="uq_document_folders_user_name"),
    )
    op.create_index(
        op.f("ix_document_folders_user_id"),
        "document_folders",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "ix_document_folders_user_name",
        "document_folders",
        ["user_id", "name"],
        unique=False,
    )

    op.create_table(
        "user_activity_logs",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("event_type", sa.String(length=48), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=220), nullable=False),
        sa.Column("description", sa.String(length=500), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("target_route", sa.String(length=240), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id"], ["documents.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_user_activity_logs_user_id"),
        "user_activity_logs",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_user_activity_logs_document_id"),
        "user_activity_logs",
        ["document_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_user_activity_logs_created_at"),
        "user_activity_logs",
        ["created_at"],
        unique=False,
    )
    op.create_index(
        "ix_user_activity_user_created",
        "user_activity_logs",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_user_activity_user_cat_created",
        "user_activity_logs",
        ["user_id", "category", "created_at"],
        unique=False,
    )

    op.add_column(
        "documents",
        sa.Column("folder_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "documents",
        sa.Column(
            "is_favorite",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.add_column(
        "documents",
        sa.Column(
            "is_generated",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.add_column(
        "documents",
        sa.Column("source_tool", sa.String(length=48), nullable=True),
    )
    op.create_foreign_key(
        "fk_documents_folder_id_document_folders",
        "documents",
        "document_folders",
        ["folder_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_documents_folder_id"),
        "documents",
        ["folder_id"],
        unique=False,
    )
    op.create_index(
        "ix_documents_user_folder",
        "documents",
        ["user_id", "folder_id"],
        unique=False,
    )
    op.create_index(
        "ix_documents_user_fav",
        "documents",
        ["user_id", "is_favorite"],
        unique=False,
    )


def downgrade() -> None:
    """Revert Phase 15 columns and tables in strict reverse order."""
    op.drop_index("ix_documents_user_fav", table_name="documents")
    op.drop_index("ix_documents_user_folder", table_name="documents")
    op.drop_index(op.f("ix_documents_folder_id"), table_name="documents")
    op.drop_constraint(
        "fk_documents_folder_id_document_folders",
        "documents",
        type_="foreignkey",
    )
    op.drop_column("documents", "source_tool")
    op.drop_column("documents", "is_generated")
    op.drop_column("documents", "is_favorite")
    op.drop_column("documents", "folder_id")

    op.drop_index("ix_user_activity_user_cat_created", table_name="user_activity_logs")
    op.drop_index("ix_user_activity_user_created", table_name="user_activity_logs")
    op.drop_index(
        op.f("ix_user_activity_logs_created_at"), table_name="user_activity_logs"
    )
    op.drop_index(
        op.f("ix_user_activity_logs_document_id"), table_name="user_activity_logs"
    )
    op.drop_index(op.f("ix_user_activity_logs_user_id"), table_name="user_activity_logs")
    op.drop_table("user_activity_logs")

    op.drop_index("ix_document_folders_user_name", table_name="document_folders")
    op.drop_index(op.f("ix_document_folders_user_id"), table_name="document_folders")
    op.drop_table("document_folders")
