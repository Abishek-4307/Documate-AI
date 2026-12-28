"""Authenticated API endpoints for Phase 15 Personal Document Folders."""

import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.auth import MessageResponse
from app.schemas.dashboard import (
    CreateFolderRequest,
    FolderListResponse,
    FolderResponse,
    MoveDocumentsToFolderRequest,
    UpdateFolderRequest,
)
from app.schemas.document import DocumentResponse
from app.services.dashboard_service import DashboardService

router = APIRouter(prefix="/folders", tags=["Document Folders"])


@router.get(
    "",
    response_model=FolderListResponse,
    summary="List personal folders with document counts",
)
def list_folders(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FolderListResponse:
    """Return all personal folders owned by current_user alongside document counts."""
    return DashboardService(db).list_folders(current_user)


@router.post(
    "",
    response_model=FolderResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new personal folder",
)
def create_folder(
    payload: CreateFolderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FolderResponse:
    """Create a user-owned folder enforcing per-user unique names."""
    return DashboardService(db).create_folder(payload, current_user)


@router.patch(
    "/{folder_id}",
    response_model=FolderResponse,
    summary="Rename an owned personal folder",
)
def rename_folder(
    folder_id: uuid.UUID,
    payload: UpdateFolderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FolderResponse:
    """Rename a user-owned folder safely."""
    return DashboardService(db).rename_folder(folder_id, payload, current_user)


@router.delete(
    "/{folder_id}",
    response_model=MessageResponse,
    summary="Delete a personal folder without deleting its documents",
)
def delete_folder(
    folder_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Move documents in folder safely back to Root Library, then delete the folder."""
    moved = DashboardService(db).delete_folder(folder_id, current_user)
    return MessageResponse(
        message=f"Folder deleted safely; {moved} document(s) moved back to Root Library."
    )


@router.post(
    "/root/documents",
    response_model=list[DocumentResponse],
    summary="Move owned documents back to Root Library (unfiled)",
)
def move_documents_to_root(
    payload: MoveDocumentsToFolderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DocumentResponse]:
    """Unassign documents from any folder back to root."""
    return DashboardService(db).move_documents_to_folder(
        folder_id=None,
        payload=payload,
        current_user=current_user,
    )


@router.post(
    "/{folder_id}/documents",
    response_model=list[DocumentResponse],
    summary="Move owned documents into an owned folder",
)
def move_documents_to_folder(
    folder_id: uuid.UUID,
    payload: MoveDocumentsToFolderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DocumentResponse]:
    """Move owned documents into an owned personal folder."""
    return DashboardService(db).move_documents_to_folder(
        folder_id=folder_id,
        payload=payload,
        current_user=current_user,
    )
