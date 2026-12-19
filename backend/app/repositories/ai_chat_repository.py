"""User-scoped SQLAlchemy repository for AI indexing, vector chunks, and chat history."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models.ai_chat import (
    ChatMessage,
    ChatSession,
    DocumentChunk,
    DocumentIndexStatus,
    UserAiConfig,
)
from app.models.document import Document


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


class AiChatRepository:
    """Encapsulates user-scoped CRUD and persistence for AI PDF Chat."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_index_status(
        self,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> DocumentIndexStatus | None:
        """Fetch index status strictly scoped to user_id and document_id."""
        stmt = select(DocumentIndexStatus).where(
            DocumentIndexStatus.document_id == document_id,
            DocumentIndexStatus.user_id == user_id,
        )
        return self.db.scalar(stmt)

    def mark_index_failed(
        self,
        *,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
        document_sha256: str,
        embedding_provider: str,
        embedding_model: str,
        error_message: str,
    ) -> DocumentIndexStatus:
        """Record sanitized failure status without discarding previously valid chunks."""
        existing = self.get_index_status(document_id, user_id)
        safe_error = error_message[:500]
        if existing is None:
            record = DocumentIndexStatus(
                document_id=document_id,
                user_id=user_id,
                status="failed",
                document_sha256=document_sha256,
                chunk_count=0,
                ocr_pages_count=0,
                digital_pages_count=0,
                embedding_provider=embedding_provider,
                embedding_model=embedding_model,
                error_message=safe_error,
                indexed_at=None,
            )
            self.db.add(record)
        else:
            # Preserve ready status if valid chunks for the unchanged PDF still exist
            if not (
                existing.status == "ready"
                and existing.chunk_count > 0
                and existing.document_sha256 == document_sha256
            ):
                existing.status = "failed"
            existing.error_message = safe_error
            existing.updated_at = utc_now()
            record = existing
        self.db.commit()
        self.db.refresh(record)
        return record

    def replace_document_index(
        self,
        *,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
        document_sha256: str,
        digital_pages_count: int,
        ocr_pages_count: int,
        embedding_provider: str,
        embedding_model: str,
        chunk_rows: list[dict],
    ) -> DocumentIndexStatus:
        """Atomically replace chunks and mark document index ready after embeddings succeed."""
        now = utc_now()
        try:
            self.db.execute(
                delete(DocumentChunk).where(
                    DocumentChunk.document_id == document_id,
                    DocumentChunk.user_id == user_id,
                )
            )
            self.db.flush()

            new_chunks = [
                DocumentChunk(
                    document_id=document_id,
                    user_id=user_id,
                    chunk_index=row["chunk_index"],
                    page_number=row["page_number"],
                    page_end=row["page_end"],
                    source_type=row["source_type"],
                    document_filename=row["document_filename"],
                    content=row["content"],
                    char_count=row["char_count"],
                    content_hash=row["content_hash"],
                    document_sha256=document_sha256,
                    embedding_model=embedding_model,
                    embedding_dimensions=row["embedding_dimensions"],
                    embedding_vector=row["embedding_vector"],
                )
                for row in chunk_rows
            ]
            self.db.add_all(new_chunks)

            status_row = self.get_index_status(document_id, user_id)
            if status_row is None:
                status_row = DocumentIndexStatus(
                    document_id=document_id,
                    user_id=user_id,
                    status="ready",
                    document_sha256=document_sha256,
                    chunk_count=len(new_chunks),
                    ocr_pages_count=ocr_pages_count,
                    digital_pages_count=digital_pages_count,
                    embedding_provider=embedding_provider,
                    embedding_model=embedding_model,
                    error_message=None,
                    indexed_at=now,
                )
                self.db.add(status_row)
            else:
                status_row.status = "ready"
                status_row.document_sha256 = document_sha256
                status_row.chunk_count = len(new_chunks)
                status_row.ocr_pages_count = ocr_pages_count
                status_row.digital_pages_count = digital_pages_count
                status_row.embedding_provider = embedding_provider
                status_row.embedding_model = embedding_model
                status_row.error_message = None
                status_row.indexed_at = now
                status_row.updated_at = now

            self.db.commit()
            self.db.refresh(status_row)
            return status_row
        except Exception:
            self.db.rollback()
            raise

    def list_chunks_for_document(
        self,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> list[DocumentChunk]:
        """Return all stored chunks strictly scoped to user_id and document_id."""
        stmt = (
            select(DocumentChunk)
            .where(
                DocumentChunk.document_id == document_id,
                DocumentChunk.user_id == user_id,
            )
            .order_by(DocumentChunk.chunk_index.asc())
        )
        return list(self.db.scalars(stmt).all())

    def create_session(
        self,
        *,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        title: str,
    ) -> ChatSession:
        """Create and persist a new chat session bound to user_id and document_id."""
        session = ChatSession(
            user_id=user_id,
            document_id=document_id,
            title=title,
        )
        self.db.add(session)
        self.db.commit()
        self.db.refresh(session)
        return session

    def get_session_for_user(
        self,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> ChatSession | None:
        """Fetch a ChatSession only when owned by user_id."""
        stmt = select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.user_id == user_id,
        )
        return self.db.scalar(stmt)

    def list_sessions_for_user(
        self,
        user_id: uuid.UUID,
        *,
        document_id: uuid.UUID | None = None,
    ) -> list[tuple[ChatSession, str, int]]:
        """List owned chat sessions with document filename and message count."""
        msg_count_subq = (
            select(
                ChatMessage.session_id,
                func.count(ChatMessage.id).label("message_count"),
            )
            .group_by(ChatMessage.session_id)
            .subquery()
        )
        stmt = (
            select(
                ChatSession,
                Document.original_filename,
                func.coalesce(msg_count_subq.c.message_count, 0),
            )
            .join(Document, Document.id == ChatSession.document_id)
            .outerjoin(msg_count_subq, msg_count_subq.c.session_id == ChatSession.id)
            .where(ChatSession.user_id == user_id)
        )
        if document_id is not None:
            stmt = stmt.where(ChatSession.document_id == document_id)

        stmt = stmt.order_by(ChatSession.updated_at.desc())
        rows = self.db.execute(stmt).all()
        return [(row[0], row[1], int(row[2])) for row in rows]

    def list_messages_for_session(
        self,
        session_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> list[ChatMessage]:
        """Return ordered messages strictly for an owned session."""
        stmt = (
            select(ChatMessage)
            .where(
                ChatMessage.session_id == session_id,
                ChatMessage.user_id == user_id,
            )
            .order_by(ChatMessage.created_at.asc())
        )
        return list(self.db.scalars(stmt).all())

    def append_qa_messages(
        self,
        *,
        session: ChatSession,
        user_id: uuid.UUID,
        question: str,
        answer: str,
        citations: list[dict],
        model_used: str | None,
        insufficient_evidence: bool,
        auto_title: str | None = None,
    ) -> tuple[ChatMessage, ChatMessage]:
        """Persist user question and grounded assistant response in a single commit."""
        try:
            user_msg = ChatMessage(
                session_id=session.id,
                user_id=user_id,
                role="user",
                content=question,
                citations=None,
                model_used=None,
                insufficient_evidence=False,
            )
            assistant_msg = ChatMessage(
                session_id=session.id,
                user_id=user_id,
                role="assistant",
                content=answer,
                citations=citations,
                model_used=model_used,
                insufficient_evidence=insufficient_evidence,
            )
            self.db.add(user_msg)
            self.db.add(assistant_msg)
            if auto_title and session.title == "New PDF Chat":
                session.title = auto_title[:200]
            session.updated_at = utc_now()
            self.db.commit()
            self.db.refresh(user_msg)
            self.db.refresh(assistant_msg)
            self.db.refresh(session)
            return user_msg, assistant_msg
        except Exception:
            self.db.rollback()
            raise

    def delete_session(self, session: ChatSession) -> None:
        """Delete a chat session and its messages without touching the Document record."""
        self.db.delete(session)
        self.db.commit()

    def get_user_ai_config(self, user_id: uuid.UUID) -> UserAiConfig | None:
        """Fetch encrypted BYOK configuration belonging strictly to user_id."""
        stmt = select(UserAiConfig).where(UserAiConfig.user_id == user_id)
        return self.db.scalar(stmt)

    def upsert_user_ai_config(
        self,
        *,
        user_id: uuid.UUID,
        provider: str,
        encrypted_api_key: str,
        key_hint: str,
    ) -> UserAiConfig:
        """Create or replace user_id's encrypted AI API key record."""
        existing = self.get_user_ai_config(user_id)
        now = utc_now()
        try:
            if existing is None:
                record = UserAiConfig(
                    user_id=user_id,
                    provider=provider,
                    encrypted_api_key=encrypted_api_key,
                    key_hint=key_hint,
                )
                self.db.add(record)
            else:
                existing.provider = provider
                existing.encrypted_api_key = encrypted_api_key
                existing.key_hint = key_hint
                existing.updated_at = now
                record = existing
            self.db.commit()
            self.db.refresh(record)
            return record
        except Exception:
            self.db.rollback()
            raise

    def delete_user_ai_config(self, user_id: uuid.UUID) -> bool:
        """Delete the stored BYOK API key record for user_id if present."""
        existing = self.get_user_ai_config(user_id)
        if existing is None:
            return False
        self.db.delete(existing)
        self.db.commit()
        return True
