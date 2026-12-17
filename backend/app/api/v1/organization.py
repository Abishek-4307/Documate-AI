"""Authenticated API endpoints for Phase 5 PDF organization operations."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.document import DocumentResponse
from app.schemas.organization import (
    ExtractPdfRequest,
    MergePdfRequest,
    OrganizePdfRequest,
    PageNumbersRequest,
    RemovePagesRequest,
    RotatePdfRequest,
    SplitPdfRequest,
    SplitPdfResponse,
)
from app.services.pdf_organization_service import PdfOrganizationService

router = APIRouter(prefix="/organization", tags=["PDF Organization"])


@router.post(
    "/merge",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Merge two or more uploaded PDFs in order",
)
def merge_pdfs(
    payload: MergePdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Merge multiple user-owned PDFs into a new stored Document."""
    document = PdfOrganizationService(db).merge_pdfs(payload, current_user)
    return DocumentResponse.model_validate(document)


@router.post(
    "/split",
    response_model=SplitPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Split a PDF by page ranges or into individual pages",
)
def split_pdf(
    payload: SplitPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SplitPdfResponse:
    """Split a user-owned PDF into one or more new Documents."""
    return PdfOrganizationService(db).split_pdf(payload, current_user)


@router.post(
    "/organize",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Reorder pages of an uploaded PDF",
)
def organize_pdf(
    payload: OrganizePdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Generate a new PDF with pages arranged in the requested order."""
    document = PdfOrganizationService(db).organize_pdf(payload, current_user)
    return DocumentResponse.model_validate(document)


@router.post(
    "/rotate",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Rotate selected or all pages of a PDF",
)
def rotate_pdf(
    payload: RotatePdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Rotate specified pages (or all pages) by 90, 180, or 270 degrees."""
    document = PdfOrganizationService(db).rotate_pdf(payload, current_user)
    return DocumentResponse.model_validate(document)


@router.post(
    "/extract",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Extract selected pages from a PDF",
)
def extract_pages(
    payload: ExtractPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Extract chosen pages in their original order into a new PDF."""
    document = PdfOrganizationService(db).extract_pages(payload, current_user)
    return DocumentResponse.model_validate(document)


@router.post(
    "/remove-pages",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Remove selected pages from a PDF",
)
def remove_pages(
    payload: RemovePagesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Remove chosen pages and save the remaining pages as a new PDF."""
    document = PdfOrganizationService(db).remove_pages(payload, current_user)
    return DocumentResponse.model_validate(document)


@router.post(
    "/page-numbers",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add configurable page numbers to a PDF",
)
def add_page_numbers(
    payload: PageNumbersRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """Stamp page numbers onto a copy of the PDF without modifying the original."""
    document = PdfOrganizationService(db).add_page_numbers(payload, current_user)
    return DocumentResponse.model_validate(document)
