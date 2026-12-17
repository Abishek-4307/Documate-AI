"""Data access repository for user-owned Document records."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.document import Document


class DocumentRepository:
    """Encapsulates user-scoped SQLAlchemy queries for Document records."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(
        self,
        *,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
        original_filename: str,
        stored_filename: str,
        storage_path: str,
        file_size: int,
        mime_type: str,
        page_count: int,
    ) -> Document:
        """Persist a new Document metadata record."""
        document = Document(
            id=document_id,
            user_id=user_id,
            original_filename=original_filename,
            stored_filename=stored_filename,
            storage_path=storage_path,
            file_size=file_size,
            mime_type=mime_type,
            page_count=page_count,
        )
        self.db.add(document)
        self.db.commit()
        self.db.refresh(document)
        return document

    def list_by_user(
        self,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 10,
    ) -> tuple[list[Document], int]:
        """Return paginated documents belonging exclusively to user_id and total count."""
        total = (
            self.db.scalar(
                select(func.count()).select_from(Document).where(Document.user_id == user_id)
            )
            or 0
        )

        offset = (page - 1) * page_size
        statement = (
            select(Document)
            .where(Document.user_id == user_id)
            .order_by(Document.created_at.desc())
            .offset(offset)
            .limit(page_size)
        )
        items = list(self.db.scalars(statement).all())
        return items, total

    def get_by_id_for_user(
        self,
        document_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> Document | None:
        """Fetch a single Document only when owned by user_id."""
        statement = select(Document).where(
            Document.id == document_id,
            Document.user_id == user_id,
        )
        return self.db.scalar(statement)

    def delete(self, document: Document) -> None:
        """Delete a Document record from the database."""
        self.db.delete(document)
        self.db.commit()
