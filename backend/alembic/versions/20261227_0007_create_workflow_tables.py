"""create ai workflow definitions and execution tables

Revision ID: 20261227_0007
Revises: 20261227_0006
Create Date: 2026-12-27 21:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "20261227_0007"
down_revision: Union[str, Sequence[str], None] = "20261227_0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create ai_workflows, ai_workflow_steps, workflow_executions, and workflow_execution_steps."""
    op.create_table(
        "ai_workflows",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=600), nullable=True),
        sa.Column("configuration", sa.JSON(), nullable=False),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_ai_workflows_user_id"), "ai_workflows", ["user_id"], unique=False)
    op.create_index("ix_ai_workflows_user_updated", "ai_workflows", ["user_id", "updated_at"], unique=False)
    op.create_index("ix_ai_workflows_user_enabled", "ai_workflows", ["user_id", "is_enabled"], unique=False)

    op.create_table(
        "ai_workflow_steps",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("workflow_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("step_key", sa.String(length=64), nullable=False),
        sa.Column("step_order", sa.Integer(), nullable=False),
        sa.Column("step_type", sa.String(length=48), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("configuration", sa.JSON(), nullable=False),
        sa.Column("depends_on", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workflow_id"], ["ai_workflows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("workflow_id", "step_key", name="uq_ai_workflow_steps_wf_key"),
        sa.UniqueConstraint("workflow_id", "step_order", name="uq_ai_workflow_steps_wf_order"),
    )
    op.create_index(op.f("ix_ai_workflow_steps_workflow_id"), "ai_workflow_steps", ["workflow_id"], unique=False)
    op.create_index(op.f("ix_ai_workflow_steps_user_id"), "ai_workflow_steps", ["user_id"], unique=False)
    op.create_index("ix_ai_workflow_steps_user_wf", "ai_workflow_steps", ["user_id", "workflow_id"], unique=False)

    op.create_table(
        "workflow_executions",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("workflow_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("research_session_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("workflow_name_snapshot", sa.String(length=160), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("current_step_order", sa.Integer(), nullable=True),
        sa.Column("total_steps", sa.Integer(), nullable=False),
        sa.Column("completed_steps", sa.Integer(), nullable=False),
        sa.Column("failed_steps", sa.Integer(), nullable=False),
        sa.Column("configuration_snapshot", sa.JSON(), nullable=False),
        sa.Column("output_document_ids", sa.JSON(), nullable=False),
        sa.Column("summary_text", sa.Text(), nullable=True),
        sa.Column("error_message", sa.String(length=500), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workflow_id"], ["ai_workflows.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["research_session_id"], ["research_sessions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_workflow_executions_workflow_id"), "workflow_executions", ["workflow_id"], unique=False)
    op.create_index(op.f("ix_workflow_executions_user_id"), "workflow_executions", ["user_id"], unique=False)
    op.create_index(op.f("ix_workflow_executions_research_session_id"), "workflow_executions", ["research_session_id"], unique=False)
    op.create_index(op.f("ix_workflow_executions_status"), "workflow_executions", ["status"], unique=False)
    op.create_index(op.f("ix_workflow_executions_created_at"), "workflow_executions", ["created_at"], unique=False)
    op.create_index("ix_workflow_executions_user_created", "workflow_executions", ["user_id", "created_at"], unique=False)
    op.create_index("ix_workflow_executions_workflow_created", "workflow_executions", ["workflow_id", "created_at"], unique=False)
    op.create_index("ix_workflow_executions_session_created", "workflow_executions", ["research_session_id", "created_at"], unique=False)

    op.create_table(
        "workflow_execution_steps",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("execution_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("step_key", sa.String(length=64), nullable=False),
        sa.Column("step_order", sa.Integer(), nullable=False),
        sa.Column("step_type", sa.String(length=48), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("retry_count", sa.Integer(), nullable=False),
        sa.Column("output_document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("result_summary", sa.JSON(), nullable=True),
        sa.Column("error_message", sa.String(length=500), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["execution_id"], ["workflow_executions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["output_document_id"], ["documents.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("execution_id", "step_order", name="uq_wf_exec_steps_exec_order"),
    )
    op.create_index(op.f("ix_workflow_execution_steps_execution_id"), "workflow_execution_steps", ["execution_id"], unique=False)
    op.create_index(op.f("ix_workflow_execution_steps_user_id"), "workflow_execution_steps", ["user_id"], unique=False)
    op.create_index(op.f("ix_workflow_execution_steps_output_document_id"), "workflow_execution_steps", ["output_document_id"], unique=False)
    op.create_index("ix_wf_exec_steps_exec_status", "workflow_execution_steps", ["execution_id", "status"], unique=False)


def downgrade() -> None:
    """Drop AI workflow execution and definition tables in reverse dependency order."""
    op.drop_index("ix_wf_exec_steps_exec_status", table_name="workflow_execution_steps")
    op.drop_index(op.f("ix_workflow_execution_steps_output_document_id"), table_name="workflow_execution_steps")
    op.drop_index(op.f("ix_workflow_execution_steps_user_id"), table_name="workflow_execution_steps")
    op.drop_index(op.f("ix_workflow_execution_steps_execution_id"), table_name="workflow_execution_steps")
    op.drop_table("workflow_execution_steps")

    op.drop_index("ix_workflow_executions_session_created", table_name="workflow_executions")
    op.drop_index("ix_workflow_executions_workflow_created", table_name="workflow_executions")
    op.drop_index("ix_workflow_executions_user_created", table_name="workflow_executions")
    op.drop_index(op.f("ix_workflow_executions_created_at"), table_name="workflow_executions")
    op.drop_index(op.f("ix_workflow_executions_status"), table_name="workflow_executions")
    op.drop_index(op.f("ix_workflow_executions_research_session_id"), table_name="workflow_executions")
    op.drop_index(op.f("ix_workflow_executions_user_id"), table_name="workflow_executions")
    op.drop_index(op.f("ix_workflow_executions_workflow_id"), table_name="workflow_executions")
    op.drop_table("workflow_executions")

    op.drop_index("ix_ai_workflow_steps_user_wf", table_name="ai_workflow_steps")
    op.drop_index(op.f("ix_ai_workflow_steps_user_id"), table_name="ai_workflow_steps")
    op.drop_index(op.f("ix_ai_workflow_steps_workflow_id"), table_name="ai_workflow_steps")
    op.drop_table("ai_workflow_steps")

    op.drop_index("ix_ai_workflows_user_enabled", table_name="ai_workflows")
    op.drop_index("ix_ai_workflows_user_updated", table_name="ai_workflows")
    op.drop_index(op.f("ix_ai_workflows_user_id"), table_name="ai_workflows")
    op.drop_table("ai_workflows")
