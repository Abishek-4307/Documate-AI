"""PDF inspection, page preview rendering, and non-destructive editing service."""

import io
import logging
import uuid

from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps
import pymupdf
from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PdfReadError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.document import DocumentResponse
from app.schemas.editing import (
    ApplyEditsRequest,
    ApplyEditsResponse,
    DocumentEditingMetadataResponse,
    EditingFontCapabilitiesResponse,
    EditingOperation,
    PdfPageMetadata,
    WatermarkPdfResponse,
    WatermarkPosition,
    WatermarkRequest,
)
from app.services.font_registry_service import (
    FontRegistryError,
    FontRegistryService,
    UnsupportedCharactersError,
    get_font_registry,
)
from app.services.pdf_conversion_service import (
    read_bounded_upload,
    validate_image_bytes,
)
from app.services.pdf_organization_service import (
    derive_output_name,
    resolve_page_selection,
    sanitize_output_filename,
)
from app.services.pdf_rich_text_service import PdfRichTextService, RichTextStyle
from app.services.storage_service import DocumentStorageBackend, get_document_storage

logger = logging.getLogger(__name__)

MIN_PREVIEW_DPI = 50
MAX_PREVIEW_DPI = 200
MAX_PREVIEW_EDGE_PX = 4096
MAX_WATERMARK_IMAGE_BYTES = 10 * 1024 * 1024
MAX_WATERMARK_IMAGE_DIM_PX = 2000

TEXT_ALIGN_MAP = {
    "left": pymupdf.TEXT_ALIGN_LEFT,
    "center": pymupdf.TEXT_ALIGN_CENTER,
    "right": pymupdf.TEXT_ALIGN_RIGHT,
}


def hex_to_rgb(hex_color: str) -> tuple[float, float, float]:
    """Convert #rrggbb hex string into normalized (r, g, b) floats in [0.0, 1.0]."""
    stripped = hex_color.lstrip("#")
    return (
        int(stripped[0:2], 16) / 255.0,
        int(stripped[2:4], 16) / 255.0,
        int(stripped[4:6], 16) / 255.0,
    )


def _norm_to_pdf_rect(
    page_rect: pymupdf.Rect,
    x: float,
    y: float,
    width: float,
    height: float,
) -> pymupdf.Rect:
    """Map normalized [0, 1] box coordinates onto PyMuPDF visual page.rect."""
    x0 = min(page_rect.x1 - 1.0, page_rect.x0 + x * page_rect.width)
    y0 = min(page_rect.y1 - 1.0, page_rect.y0 + y * page_rect.height)
    x1 = min(page_rect.x1, page_rect.x0 + min(1.0, x + width) * page_rect.width)
    y1 = min(page_rect.y1, page_rect.y0 + min(1.0, y + height) * page_rect.height)
    return pymupdf.Rect(x0, y0, max(x0 + 1.0, x1), max(y0 + 1.0, y1))


class PdfEditingService:
    """Provides PDF geometry metadata, PNG page previews, and overlay edits."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
        font_registry: FontRegistryService | None = None,
    ) -> None:
        self.db = db
        self.repo = DocumentRepository(db)
        self.storage = storage or get_document_storage()
        self.font_registry = font_registry or get_font_registry()
        self.rich_text_service = PdfRichTextService(font_registry=self.font_registry)

    def get_font_capabilities(self) -> EditingFontCapabilitiesResponse:
        """Return verified bundled font families and runtime script fallback availability."""
        return EditingFontCapabilitiesResponse(**self.font_registry.get_capabilities_payload())

    def _load_validated_owned_pdf(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, bytes, int]:
        document = self.repo.get_by_id_for_user(document_id, current_user.id)
        if document is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )

        if not document.original_filename.lower().endswith(".pdf") or (
            document.mime_type and document.mime_type != "application/pdf"
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected document is not a PDF file.",
            )

        file_path = self.storage.resolve_existing_file(document.storage_path)
        if file_path is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document file is unavailable.",
            )

        try:
            raw_bytes = file_path.read_bytes()
        except OSError as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Unable to read source PDF document.",
            ) from exc

        if not raw_bytes or not raw_bytes.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source file is not a valid PDF document.",
            )

        if len(raw_bytes) > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Source PDF exceeds the maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )

        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Encrypted PDFs cannot be opened for editing.",
                )
            page_count = len(reader.pages)
            if page_count <= 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF contains no readable pages.",
                )
            if page_count > settings.MAX_PDF_PAGES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"PDF exceeds the maximum limit of {settings.MAX_PDF_PAGES} pages.",
                )
            _ = reader.pages[0]
        except HTTPException:
            raise
        except (
            PdfReadError,
            FileNotDecryptedError,
            KeyError,
            IndexError,
            ValueError,
            TypeError,
        ) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc

        return document, raw_bytes, page_count

    def get_document_metadata(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> DocumentEditingMetadataResponse:
        """Extract visual page dimensions (pt) and rotation for every page."""
        document, raw_bytes, expected_pages = self._load_validated_owned_pdf(
            document_id, current_user
        )

        pages: list[PdfPageMetadata] = []
        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Encrypted PDFs cannot be opened for editing.",
                    )
                if len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF is corrupted or unreadable.",
                    )

                for idx, page in enumerate(fitz_doc, start=1):
                    rect = page.rect
                    width_pt = round(float(rect.width), 3)
                    height_pt = round(float(rect.height), 3)
                    if width_pt <= 0 or height_pt <= 0:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Page {idx} has invalid dimensions.",
                        )
                    pages.append(
                        PdfPageMetadata(
                            page_number=idx,
                            width_pt=width_pt,
                            height_pt=height_pt,
                            rotation=int(page.rotation) % 360,
                        )
                    )
        except HTTPException:
            raise
        except UnsupportedCharactersError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except (FontRegistryError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            logger.warning(
                "Failed extracting PDF editing metadata for doc=%s (%s)",
                document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to parse PDF page metadata.",
            ) from exc

        return DocumentEditingMetadataResponse(
            document_id=document.id,
            original_filename=document.original_filename,
            page_count=len(pages),
            pages=pages,
        )

    def render_page_preview(
        self,
        document_id: uuid.UUID,
        page_number: int,
        dpi: int,
        current_user: User,
    ) -> tuple[bytes, PdfPageMetadata, int]:
        """Render a single 1-based PDF page as a PNG image at bounded DPI."""
        if dpi < MIN_PREVIEW_DPI or dpi > MAX_PREVIEW_DPI:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"DPI must be between {MIN_PREVIEW_DPI} and {MAX_PREVIEW_DPI}.",
            )

        _, raw_bytes, expected_pages = self._load_validated_owned_pdf(
            document_id, current_user
        )

        if page_number < 1 or page_number > expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page number {page_number}. Document has {expected_pages} page(s).",
            )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Encrypted PDFs cannot be opened for editing.",
                    )
                if page_number > len(fitz_doc):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Invalid page number {page_number}.",
                    )

                page = fitz_doc[page_number - 1]
                rect = page.rect
                width_pt = round(float(rect.width), 3)
                height_pt = round(float(rect.height), 3)
                if width_pt <= 0 or height_pt <= 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="PDF page has invalid dimensions.",
                    )

                # Clamp zoom so oversized poster/CAD PDFs cannot cause excessive memory allocation
                zoom = dpi / 72.0
                max_edge_pt = max(width_pt, height_pt)
                if max_edge_pt * zoom > MAX_PREVIEW_EDGE_PX:
                    zoom = MAX_PREVIEW_EDGE_PX / max_edge_pt

                effective_dpi = max(1, round(zoom * 72.0))
                pixmap = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                png_bytes = pixmap.tobytes("png")
                meta = PdfPageMetadata(
                    page_number=page_number,
                    width_pt=width_pt,
                    height_pt=height_pt,
                    rotation=int(page.rotation) % 360,
                )
        except HTTPException:
            raise
        except UnsupportedCharactersError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except (FontRegistryError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            logger.warning(
                "Failed rendering PDF preview doc=%s page=%s (%s)",
                document_id,
                page_number,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to render PDF page preview.",
            ) from exc

        return png_bytes, meta, effective_dpi

    def _apply_operation_to_page(self, page: pymupdf.Page, op: EditingOperation) -> None:
        """Render one validated editing operation onto a PyMuPDF visual page rect."""
        rect = page.rect

        if op.type == "text":
            style = RichTextStyle(
                font_family=op.font_family,
                font_size=op.font_size,
                color=op.color,
                bold=op.bold,
                italic=op.italic,
                underline=op.underline,
                align=op.align,
                line_spacing=op.line_spacing,
                opacity=op.opacity,
                text_direction=op.text_direction,
            )
            self.rich_text_service.insert_text_at_position(
                page,
                x=op.x,
                y=op.y,
                text=op.text,
                style=style,
            )
            return

        if op.type == "textbox":
            target_rect = _norm_to_pdf_rect(rect, op.x, op.y, op.width, op.height)
            has_border = bool(op.border_color and op.border_width > 0)
            if op.fill_color or has_border:
                shape = page.new_shape()
                shape.draw_rect(target_rect)
                shape.finish(
                    color=hex_to_rgb(op.border_color) if has_border else None,
                    fill=hex_to_rgb(op.fill_color) if op.fill_color else None,
                    width=op.border_width if has_border else 0,
                    stroke_opacity=op.opacity,
                    fill_opacity=op.opacity,
                )
                shape.commit(overlay=True)
            style = RichTextStyle(
                font_family=op.font_family,
                font_size=op.font_size,
                color=op.color,
                bold=op.bold,
                italic=op.italic,
                underline=op.underline,
                align=op.align,
                line_spacing=op.line_spacing,
                opacity=op.opacity,
                text_direction=op.text_direction,
            )
            self.rich_text_service.insert_textbox(
                page,
                x=op.x,
                y=op.y,
                width=op.width,
                height=op.height,
                text=op.text,
                style=style,
            )
            return

        shape = page.new_shape()
        if op.type == "highlight":
            target_rect = _norm_to_pdf_rect(rect, op.x, op.y, op.width, op.height)
            shape.draw_rect(target_rect)
            shape.finish(
                color=None,
                fill=hex_to_rgb(op.color),
                fill_opacity=op.opacity,
            )
        elif op.type == "rect":
            target_rect = _norm_to_pdf_rect(rect, op.x, op.y, op.width, op.height)
            shape.draw_rect(target_rect)
            fill_rgb = hex_to_rgb(op.fill_color) if op.fill_color else None
            shape.finish(
                color=hex_to_rgb(op.color),
                fill=fill_rgb,
                width=op.stroke_width,
                stroke_opacity=op.opacity,
                fill_opacity=op.opacity if fill_rgb else 1.0,
            )
        elif op.type == "circle":
            target_rect = _norm_to_pdf_rect(rect, op.x, op.y, op.width, op.height)
            shape.draw_oval(target_rect)
            fill_rgb = hex_to_rgb(op.fill_color) if op.fill_color else None
            shape.finish(
                color=hex_to_rgb(op.color),
                fill=fill_rgb,
                width=op.stroke_width,
                stroke_opacity=op.opacity,
                fill_opacity=op.opacity if fill_rgb else 1.0,
            )
        elif op.type == "line":
            p1 = pymupdf.Point(rect.x0 + op.x1 * rect.width, rect.y0 + op.y1 * rect.height)
            p2 = pymupdf.Point(rect.x0 + op.x2 * rect.width, rect.y0 + op.y2 * rect.height)
            shape.draw_line(p1, p2)
            shape.finish(
                color=hex_to_rgb(op.color),
                width=op.stroke_width,
                stroke_opacity=op.opacity,
                lineCap=1,
            )
        elif op.type == "freehand":
            pts = [
                pymupdf.Point(rect.x0 + pt.x * rect.width, rect.y0 + pt.y * rect.height)
                for pt in op.points
            ]
            shape.draw_polyline(pts)
            shape.finish(
                color=hex_to_rgb(op.color),
                width=op.stroke_width,
                stroke_opacity=op.opacity,
                lineCap=1,
                lineJoin=1,
            )
        shape.commit(overlay=True)

    def apply_edits(
        self,
        payload: ApplyEditsRequest,
        current_user: User,
    ) -> ApplyEditsResponse:
        """Apply ordered normalized editing operations to an owned PDF and save as new Document."""
        source_doc, raw_bytes, expected_pages = self._load_validated_owned_pdf(
            payload.document_id, current_user
        )

        for idx, op in enumerate(payload.operations, start=1):
            if op.page_number > expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Operation #{idx} targets page {op.page_number}, "
                        f"but the PDF has {expected_pages} page(s)."
                    ),
                )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be edited.",
                    )

                for op in payload.operations:
                    page = fitz_doc[op.page_number - 1]
                    self._apply_operation_to_page(page, op)

                edited_bytes = fitz_doc.tobytes(deflate=True)
        except HTTPException:
            raise
        except UnsupportedCharactersError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except (FontRegistryError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            logger.warning(
                "Failed applying PDF edits doc=%s (%s)",
                payload.document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to apply editing operations to the PDF.",
            ) from exc

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "edited"),
        )
        saved_doc = self._validate_and_persist_edited_pdf(
            source_doc_id=payload.document_id,
            current_user=current_user,
            edited_bytes=edited_bytes,
            target_filename=target_name,
        )

        return ApplyEditsResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            edited_filename=saved_doc.original_filename,
            original_file_size=len(raw_bytes),
            edited_file_size=len(edited_bytes),
            page_count=saved_doc.page_count,
            operations_applied=len(payload.operations),
            message=f"Applied {len(payload.operations)} editing operation(s) cleanly.",
            document=DocumentResponse.model_validate(saved_doc),
        )

    def _validate_and_persist_edited_pdf(
        self,
        *,
        source_doc_id: uuid.UUID,
        current_user: User,
        edited_bytes: bytes,
        target_filename: str,
    ) -> Document:
        """Validate generated PDF structure, persist via LocalDocumentStorage, and handle DB rollback."""
        if len(edited_bytes) > settings.max_upload_size_bytes * 2:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Edited PDF exceeds maximum allowed output size.",
            )

        try:
            if not edited_bytes.startswith(b"%PDF-"):
                raise ValueError("Missing PDF header.")
            verify_reader = PdfReader(io.BytesIO(edited_bytes), strict=False)
            final_pages = len(verify_reader.pages)
            if final_pages <= 0:
                raise ValueError("Edited PDF has zero pages.")
            _ = verify_reader.pages[0]
        except Exception as exc:
            logger.error(
                "Generated edited PDF failed validation doc=%s (%s)",
                source_doc_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Edited PDF output failed structure verification.",
            ) from exc

        new_doc_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=new_doc_id,
            content=edited_bytes,
        )

        try:
            saved = self.repo.create(
                document_id=new_doc_id,
                user_id=current_user.id,
                original_filename=target_filename,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=len(edited_bytes),
                mime_type="application/pdf",
                page_count=final_pages,
                is_generated=True,
                source_tool="pdf_editing",
            )
            from app.services.activity_recorder import record_activity_safe

            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="pdf_edited",
                category="editing",
                title=f"Edited PDF: {saved.original_filename}",
                description=f"Saved edited PDF '{saved.original_filename}' ({final_pages} page(s)).",
                document_id=saved.id,
                target_route="/tools/edit-pdf",
            )
            return saved
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting edited document; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save edited PDF document.",
            ) from exc

    @staticmethod
    def _watermark_anchor_and_angle(
        rect: pymupdf.Rect,
        position: WatermarkPosition,
        rotation: float,
    ) -> tuple[float, float, float]:
        """Compute visual center anchor (cx, cy) and rotation angle on a page rect."""
        cx = rect.x0 + rect.width / 2.0
        if position == "top":
            cy = rect.y0 + max(36.0, rect.height * 0.12)
        elif position == "bottom":
            cy = rect.y1 - max(36.0, rect.height * 0.12)
        else:
            cy = rect.y0 + rect.height / 2.0

        effective_angle = (
            45.0 if position == "diagonal" and abs(rotation) < 1e-6 else rotation
        )
        return cx, cy, effective_angle

    @staticmethod
    def _prepare_watermark_image(
        image_bytes: bytes,
        *,
        opacity: float,
        rotation: float,
    ) -> tuple[bytes, int, int]:
        """Validate JPG/PNG bytes, apply opacity & rotation via Pillow, and export RGBA PNG."""
        if len(image_bytes) > MAX_WATERMARK_IMAGE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Watermark image exceeds the 10 MB size limit.",
            )

        img = ImageOps.exif_transpose(validate_image_bytes(image_bytes, ("JPEG", "PNG")))
        if max(img.size) > MAX_WATERMARK_IMAGE_DIM_PX:
            img.thumbnail(
                (MAX_WATERMARK_IMAGE_DIM_PX, MAX_WATERMARK_IMAGE_DIM_PX),
                Image.Resampling.LANCZOS,
            )

        rgba = img.convert("RGBA")
        r, g, b, alpha = rgba.split()
        alpha = alpha.point(lambda val: int(round(val * opacity)))
        transparent_img = Image.merge("RGBA", (r, g, b, alpha))

        if abs(rotation) > 1e-6:
            transparent_img = transparent_img.rotate(
                rotation,
                expand=True,
                resample=Image.Resampling.BICUBIC,
            )

        width_px, height_px = transparent_img.size
        if width_px <= 0 or height_px <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Watermark image has invalid dimensions.",
            )

        buf = io.BytesIO()
        transparent_img.save(buf, format="PNG")
        return buf.getvalue(), width_px, height_px

    async def add_watermark(
        self,
        *,
        payload: WatermarkRequest,
        image_file: UploadFile | None,
        current_user: User,
    ) -> WatermarkPdfResponse:
        """Stamp a text or image watermark across selected pages of an owned PDF."""
        image_bytes: bytes | None = None
        if payload.watermark_type == "image":
            if image_file is None or not image_file.filename:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An image file (.jpg, .jpeg, or .png) is required for image watermarks.",
                )
            try:
                _, image_bytes = await read_bounded_upload(
                    image_file, (".jpg", ".jpeg", ".png")
                )
            finally:
                await image_file.close()
        elif image_file is not None:
            await image_file.close()

        source_doc, raw_bytes, expected_pages = self._load_validated_owned_pdf(
            payload.document_id, current_user
        )

        if payload.page_mode == "all":
            target_pages = list(range(1, expected_pages + 1))
        else:
            target_pages = resolve_page_selection(
                pages=None,
                ranges=payload.page_ranges,
                total_pages=expected_pages,
            )

        prepared_png: bytes | None = None
        img_w_px = 1
        img_h_px = 1
        base_angle = (
            45.0
            if payload.position == "diagonal" and abs(payload.rotation) < 1e-6
            else payload.rotation
        )
        if payload.watermark_type == "image":
            assert image_bytes is not None
            prepared_png, img_w_px, img_h_px = self._prepare_watermark_image(
                image_bytes,
                opacity=payload.opacity,
                rotation=base_angle,
            )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be watermarked.",
                    )

                for page_num in target_pages:
                    page = fitz_doc[page_num - 1]
                    rect = page.rect
                    cx, cy, effective_angle = self._watermark_anchor_and_angle(
                        rect, payload.position, payload.rotation
                    )

                    if payload.watermark_type == "text":
                        assert payload.text is not None
                        text_val = payload.text.strip()
                        text_len = pymupdf.get_text_length(
                            text_val,
                            fontname="helv",
                            fontsize=payload.font_size,
                        )
                        start_pt = pymupdf.Point(
                            cx - text_len / 2.0,
                            cy + payload.font_size * 0.35,
                        )
                        morph_arg = (
                            (pymupdf.Point(cx, cy), pymupdf.Matrix(effective_angle))
                            if abs(effective_angle) > 1e-6
                            else None
                        )
                        page.insert_text(
                            start_pt,
                            text_val,
                            fontsize=payload.font_size,
                            fontname="helv",
                            color=hex_to_rgb(payload.color),
                            fill_opacity=payload.opacity,
                            morph=morph_arg,
                            overlay=True,
                        )
                    else:
                        assert prepared_png is not None
                        box_w = max(24.0, rect.width * payload.scale)
                        box_h = box_w * (img_h_px / img_w_px)
                        max_h = rect.height * 0.85
                        if box_h > max_h:
                            box_h = max_h
                            box_w = box_h * (img_w_px / img_h_px)

                        img_rect = pymupdf.Rect(
                            cx - box_w / 2.0,
                            cy - box_h / 2.0,
                            cx + box_w / 2.0,
                            cy + box_h / 2.0,
                        )
                        page.insert_image(
                            img_rect,
                            stream=prepared_png,
                            keep_proportion=True,
                            overlay=True,
                        )

                watermarked_bytes = fitz_doc.tobytes(deflate=True)
        except HTTPException:
            raise
        except UnsupportedCharactersError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        except (FontRegistryError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            logger.warning(
                "Failed applying watermark doc=%s (%s)",
                payload.document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to apply watermark to PDF document.",
            ) from exc

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "watermarked"),
        )
        saved_doc = self._validate_and_persist_edited_pdf(
            source_doc_id=payload.document_id,
            current_user=current_user,
            edited_bytes=watermarked_bytes,
            target_filename=target_name,
        )

        return WatermarkPdfResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            watermarked_filename=saved_doc.original_filename,
            watermark_type=payload.watermark_type,
            pages_watermarked=len(target_pages),
            page_count=saved_doc.page_count,
            file_size=len(watermarked_bytes),
            message=(
                f"Applied {payload.watermark_type} watermark to "
                f"{len(target_pages)} page(s)."
            ),
            document=DocumentResponse.model_validate(saved_doc),
        )
