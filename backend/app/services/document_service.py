"""Business logic coordinating PDF validation, storage, and database persistence."""

from datetime import date, datetime, timezone
import logging
import math
from pathlib import Path
from urllib.parse import quote
import uuid

from fastapi import HTTPException, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.document import Document
from app.models.user import User
from app.repositories.dashboard_repository import DashboardRepository
from app.repositories.document_repository import DocumentRepository
from app.schemas.document import (
    DocumentFileTypeFilter,
    DocumentListResponse,
    DocumentOriginFilter,
    DocumentResponse,
    DocumentSortByOption,
    DocumentSortOrderOption,
    MultiUploadItemResult,
    MultiUploadResponse,
    UpdateDocumentRequest,
)
from app.services.activity_recorder import record_activity_safe
from app.services.storage_service import (
    DocumentStorageBackend,
    LocalDocumentStorage,
    get_document_storage,
)
from app.utils.pdf_validator import read_and_validate_pdf

logger = logging.getLogger(__name__)


class DocumentService:
    """Handles upload, listing, retrieval, download, and deletion of user PDFs."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
    ) -> None:
        self.repo = DocumentRepository(db)
        self.storage = storage or get_document_storage()

    async def upload_single(
        self,
        upload_file: UploadFile,
        current_user: User,
    ) -> Document:
        """Validate a PDF, store it safely with a UUID filename, and persist metadata."""
        validated = await read_and_validate_pdf(upload_file)
        document_id = uuid.uuid4()

        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=document_id,
            content=validated.content,
        )

        try:
            document = self.repo.create(
                document_id=document_id,
                user_id=current_user.id,
                original_filename=validated.original_filename,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=validated.file_size,
                mime_type=validated.mime_type,
                page_count=validated.page_count,
            )
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting document metadata; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save document metadata.",
            ) from exc

        logger.info(
            "Uploaded document id=%s user_id=%s pages=%s size=%s",
            document.id,
            current_user.id,
            document.page_count,
            document.file_size,
        )
        return document

    MAX_MULTI_UPLOAD_FILES = 20

    async def upload_multiple(
        self,
        upload_files: list[UploadFile],
        current_user: User,
    ) -> MultiUploadResponse:
        """Process multiple PDF uploads independently without leaving orphaned artifacts."""
        if not upload_files:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one PDF file must be provided.",
            )
        if len(upload_files) > self.MAX_MULTI_UPLOAD_FILES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"At most {self.MAX_MULTI_UPLOAD_FILES} PDF files may be uploaded in a single batch.",
            )

        results: list[MultiUploadItemResult] = []
        uploaded_count = 0
        failed_count = 0

        for upload_file in upload_files:
            display_name = (upload_file.filename or "unnamed.pdf").strip()
            try:
                document = await self.upload_single(upload_file, current_user)
                results.append(
                    MultiUploadItemResult(
                        filename=document.original_filename,
                        success=True,
                        document=DocumentResponse.model_validate(document),
                    )
                )
                uploaded_count += 1
            except HTTPException as exc:
                results.append(
                    MultiUploadItemResult(
                        filename=display_name,
                        success=False,
                        error=str(exc.detail),
                    )
                )
                failed_count += 1
            finally:
                await upload_file.close()

        return MultiUploadResponse(
            results=results,
            uploaded_count=uploaded_count,
            failed_count=failed_count,
        )

    def list_documents(
        self,
        current_user: User,
        page: int,
        page_size: int,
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
    ) -> DocumentListResponse:
        """List filtered, sorted, paginated documents belonging to the authenticated user."""
        if date_from is not None and date_to is not None and date_from > date_to:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="date_from cannot be after date_to.",
            )
        if folder_id is not None and not root_only:
            folder = DashboardRepository(self.repo.db).get_folder_for_user(
                folder_id, current_user.id
            )
            if folder is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Folder not found.",
                )

        items, total = self.repo.list_by_user(
            user_id=current_user.id,
            page=page,
            page_size=page_size,
            search=search,
            file_type=file_type,
            origin=origin,
            favorites_only=favorites_only,
            folder_id=folder_id,
            root_only=root_only,
            date_from=date_from,
            date_to=date_to,
            sort_by=sort_by,
            sort_order=sort_order,
        )
        total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1

        return DocumentListResponse(
            items=[DocumentResponse.model_validate(doc) for doc in items],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )

    def update_document(
        self,
        document_id: uuid.UUID,
        payload: UpdateDocumentRequest,
        current_user: User,
    ) -> Document:
        """Rename, toggle favorite status, or assign folder for an owned document."""
        document = self.get_document(document_id, current_user)
        old_filename = document.original_filename
        renamed = False

        if payload.clear_folder:
            document.folder_id = None
        elif payload.folder_id is not None:
            folder = DashboardRepository(self.repo.db).get_folder_for_user(
                payload.folder_id, current_user.id
            )
            if folder is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Target folder not found.",
                )
            document.folder_id = folder.id

        if payload.is_favorite is not None:
            document.is_favorite = bool(payload.is_favorite)

        if payload.original_filename is not None:
            next_name = payload.original_filename
            if (
                document.mime_type == "application/pdf"
                and not next_name.lower().endswith(".pdf")
            ):
                next_name = f"{next_name}.pdf"
            if len(next_name) > 255:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Filename cannot exceed 255 characters.",
                )
            if next_name != old_filename:
                document.original_filename = next_name
                renamed = True

        document.updated_at = datetime.now(timezone.utc)
        updated = self.repo.update(document)

        if renamed:
            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="document_renamed",
                category="document",
                title=f"Renamed to {updated.original_filename}",
                description=f"Renamed '{old_filename}' to '{updated.original_filename}'.",
                document_id=updated.id,
                target_route="/documents",
            )
        return updated

    def set_favorite(
        self,
        document_id: uuid.UUID,
        is_favorite: bool,
        current_user: User,
    ) -> Document:
        """Mark or unmark an owned document as favorite."""
        return self.update_document(
            document_id,
            UpdateDocumentRequest(is_favorite=is_favorite),
            current_user,
        )

    def get_document(self, document_id: uuid.UUID, current_user: User) -> Document:
        """Return a document only if owned by current_user; otherwise raise 404."""
        document = self.repo.get_by_id_for_user(document_id, current_user.id)
        if document is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )
        return document

    def get_download_target(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Path, str, str]:
        """Resolve verified local file path for download, enforcing ownership."""
        document = self.get_document(document_id, current_user)
        resolved = self.storage.resolve_existing_file(document.storage_path)
        if resolved is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document file is unavailable.",
            )
        return resolved, document.original_filename, document.mime_type

    def get_download_response(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> FileResponse | StreamingResponse:
        """Return zero-copy FileResponse locally or bounded-memory StreamingResponse for cloud storage."""
        document = self.get_document(document_id, current_user)
        if isinstance(self.storage, LocalDocumentStorage):
            resolved = self.storage.resolve_existing_file(document.storage_path)
            if resolved is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Document file is unavailable.",
                )
            return FileResponse(
                path=resolved,
                media_type=document.mime_type,
                filename=document.original_filename,
                content_disposition_type="attachment",
            )

        metadata = self.storage.get_file_metadata(document.storage_path)
        if metadata is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document file is unavailable.",
            )
        safe_ascii = document.original_filename.replace('"', "").replace("\n", "").replace("\r", "")
        encoded_utf8 = quote(document.original_filename)
        headers = {
            "Content-Disposition": (
                f'attachment; filename="{safe_ascii}"; filename*=UTF-8\'\'{encoded_utf8}'
            )
        }
        if metadata.size_bytes is not None:
            headers["Content-Length"] = str(metadata.size_bytes)
        return StreamingResponse(
            self.storage.open_stream(document.storage_path),
            media_type=document.mime_type,
            headers=headers,
        )

    def delete_document(self, document_id: uuid.UUID, current_user: User) -> None:
        """Delete user-owned document record and its physical stored file safely."""
        document = self.get_document(document_id, current_user)
        deleted_name = document.original_filename
        relative_path = document.storage_path
        self.repo.delete(document)
        self.storage.delete_file(relative_path)
        record_activity_safe(
            self.repo.db,
            user_id=current_user.id,
            event_type="document_deleted",
            category="document",
            title=f"Deleted {deleted_name}",
            description=f"Removed '{deleted_name}' from your document library.",
            document_id=None,
            target_route="/documents",
        )
        logger.info("Deleted document id=%s user_id=%s", document_id, current_user.id)
