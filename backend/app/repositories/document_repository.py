"""Data access repository for user-owned Document records."""

from datetime import date, datetime, time, timezone
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models.document import Document
from app.schemas.document import (
    DocumentFileTypeFilter,
    DocumentOriginFilter,
    DocumentSortByOption,
    DocumentSortOrderOption,
)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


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
        is_generated: bool = False,
        source_tool: str | None = None,
        folder_id: uuid.UUID | None = None,
        is_favorite: bool = False,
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
            is_generated=is_generated,
            source_tool=source_tool,
            folder_id=folder_id,
            is_favorite=is_favorite,
        )
        self.db.add(document)
        self.db.commit()
        return self.get_by_id_for_user(document.id, user_id) or document

    def list_by_user(
        self,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 10,
        *,
        search: str | None = None,
        file_type: DocumentFileTypeFilter = "all",
        origin: DocumentOriginFilter = "all",
        favorites_only: bool = False,
        folder_id: uuid.UUID | None = None,
        root_only: bool = False,
        date_from: date | None = None,
        date_to: date | None = None,
        sort_by: DocumentSortByOption = "created_at",
        sort_order: DocumentSortOrderOption = "desc",
    ) -> tuple[list[Document], int]:
        """Return filtered, sorted, paginated documents belonging exclusively to user_id."""
        filters = [Document.user_id == user_id]

        if search and search.strip():
            esc = _escape_like(search.strip().lower())
            filters.append(
                func.lower(Document.original_filename).like(f"%{esc}%", escape="\\")
            )

        if file_type == "pdf":
            filters.append(Document.mime_type == "application/pdf")
        elif file_type == "archive":
            filters.append(Document.mime_type.in_(["application/zip", "application/x-zip-compressed"]))
        elif file_type == "image":
            filters.append(Document.mime_type.like("image/%"))

        if origin == "uploaded":
            filters.append(Document.is_generated.is_(False))
        elif origin == "generated":
            filters.append(Document.is_generated.is_(True))

        if favorites_only:
            filters.append(Document.is_favorite.is_(True))

        if root_only:
            filters.append(Document.folder_id.is_(None))
        elif folder_id is not None:
            filters.append(Document.folder_id == folder_id)

        if date_from is not None:
            start_dt = datetime.combine(date_from, time.min, tzinfo=timezone.utc)
            filters.append(Document.created_at >= start_dt)

        if date_to is not None:
            end_dt = datetime.combine(date_to, time.max, tzinfo=timezone.utc)
            filters.append(Document.created_at <= end_dt)

        total = int(
            self.db.scalar(select(func.count()).select_from(Document).where(*filters))
            or 0
        )

        sort_column = (
            Document.file_size
            if sort_by == "file_size"
            else func.lower(Document.original_filename)
            if sort_by == "original_filename"
            else Document.created_at
        )
        order_expr = sort_column.asc() if sort_order == "asc" else sort_column.desc()

        offset = (page - 1) * page_size
        statement = (
            select(Document)
            .options(selectinload(Document.folder))
            .where(*filters)
            .order_by(order_expr, Document.created_at.desc())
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
        statement = (
            select(Document)
            .options(selectinload(Document.folder))
            .execution_options(populate_existing=True)
            .where(
                Document.id == document_id,
                Document.user_id == user_id,
            )
        )
        return self.db.scalar(statement)

    def update(self, document: Document) -> Document:
        """Persist updates to an owned Document record."""
        self.db.commit()
        return self.get_by_id_for_user(document.id, document.user_id) or document

    def delete(self, document: Document) -> None:
        """Delete a Document record from the database."""
        self.db.delete(document)
        self.db.commit()
