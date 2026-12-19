"""Authenticated API endpoints for Phase 10 OCR & Document Scanning."""

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ocr import (
    ImageOcrResponse,
    OcrCapabilitiesResponse,
    OcrPdfRequest,
    OcrPdfResponse,
    SearchablePdfRequest,
    SearchablePdfResponse,
)
from app.services.ocr_service import OcrService

router = APIRouter(prefix="/ocr", tags=["OCR & Document Scanning"])


@router.get(
    "/capabilities",
    response_model=OcrCapabilitiesResponse,
    summary="Check installed OCR engines, available languages, and limits",
)
def get_ocr_capabilities(
    current_user: User = Depends(get_current_user),
) -> OcrCapabilitiesResponse:
    """Return active OCR engines, supported languages, and resource limits."""
    return OcrService.get_capabilities()


@router.post(
    "/pdf",
    response_model=OcrPdfResponse,
    summary="Extract text from a stored PDF using OCR and digital text preservation",
)
def ocr_stored_pdf(
    payload: OcrPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OcrPdfResponse:
    """Extract page-by-page text from an authenticated user's PDF."""
    return OcrService(db).ocr_stored_pdf(payload, current_user)


@router.post(
    "/pdf/upload",
    response_model=OcrPdfResponse,
    summary="Upload a PDF directly and extract text via OCR without storing permanently",
)
async def ocr_uploaded_pdf(
    file: UploadFile = File(...),
    language: str = Form(default="eng"),
    force_ocr: bool = Form(default=False),
    dpi: int = Form(default=200),
    preprocess: bool = Form(default=True),
    deskew: bool = Form(default=False),
    enhance_contrast: bool = Form(default=False),
    denoise: bool = Form(default=False),
    page_ranges: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
) -> OcrPdfResponse:
    """Validate an uploaded PDF and extract page-level OCR text transiently."""
    try:
        # Validate language and numeric bounds using OcrPdfRequest rules
        validated = OcrPdfRequest(
            document_id="00000000-0000-0000-0000-000000000000",
            language=language,
            force_ocr=force_ocr,
            dpi=dpi,
            preprocess=preprocess,
            deskew=deskew,
            enhance_contrast=enhance_contrast,
            denoise=denoise,
            page_ranges=page_ranges,
        )
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc

    return await OcrService().ocr_uploaded_pdf(
        upload_file=file,
        language=validated.language,
        force_ocr=validated.force_ocr,
        dpi=validated.dpi,
        preprocess=validated.preprocess,
        deskew=validated.deskew,
        enhance_contrast=validated.enhance_contrast,
        denoise=validated.denoise,
        page_ranges=validated.page_ranges,
    )


@router.post(
    "/searchable-pdf",
    response_model=SearchablePdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Generate a searchable PDF with an invisible OCR text layer",
)
def generate_searchable_pdf(
    payload: SearchablePdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SearchablePdfResponse:
    """Generate and persist a searchable PDF copy of an owned document."""
    return OcrService(db).generate_searchable_pdf(payload, current_user)


@router.post(
    "/image",
    response_model=ImageOcrResponse,
    summary="Upload an image (PNG, JPG, TIFF, BMP, WEBP) and extract text via OCR",
)
async def ocr_image(
    file: UploadFile = File(...),
    language: str = Form(default="eng"),
    preprocess: bool = Form(default=True),
    deskew: bool = Form(default=False),
    enhance_contrast: bool = Form(default=False),
    denoise: bool = Form(default=False),
    current_user: User = Depends(get_current_user),
) -> ImageOcrResponse:
    """Validate an uploaded image and return extracted OCR text and line metadata."""
    try:
        validated = OcrPdfRequest(
            document_id="00000000-0000-0000-0000-000000000000",
            language=language,
            preprocess=preprocess,
            deskew=deskew,
            enhance_contrast=enhance_contrast,
            denoise=denoise,
        )
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc

    return await OcrService().ocr_image(
        upload_file=file,
        language=validated.language,
        preprocess=validated.preprocess,
        deskew=validated.deskew,
        enhance_contrast=validated.enhance_contrast,
        denoise=validated.denoise,
    )
