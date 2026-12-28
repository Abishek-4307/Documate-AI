"""User-scoped SQLAlchemy 2.0 repository for Phase 14 Task 5 AI Workflows."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from app.models.ai_research import ResearchSession
from app.models.ai_workflow import (
    AiWorkflow,
    AiWorkflowStep,
    WorkflowExecution,
    WorkflowExecutionStep,
)
from app.models.document import Document


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


class AiWorkflowRepository:
    """Encapsulates user-scoped CRUD and execution tracking for AI Workflows."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def create_workflow(
        self,
        *,
        user_id: uuid.UUID,
        name: str,
        description: str | None,
        configuration: dict,
        is_enabled: bool,
        steps_data: list[dict],
    ) -> AiWorkflow:
        """Persist an AiWorkflow and its ordered AiWorkflowStep rows atomically."""
        now = utc_now()
        try:
            wf = AiWorkflow(
                user_id=user_id,
                name=name,
                description=description,
                configuration=configuration,
                is_enabled=is_enabled,
                created_at=now,
                updated_at=now,
            )
            self.db.add(wf)
            self.db.flush()

            step_rows = [
                AiWorkflowStep(
                    workflow_id=wf.id,
                    user_id=user_id,
                    step_key=item["step_key"],
                    step_order=item["step_order"],
                    step_type=item["step_type"],
                    name=item["name"],
                    configuration=item["configuration"],
                    depends_on=item["depends_on"],
                    created_at=now,
                    updated_at=now,
                )
                for item in steps_data
            ]
            self.db.add_all(step_rows)
            self.db.commit()
            return self.get_workflow_for_user(wf.id, user_id)  # type: ignore[return-value]
        except Exception:
            self.db.rollback()
            raise

    def get_workflow_for_user(
        self,
        workflow_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> AiWorkflow | None:
        """Fetch an AiWorkflow with its steps only when owned by user_id."""
        stmt = (
            select(AiWorkflow)
            .options(selectinload(AiWorkflow.steps))
            .where(
                AiWorkflow.id == workflow_id,
                AiWorkflow.user_id == user_id,
            )
        )
        return self.db.scalar(stmt)

    def list_workflows_for_user(
        self,
        *,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 20,
        is_enabled: bool | None = None,
    ) -> tuple[list[AiWorkflow], int]:
        """Return paginated workflows scoped strictly to user_id."""
        filters = [AiWorkflow.user_id == user_id]
        if is_enabled is not None:
            filters.append(AiWorkflow.is_enabled == is_enabled)

        total = int(
            self.db.scalar(
                select(func.count()).select_from(AiWorkflow).where(*filters)
            )
            or 0
        )
        offset = (page - 1) * page_size
        stmt = (
            select(AiWorkflow)
            .options(selectinload(AiWorkflow.steps))
            .where(*filters)
            .order_by(AiWorkflow.updated_at.desc(), AiWorkflow.created_at.desc())
            .offset(offset)
            .limit(page_size)
        )
        return list(self.db.scalars(stmt).all()), total

    def update_workflow(
        self,
        *,
        workflow: AiWorkflow,
        user_id: uuid.UUID,
        name: str | None = None,
        description: str | None = None,
        update_description: bool = False,
        configuration: dict | None = None,
        is_enabled: bool | None = None,
        steps_data: list[dict] | None = None,
    ) -> AiWorkflow:
        """Atomically update workflow metadata and optionally replace all ordered steps."""
        now = utc_now()
        try:
            if name is not None:
                workflow.name = name
            if update_description:
                workflow.description = description
            if configuration is not None:
                workflow.configuration = configuration
            if is_enabled is not None:
                workflow.is_enabled = is_enabled
            workflow.updated_at = now

            if steps_data is not None:
                self.db.execute(
                    delete(AiWorkflowStep).where(
                        AiWorkflowStep.workflow_id == workflow.id,
                        AiWorkflowStep.user_id == user_id,
                    )
                )
                self.db.flush()
                self.db.add_all(
                    [
                        AiWorkflowStep(
                            workflow_id=workflow.id,
                            user_id=user_id,
                            step_key=item["step_key"],
                            step_order=item["step_order"],
                            step_type=item["step_type"],
                            name=item["name"],
                            configuration=item["configuration"],
                            depends_on=item["depends_on"],
                            created_at=now,
                            updated_at=now,
                        )
                        for item in steps_data
                    ]
                )

            self.db.commit()
            return self.get_workflow_for_user(workflow.id, user_id)  # type: ignore[return-value]
        except Exception:
            self.db.rollback()
            raise

    def delete_workflow(self, workflow: AiWorkflow) -> None:
        """Delete an owned workflow and its step definitions while preserving executions."""
        self.db.delete(workflow)
        self.db.commit()

    def create_execution(
        self,
        *,
        workflow_id: uuid.UUID,
        user_id: uuid.UUID,
        research_session_id: uuid.UUID,
        workflow_name_snapshot: str,
        configuration_snapshot: dict,
        ordered_steps: list[AiWorkflowStep],
    ) -> WorkflowExecution:
        """Create a pending execution run and pending step records atomically."""
        now = utc_now()
        try:
            execution = WorkflowExecution(
                workflow_id=workflow_id,
                user_id=user_id,
                research_session_id=research_session_id,
                workflow_name_snapshot=workflow_name_snapshot,
                status="running",
                current_step_order=ordered_steps[0].step_order if ordered_steps else None,
                total_steps=len(ordered_steps),
                completed_steps=0,
                failed_steps=0,
                configuration_snapshot=configuration_snapshot,
                output_document_ids=[],
                started_at=now,
                created_at=now,
            )
            self.db.add(execution)
            self.db.flush()

            self.db.add_all(
                [
                    WorkflowExecutionStep(
                        execution_id=execution.id,
                        user_id=user_id,
                        step_key=step.step_key,
                        step_order=step.step_order,
                        step_type=step.step_type,
                        status="pending",
                        retry_count=0,
                    )
                    for step in ordered_steps
                ]
            )
            self.db.commit()
            return self.get_execution_for_user(execution.id, user_id)  # type: ignore[return-value]
        except Exception:
            self.db.rollback()
            raise

    def get_execution_for_user(
        self,
        execution_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> WorkflowExecution | None:
        """Fetch an execution and its step results strictly when owned by user_id."""
        stmt = (
            select(WorkflowExecution)
            .options(selectinload(WorkflowExecution.step_results))
            .where(
                WorkflowExecution.id == execution_id,
                WorkflowExecution.user_id == user_id,
            )
        )
        return self.db.scalar(stmt)

    def list_executions_for_user(
        self,
        *,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 20,
        workflow_id: uuid.UUID | None = None,
        research_session_id: uuid.UUID | None = None,
        status_filter: str | None = None,
    ) -> tuple[list[WorkflowExecution], int]:
        """List paginated workflow executions scoped strictly to user_id."""
        filters = [WorkflowExecution.user_id == user_id]
        if workflow_id is not None:
            filters.append(WorkflowExecution.workflow_id == workflow_id)
        if research_session_id is not None:
            filters.append(WorkflowExecution.research_session_id == research_session_id)
        if status_filter is not None:
            filters.append(WorkflowExecution.status == status_filter)

        total = int(
            self.db.scalar(
                select(func.count()).select_from(WorkflowExecution).where(*filters)
            )
            or 0
        )
        offset = (page - 1) * page_size
        stmt = (
            select(WorkflowExecution)
            .options(selectinload(WorkflowExecution.step_results))
            .where(*filters)
            .order_by(WorkflowExecution.created_at.desc())
            .offset(offset)
            .limit(page_size)
        )
        return list(self.db.scalars(stmt).all()), total

    def save_execution_progress(
        self,
        *,
        execution: WorkflowExecution,
        user_id: uuid.UUID,
    ) -> WorkflowExecution:
        """Commit updated execution & step statuses during or at end of workflow run."""
        self.db.commit()
        return self.get_execution_for_user(execution.id, user_id)  # type: ignore[return-value]

    def existing_owned_document_ids(
        self,
        *,
        user_id: uuid.UUID,
        candidate_ids: set[uuid.UUID],
    ) -> set[uuid.UUID]:
        if not candidate_ids:
            return set()
        stmt = select(Document.id).where(
            Document.user_id == user_id,
            Document.id.in_(list(candidate_ids)),
        )
        return set(self.db.scalars(stmt).all())

    def existing_owned_session_ids(
        self,
        *,
        user_id: uuid.UUID,
        candidate_ids: set[uuid.UUID],
    ) -> set[uuid.UUID]:
        if not candidate_ids:
            return set()
        stmt = select(ResearchSession.id).where(
            ResearchSession.user_id == user_id,
            ResearchSession.id.in_(list(candidate_ids)),
        )
        return set(self.db.scalars(stmt).all())
