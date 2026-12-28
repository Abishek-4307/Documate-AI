"""User-scoped SQLAlchemy 2.0 repository for Phase 14 Multi-Document Research."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models.ai_chat import DocumentChunk, DocumentIndexStatus
from app.models.ai_research import (
    ResearchMessage,
    ResearchSession,
    ResearchSessionDocument,
)
from app.models.document import Document


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


class AiResearchRepository:
    """Encapsulates strictly user-scoped persistence for Multi-Document Research."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_owned_documents_by_ids(
        self,
        *,
        user_id: uuid.UUID,
        document_ids: list[uuid.UUID],
    ) -> dict[uuid.UUID, Document]:
        """Return mapping of owned Document records for candidate IDs."""
        if not document_ids:
            return {}
        stmt = select(Document).where(
            Document.user_id == user_id,
            Document.id.in_(list(set(document_ids))),
        )
        docs = list(self.db.scalars(stmt).all())
        return {doc.id: doc for doc in docs}

    def existing_owned_document_ids(
        self,
        *,
        user_id: uuid.UUID,
        candidate_ids: set[uuid.UUID],
    ) -> set[uuid.UUID]:
        """Return subset of candidate_ids currently existing and owned by user_id."""
        if not candidate_ids:
            return set()
        stmt = select(Document.id).where(
            Document.user_id == user_id,
            Document.id.in_(list(candidate_ids)),
        )
        return set(self.db.scalars(stmt).all())

    def create_session_with_documents(
        self,
        *,
        user_id: uuid.UUID,
        title: str,
        document_ids: list[uuid.UUID],
    ) -> ResearchSession:
        """Create a ResearchSession and its ResearchSessionDocument rows atomically."""
        now = utc_now()
        try:
            session = ResearchSession(
                user_id=user_id,
                title=title,
                status="active",
                created_at=now,
                updated_at=now,
                last_activity_at=now,
            )
            self.db.add(session)
            self.db.flush()

            links = [
                ResearchSessionDocument(
                    session_id=session.id,
                    document_id=doc_id,
                    user_id=user_id,
                    added_at=now,
                )
                for doc_id in document_ids
            ]
            self.db.add_all(links)
            self.db.commit()
            self.db.refresh(session)
            return session
        except Exception:
            self.db.rollback()
            raise

    def get_session_for_user(
        self,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> ResearchSession | None:
        """Fetch a ResearchSession only when owned by user_id."""
        stmt = select(ResearchSession).where(
            ResearchSession.id == session_id,
            ResearchSession.user_id == user_id,
        )
        return self.db.scalar(stmt)

    def list_sessions_for_user(
        self,
        *,
        user_id: uuid.UUID,
        page: int,
        page_size: int,
        document_id: uuid.UUID | None = None,
        status_filter: str | None = None,
    ) -> tuple[list[ResearchSession], int]:
        """List paginated research sessions scoped strictly to user_id."""
        filters = [ResearchSession.user_id == user_id]
        if status_filter is not None:
            filters.append(ResearchSession.status == status_filter)
        if document_id is not None:
            attached_subq = (
                select(ResearchSessionDocument.session_id)
                .where(
                    ResearchSessionDocument.user_id == user_id,
                    ResearchSessionDocument.document_id == document_id,
                )
            )
            filters.append(ResearchSession.id.in_(attached_subq))

        count_stmt = select(func.count()).select_from(ResearchSession).where(*filters)
        total = int(self.db.scalar(count_stmt) or 0)

        offset = (page - 1) * page_size
        list_stmt = (
            select(ResearchSession)
            .where(*filters)
            .order_by(
                ResearchSession.last_activity_at.desc(),
                ResearchSession.created_at.desc(),
            )
            .offset(offset)
            .limit(page_size)
        )
        items = list(self.db.scalars(list_stmt).all())
        return items, total

    def get_session_counts(
        self,
        *,
        user_id: uuid.UUID,
        session_ids: list[uuid.UUID],
    ) -> tuple[dict[uuid.UUID, int], dict[uuid.UUID, int], dict[uuid.UUID, int]]:
        """Return (doc_counts, ready_doc_counts, msg_counts) for owned session IDs."""
        if not session_ids:
            return {}, {}, {}

        doc_rows = self.db.execute(
            select(
                ResearchSessionDocument.session_id,
                func.count(ResearchSessionDocument.id),
            )
            .where(
                ResearchSessionDocument.user_id == user_id,
                ResearchSessionDocument.session_id.in_(session_ids),
            )
            .group_by(ResearchSessionDocument.session_id)
        ).all()
        doc_counts = {row[0]: int(row[1]) for row in doc_rows}

        ready_rows = self.db.execute(
            select(
                ResearchSessionDocument.session_id,
                func.count(ResearchSessionDocument.id),
            )
            .join(
                DocumentIndexStatus,
                DocumentIndexStatus.document_id == ResearchSessionDocument.document_id,
            )
            .where(
                ResearchSessionDocument.user_id == user_id,
                ResearchSessionDocument.session_id.in_(session_ids),
                DocumentIndexStatus.user_id == user_id,
                DocumentIndexStatus.status == "ready",
                DocumentIndexStatus.chunk_count > 0,
            )
            .group_by(ResearchSessionDocument.session_id)
        ).all()
        ready_counts = {row[0]: int(row[1]) for row in ready_rows}

        msg_rows = self.db.execute(
            select(
                ResearchMessage.session_id,
                func.count(ResearchMessage.id),
            )
            .where(
                ResearchMessage.user_id == user_id,
                ResearchMessage.session_id.in_(session_ids),
                ResearchMessage.role.in_(("user", "assistant")),
            )
            .group_by(ResearchMessage.session_id)
        ).all()
        msg_counts = {row[0]: int(row[1]) for row in msg_rows}

        return doc_counts, ready_counts, msg_counts

    def list_session_documents(
        self,
        *,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> list[tuple[ResearchSessionDocument, Document, DocumentIndexStatus | None]]:
        """Return ordered attached documents alongside their live DocumentIndexStatus."""
        stmt = (
            select(ResearchSessionDocument, Document, DocumentIndexStatus)
            .join(Document, Document.id == ResearchSessionDocument.document_id)
            .outerjoin(
                DocumentIndexStatus,
                (DocumentIndexStatus.document_id == Document.id)
                & (DocumentIndexStatus.user_id == user_id),
            )
            .where(
                ResearchSessionDocument.session_id == session_id,
                ResearchSessionDocument.user_id == user_id,
                Document.user_id == user_id,
            )
            .order_by(ResearchSessionDocument.added_at.asc())
        )
        return list(self.db.execute(stmt).all())

    def attach_documents(
        self,
        *,
        session: ResearchSession,
        user_id: uuid.UUID,
        document_ids: list[uuid.UUID],
    ) -> list[uuid.UUID]:
        """Attach non-duplicate document links to an owned session and return newly added IDs."""
        existing_stmt = select(ResearchSessionDocument.document_id).where(
            ResearchSessionDocument.session_id == session.id,
            ResearchSessionDocument.user_id == user_id,
        )
        existing_ids = set(self.db.scalars(existing_stmt).all())
        to_add = [doc_id for doc_id in document_ids if doc_id not in existing_ids]
        if not to_add:
            return []

        now = utc_now()
        try:
            self.db.add_all(
                [
                    ResearchSessionDocument(
                        session_id=session.id,
                        document_id=doc_id,
                        user_id=user_id,
                        added_at=now,
                    )
                    for doc_id in to_add
                ]
            )
            session.updated_at = now
            session.last_activity_at = now
            self.db.commit()
            self.db.refresh(session)
            return to_add
        except Exception:
            self.db.rollback()
            raise

    def detach_document(
        self,
        *,
        session: ResearchSession,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> bool:
        """Remove a single document link from an owned session without deleting the Document."""
        stmt = delete(ResearchSessionDocument).where(
            ResearchSessionDocument.session_id == session.id,
            ResearchSessionDocument.document_id == document_id,
            ResearchSessionDocument.user_id == user_id,
        )
        res = self.db.execute(stmt)
        if (res.rowcount or 0) == 0:
            self.db.rollback()
            return False
        now = utc_now()
        session.updated_at = now
        session.last_activity_at = now
        self.db.commit()
        self.db.refresh(session)
        return True

    def update_session(
        self,
        *,
        session: ResearchSession,
        title: str | None = None,
        status_value: str | None = None,
    ) -> ResearchSession:
        """Update permitted mutable fields of an owned research session."""
        if title is not None:
            session.title = title
        if status_value is not None:
            session.status = status_value
        session.updated_at = utc_now()
        self.db.commit()
        self.db.refresh(session)
        return session

    def delete_session(self, session: ResearchSession) -> None:
        """Delete session, links, and messages without deleting underlying Documents."""
        self.db.delete(session)
        self.db.commit()

    def list_chunks_for_documents(
        self,
        *,
        document_ids: list[uuid.UUID],
        user_id: uuid.UUID,
    ) -> list[DocumentChunk]:
        """Load persisted DocumentChunk rows strictly scoped to user_id and authorized docs."""
        if not document_ids:
            return []
        stmt = (
            select(DocumentChunk)
            .where(
                DocumentChunk.user_id == user_id,
                DocumentChunk.document_id.in_(list(set(document_ids))),
            )
            .order_by(
                DocumentChunk.document_id.asc(),
                DocumentChunk.chunk_index.asc(),
            )
        )
        return list(self.db.scalars(stmt).all())

    def list_messages_paginated(
        self,
        *,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 20,
        sort_order: str = "asc",
    ) -> tuple[list[ResearchMessage], int]:
        """Return paginated ResearchMessage history strictly for an owned session."""
        total = int(
            self.db.scalar(
                select(func.count())
                .select_from(ResearchMessage)
                .where(
                    ResearchMessage.session_id == session_id,
                    ResearchMessage.user_id == user_id,
                    ResearchMessage.role.in_(("user", "assistant")),
                )
            )
            or 0
        )
        order_col = (
            ResearchMessage.created_at.desc()
            if sort_order == "desc"
            else ResearchMessage.created_at.asc()
        )
        offset = (page - 1) * page_size
        stmt = (
            select(ResearchMessage)
            .where(
                ResearchMessage.session_id == session_id,
                ResearchMessage.user_id == user_id,
                ResearchMessage.role.in_(("user", "assistant")),
            )
            .order_by(order_col)
            .offset(offset)
            .limit(page_size)
        )
        return list(self.db.scalars(stmt).all()), total

    def list_recent_messages(
        self,
        *,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
        limit: int,
    ) -> list[ResearchMessage]:
        """Return up to `limit` most recent messages ordered oldest-to-newest for LLM context."""
        if limit <= 0:
            return []
        stmt = (
            select(ResearchMessage)
            .where(
                ResearchMessage.session_id == session_id,
                ResearchMessage.user_id == user_id,
                ResearchMessage.role.in_(("user", "assistant")),
            )
            .order_by(ResearchMessage.created_at.desc())
            .limit(limit)
        )
        rows = list(self.db.scalars(stmt).all())
        rows.reverse()
        return rows

    def append_qa_messages(
        self,
        *,
        session: ResearchSession,
        user_id: uuid.UUID,
        question: str,
        answer: str,
        citations: list[dict],
        response_metadata: dict | None,
        model_used: str | None,
        insufficient_evidence: bool,
        auto_title: str | None = None,
    ) -> tuple[ResearchMessage, ResearchMessage]:
        """Persist user question and synthesized assistant response atomically."""
        now = utc_now()
        try:
            user_msg = ResearchMessage(
                session_id=session.id,
                user_id=user_id,
                role="user",
                content=question,
                citations=None,
                response_metadata=None,
                model_used=None,
                insufficient_evidence=False,
                created_at=now,
            )
            assistant_msg = ResearchMessage(
                session_id=session.id,
                user_id=user_id,
                role="assistant",
                content=answer,
                citations=citations,
                response_metadata=response_metadata,
                model_used=model_used,
                insufficient_evidence=insufficient_evidence,
                created_at=now,
            )
            self.db.add(user_msg)
            self.db.add(assistant_msg)
            if auto_title and session.title == "New Research Session":
                session.title = auto_title[:200]
            session.updated_at = now
            session.last_activity_at = now
            self.db.commit()
            self.db.refresh(user_msg)
            self.db.refresh(assistant_msg)
            self.db.refresh(session)
            return user_msg, assistant_msg
        except Exception:
            self.db.rollback()
            raise

    def persist_generated_report_atomic(
        self,
        *,
        session: ResearchSession,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        original_filename: str,
        stored_filename: str,
        storage_path: str,
        file_size: int,
        page_count: int,
        summary_text: str,
        citations: list[dict],
        response_metadata: dict,
        model_used: str | None,
        insufficient_evidence: bool,
    ) -> tuple[Document, ResearchMessage]:
        """Persist generated Document record and session report record in one atomic transaction."""
        now = utc_now()
        try:
            doc = Document(
                id=document_id,
                user_id=user_id,
                original_filename=original_filename,
                stored_filename=stored_filename,
                storage_path=storage_path,
                file_size=file_size,
                mime_type="application/pdf",
                page_count=page_count,
                is_generated=True,
                source_tool="ai_report",
            )
            self.db.add(doc)
            self.db.flush()

            report_record = ResearchMessage(
                session_id=session.id,
                user_id=user_id,
                role="report",
                content=summary_text,
                citations=citations,
                response_metadata=response_metadata,
                model_used=model_used,
                insufficient_evidence=insufficient_evidence,
                created_at=now,
            )
            self.db.add(report_record)
            session.updated_at = now
            session.last_activity_at = now
            self.db.commit()
            self.db.refresh(doc)
            self.db.refresh(report_record)
            self.db.refresh(session)
            return doc, report_record
        except Exception:
            self.db.rollback()
            raise

    def list_reports_paginated(
        self,
        *,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[ResearchMessage], int]:
        """Return paginated generated-report records for an owned research session."""
        total = int(
            self.db.scalar(
                select(func.count())
                .select_from(ResearchMessage)
                .where(
                    ResearchMessage.session_id == session_id,
                    ResearchMessage.user_id == user_id,
                    ResearchMessage.role == "report",
                )
            )
            or 0
        )
        offset = (page - 1) * page_size
        stmt = (
            select(ResearchMessage)
            .where(
                ResearchMessage.session_id == session_id,
                ResearchMessage.user_id == user_id,
                ResearchMessage.role == "report",
            )
            .order_by(ResearchMessage.created_at.desc())
            .offset(offset)
            .limit(page_size)
        )
        return list(self.db.scalars(stmt).all()), total
