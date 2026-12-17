"""Business logic coordinating PDF validation, storage, and database persistence."""

import logging
import math
from pathlib import Path
import uuid

from fastapi import HTTPException, UploadFile, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.document import (
    DocumentListResponse,
    DocumentResponse,
    MultiUploadItemResult,
    MultiUploadResponse,
)
from app.services.storage_service import LocalDocumentStorage
from app.utils.pdf_validator import read_and_validate_pdf

logger = logging.getLogger(__name__)


class DocumentService:
    """Handles upload, listing, retrieval, download, and deletion of user PDFs."""

    def __init__(
        self,
        db: Session,
        storage: LocalDocumentStorage | None = None,
    ) -> None:
        self.repo = DocumentRepository(db)
        self.storage = storage or LocalDocumentStorage()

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
    ) -> DocumentListResponse:
        """List paginated documents belonging to the authenticated user."""
        items, total = self.repo.list_by_user(
            user_id=current_user.id,
            page=page,
            page_size=page_size,
        )
        total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1

        return DocumentListResponse(
            items=[DocumentResponse.model_validate(doc) for doc in items],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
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

    def delete_document(self, document_id: uuid.UUID, current_user: User) -> None:
        """Delete user-owned document record and its physical stored file."""
        document = self.get_document(document_id, current_user)
        relative_path = document.storage_path
        self.repo.delete(document)
        self.storage.delete_file(relative_path)
        logger.info("Deleted document id=%s user_id=%s", document_id, current_user.id)
