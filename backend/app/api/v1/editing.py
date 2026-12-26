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
    CropImageRequest,
    DeleteImageRequest,
    DeletePagesRequest,
    DocumentEditingMetadataResponse,
    DuplicatePagesRequest,
    EditingFontCapabilitiesResponse,
    ExtractPagesRequest,
    ImageEditResponse,
    InsertBlankPageRequest,
    InsertFromPdfRequest,
    MergeDocumentsRequest,
    MoveImageRequest,
    PageImageExtractionResponse,
    PageManagementEditResponse,
    PageManagementInfoResponse,
    PageManagementSplitResponse,
    PageTextExtractionResponse,
    ReorderPagesRequest,
    ReplaceExistingTextRequest,
    ReplaceExistingTextResponse,
    ResizeImageRequest,
    ResolvedImageTargetResponse,
    ResolvedTextTargetResponse,
    RotateImageRequest,
    RotatePagesRequest,
    SplitDocumentRequest,
    ImageTargetSelector,
    TextTargetSelector,
    WatermarkPageMode,
    WatermarkPdfResponse,
    WatermarkPosition,
    WatermarkRequest,
    WatermarkType,
)
from app.services.pdf_conversion_service import read_bounded_upload
from app.services.pdf_editing_service import (
    MAX_PREVIEW_DPI,
    MIN_PREVIEW_DPI,
    PdfEditingService,
)
from app.services.pdf_image_editing_service import (
    PdfImageEditingService,
    parse_selector_json,
)
from app.services.pdf_image_extraction_service import PdfImageExtractionService
from app.services.pdf_page_management_service import PdfPageManagementService
from app.services.pdf_text_extraction_service import PdfTextExtractionService
from app.services.pdf_text_replacement_service import PdfTextReplacementService

router = APIRouter(prefix="/editing", tags=["PDF Editing"])


@router.get(
    "/fonts",
    response_model=EditingFontCapabilitiesResponse,
    summary="List available PDF editing font families and script capabilities",
)
def get_editing_fonts(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EditingFontCapabilitiesResponse:
    """Return available bundled font families and runtime script fallback capabilities."""
    return PdfEditingService(db).get_font_capabilities()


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
    "/documents/{document_id}/pages/{page_number}/text",
    response_model=PageTextExtractionResponse,
    summary="Extract structured existing text, spans, coordinates, and typography for a page",
)
def get_editing_page_text(
    document_id: uuid.UUID,
    page_number: int,
    include_chars: bool = Query(
        default=False,
        description="Include per-character coordinates and origins inside each span.",
    ),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PageTextExtractionResponse:
    """Extract existing PDF text blocks, lines, spans, geometry, and styles from an owned PDF."""
    payload = PdfTextExtractionService(db).extract_page_text(
        document_id=document_id,
        page_number=page_number,
        current_user=current_user,
        include_chars=include_chars,
    )
    return PageTextExtractionResponse(**payload)


@router.post(
    "/documents/{document_id}/text/resolve",
    response_model=ResolvedTextTargetResponse,
    summary="Resolve a specific text-edit selection target unambiguously",
)
def resolve_editing_text_target(
    document_id: uuid.UUID,
    selector: TextTargetSelector,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResolvedTextTargetResponse:
    """Validate and resolve a span ID or geometric selection box into an editable target."""
    return PdfTextReplacementService(db).resolve_target(
        document_id=document_id,
        selector=selector,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/text/replace",
    response_model=ReplaceExistingTextResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Genuinely redact selected existing PDF text and insert replacement text",
)
def replace_existing_pdf_text(
    document_id: uuid.UUID,
    payload: ReplaceExistingTextRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ReplaceExistingTextResponse:
    """Redact original selected text cleanly, insert replacement text, and persist a new Document."""
    return PdfTextReplacementService(db).replace_existing_text(
        document_id=document_id,
        payload=payload,
        current_user=current_user,
    )


@router.get(
    "/documents/{document_id}/pages/{page_number}/images",
    response_model=PageImageExtractionResponse,
    summary="Extract existing PDF image placements and metadata for one page",
)
def get_editing_page_images(
    document_id: uuid.UUID,
    page_number: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageExtractionService(db)
    return service.extract_page_images(
        document_id=document_id,
        page_number=page_number,
        current_user=current_user,
    )


@router.get(
    "/documents/{document_id}/pages/{page_number}/images/{image_id}/content",
    summary="Stream bounded preview bytes for a single extracted PDF image placement",
)
def get_editing_image_content(
    document_id: uuid.UUID,
    page_number: int,
    image_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageExtractionService(db)
    img_bytes, media_type = service.get_image_preview_bytes(
        document_id=document_id,
        page_number=page_number,
        image_id=image_id,
        current_user=current_user,
    )
    return Response(
        content=img_bytes,
        media_type=media_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post(
    "/documents/{document_id}/images/resolve",
    response_model=ResolvedImageTargetResponse,
    summary="Resolve a selected canvas point, box, or image ID to an existing PDF image placement",
)
def resolve_editing_image_target(
    document_id: uuid.UUID,
    payload: ImageTargetSelector,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageEditingService(db)
    return service.resolve_image_target(
        document_id=document_id,
        selector=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/images/add",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload and place a new PNG, JPEG, or WebP image into a PDF page",
)
async def add_pdf_image(
    document_id: uuid.UUID,
    file: UploadFile = File(...),
    page_number: int = Form(..., ge=1),
    x: float = Form(...),
    y: float = Form(...),
    width: float = Form(...),
    height: float = Form(...),
    opacity: float = Form(1.0),
    rotation: float = Form(0.0),
    keep_aspect_ratio: bool = Form(True),
    output_filename: str | None = Form(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _, raw_bytes = await read_bounded_upload(
        file, (".png", ".jpg", ".jpeg", ".webp")
    )
    service = PdfImageEditingService(db)
    return service.add_image(
        document_id=document_id,
        raw_image_bytes=raw_bytes,
        page_number=page_number,
        x=x,
        y=y,
        width=width,
        height=height,
        current_user=current_user,
        opacity=opacity,
        rotation=rotation,
        keep_aspect_ratio=keep_aspect_ratio,
        output_filename=output_filename,
    )


@router.post(
    "/documents/{document_id}/images/move",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Move an existing PDF image placement to normalized visual coordinates",
)
def move_pdf_image(
    document_id: uuid.UUID,
    payload: MoveImageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageEditingService(db)
    return service.move_image(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/images/resize",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Resize an existing PDF image placement with optional aspect-ratio lock",
)
def resize_pdf_image(
    document_id: uuid.UUID,
    payload: ResizeImageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageEditingService(db)
    return service.resize_image(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/images/crop",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Crop an existing PDF image placement via non-destructive clipping or permanent pixel crop",
)
def crop_pdf_image(
    document_id: uuid.UUID,
    payload: CropImageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageEditingService(db)
    return service.crop_image(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/images/rotate",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Rotate an existing PDF image placement by 90/180/270 or arbitrary degrees",
)
def rotate_pdf_image(
    document_id: uuid.UUID,
    payload: RotateImageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageEditingService(db)
    return service.rotate_image(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/images/replace",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Replace an existing PDF image placement with a newly uploaded image",
)
async def replace_pdf_image(
    document_id: uuid.UUID,
    file: UploadFile = File(...),
    selector_json: str = Form(...),
    replace_all_shared: bool = Form(False),
    keep_aspect_ratio: bool = Form(True),
    output_filename: str | None = Form(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        selector = parse_selector_json(selector_json)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc

    _, raw_bytes = await read_bounded_upload(
        file, (".png", ".jpg", ".jpeg", ".webp")
    )
    service = PdfImageEditingService(db)
    return service.replace_image(
        document_id=document_id,
        selector=selector,
        raw_image_bytes=raw_bytes,
        current_user=current_user,
        replace_all_shared=replace_all_shared,
        keep_aspect_ratio=keep_aspect_ratio,
        output_filename=output_filename,
    )


@router.post(
    "/documents/{document_id}/images/delete",
    response_model=ImageEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Delete a targeted PDF image placement while preserving surrounding content",
)
def delete_pdf_image(
    document_id: uuid.UUID,
    payload: DeleteImageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    service = PdfImageEditingService(db)
    return service.delete_image(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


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


@router.get(
    "/documents/{document_id}/pages/info",
    response_model=PageManagementInfoResponse,
    summary="Inspect per-page geometry, rotation, orientation, page labels, and contents",
)
def get_page_management_info(
    document_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).get_page_info(
        document_id=document_id,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/insert-blank",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Insert configurable blank pages at beginning, end, or before/after a page",
)
def insert_blank_pages(
    document_id: uuid.UUID,
    payload: InsertBlankPageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).insert_blank_pages(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/insert-from-pdf",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Insert all or selected pages from another user-owned PDF",
)
def insert_pages_from_pdf(
    document_id: uuid.UUID,
    payload: InsertFromPdfRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).insert_pages_from_pdf(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/delete",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Delete selected pages while preventing empty output documents",
)
def delete_pdf_pages(
    document_id: uuid.UUID,
    payload: DeletePagesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).delete_pages(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/reorder",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Reorder pages of an owned PDF using a validated full page permutation",
)
def reorder_pdf_pages(
    document_id: uuid.UUID,
    payload: ReorderPagesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).reorder_pages(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/rotate",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Rotate selected or all PDF pages by 90, 180, or 270 degrees clockwise",
)
def rotate_pdf_pages(
    document_id: uuid.UUID,
    payload: RotatePagesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).rotate_pages(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/duplicate",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Duplicate selected pages at a chosen insertion placement",
)
def duplicate_pdf_pages(
    document_id: uuid.UUID,
    payload: DuplicatePagesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).duplicate_pages(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/extract",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Extract selected pages into a new user-owned PDF",
)
def extract_pdf_pages(
    document_id: uuid.UUID,
    payload: ExtractPagesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).extract_pages(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/documents/{document_id}/pages/split",
    response_model=PageManagementSplitResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Split a PDF by individual pages, equal-sized groups, or explicit page ranges",
)
def split_pdf_pages(
    document_id: uuid.UUID,
    payload: SplitDocumentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).split_document(
        document_id=document_id,
        request=payload,
        current_user=current_user,
    )


@router.post(
    "/pages/merge",
    response_model=PageManagementEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Merge two or more user-owned PDFs with optional per-source page selection",
)
def merge_pdf_pages(
    payload: MergeDocumentsRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return PdfPageManagementService(db).merge_documents(
        request=payload,
        current_user=current_user,
    )
