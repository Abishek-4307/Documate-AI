"""Authenticated PDF upload, listing, details, download, and deletion endpoints."""

from datetime import date
import uuid

from fastapi import APIRouter, Depends, File, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.document import (
    DocumentFileTypeFilter,
    DocumentListResponse,
    DocumentOriginFilter,
    DocumentResponse,
    DocumentSortByOption,
    DocumentSortOrderOption,
    MultiUploadResponse,
    UpdateDocumentRequest,
)
from app.services.document_service import DocumentService

router = APIRouter(prefix="/documents", tags=["Documents"])


@router.post(
    "/upload",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload a single PDF document",
)
async def upload_single_document(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Validate, store securely, extract PDF page count, and persist metadata."""
    try:
        document = await DocumentService(db).upload_single(file, current_user)
        return DocumentResponse.model_validate(document)
    finally:
        await file.close()


@router.post(
    "/upload/multiple",
    response_model=MultiUploadResponse,
    status_code=status.HTTP_200_OK,
    summary="Upload multiple PDF documents",
)
async def upload_multiple_documents(
    files: list[UploadFile] = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MultiUploadResponse:
    """Validate and store multiple PDFs independently, returning per-file results."""
    return await DocumentService(db).upload_multiple(files, current_user)


@router.get(
    "/",
    response_model=DocumentListResponse,
    summary="List current user's uploaded and generated PDF documents",
)
def list_user_documents(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    search: str | None = Query(default=None, max_length=120),
    file_type: DocumentFileTypeFilter = Query(default="all"),
    origin: DocumentOriginFilter = Query(default="all"),
    favorites_only: bool = Query(default=False),
    folder_id: uuid.UUID | None = Query(default=None),
    root_only: bool = Query(default=False),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    sort_by: DocumentSortByOption = Query(default="created_at"),
    sort_order: DocumentSortOrderOption = Query(default="desc"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentListResponse:
    """Return filtered, sorted, paginated document metadata owned by current_user."""
    return DocumentService(db).list_documents(
        current_user=current_user,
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


@router.patch(
    "/{document_id}",
    response_model=DocumentResponse,
    summary="Rename, favorite, or organize an owned document",
)
def update_document(
    document_id: uuid.UUID,
    payload: UpdateDocumentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Update filename, favorite flag, or folder assignment on an owned document."""
    document = DocumentService(db).update_document(document_id, payload, current_user)
    return DocumentResponse.model_validate(document)


@router.post(
    "/{document_id}/favorite",
    response_model=DocumentResponse,
    summary="Mark an owned document as favorite",
)
def favorite_document(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Mark an owned document as favorite."""
    document = DocumentService(db).set_favorite(document_id, True, current_user)
    return DocumentResponse.model_validate(document)


@router.delete(
    "/{document_id}/favorite",
    response_model=DocumentResponse,
    summary="Remove an owned document from favorites",
)
def unfavorite_document(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Remove an owned document from favorites."""
    document = DocumentService(db).set_favorite(document_id, False, current_user)
    return DocumentResponse.model_validate(document)


@router.get(
    "/{document_id}",
    response_model=DocumentResponse,
    summary="Get document details",
)
def get_document_details(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Return metadata for a single document owned by the current user."""
    document = DocumentService(db).get_document(document_id, current_user)
    return DocumentResponse.model_validate(document)


@router.get(
    "/{document_id}/download",
    summary="Download an uploaded PDF document",
)
def download_document(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    """Stream the requested PDF file if owned by the authenticated user."""
    file_path, original_filename, mime_type = DocumentService(db).get_download_target(
        document_id, current_user
    )
    return FileResponse(
        path=file_path,
        media_type=mime_type,
        filename=original_filename,
        content_disposition_type="attachment",
    )


@router.delete(
    "/{document_id}",
    response_model=MessageResponse,
    summary="Delete an uploaded PDF document",
)
def delete_document(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Delete a user-owned document record and its physical stored file."""
    DocumentService(db).delete_document(document_id, current_user)
    return MessageResponse(message="Document deleted successfully.")
