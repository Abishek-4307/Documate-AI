"""Service layer for Phase 15 User Dashboard, Folders, Unified AI History & Timeline."""

from datetime import datetime, timezone
import math
import uuid

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories.dashboard_repository import DashboardRepository
from app.schemas.dashboard import (
    AiActivityFilterType,
    AiActivityItem,
    AiHistoryListResponse,
    CreateFolderRequest,
    DashboardOverviewResponse,
    FolderListResponse,
    FolderResponse,
    MoveDocumentsToFolderRequest,
    RecentResearchSessionItem,
    SortOrderOption,
    TimelineEventItem,
    TimelineFilterCategory,
    TimelineListResponse,
    UpdateFolderRequest,
    WorkflowExecutionSummaryMetrics,
)
from app.schemas.document import DocumentResponse
from app.services.activity_recorder import record_activity_safe


def _aware_dt(dt: datetime | None) -> datetime:
    if dt is None:
        return datetime.min.replace(tzinfo=timezone.utc)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


class DashboardService:
    """Coordinates dashboard statistics, personal folders, AI history, and timelines."""

    def __init__(self, db: Session) -> None:
        self.repo = DashboardRepository(db)

    # ------------------------------------------------------------------
    # Folders & Organization
    # ------------------------------------------------------------------

    def list_folders(self, current_user: User) -> FolderListResponse:
        rows = self.repo.list_folders_with_counts(current_user.id)
        items = [
            FolderResponse(
                id=folder.id,
                name=folder.name,
                document_count=count,
                created_at=folder.created_at,
                updated_at=folder.updated_at,
            )
            for folder, count in rows
        ]
        return FolderListResponse(items=items, total=len(items))

    def create_folder(
        self,
        payload: CreateFolderRequest,
        current_user: User,
    ) -> FolderResponse:
        existing = self.repo.find_folder_by_name_ci(
            user_id=current_user.id,
            name=payload.name,
        )
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Folder '{payload.name}' already exists.",
            )
        folder = self.repo.create_folder(user_id=current_user.id, name=payload.name)
        record_activity_safe(
            self.repo.db,
            user_id=current_user.id,
            event_type="folder_created",
            category="folder",
            title=f"Created folder '{folder.name}'",
            description=f"Organized document library with new folder '{folder.name}'.",
            target_route="/documents",
        )
        return FolderResponse(
            id=folder.id,
            name=folder.name,
            document_count=0,
            created_at=folder.created_at,
            updated_at=folder.updated_at,
        )

    def rename_folder(
        self,
        folder_id: uuid.UUID,
        payload: UpdateFolderRequest,
        current_user: User,
    ) -> FolderResponse:
        folder = self.repo.get_folder_for_user(folder_id, current_user.id)
        if folder is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Folder not found.",
            )
        dup = self.repo.find_folder_by_name_ci(
            user_id=current_user.id,
            name=payload.name,
            exclude_folder_id=folder.id,
        )
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Folder '{payload.name}' already exists.",
            )
        old_name = folder.name
        updated = self.repo.rename_folder(folder, payload.name)
        rows = self.repo.list_folders_with_counts(current_user.id)
        count_map = {f.id: c for f, c in rows}
        record_activity_safe(
            self.repo.db,
            user_id=current_user.id,
            event_type="folder_renamed",
            category="folder",
            title=f"Renamed folder '{updated.name}'",
            description=f"Renamed folder from '{old_name}' to '{updated.name}'.",
            target_route="/documents",
        )
        return FolderResponse(
            id=updated.id,
            name=updated.name,
            document_count=count_map.get(updated.id, 0),
            created_at=updated.created_at,
            updated_at=updated.updated_at,
        )

    def delete_folder(
        self,
        folder_id: uuid.UUID,
        current_user: User,
    ) -> int:
        folder = self.repo.get_folder_for_user(folder_id, current_user.id)
        if folder is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Folder not found.",
            )
        folder_name = folder.name
        moved = self.repo.delete_folder_preserving_docs(
            folder=folder,
            user_id=current_user.id,
        )
        record_activity_safe(
            self.repo.db,
            user_id=current_user.id,
            event_type="folder_deleted",
            category="folder",
            title=f"Deleted folder '{folder_name}'",
            description=f"Removed folder '{folder_name}' and returned {moved} document(s) to Root.",
            target_route="/documents",
        )
        return moved

    def move_documents_to_folder(
        self,
        *,
        folder_id: uuid.UUID | None,
        payload: MoveDocumentsToFolderRequest,
        current_user: User,
    ) -> list[DocumentResponse]:
        target_name = "Root Library"
        if folder_id is not None:
            folder = self.repo.get_folder_for_user(folder_id, current_user.id)
            if folder is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Target folder not found.",
                )
            target_name = folder.name

        updated_docs = self.repo.move_documents_to_folder(
            user_id=current_user.id,
            document_ids=payload.document_ids,
            target_folder_id=folder_id,
        )
        if not updated_docs:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="One or more documents were not found.",
            )

        record_activity_safe(
            self.repo.db,
            user_id=current_user.id,
            event_type="documents_moved",
            category="folder",
            title=f"Moved {len(updated_docs)} file(s) to {target_name}",
            description=f"Moved {len(updated_docs)} document(s) into '{target_name}'.",
            target_route="/documents",
        )
        return [DocumentResponse.model_validate(d) for d in updated_docs]

    # ------------------------------------------------------------------
    # Unified AI Activity History & Timeline Builders
    # ------------------------------------------------------------------

    def _collect_ai_activities(
        self,
        user_id: uuid.UUID,
        *,
        activity_type: AiActivityFilterType = "all",
        per_source_limit: int | None = None,
    ) -> list[AiActivityItem]:
        items: list[AiActivityItem] = []

        if activity_type in ("all", "ai_chat"):
            for cs, doc_name in self.repo.fetch_ai_chat_sessions(
                user_id, limit=per_source_limit
            ):
                target_doc = doc_name or "PDF Document"
                items.append(
                    AiActivityItem(
                        id=f"chat-{cs.id}",
                        activity_type="ai_chat",
                        title=cs.title,
                        description=f"AI PDF Chat session for {target_doc}",
                        status="active",
                        target_route=f"/tools/chat-with-pdf?sessionId={cs.id}",
                        created_at=_aware_dt(cs.updated_at or cs.created_at),
                    )
                )

        if activity_type in ("all", "research_session"):
            for rs in self.repo.fetch_research_sessions(user_id, limit=per_source_limit):
                items.append(
                    AiActivityItem(
                        id=f"research-{rs.id}",
                        activity_type="research_session",
                        title=rs.title,
                        description="Multi-document research workspace",
                        status=rs.status,
                        target_route=f"/tools/ai-research?sessionId={rs.id}",
                        created_at=_aware_dt(rs.created_at),
                    )
                )

        if activity_type in ("all", "research_report"):
            for msg, sess_title in self.repo.fetch_research_reports(
                user_id, limit=per_source_limit
            ):
                meta = msg.response_metadata or {}
                rep_title = str(meta.get("report_title") or "Synthesized Research Report")
                rep_type = str(meta.get("report_type") or "comprehensive_research").replace("_", " ")
                items.append(
                    AiActivityItem(
                        id=f"report-{msg.id}",
                        activity_type="research_report",
                        title=rep_title,
                        description=(
                            f"Generated {rep_type} PDF report"
                            + (f" in '{sess_title}'" if sess_title else "")
                        ),
                        status="completed",
                        target_route=f"/tools/ai-research?sessionId={msg.session_id}&tab=reports",
                        created_at=_aware_dt(msg.created_at),
                    )
                )

        if activity_type in ("all", "translation"):
            for rec in self.repo.fetch_translation_records(
                user_id,
                operation_types=["translate", "translated_pdf"],
                limit=per_source_limit,
            ):
                fname = rec.source_filename or "PDF Document"
                items.append(
                    AiActivityItem(
                        id=f"trans-{rec.id}",
                        activity_type="translation",
                        title=f"{rec.operation_type.replace('_', ' ').title()}: {fname}",
                        description=(
                            f"Translated from {rec.source_language or 'auto'} to {rec.target_language or 'target'}"
                        ),
                        status=rec.status,
                        target_route="/tools/translation-history",
                        created_at=_aware_dt(rec.created_at),
                    )
                )

        if activity_type in ("all", "document_analysis"):
            for rec in self.repo.fetch_translation_records(
                user_id,
                operation_types=["contextual_analysis", "cross_language_analysis"],
                limit=per_source_limit,
            ):
                fname = rec.source_filename or "Document Set"
                label = (
                    "Cross-Language Analysis"
                    if rec.operation_type == "cross_language_analysis"
                    else "Contextual Analysis"
                )
                items.append(
                    AiActivityItem(
                        id=f"analysis-{rec.id}",
                        activity_type="document_analysis",
                        title=f"{label}: {fname}",
                        description=f"Completed {label.lower()} ({rec.source_language or 'multilingual'})",
                        status=rec.status,
                        target_route="/tools/translation-history",
                        created_at=_aware_dt(rec.created_at),
                    )
                )

        if activity_type in ("all", "workflow_execution"):
            for ex in self.repo.fetch_workflow_executions(
                user_id, limit=per_source_limit
            ):
                items.append(
                    AiActivityItem(
                        id=f"wfexec-{ex.id}",
                        activity_type="workflow_execution",
                        title=ex.workflow_name_snapshot,
                        description=(
                            f"Workflow execution: {ex.completed_steps}/{ex.total_steps} step(s) completed"
                        ),
                        status=ex.status,
                        target_route="/tools/ai-workflows?tab=executions",
                        created_at=_aware_dt(ex.started_at or ex.created_at),
                    )
                )

        return items

    def list_ai_history(
        self,
        *,
        current_user: User,
        activity_type: AiActivityFilterType = "all",
        sort_order: SortOrderOption = "desc",
        page: int = 1,
        page_size: int = 20,
    ) -> AiHistoryListResponse:
        collected = self._collect_ai_activities(
            current_user.id,
            activity_type=activity_type,
        )
        collected.sort(
            key=lambda x: _aware_dt(x.created_at),
            reverse=(sort_order == "desc"),
        )
        total = len(collected)
        total_pages = math.ceil(total / page_size) if total > 0 else 0
        start = (page - 1) * page_size
        return AiHistoryListResponse(
            items=collected[start : start + page_size],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )

    def _collect_timeline_events(
        self,
        user_id: uuid.UUID,
        *,
        category: TimelineFilterCategory = "all",
        per_source_limit: int | None = None,
        precollected_ai_items: list[AiActivityItem] | None = None,
    ) -> list[TimelineEventItem]:
        events: list[TimelineEventItem] = []

        # 1. Explicit persisted non-derivable logs (renames, deletes, edits, conversions, folders)
        for log in self.repo.fetch_activity_logs(
            user_id,
            category=None if category == "all" else category,
            limit=per_source_limit,
        ):
            events.append(
                TimelineEventItem(
                    id=f"log-{log.id}",
                    event_type=log.event_type,
                    category=log.category,  # type: ignore[arg-type]
                    title=log.title,
                    description=log.description,
                    target_route=log.target_route,
                    document_id=log.document_id,
                    timestamp=_aware_dt(log.created_at),
                )
            )

        # 2. Documents uploaded or generated from existing documents table
        if category in ("all", "document"):
            for doc in self.repo.fetch_documents_for_timeline(
                user_id, limit=per_source_limit
            ):
                if doc.is_generated:
                    tool_label = (doc.source_tool or "tool").replace("_", " ")
                    events.append(
                        TimelineEventItem(
                            id=f"doc-{doc.id}",
                            event_type="document_generated",
                            category="document",
                            title=f"Generated {doc.original_filename}",
                            description=f"Saved output ({doc.page_count} page(s)) from {tool_label}.",
                            target_route="/documents",
                            document_id=doc.id,
                            timestamp=_aware_dt(doc.created_at),
                        )
                    )
                else:
                    events.append(
                        TimelineEventItem(
                            id=f"doc-{doc.id}",
                            event_type="document_uploaded",
                            category="document",
                            title=f"Uploaded {doc.original_filename}",
                            description=f"Uploaded PDF ({doc.page_count} page(s)) to your library.",
                            target_route="/documents",
                            document_id=doc.id,
                            timestamp=_aware_dt(doc.created_at),
                        )
                    )

        # 3. Derive AI domain events faithfully from existing domain tables
        ai_cat_map: dict[str, str] = {
            "ai_chat": "ai_chat",
            "research": "research_session",
            "translation": "translation",
            "workflow": "workflow_execution",
        }
        if precollected_ai_items is not None:
            ai_items = precollected_ai_items
        elif category == "all":
            ai_items = self._collect_ai_activities(
                user_id, activity_type="all", per_source_limit=per_source_limit
            )
        elif category in ai_cat_map:
            if category == "research":
                ai_items = self._collect_ai_activities(
                    user_id,
                    activity_type="research_session",
                    per_source_limit=per_source_limit,
                ) + self._collect_ai_activities(
                    user_id,
                    activity_type="research_report",
                    per_source_limit=per_source_limit,
                )
            elif category == "translation":
                ai_items = self._collect_ai_activities(
                    user_id,
                    activity_type="translation",
                    per_source_limit=per_source_limit,
                ) + self._collect_ai_activities(
                    user_id,
                    activity_type="document_analysis",
                    per_source_limit=per_source_limit,
                )
            else:
                ai_items = self._collect_ai_activities(
                    user_id,
                    activity_type=ai_cat_map[category],  # type: ignore[arg-type]
                    per_source_limit=per_source_limit,
                )
        else:
            ai_items = []

        for ai in ai_items:
            tl_cat = (
                "research"
                if ai.activity_type in ("research_session", "research_report")
                else "translation"
                if ai.activity_type in ("translation", "document_analysis")
                else "workflow"
                if ai.activity_type == "workflow_execution"
                else "ai_chat"
            )
            events.append(
                TimelineEventItem(
                    id=ai.id,
                    event_type=ai.activity_type,
                    category=tl_cat,  # type: ignore[arg-type]
                    title=ai.title,
                    description=ai.description,
                    status=ai.status,
                    target_route=ai.target_route,
                    timestamp=_aware_dt(ai.created_at),
                )
            )

        return events

    def list_timeline(
        self,
        *,
        current_user: User,
        category: TimelineFilterCategory = "all",
        sort_order: SortOrderOption = "desc",
        page: int = 1,
        page_size: int = 20,
    ) -> TimelineListResponse:
        events = self._collect_timeline_events(current_user.id, category=category)
        events.sort(
            key=lambda e: _aware_dt(e.timestamp),
            reverse=(sort_order == "desc"),
        )
        total = len(events)
        total_pages = math.ceil(total / page_size) if total > 0 else 0
        start = (page - 1) * page_size
        return TimelineListResponse(
            items=events[start : start + page_size],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )

    def get_overview(self, current_user: User) -> DashboardOverviewResponse:
        counts = self.repo.get_overview_counts(current_user.id)
        recent_docs = [
            DocumentResponse.model_validate(d)
            for d in self.repo.list_recent_documents(current_user.id, limit=5)
        ]
        recent_sessions = [
            RecentResearchSessionItem(**s)
            for s in self.repo.list_recent_research_sessions(current_user.id, limit=4)
        ]

        ai_items = self._collect_ai_activities(
            current_user.id, activity_type="all", per_source_limit=10
        )
        ai_items.sort(key=lambda x: _aware_dt(x.created_at), reverse=True)

        timeline_items = self._collect_timeline_events(
            current_user.id,
            category="all",
            per_source_limit=10,
            precollected_ai_items=ai_items,
        )
        timeline_items.sort(key=lambda x: _aware_dt(x.timestamp), reverse=True)

        return DashboardOverviewResponse(
            total_uploaded_documents=counts["total_uploaded_documents"],
            total_generated_documents=counts["total_generated_documents"],
            total_documents=counts["total_documents"],
            favorite_documents_count=counts["favorite_documents_count"],
            folders_count=counts["folders_count"],
            total_documents_processed=counts["total_documents_processed"],
            research_sessions_count=counts["research_sessions_count"],
            ai_chat_sessions_count=counts["ai_chat_sessions_count"],
            translation_history_count=counts["translation_history_count"],
            generated_reports_count=counts["generated_reports_count"],
            workflow_summary=WorkflowExecutionSummaryMetrics(
                total_workflows=counts["total_workflows"],
                enabled_workflows=counts["enabled_workflows"],
                total_executions=counts["total_executions"],
                completed_executions=counts["completed_executions"],
                failed_executions=counts["failed_executions"],
                running_executions=counts["running_executions"],
            ),
            recent_documents=recent_docs,
            recent_ai_activities=ai_items[:8],
            recent_research_sessions=recent_sessions,
            recent_timeline=timeline_items[:10],
        )
