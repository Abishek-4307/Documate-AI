"""Service orchestrating Phase 14 Task 5 AI Workflow definitions, execution, and tracking."""

import asyncio
from collections import defaultdict
from collections.abc import Callable
from datetime import datetime, timezone
import logging
import math
import re
from threading import Lock
import time
import uuid

from fastapi import HTTPException, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.ai_workflow import AiWorkflow, AiWorkflowStep, WorkflowExecution
from app.models.user import User
from app.repositories.ai_research_repository import AiResearchRepository
from app.repositories.ai_workflow_repository import AiWorkflowRepository
from app.schemas.ai_chat import DocumentIndexRequest
from app.schemas.ai_report_generation import GenerateResearchReportRequest
from app.schemas.ai_research import AskResearchQuestionRequest, MAX_INDEX_PER_TURN
from app.schemas.ai_workflow import (
    CreateWorkflowRequest,
    ExecuteWorkflowRequest,
    UpdateWorkflowRequest,
    WorkflowExecutionListResponse,
    WorkflowExecutionProgressResponse,
    WorkflowExecutionResponse,
    WorkflowExecutionStepResponse,
    WorkflowListResponse,
    WorkflowResponse,
    WorkflowStepResponse,
)
from app.services.ai_chat_service import AiChatService, ai_chat_rate_limiter
from app.services.ai_provider import AIProviderError, BaseAIProvider
from app.services.ai_reasoning_engine import reasoning_execution_coordinator
from app.services.ai_report_synthesis_service import AiReportSynthesisService
from app.services.ai_research_service import AiResearchService
from app.services.font_registry_service import FontRegistryService

logger = logging.getLogger(__name__)

REDACT_SECRET_RE = re.compile(
    r"(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+)",
    re.IGNORECASE,
)

TERMINAL_EXECUTION_STATUSES: frozenset[str] = frozenset(
    {"completed", "partially_completed", "failed", "cancelled"}
)

TRANSIENT_HTTP_CODES: frozenset[int] = frozenset({503, 504})


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _sanitize_error(raw: str | None, max_len: int = 480) -> str:
    if not raw:
        return "Workflow step execution failed."
    cleaned = REDACT_SECRET_RE.sub("[REDACTED]", str(raw))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:max_len] or "Workflow step execution failed."


def _bound_summary_text(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = REDACT_SECRET_RE.sub("[REDACTED]", str(raw)).strip()
    max_len = min(4000, settings.AI_WORKFLOW_MAX_OUTPUT_CHARS)
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 3].rstrip() + "..."


class _WorkflowConcurrencyCoordinator:
    """Enforces per-user concurrent workflow execution bounds cleanly."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._active_by_user: dict[uuid.UUID, int] = defaultdict(int)

    def try_acquire(self, user_id: uuid.UUID) -> bool:
        limit = settings.AI_WORKFLOW_MAX_CONCURRENT_PER_USER
        with self._lock:
            if self._active_by_user[user_id] >= limit:
                return False
            self._active_by_user[user_id] += 1
            return True

    def release(self, user_id: uuid.UUID) -> None:
        with self._lock:
            curr = self._active_by_user.get(user_id, 0)
            if curr <= 1:
                self._active_by_user.pop(user_id, None)
            else:
                self._active_by_user[user_id] = curr - 1

    def clear_all(self) -> None:
        with self._lock:
            self._active_by_user.clear()


class _WorkflowCancellationRegistry:
    """Tracks cooperative cancellation requests for active executions cleanly."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._cancelled: set[uuid.UUID] = set()

    def request_cancel(self, execution_id: uuid.UUID) -> None:
        with self._lock:
            self._cancelled.add(execution_id)

    def is_cancelled(self, execution_id: uuid.UUID) -> bool:
        with self._lock:
            return execution_id in self._cancelled

    def clear(self, execution_id: uuid.UUID) -> None:
        with self._lock:
            self._cancelled.discard(execution_id)


workflow_concurrency_coordinator = _WorkflowConcurrencyCoordinator()
workflow_cancellation_registry = _WorkflowCancellationRegistry()


class AiWorkflowService:
    """Coordinates workflow CRUD, controlled sequential execution, progress, and lifecycle checks."""

    def __init__(
        self,
        db: Session,
        provider_factory: Callable[[str], BaseAIProvider] | None = None,
        font_registry: FontRegistryService | None = None,
    ) -> None:
        self.db = db
        self.repo = AiWorkflowRepository(db)
        self.research_repo = AiResearchRepository(db)
        self._chat_service = AiChatService(db, provider_factory=provider_factory)
        self._research_service = AiResearchService(db, provider_factory=provider_factory)
        self._report_service = AiReportSynthesisService(
            db, provider_factory=provider_factory, font_registry=font_registry
        )

    # ------------------------------------------------------------------
    # Serialization & Ownership Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _to_workflow_response(wf: AiWorkflow) -> WorkflowResponse:
        steps = [
            WorkflowStepResponse(
                id=s.id,
                step_key=s.step_key,
                step_order=s.step_order,
                step_type=s.step_type,  # type: ignore[arg-type]
                name=s.name,
                configuration=s.configuration or {},
                depends_on=list(s.depends_on or []),
                created_at=s.created_at,
                updated_at=s.updated_at,
            )
            for s in sorted(wf.steps, key=lambda x: x.step_order)
        ]
        return WorkflowResponse(
            id=wf.id,
            name=wf.name,
            description=wf.description,
            configuration=wf.configuration or {},
            is_enabled=bool(wf.is_enabled),
            step_count=len(steps),
            steps=steps,
            created_at=wf.created_at,
            updated_at=wf.updated_at,
        )

    def _require_owned_workflow(self, workflow_id: uuid.UUID, current_user: User) -> AiWorkflow:
        wf = self.repo.get_workflow_for_user(workflow_id, current_user.id)
        if wf is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workflow not found.",
            )
        return wf

    def _serialize_executions(
        self,
        *,
        executions: list[WorkflowExecution],
        current_user: User,
    ) -> list[WorkflowExecutionResponse]:
        """Serialize executions with live ownership checks on referenced docs and sessions."""
        doc_candidates: set[uuid.UUID] = set()
        sess_candidates: set[uuid.UUID] = set()

        for ex in executions:
            if ex.research_session_id is not None:
                sess_candidates.add(ex.research_session_id)
            for did_str in ex.output_document_ids or []:
                try:
                    doc_candidates.add(uuid.UUID(str(did_str)))
                except (ValueError, TypeError):
                    continue
            for sr in ex.step_results:
                if sr.output_document_id is not None:
                    doc_candidates.add(sr.output_document_id)
            snap_docs = (ex.configuration_snapshot or {}).get("document_ids") or []
            for did_str in snap_docs:
                try:
                    doc_candidates.add(uuid.UUID(str(did_str)))
                except (ValueError, TypeError):
                    continue

        owned_docs = self.repo.existing_owned_document_ids(
            user_id=current_user.id,
            candidate_ids=doc_candidates,
        )
        owned_sessions = self.repo.existing_owned_session_ids(
            user_id=current_user.id,
            candidate_ids=sess_candidates,
        )

        responses: list[WorkflowExecutionResponse] = []
        for ex in executions:
            avail_warnings: list[str] = []
            sess_avail = ex.research_session_id in owned_sessions if ex.research_session_id else False
            if ex.research_session_id is None or not sess_avail:
                avail_warnings.append("Associated research session has been deleted or is unavailable.")

            live_out_ids: list[uuid.UUID] = []
            saw_deleted_output = False
            for did_str in ex.output_document_ids or []:
                try:
                    did = uuid.UUID(str(did_str))
                    if did in owned_docs:
                        live_out_ids.append(did)
                    else:
                        saw_deleted_output = True
                except (ValueError, TypeError):
                    continue

            snap_docs = (ex.configuration_snapshot or {}).get("document_ids") or []
            saw_deleted_source = False
            for did_str in snap_docs:
                try:
                    if uuid.UUID(str(did_str)) not in owned_docs:
                        saw_deleted_source = True
                        break
                except (ValueError, TypeError):
                    continue

            step_responses: list[WorkflowExecutionStepResponse] = []
            for sr in sorted(ex.step_results, key=lambda s: s.step_order):
                step_doc_avail = sr.output_document_id is not None and sr.output_document_id in owned_docs
                if sr.output_document_id is not None and not step_doc_avail:
                    saw_deleted_output = True
                step_summary = dict(sr.result_summary) if isinstance(sr.result_summary, dict) else None
                if step_summary and not step_doc_avail and "download_url" in step_summary:
                    step_summary["download_url"] = None

                step_responses.append(
                    WorkflowExecutionStepResponse(
                        id=sr.id,
                        step_key=sr.step_key,
                        step_order=sr.step_order,
                        step_type=sr.step_type,  # type: ignore[arg-type]
                        status=sr.status,  # type: ignore[arg-type]
                        retry_count=sr.retry_count,
                        output_document_id=sr.output_document_id if step_doc_avail else None,
                        generated_document_available=step_doc_avail,
                        download_url=(
                            f"/api/v1/documents/{sr.output_document_id}/download"
                            if step_doc_avail
                            else None
                        ),
                        result_summary=step_summary,
                        error_message=sr.error_message,
                        started_at=sr.started_at,
                        completed_at=sr.completed_at,
                    )
                )

            if saw_deleted_output:
                avail_warnings.append(
                    "One or more generated PDFs from this workflow execution were deleted and are no longer downloadable."
                )
            if saw_deleted_source:
                avail_warnings.append(
                    "One or more source PDFs referenced during this execution have been deleted from your library."
                )

            responses.append(
                WorkflowExecutionResponse(
                    id=ex.id,
                    workflow_id=ex.workflow_id,
                    workflow_name=ex.workflow_name_snapshot,
                    research_session_id=ex.research_session_id if sess_avail else None,
                    session_available=sess_avail,
                    status=ex.status,  # type: ignore[arg-type]
                    current_step_order=ex.current_step_order,
                    total_steps=ex.total_steps,
                    completed_steps=ex.completed_steps,
                    failed_steps=ex.failed_steps,
                    output_document_ids=live_out_ids,
                    summary_text=ex.summary_text,
                    error_message=ex.error_message,
                    step_results=step_responses,
                    availability_warnings=avail_warnings,
                    started_at=ex.started_at,
                    completed_at=ex.completed_at,
                    created_at=ex.created_at,
                )
            )
        return responses

    # ------------------------------------------------------------------
    # Workflow CRUD
    # ------------------------------------------------------------------

    def create_workflow(self, payload: CreateWorkflowRequest, current_user: User) -> WorkflowResponse:
        steps_data = [
            {
                "step_key": s.step_key,
                "step_order": s.step_order,
                "step_type": s.step_type,
                "name": s.name,
                "configuration": s.configuration,
                "depends_on": s.depends_on,
            }
            for s in payload.steps
        ]
        try:
            wf = self.repo.create_workflow(
                user_id=current_user.id,
                name=payload.name,
                description=payload.description,
                configuration=payload.configuration,
                is_enabled=payload.is_enabled,
                steps_data=steps_data,
            )
        except SQLAlchemyError as exc:
            logger.error("Failed creating workflow user_id=%s (%s)", current_user.id, type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Unable to create workflow right now.",
            ) from exc
        return self._to_workflow_response(wf)

    def list_workflows(
        self,
        *,
        current_user: User,
        page: int = 1,
        page_size: int = 20,
        is_enabled: bool | None = None,
    ) -> WorkflowListResponse:
        workflows, total = self.repo.list_workflows_for_user(
            user_id=current_user.id,
            page=page,
            page_size=page_size,
            is_enabled=is_enabled,
        )
        total_pages = math.ceil(total / page_size) if total > 0 else 0
        return WorkflowListResponse(
            items=[self._to_workflow_response(w) for w in workflows],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )

    def get_workflow(self, workflow_id: uuid.UUID, current_user: User) -> WorkflowResponse:
        return self._to_workflow_response(self._require_owned_workflow(workflow_id, current_user))

    def update_workflow(
        self,
        workflow_id: uuid.UUID,
        payload: UpdateWorkflowRequest,
        current_user: User,
    ) -> WorkflowResponse:
        wf = self._require_owned_workflow(workflow_id, current_user)
        steps_data = None
        if payload.steps is not None:
            steps_data = [
                {
                    "step_key": s.step_key,
                    "step_order": s.step_order,
                    "step_type": s.step_type,
                    "name": s.name,
                    "configuration": s.configuration,
                    "depends_on": s.depends_on,
                }
                for s in payload.steps
            ]
        try:
            updated = self.repo.update_workflow(
                workflow=wf,
                user_id=current_user.id,
                name=payload.name,
                description=payload.description,
                update_description=("description" in payload.model_fields_set),
                configuration=payload.configuration,
                is_enabled=payload.is_enabled,
                steps_data=steps_data,
            )
        except SQLAlchemyError as exc:
            logger.error("Failed updating workflow id=%s (%s)", workflow_id, type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Unable to update workflow right now.",
            ) from exc
        return self._to_workflow_response(updated)

    def set_enabled(
        self,
        workflow_id: uuid.UUID,
        enabled: bool,
        current_user: User,
    ) -> WorkflowResponse:
        wf = self._require_owned_workflow(workflow_id, current_user)
        updated = self.repo.update_workflow(
            workflow=wf,
            user_id=current_user.id,
            is_enabled=enabled,
        )
        return self._to_workflow_response(updated)

    def delete_workflow(self, workflow_id: uuid.UUID, current_user: User) -> None:
        wf = self._require_owned_workflow(workflow_id, current_user)
        self.repo.delete_workflow(wf)

    # ------------------------------------------------------------------
    # Execution History, Progress & Cancellation
    # ------------------------------------------------------------------

    def list_executions(
        self,
        *,
        current_user: User,
        page: int = 1,
        page_size: int = 20,
        workflow_id: uuid.UUID | None = None,
        research_session_id: uuid.UUID | None = None,
        status_filter: str | None = None,
    ) -> WorkflowExecutionListResponse:
        executions, total = self.repo.list_executions_for_user(
            user_id=current_user.id,
            page=page,
            page_size=page_size,
            workflow_id=workflow_id,
            research_session_id=research_session_id,
            status_filter=status_filter,
        )
        total_pages = math.ceil(total / page_size) if total > 0 else 0
        return WorkflowExecutionListResponse(
            items=self._serialize_executions(executions=executions, current_user=current_user),
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )

    def get_execution(self, execution_id: uuid.UUID, current_user: User) -> WorkflowExecutionResponse:
        ex = self.repo.get_execution_for_user(execution_id, current_user.id)
        if ex is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workflow execution not found.",
            )
        return self._serialize_executions(executions=[ex], current_user=current_user)[0]

    def get_execution_progress(
        self,
        execution_id: uuid.UUID,
        current_user: User,
    ) -> WorkflowExecutionProgressResponse:
        detail = self.get_execution(execution_id, current_user)
        return WorkflowExecutionProgressResponse(
            execution_id=detail.id,
            workflow_id=detail.workflow_id,
            workflow_name=detail.workflow_name,
            research_session_id=detail.research_session_id,
            status=detail.status,
            current_step_order=detail.current_step_order,
            total_steps=detail.total_steps,
            completed_steps=detail.completed_steps,
            failed_steps=detail.failed_steps,
            started_at=detail.started_at,
            completed_at=detail.completed_at,
            steps=detail.step_results,
        )

    def cancel_execution(
        self,
        execution_id: uuid.UUID,
        current_user: User,
    ) -> WorkflowExecutionResponse:
        ex = self.repo.get_execution_for_user(execution_id, current_user.id)
        if ex is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Workflow execution not found.",
            )
        if ex.status in TERMINAL_EXECUTION_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Workflow execution is already '{ex.status}' and cannot be cancelled.",
            )

        workflow_cancellation_registry.request_cancel(ex.id)
        now = utc_now()
        ex.status = "cancelled"
        ex.completed_at = now
        ex.error_message = "Execution cancelled by user."
        for sr in ex.step_results:
            if sr.status in ("pending", "running"):
                sr.status = "cancelled"
                sr.completed_at = now
        updated = self.repo.save_execution_progress(execution=ex, user_id=current_user.id)
        return self._serialize_executions(executions=[updated], current_user=current_user)[0]

    # ------------------------------------------------------------------
    # Controlled Workflow Execution Engine
    # ------------------------------------------------------------------

    def _validate_execution_target_docs(
        self,
        *,
        requested_ids: list[uuid.UUID] | None,
        attached_doc_ids: set[uuid.UUID],
        owned_docs_map: dict[uuid.UUID, object],
        label: str = "document_ids",
    ) -> list[uuid.UUID]:
        """Verify target IDs belong to current_user AND are attached to the research session."""
        if requested_ids is None:
            return list(attached_doc_ids)

        unique = list(dict.fromkeys(requested_ids))
        for did in unique:
            if did not in owned_docs_map:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="One or more referenced documents were not found.",
                )
            if did not in attached_doc_ids:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"One or more {label} are not attached to this research session.",
                )
        return unique

    @staticmethod
    def _build_upstream_context(
        *,
        depends_on: list[str],
        outputs_by_key: dict[str, dict],
        max_chars: int = 800,
    ) -> str:
        """Assemble bounded, secret-free context from completed prerequisite steps."""
        if not depends_on:
            return ""
        snippets: list[str] = []
        used = 0
        for dep_key in depends_on:
            data = outputs_by_key.get(dep_key)
            if not data:
                continue
            text = str(data.get("answer_summary") or data.get("summary") or "").strip()
            if not text:
                continue
            piece = f"[{dep_key}]: {REDACT_SECRET_RE.sub('[REDACTED]', text)}"
            if used + len(piece) > max_chars:
                rem = max_chars - used
                if rem > 40:
                    snippets.append(piece[:rem].rstrip() + "...")
                break
            snippets.append(piece)
            used += len(piece) + 1
        return "\n".join(snippets)

    @staticmethod
    def _compose_bounded_prompt(base_text: str, upstream_context: str, max_len: int) -> str:
        if not upstream_context:
            return base_text[:max_len]
        combined = f"{base_text}\n\nPrior workflow findings:\n{upstream_context}"
        if len(combined) <= max_len:
            return combined
        available = max_len - len(base_text) - len("\n\nPrior workflow findings:\n")
        if available > 40:
            return f"{base_text}\n\nPrior workflow findings:\n{upstream_context[:available].rstrip()}..."
        return base_text[:max_len]

    async def execute_workflow(
        self,
        *,
        workflow_id: uuid.UUID,
        payload: ExecuteWorkflowRequest,
        current_user: User,
    ) -> WorkflowExecutionResponse:
        """Validate ownership/BYOK/session/concurrency, then run steps sequentially cleanly."""
        wf = self._require_owned_workflow(workflow_id, current_user)
        if not wf.is_enabled:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Workflow is currently disabled. Enable it before executing.",
            )

        ordered_steps = sorted(wf.steps, key=lambda s: s.step_order)
        if not ordered_steps or len(ordered_steps) > settings.AI_WORKFLOW_MAX_STEPS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Workflow step count must be between 1 and {settings.AI_WORKFLOW_MAX_STEPS}.",
            )

        session = self.research_repo.get_session_for_user(
            payload.research_session_id,
            current_user.id,
        )
        if session is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Research session not found.",
            )

        attached_rows = self.research_repo.list_session_documents(
            session_id=session.id,
            user_id=current_user.id,
        )
        if not attached_rows:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Research session has no attached PDF documents.",
            )

        attached_doc_ids = [doc.id for _, doc, _ in attached_rows]
        attached_doc_set = set(attached_doc_ids)

        # Collect all requested document IDs across request + step configurations for strict ownership/session check
        all_candidate_ids = set(payload.document_ids or [])
        for st in ordered_steps:
            step_docs = (st.configuration or {}).get("document_ids")
            if isinstance(step_docs, list):
                for raw_did in step_docs:
                    try:
                        all_candidate_ids.add(uuid.UUID(str(raw_did)))
                    except (ValueError, TypeError) as exc:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Invalid document identifier in workflow step configuration.",
                        ) from exc

        all_owned_map = self.research_repo.get_owned_documents_by_ids(
            user_id=current_user.id,
            document_ids=list(all_candidate_ids | attached_doc_set),
        )

        run_doc_ids = self._validate_execution_target_docs(
            requested_ids=payload.document_ids,
            attached_doc_ids=attached_doc_set,
            owned_docs_map=all_owned_map,
            label="run document_ids",
        )
        if not run_doc_ids:
            run_doc_ids = attached_doc_ids

        for st in ordered_steps:
            step_docs = (st.configuration or {}).get("document_ids")
            if step_docs is not None:
                parsed_step_docs = [uuid.UUID(str(d)) for d in step_docs]
                self._validate_execution_target_docs(
                    requested_ids=parsed_step_docs,
                    attached_doc_ids=attached_doc_set,
                    owned_docs_map=all_owned_map,
                    label=f"step '{st.step_key}' document_ids",
                )

        # Resolve BYOK key before claiming concurrency/rate-limiter slots
        provider = self._chat_service.resolve_user_ai_provider(current_user)
        ai_chat_rate_limiter.check_and_record(f"ai:{current_user.id}")

        if not workflow_concurrency_coordinator.try_acquire(current_user.id):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"Maximum concurrent workflow executions ({settings.AI_WORKFLOW_MAX_CONCURRENT_PER_USER}) "
                    "reached for your account. Wait for an active execution to complete."
                ),
            )

        session_lock_key = f"{current_user.id}:{session.id}"
        if not reasoning_execution_coordinator.try_acquire(session_lock_key):
            workflow_concurrency_coordinator.release(current_user.id)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Another deep reasoning, report generation, or workflow task is running on this session.",
            )

        execution_record: WorkflowExecution | None = None
        try:
            wf_cfg = wf.configuration or {}
            stop_on_failure = (
                payload.stop_on_failure
                if payload.stop_on_failure is not None
                else bool(wf_cfg.get("stop_on_failure", True))
            )
            max_retries = min(
                settings.AI_WORKFLOW_MAX_RETRIES,
                int(
                    payload.max_retries
                    if payload.max_retries is not None
                    else wf_cfg.get("max_retries", 0)
                ),
            )
            default_ocr_lang = str(wf_cfg.get("ocr_language") or "eng")

            execution_record = self.repo.create_execution(
                workflow_id=wf.id,
                user_id=current_user.id,
                research_session_id=session.id,
                workflow_name_snapshot=wf.name,
                configuration_snapshot={
                    "document_ids": [str(d) for d in run_doc_ids],
                    "stop_on_failure": stop_on_failure,
                    "max_retries": max_retries,
                    "ocr_language": default_ocr_lang,
                },
                ordered_steps=ordered_steps,
            )

            await self._run_steps_sequentially(
                execution=execution_record,
                ordered_steps=ordered_steps,
                session_id=session.id,
                default_doc_ids=run_doc_ids,
                attached_doc_set=attached_doc_set,
                default_ocr_lang=default_ocr_lang,
                stop_on_failure=stop_on_failure,
                max_retries=max_retries,
                current_user=current_user,
                provider=provider,
            )
            final_exec = self.repo.get_execution_for_user(execution_record.id, current_user.id)
            return self._serialize_executions(
                executions=[final_exec or execution_record],
                current_user=current_user,
            )[0]
        finally:
            if execution_record is not None:
                workflow_cancellation_registry.clear(execution_record.id)
            reasoning_execution_coordinator.release(session_lock_key)
            workflow_concurrency_coordinator.release(current_user.id)

    async def _run_steps_sequentially(
        self,
        *,
        execution: WorkflowExecution,
        ordered_steps: list[AiWorkflowStep],
        session_id: uuid.UUID,
        default_doc_ids: list[uuid.UUID],
        attached_doc_set: set[uuid.UUID],
        default_ocr_lang: str,
        stop_on_failure: bool,
        max_retries: int,
        current_user: User,
        provider: BaseAIProvider,
    ) -> None:
        started_mono = time.monotonic()
        deadline_mono = started_mono + settings.AI_WORKFLOW_MAX_EXECUTION_SECONDS
        ai_calls_used = 0
        max_ai_calls = settings.AI_WORKFLOW_MAX_AI_CALLS

        step_rows_by_key = {sr.step_key: sr for sr in execution.step_results}
        outputs_by_key: dict[str, dict] = {}
        failed_keys: set[str] = set()
        output_doc_ids: list[str] = []
        halt_remaining = False

        for step_def in ordered_steps:
            sr = step_rows_by_key[step_def.step_key]
            execution.current_step_order = step_def.step_order

            # 1. Cooperative cancellation check
            if workflow_cancellation_registry.is_cancelled(execution.id):
                sr.status = "cancelled"
                sr.completed_at = utc_now()
                continue

            # 2. Halt-on-failure or failed dependency check
            dep_failed = any(dep in failed_keys for dep in (step_def.depends_on or []))
            if halt_remaining or dep_failed:
                sr.status = "skipped"
                sr.error_message = (
                    "Skipped due to prerequisite step failure."
                    if dep_failed
                    else "Skipped due to prior workflow step failure."
                )
                sr.completed_at = utc_now()
                failed_keys.add(step_def.step_key)
                continue

            # 3. Time & AI-call budget check
            remaining_secs = deadline_mono - time.monotonic()
            estimated_calls = (
                2 if step_def.step_type in ("deep_reasoning", "document_comparison", "report_generation") else 1
            )
            if remaining_secs <= 0.5:
                sr.status = "failed"
                sr.error_message = "Workflow execution time limit exceeded."
                sr.completed_at = utc_now()
                execution.failed_steps += 1
                failed_keys.add(step_def.step_key)
                if stop_on_failure:
                    halt_remaining = True
                continue

            if ai_calls_used + estimated_calls > max_ai_calls:
                sr.status = "failed"
                sr.error_message = f"Workflow AI call limit ({max_ai_calls}) exceeded."
                sr.completed_at = utc_now()
                execution.failed_steps += 1
                failed_keys.add(step_def.step_key)
                if stop_on_failure:
                    halt_remaining = True
                continue

            # Execute single step with bounded retries on transient errors
            sr.status = "running"
            sr.started_at = utc_now()
            self.repo.save_execution_progress(execution=execution, user_id=current_user.id)

            attempts = 0
            last_error_msg: str | None = None
            step_succeeded = False

            while attempts <= max_retries:
                if workflow_cancellation_registry.is_cancelled(execution.id):
                    last_error_msg = "Execution cancelled by user."
                    break
                remaining_secs = deadline_mono - time.monotonic()
                if remaining_secs <= 0.5:
                    last_error_msg = "Workflow execution time limit exceeded."
                    break

                try:
                    ai_calls_used += estimated_calls
                    step_doc_ids = self._resolve_step_doc_ids(
                        step_cfg=step_def.configuration or {},
                        default_doc_ids=default_doc_ids,
                        attached_doc_set=attached_doc_set,
                    )
                    upstream_ctx = ""
                    if (step_def.configuration or {}).get("use_upstream_context", True):
                        upstream_ctx = self._build_upstream_context(
                            depends_on=list(step_def.depends_on or []),
                            outputs_by_key=outputs_by_key,
                        )

                    res_summary, generated_doc_id = await asyncio.wait_for(
                        self._execute_single_step(
                            step_def=step_def,
                            step_doc_ids=step_doc_ids,
                            upstream_context=upstream_ctx,
                            session_id=session_id,
                            default_ocr_lang=default_ocr_lang,
                            current_user=current_user,
                            provider_embedding_model=provider.embedding_model,
                        ),
                        timeout=max(1.0, remaining_secs),
                    )
                    sr.status = "completed"
                    sr.retry_count = attempts
                    sr.output_document_id = generated_doc_id
                    sr.result_summary = res_summary
                    sr.error_message = None
                    sr.completed_at = utc_now()
                    execution.completed_steps += 1
                    outputs_by_key[step_def.step_key] = res_summary
                    if generated_doc_id is not None and str(generated_doc_id) not in output_doc_ids:
                        output_doc_ids.append(str(generated_doc_id))
                    step_succeeded = True
                    break
                except asyncio.TimeoutError:
                    last_error_msg = "Workflow step exceeded remaining execution time limit."
                    break
                except HTTPException as exc:
                    last_error_msg = _sanitize_error(str(exc.detail))
                    if exc.status_code in TRANSIENT_HTTP_CODES and attempts < max_retries:
                        attempts += 1
                        continue
                    break
                except AIProviderError as exc:
                    last_error_msg = _sanitize_error(exc.message)
                    if exc.status_code in TRANSIENT_HTTP_CODES and attempts < max_retries:
                        attempts += 1
                        continue
                    break
                except Exception as exc:
                    last_error_msg = _sanitize_error(
                        f"Unexpected workflow step failure ({type(exc).__name__})."
                    )
                    break

            if not step_succeeded:
                if workflow_cancellation_registry.is_cancelled(execution.id):
                    sr.status = "cancelled"
                    sr.error_message = "Execution cancelled by user."
                    sr.completed_at = utc_now()
                    halt_remaining = True
                else:
                    sr.status = "failed"
                    sr.retry_count = attempts
                    sr.error_message = last_error_msg or "Workflow step failed."
                    sr.completed_at = utc_now()
                    execution.failed_steps += 1
                    failed_keys.add(step_def.step_key)
                    if stop_on_failure:
                        halt_remaining = True

            self.repo.save_execution_progress(execution=execution, user_id=current_user.id)

        # Finalize execution state
        execution.current_step_order = None
        execution.output_document_ids = output_doc_ids
        execution.completed_at = utc_now()

        if workflow_cancellation_registry.is_cancelled(execution.id):
            execution.status = "cancelled"
            execution.error_message = "Execution cancelled by user."
        elif execution.failed_steps == 0:
            execution.status = "completed"
        elif execution.completed_steps > 0:
            execution.status = "partially_completed"
            execution.error_message = (
                f"{execution.completed_steps} step(s) completed, {execution.failed_steps} step(s) failed."
            )
        else:
            execution.status = "failed"
            first_err = next(
                (s.error_message for s in execution.step_results if s.error_message),
                "Workflow execution failed.",
            )
            execution.error_message = first_err

        summary_lines = [
            f"Step {s.step_order} ({s.step_type}): {s.status}"
            for s in sorted(execution.step_results, key=lambda x: x.step_order)
        ]
        execution.summary_text = _bound_summary_text(
            f"Workflow '{execution.workflow_name_snapshot}' finished with status '{execution.status}'. "
            + " | ".join(summary_lines)
        )
        self.repo.save_execution_progress(execution=execution, user_id=current_user.id)

    @staticmethod
    def _resolve_step_doc_ids(
        *,
        step_cfg: dict,
        default_doc_ids: list[uuid.UUID],
        attached_doc_set: set[uuid.UUID],
    ) -> list[uuid.UUID]:
        raw = step_cfg.get("document_ids")
        if raw is None:
            return default_doc_ids
        resolved = [uuid.UUID(str(d)) for d in raw]
        for did in resolved:
            if did not in attached_doc_set:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Step references a document no longer attached to the research session.",
                )
        return resolved

    async def _execute_single_step(
        self,
        *,
        step_def: AiWorkflowStep,
        step_doc_ids: list[uuid.UUID],
        upstream_context: str,
        session_id: uuid.UUID,
        default_ocr_lang: str,
        current_user: User,
        provider_embedding_model: str,
    ) -> tuple[dict, uuid.UUID | None]:
        cfg = dict(step_def.configuration or {})
        step_type = step_def.step_type

        if step_type == "document_indexing":
            ocr_lang = str(cfg.get("ocr_language") or default_ocr_lang)
            force_reindex = bool(cfg.get("force_reindex", False))
            ready_ids: list[str] = []
            deferred: list[str] = []
            indexed_count = 0

            docs_map = self.research_repo.get_owned_documents_by_ids(
                user_id=current_user.id,
                document_ids=step_doc_ids,
            )
            for did in step_doc_ids:
                if did not in docs_map:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Target document for indexing is no longer available.",
                    )
                status_rec = await self._chat_service.index_document(
                    did,
                    DocumentIndexRequest(force_reindex=force_reindex, ocr_language=ocr_lang),
                    current_user,
                    _skip_rate_limit=True,
                )
                ready_ids.append(str(did))
                if not status_rec.needs_reindex:
                    indexed_count += 1
                if indexed_count >= MAX_INDEX_PER_TURN and len(ready_ids) < len(step_doc_ids):
                    remaining = [
                        docs_map[rem_id].original_filename
                        for rem_id in step_doc_ids
                        if str(rem_id) not in ready_ids and rem_id in docs_map
                    ]
                    deferred.extend(remaining)
                    break

            return (
                {
                    "summary": f"Prepared {len(ready_ids)} document(s) cleanly ({indexed_count} indexed/verified).",
                    "ready_document_ids": ready_ids,
                    "deferred_documents": deferred,
                },
                None,
            )

        if step_type in ("document_analysis", "research_qa", "deep_reasoning", "document_comparison"):
            if step_type == "document_comparison" and len(step_doc_ids) < 2:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="document_comparison step requires at least 2 attached PDF documents.",
                )

            if step_type == "document_analysis":
                base_q = str(cfg.get("focus") or "Analyze key findings and themes across the documents.")
                mode = "standard"
            elif step_type == "document_comparison":
                base_q = (
                    "Compare across the selected documents preserving each source identity: "
                    + str(cfg.get("comparison_focus") or "similarities, differences, and discrepancies")
                )
                mode = "deep"
            elif step_type == "deep_reasoning":
                base_q = str(cfg["question"])
                mode = "deep"
            else:
                base_q = str(cfg["question"])
                mode = "standard"

            composed_q = self._compose_bounded_prompt(
                base_q, upstream_context, settings.AI_CHAT_MAX_QUESTION_CHARS
            )
            req = AskResearchQuestionRequest(
                question=composed_q,
                top_k=int(cfg.get("top_k", 10)),
                ocr_language=str(cfg.get("ocr_language") or default_ocr_lang),
                reasoning_mode=mode,  # type: ignore[arg-type]
            )
            res = await self._research_service.ask_question(
                session_id,
                req,
                current_user,
                _skip_session_lock=True,
                _skip_rate_limit=True,
                _persist_messages=False,
                _target_document_ids=step_doc_ids,
            )
            ans_text = res.assistant_message.content
            meta = res.assistant_message.response_metadata or {}
            citations_summary = [
                {
                    "document_id": str(c.document_id),
                    "document_filename": c.document_filename,
                    "page_number": c.page_number,
                }
                for c in res.assistant_message.citations[:10]
            ]
            return (
                {
                    "answer_summary": _bound_summary_text(ans_text),
                    "insufficient_evidence": res.assistant_message.insufficient_evidence,
                    "citations_count": len(res.assistant_message.citations),
                    "citations": citations_summary,
                    "model_used": res.assistant_message.model_used,
                    "warnings": res.warnings,
                    "reasoning_coverage": meta.get("evidence_coverage_status"),
                },
                None,
            )

        if step_type == "report_generation":
            base_inst = str(cfg["instructions"])
            composed_inst = self._compose_bounded_prompt(
                base_inst, upstream_context, settings.AI_REPORT_MAX_INSTRUCTIONS_CHARS
            )
            rep_req = GenerateResearchReportRequest(
                report_type=cfg.get("report_type", "comprehensive_research"),
                template_id=cfg.get("template_id"),
                instructions=composed_inst,
                title=cfg.get("title"),
                detail_level=cfg.get("detail_level", "standard"),
                audience=cfg.get("audience"),
                reasoning_mode=cfg.get("reasoning_mode", "deep"),
                include_title_page=bool(cfg.get("include_title_page", True)),
                include_table_of_contents=bool(cfg.get("include_table_of_contents", False)),
                include_references=bool(cfg.get("include_references", True)),
                page_size=cfg.get("page_size", "a4"),
                font_family=cfg.get("font_family", "liberation_sans"),
                allow_font_fallback=bool(cfg.get("allow_font_fallback", True)),
                font_size=cfg.get("font_size", "standard"),
                output_filename=cfg.get("output_filename"),
                ocr_language=str(cfg.get("ocr_language") or default_ocr_lang),
            )
            report_res = await self._report_service.generate_report(
                session_id=session_id,
                payload=rep_req,
                current_user=current_user,
                _skip_session_lock=True,
                _skip_rate_limit=True,
                _target_document_ids=step_doc_ids,
            )
            out_doc_id = report_res.document.id if report_res.document is not None else None
            return (
                {
                    "summary": _bound_summary_text(report_res.executive_summary or report_res.report_title),
                    "report_id": str(report_res.report_id),
                    "report_title": report_res.report_title,
                    "document_id": str(out_doc_id) if out_doc_id else None,
                    "download_url": report_res.download_url,
                    "page_count": report_res.page_count,
                    "citations_count": len(report_res.citations),
                    "warnings": report_res.warnings,
                },
                out_doc_id,
            )

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported workflow step type '{step_type}'.",
        )
