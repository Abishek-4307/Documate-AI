"""Authenticated API endpoints for Phase 8 PDF editing metadata, previews, and operations."""

import uuid

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile, status
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.editing import (
    ApplyEditsRequest,
    ApplyEditsResponse,
    DocumentEditingMetadataResponse,
    WatermarkPageMode,
    WatermarkPdfResponse,
    WatermarkPosition,
    WatermarkRequest,
    WatermarkType,
)
from app.services.pdf_editing_service import (
    MAX_PREVIEW_DPI,
    MIN_PREVIEW_DPI,
    PdfEditingService,
)

router = APIRouter(prefix="/editing", tags=["PDF Editing"])


@router.get(
    "/documents/{document_id}/metadata",
    response_model=DocumentEditingMetadataResponse,
    summary="Get PDF page dimensions and rotation metadata for editing",
)
def get_editing_document_metadata(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentEditingMetadataResponse:
    """Return page count, point dimensions, and rotation for an owned PDF."""
    return PdfEditingService(db).get_document_metadata(document_id, current_user)


@router.get(
    "/documents/{document_id}/pages/{page_number}/preview",
    summary="Render a single PDF page preview as PNG",
    responses={
        200: {
            "content": {"image/png": {}},
            "description": "PNG preview image of the requested PDF page.",
        }
    },
)
def get_editing_page_preview(
    document_id: uuid.UUID,
    page_number: int,
    dpi: int = Query(
        default=150,
        ge=MIN_PREVIEW_DPI,
        le=MAX_PREVIEW_DPI,
        description="Render resolution in DPI (50-200).",
    ),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Render and stream a bounded-DPI PNG preview for an owned PDF page."""
    png_bytes, meta, effective_dpi = PdfEditingService(db).render_page_preview(
        document_id=document_id,
        page_number=page_number,
        dpi=dpi,
        current_user=current_user,
    )
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "X-Page-Number": str(meta.page_number),
            "X-Page-Width": str(meta.width_pt),
            "X-Page-Height": str(meta.height_pt),
            "X-Page-Rotation": str(meta.rotation),
            "X-Render-Dpi": str(effective_dpi),
            "Cache-Control": "private, max-age=300",
        },
    )


@router.post(
    "/apply",
    response_model=ApplyEditsResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Apply ordered PDF editing operations and save as a new Document",
)
def apply_pdf_edits(
    payload: ApplyEditsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ApplyEditsResponse:
    """Apply text, text boxes, highlights, shapes, lines, and freehand strokes to an owned PDF."""
    return PdfEditingService(db).apply_edits(payload, current_user)


@router.post(
    "/watermark",
    response_model=WatermarkPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a text or image watermark to selected pages of a PDF",
)
async def add_pdf_watermark(
    document_id: uuid.UUID = Form(...),
    watermark_type: WatermarkType = Form(...),
    text: str | None = Form(default=None),
    font_size: float = Form(default=48.0),
    color: str = Form(default="#64748b"),
    opacity: float = Form(default=0.3),
    rotation: float = Form(default=0.0),
    position: WatermarkPosition = Form(default="center"),
    scale: float = Form(default=0.35),
    page_mode: WatermarkPageMode = Form(default="all"),
    page_ranges: str | None = Form(default=None),
    output_filename: str | None = Form(default=None),
    image: UploadFile | None = File(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WatermarkPdfResponse:
    """Stamp a text or JPG/PNG image watermark onto selected pages of an owned PDF."""
    try:
        payload = WatermarkRequest(
            document_id=document_id,
            watermark_type=watermark_type,
            text=text,
            font_size=font_size,
            color=color,
            opacity=opacity,
            rotation=rotation,
            position=position,
            scale=scale,
            page_mode=page_mode,
            page_ranges=page_ranges,
            output_filename=output_filename,
        )
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc

    return await PdfEditingService(db).add_watermark(
        payload=payload,
        image_file=image,
        current_user=current_user,
    )
