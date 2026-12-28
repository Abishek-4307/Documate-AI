"""User-scoped SQLAlchemy 2.0 repository for Phase 15 Dashboard, Folders, AI History & Timeline."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import distinct, func, select, update
from sqlalchemy.orm import Session, selectinload

from app.models.ai_chat import ChatSession, DocumentIndexStatus
from app.models.ai_research import (
    ResearchMessage,
    ResearchSession,
    ResearchSessionDocument,
)
from app.models.ai_translation_history import TranslationHistoryRecord
from app.models.ai_workflow import AiWorkflow, WorkflowExecution
from app.models.dashboard import DocumentFolder, UserActivityLog
from app.models.document import Document


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


class DashboardRepository:
    """Queries user-owned folders, dashboard aggregates, AI history, and activity timeline."""

    def __init__(self, db: Session) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Personal Folder Management
    # ------------------------------------------------------------------

    def get_folder_for_user(
        self,
        folder_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> DocumentFolder | None:
        return self.db.scalar(
            select(DocumentFolder).where(
                DocumentFolder.id == folder_id,
                DocumentFolder.user_id == user_id,
            )
        )

    def find_folder_by_name_ci(
        self,
        *,
        user_id: uuid.UUID,
        name: str,
        exclude_folder_id: uuid.UUID | None = None,
    ) -> DocumentFolder | None:
        stmt = select(DocumentFolder).where(
            DocumentFolder.user_id == user_id,
            func.lower(DocumentFolder.name) == name.strip().lower(),
        )
        if exclude_folder_id is not None:
            stmt = stmt.where(DocumentFolder.id != exclude_folder_id)
        return self.db.scalar(stmt)

    def create_folder(self, *, user_id: uuid.UUID, name: str) -> DocumentFolder:
        now = utc_now()
        folder = DocumentFolder(
            user_id=user_id,
            name=name,
            created_at=now,
            updated_at=now,
        )
        self.db.add(folder)
        self.db.commit()
        self.db.refresh(folder)
        return folder

    def list_folders_with_counts(
        self,
        user_id: uuid.UUID,
    ) -> list[tuple[DocumentFolder, int]]:
        """List all user folders alongside document counts in a single grouped SQL query."""
        count_sub = (
            select(
                Document.folder_id.label("folder_id"),
                func.count(Document.id).label("doc_count"),
            )
            .where(Document.user_id == user_id, Document.folder_id.is_not(None))
            .group_by(Document.folder_id)
            .subquery()
        )
        stmt = (
            select(
                DocumentFolder,
                func.coalesce(count_sub.c.doc_count, 0).label("doc_count"),
            )
            .outerjoin(count_sub, DocumentFolder.id == count_sub.c.folder_id)
            .where(DocumentFolder.user_id == user_id)
            .order_by(func.lower(DocumentFolder.name).asc())
        )
        rows = self.db.execute(stmt).all()
        return [(row[0], int(row[1] or 0)) for row in rows]

    def rename_folder(self, folder: DocumentFolder, name: str) -> DocumentFolder:
        folder.name = name
        folder.updated_at = utc_now()
        self.db.commit()
        self.db.refresh(folder)
        return folder

    def delete_folder_preserving_docs(
        self,
        *,
        folder: DocumentFolder,
        user_id: uuid.UUID,
    ) -> int:
        """Unassign documents back to root (folder_id=None) then delete folder cleanly."""
        try:
            res = self.db.execute(
                update(Document)
                .where(
                    Document.user_id == user_id,
                    Document.folder_id == folder.id,
                )
                .values(folder_id=None, updated_at=utc_now())
            )
            moved_count = int(res.rowcount or 0)
            self.db.delete(folder)
            self.db.commit()
            return moved_count
        except Exception:
            self.db.rollback()
            raise

    def move_documents_to_folder(
        self,
        *,
        user_id: uuid.UUID,
        document_ids: list[uuid.UUID],
        target_folder_id: uuid.UUID | None,
    ) -> list[Document]:
        """Assign owned documents atomically to target_folder_id (or root when None)."""
        owned = list(
            self.db.scalars(
                select(Document).where(
                    Document.user_id == user_id,
                    Document.id.in_(document_ids),
                )
            ).all()
        )
        if len(owned) != len(document_ids):
            return []

        now = utc_now()
        for doc in owned:
            doc.folder_id = target_folder_id
            doc.updated_at = now
        self.db.commit()

        return list(
            self.db.scalars(
                select(Document)
                .options(selectinload(Document.folder))
                .execution_options(populate_existing=True)
                .where(
                    Document.user_id == user_id,
                    Document.id.in_(document_ids),
                )
            ).all()
        )

    # ------------------------------------------------------------------
    # Dashboard Aggregate Statistics (Zero N+1)
    # ------------------------------------------------------------------

    def get_overview_counts(self, user_id: uuid.UUID) -> dict[str, int]:
        total_docs = int(
            self.db.scalar(
                select(func.count()).select_from(Document).where(Document.user_id == user_id)
            )
            or 0
        )
        generated_docs = int(
            self.db.scalar(
                select(func.count())
                .select_from(Document)
                .where(Document.user_id == user_id, Document.is_generated.is_(True))
            )
            or 0
        )
        uploaded_docs = max(0, total_docs - generated_docs)

        fav_docs = int(
            self.db.scalar(
                select(func.count())
                .select_from(Document)
                .where(Document.user_id == user_id, Document.is_favorite.is_(True))
            )
            or 0
        )
        folders_count = int(
            self.db.scalar(
                select(func.count())
                .select_from(DocumentFolder)
                .where(DocumentFolder.user_id == user_id)
            )
            or 0
        )

        # Reliably processed documents: generated docs OR ready index status OR analyzed/researched docs
        ready_doc_ids = select(DocumentIndexStatus.document_id).where(
            DocumentIndexStatus.user_id == user_id,
            DocumentIndexStatus.status == "ready",
        )
        trans_source_ids = select(TranslationHistoryRecord.document_id).where(
            TranslationHistoryRecord.user_id == user_id,
            TranslationHistoryRecord.document_id.is_not(None),
        )
        research_doc_ids = select(ResearchSessionDocument.document_id).where(
            ResearchSessionDocument.user_id == user_id,
        )
        processed_count = int(
            self.db.scalar(
                select(func.count(distinct(Document.id))).where(
                    Document.user_id == user_id,
                    (
                        Document.is_generated.is_(True)
                        | Document.id.in_(ready_doc_ids)
                        | Document.id.in_(trans_source_ids)
                        | Document.id.in_(research_doc_ids)
                    ),
                )
            )
            or 0
        )

        research_sessions_count = int(
            self.db.scalar(
                select(func.count())
                .select_from(ResearchSession)
                .where(ResearchSession.user_id == user_id)
            )
            or 0
        )
        ai_chat_sessions_count = int(
            self.db.scalar(
                select(func.count())
                .select_from(ChatSession)
                .where(ChatSession.user_id == user_id)
            )
            or 0
        )
        translation_history_count = int(
            self.db.scalar(
                select(func.count())
                .select_from(TranslationHistoryRecord)
                .where(TranslationHistoryRecord.user_id == user_id)
            )
            or 0
        )
        generated_reports_count = int(
            self.db.scalar(
                select(func.count())
                .select_from(ResearchMessage)
                .where(
                    ResearchMessage.user_id == user_id,
                    ResearchMessage.role == "report",
                )
            )
            or 0
        )

        total_workflows = int(
            self.db.scalar(
                select(func.count())
                .select_from(AiWorkflow)
                .where(AiWorkflow.user_id == user_id)
            )
            or 0
        )
        enabled_workflows = int(
            self.db.scalar(
                select(func.count())
                .select_from(AiWorkflow)
                .where(AiWorkflow.user_id == user_id, AiWorkflow.is_enabled.is_(True))
            )
            or 0
        )
        exec_status_rows = self.db.execute(
            select(WorkflowExecution.status, func.count(WorkflowExecution.id))
            .where(WorkflowExecution.user_id == user_id)
            .group_by(WorkflowExecution.status)
        ).all()
        exec_counts = {row[0]: int(row[1]) for row in exec_status_rows}
        total_executions = sum(exec_counts.values())

        return {
            "total_uploaded_documents": uploaded_docs,
            "total_generated_documents": generated_docs,
            "total_documents": total_docs,
            "favorite_documents_count": fav_docs,
            "folders_count": folders_count,
            "total_documents_processed": processed_count,
            "research_sessions_count": research_sessions_count,
            "ai_chat_sessions_count": ai_chat_sessions_count,
            "translation_history_count": translation_history_count,
            "generated_reports_count": generated_reports_count,
            "total_workflows": total_workflows,
            "enabled_workflows": enabled_workflows,
            "total_executions": total_executions,
            "completed_executions": exec_counts.get("completed", 0),
            "failed_executions": exec_counts.get("failed", 0),
            "running_executions": exec_counts.get("running", 0)
            + exec_counts.get("pending", 0),
        }

    def list_recent_documents(self, user_id: uuid.UUID, limit: int = 5) -> list[Document]:
        return list(
            self.db.scalars(
                select(Document)
                .options(selectinload(Document.folder))
                .where(Document.user_id == user_id)
                .order_by(Document.created_at.desc())
                .limit(limit)
            ).all()
        )

    def list_recent_research_sessions(
        self, user_id: uuid.UUID, limit: int = 4
    ) -> list[dict]:
        sessions = list(
            self.db.scalars(
                select(ResearchSession)
                .where(ResearchSession.user_id == user_id)
                .order_by(ResearchSession.last_activity_at.desc())
                .limit(limit)
            ).all()
        )
        if not sessions:
            return []

        sids = [s.id for s in sessions]
        doc_rows = self.db.execute(
            select(
                ResearchSessionDocument.session_id,
                func.count(ResearchSessionDocument.id),
            )
            .where(ResearchSessionDocument.session_id.in_(sids))
            .group_by(ResearchSessionDocument.session_id)
        ).all()
        doc_map = {r[0]: int(r[1]) for r in doc_rows}

        msg_rows = self.db.execute(
            select(ResearchMessage.session_id, func.count(ResearchMessage.id))
            .where(
                ResearchMessage.session_id.in_(sids),
                ResearchMessage.role.in_(["user", "assistant"]),
            )
            .group_by(ResearchMessage.session_id)
        ).all()
        msg_map = {r[0]: int(r[1]) for r in msg_rows}

        return [
            {
                "id": s.id,
                "title": s.title,
                "status": s.status,
                "document_count": doc_map.get(s.id, 0),
                "message_count": msg_map.get(s.id, 0),
                "last_activity_at": s.last_activity_at,
            }
            for s in sessions
        ]

    # ------------------------------------------------------------------
    # Source Queries for Unified AI History & Unified Timeline
    # ------------------------------------------------------------------

    def fetch_ai_chat_sessions(
        self, user_id: uuid.UUID, *, limit: int | None = None
    ) -> list[tuple[ChatSession, str | None]]:
        stmt = (
            select(ChatSession, Document.original_filename)
            .outerjoin(Document, ChatSession.document_id == Document.id)
            .where(ChatSession.user_id == user_id)
            .order_by(ChatSession.updated_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        rows = self.db.execute(stmt).all()
        return [(row[0], row[1]) for row in rows]

    def fetch_research_sessions(
        self, user_id: uuid.UUID, *, limit: int | None = None
    ) -> list[ResearchSession]:
        stmt = (
            select(ResearchSession)
            .where(ResearchSession.user_id == user_id)
            .order_by(ResearchSession.created_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        return list(self.db.scalars(stmt).all())

    def fetch_research_reports(
        self, user_id: uuid.UUID, *, limit: int | None = None
    ) -> list[tuple[ResearchMessage, str | None]]:
        stmt = (
            select(ResearchMessage, ResearchSession.title)
            .outerjoin(ResearchSession, ResearchMessage.session_id == ResearchSession.id)
            .where(
                ResearchMessage.user_id == user_id,
                ResearchMessage.role == "report",
            )
            .order_by(ResearchMessage.created_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        rows = self.db.execute(stmt).all()
        return [(row[0], row[1]) for row in rows]

    def fetch_translation_records(
        self,
        user_id: uuid.UUID,
        *,
        operation_types: list[str] | None = None,
        limit: int | None = None,
    ) -> list[TranslationHistoryRecord]:
        filters = [TranslationHistoryRecord.user_id == user_id]
        if operation_types:
            filters.append(TranslationHistoryRecord.operation_type.in_(operation_types))
        stmt = (
            select(TranslationHistoryRecord)
            .where(*filters)
            .order_by(TranslationHistoryRecord.created_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        return list(self.db.scalars(stmt).all())

    def fetch_workflow_executions(
        self, user_id: uuid.UUID, *, limit: int | None = None
    ) -> list[WorkflowExecution]:
        stmt = (
            select(WorkflowExecution)
            .where(WorkflowExecution.user_id == user_id)
            .order_by(WorkflowExecution.created_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        return list(self.db.scalars(stmt).all())

    def fetch_documents_for_timeline(
        self, user_id: uuid.UUID, *, limit: int | None = None
    ) -> list[Document]:
        stmt = (
            select(Document)
            .where(Document.user_id == user_id)
            .order_by(Document.created_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        return list(self.db.scalars(stmt).all())

    def fetch_activity_logs(
        self,
        user_id: uuid.UUID,
        *,
        category: str | None = None,
        limit: int | None = None,
    ) -> list[UserActivityLog]:
        filters = [UserActivityLog.user_id == user_id]
        if category and category != "all":
            filters.append(UserActivityLog.category == category)
        stmt = (
            select(UserActivityLog)
            .where(*filters)
            .order_by(UserActivityLog.created_at.desc())
        )
        if limit is not None:
            stmt = stmt.limit(limit)
        return list(self.db.scalars(stmt).all())
