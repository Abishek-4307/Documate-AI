"""Authenticated API endpoints for Phase 7 document conversion."""

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.conversion import (
    ConversionCapabilitiesResponse,
    ConvertDocumentRequest,
    ConvertDocumentResponse,
    OtherToPdfType,
)
from app.services.pdf_conversion_service import PdfConversionService

router = APIRouter(prefix="/conversion", tags=["PDF Conversion"])


@router.get(
    "/capabilities",
    response_model=ConversionCapabilitiesResponse,
    summary="Check conversion server capabilities",
)
def get_conversion_capabilities(
    current_user: User = Depends(get_current_user),
) -> ConversionCapabilitiesResponse:
    """Report whether optional external Office conversion tools (LibreOffice) are available."""
    return PdfConversionService.get_capabilities()


@router.post(
    "/convert",
    response_model=ConvertDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Convert an existing stored document",
)
def convert_existing_document(
    payload: ConvertDocumentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConvertDocumentResponse:
    """Convert an authenticated user's stored document to the requested target format."""
    return PdfConversionService(db).convert_existing_document(payload, current_user)


@router.post(
    "/to-pdf",
    response_model=ConvertDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload Word, Excel, PowerPoint, JPG, or PNG file(s) and convert to PDF",
)
async def convert_uploaded_files_to_pdf(
    conversion_type: OtherToPdfType = Form(...),
    output_filename: str | None = Form(default=None),
    files: list[UploadFile] = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConvertDocumentResponse:
    """Validate uploaded non-PDF source file(s), convert to PDF, and save in My Documents."""
    return await PdfConversionService(db).convert_uploaded_to_pdf(
        conversion_type=conversion_type,
        upload_files=files,
        current_user=current_user,
        output_filename=output_filename,
    )
