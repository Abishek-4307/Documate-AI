"""PDF organization processing services using pypdf and secure local storage."""

import io
import logging
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import uuid

from fastapi import HTTPException, status
from pypdf import PdfReader, PdfWriter
from pypdf.errors import FileNotDecryptedError, PdfReadError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.document import DocumentResponse
from app.schemas.organization import (
    ExtractPdfRequest,
    MergePdfRequest,
    OrganizePdfRequest,
    PageNumbersRequest,
    PlacementOption,
    RemovePagesRequest,
    RotatePdfRequest,
    SplitPdfRequest,
    SplitPdfResponse,
)
from app.services.storage_service import DocumentStorageBackend, get_document_storage

logger = logging.getLogger(__name__)

CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
RANGE_TOKEN_RE = re.compile(r"^(\d+)(?:\s*-\s*(\d+))?$")


def sanitize_output_filename(raw_name: str | None, default_name: str) -> str:
    """Sanitize a requested output PDF filename against path traversal and unsafe characters."""
    if not raw_name or not raw_name.strip():
        return default_name

    if (
        "\x00" in raw_name
        or ".." in raw_name
        or "/" in raw_name
        or "\\" in raw_name
        or ":" in raw_name
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsafe output filename rejected.",
        )

    base_name = PurePosixPath(PureWindowsPath(raw_name).name).name
    cleaned = CONTROL_CHARS_RE.sub("", base_name).strip()
    if not cleaned or cleaned in {".", "..", ".pdf"}:
        return default_name

    if not cleaned.lower().endswith(".pdf"):
        cleaned = f"{cleaned}.pdf"

    if len(cleaned) > 255:
        cleaned = f"{cleaned[:-4][:251]}.pdf"
    return cleaned


def derive_output_name(source_name: str, suffix: str) -> str:
    """Build a clean derived filename like 'report_rotated.pdf'."""
    stem = source_name[:-4] if source_name.lower().endswith(".pdf") else source_name
    stem = stem[:200]
    return f"{stem}_{suffix}.pdf"


def parse_page_ranges(ranges_str: str | None, total_pages: int) -> list[tuple[int, int]]:
    """Parse comma-separated 1-based page numbers/ranges like '1-3, 5' into validated tuples."""
    if not ranges_str or not ranges_str.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Page ranges are required.",
        )

    parsed: list[tuple[int, int]] = []
    tokens = [token.strip() for token in ranges_str.split(",") if token.strip()]
    if not tokens:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Page ranges cannot be empty.",
        )

    for token in tokens:
        match = RANGE_TOKEN_RE.match(token)
        if not match:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page range syntax: '{token}'. Use formats like '1-3, 5'.",
            )
        start = int(match.group(1))
        end = int(match.group(2)) if match.group(2) is not None else start

        if start < 1 or end < 1 or start > total_pages or end > total_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Page range '{token}' is out of bounds for a {total_pages}-page PDF.",
            )
        if start > end:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid page range '{token}': start page cannot exceed end page.",
            )
        parsed.append((start, end))

    return parsed


def resolve_page_selection(
    *,
    pages: list[int] | None,
    ranges: str | None,
    total_pages: int,
) -> list[int]:
    """Resolve explicit page numbers and/or range strings into sorted unique 1-based pages."""
    selected: set[int] = set()

    if pages:
        for page_num in pages:
            if page_num < 1 or page_num > total_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Page number {page_num} is out of bounds (1-{total_pages}).",
                )
            selected.add(page_num)

    if ranges and ranges.strip():
        for start, end in parse_page_ranges(ranges, total_pages):
            selected.update(range(start, end + 1))

    if not selected:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one page or valid page range.",
        )

    return sorted(selected)


def _escape_pdf_text(text_value: str) -> str:
    """Escape parentheses and backslashes for PDF literal strings."""
    return text_value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_page_number_overlay(
    *,
    page_width: float,
    page_height: float,
    origin_x: float,
    origin_y: float,
    label: str,
    placement: PlacementOption,
    font_size: int,
) -> PdfReader:
    """Generate a single-page transparent PDF overlay containing the page number text."""
    margin_x = max(24.0, min(36.0, page_width * 0.06))
    margin_y = max(20.0, min(32.0, page_height * 0.05))
    approx_text_width = len(label) * font_size * 0.52

    if placement.endswith("left"):
        pos_x = origin_x + margin_x
    elif placement.endswith("center"):
        pos_x = origin_x + max(margin_x, (page_width - approx_text_width) / 2.0)
    else:
        pos_x = origin_x + max(margin_x, page_width - margin_x - approx_text_width)

    if placement.startswith("top"):
        pos_y = origin_y + max(margin_y, page_height - margin_y - font_size)
    else:
        pos_y = origin_y + margin_y

    escaped_label = _escape_pdf_text(label)
    stream_body = (
        f"BT\n/F1 {font_size} Tf\n0.15 0.18 0.25 rg\n"
        f"{pos_x:.2f} {pos_y:.2f} Td\n({escaped_label}) Tj\nET\n"
    ).encode("latin-1")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            f"3 0 obj\n<< /Type /Page /Parent 2 0 R "
            f"/MediaBox [{origin_x:.2f} {origin_y:.2f} {origin_x + page_width:.2f} {origin_y + page_height:.2f}] "
            f"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ).encode("latin-1"),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream_body)} >>\nstream\n".encode("latin-1")
            + stream_body
            + b"endstream\nendobj\n"
        ),
    ]

    pdf_buffer = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(pdf_buffer))
        pdf_buffer.extend(obj)

    xref_start = len(pdf_buffer)
    pdf_buffer.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    pdf_buffer.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        pdf_buffer.extend(f"{offset:010d} 00000 n \n".encode("latin-1"))

    pdf_buffer.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_start}\n%%EOF\n"
        ).encode("latin-1")
    )

    return PdfReader(io.BytesIO(bytes(pdf_buffer)))


class PdfOrganizationService:
    """Executes authenticated PDF organization tools and saves new Document records."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
    ) -> None:
        self.db = db
        self.repo = DocumentRepository(db)
        self.storage = storage or get_document_storage()

    def _get_owned_document_and_reader(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, PdfReader]:
        """Verify ownership, resolve physical file safely, and open validated PdfReader."""
        document = self.repo.get_by_id_for_user(document_id, current_user.id)
        if document is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )

        file_path: Path | None = self.storage.resolve_existing_file(document.storage_path)
        if file_path is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document file is unavailable.",
            )

        try:
            reader = PdfReader(str(file_path), strict=False)
            if reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Encrypted PDFs are not supported for organization operations.",
                )
            page_count = len(reader.pages)
            if page_count <= 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF contains no readable pages.",
                )
            _ = reader.pages[0]
        except HTTPException:
            raise
        except (PdfReadError, FileNotDecryptedError, KeyError, IndexError, ValueError, OSError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc

        return document, reader

    def _render_writer_bytes(self, writer: PdfWriter) -> tuple[bytes, int]:
        """Serialize PdfWriter output into bytes and enforce output size/page limits."""
        page_count = len(writer.pages)
        if page_count <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Operation produced an empty PDF.",
            )
        if page_count > settings.MAX_PDF_PAGES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Resulting PDF exceeds maximum limit of {settings.MAX_PDF_PAGES} pages.",
            )

        buffer = io.BytesIO()
        writer.write(buffer)
        output_bytes = buffer.getvalue()

        if len(output_bytes) > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Resulting PDF exceeds maximum size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )
        return output_bytes, page_count

    def _persist_generated_pdf(
        self,
        *,
        current_user: User,
        original_filename: str,
        writer: PdfWriter,
    ) -> Document:
        """Save generated PDF bytes under a new UUID filename and persist Document metadata."""
        output_bytes, page_count = self._render_writer_bytes(writer)
        document_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=document_id,
            content=output_bytes,
        )

        try:
            document = self.repo.create(
                document_id=document_id,
                user_id=current_user.id,
                original_filename=original_filename,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=len(output_bytes),
                mime_type="application/pdf",
                page_count=page_count,
                is_generated=True,
                source_tool="pdf_organization",
            )
            from app.services.activity_recorder import record_activity_safe

            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="pdf_organized",
                category="document",
                title=f"Organized PDF: {document.original_filename}",
                description=f"Created organized PDF '{document.original_filename}' ({page_count} page(s)).",
                document_id=document.id,
                target_route="/documents",
            )
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting generated PDF metadata; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save generated document.",
            ) from exc

        return document

    def merge_pdfs(self, payload: MergePdfRequest, current_user: User) -> Document:
        """Merge two or more user-owned PDFs in exact requested order."""
        writer = PdfWriter()
        total_pages = 0

        for doc_id in payload.document_ids:
            _, reader = self._get_owned_document_and_reader(doc_id, current_user)
            total_pages += len(reader.pages)
            if total_pages > settings.MAX_PDF_PAGES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Merged PDF cannot exceed {settings.MAX_PDF_PAGES} pages.",
                )
            for page in reader.pages:
                writer.add_page(page)

        output_name = sanitize_output_filename(
            payload.output_filename,
            "merged_document.pdf",
        )
        return self._persist_generated_pdf(
            current_user=current_user,
            original_filename=output_name,
            writer=writer,
        )

    def split_pdf(self, payload: SplitPdfRequest, current_user: User) -> SplitPdfResponse:
        """Split a PDF by page ranges or into separate single-page PDF documents."""
        source_doc, reader = self._get_owned_document_and_reader(
            payload.document_id, current_user
        )
        total_pages = len(reader.pages)

        if payload.mode == "every_page":
            segments = [(page_num, page_num) for page_num in range(1, total_pages + 1)]
        else:
            segments = parse_page_ranges(payload.ranges, total_pages)

        created_docs: list[Document] = []
        created_paths: list[str] = []

        try:
            for idx, (start, end) in enumerate(segments, start=1):
                writer = PdfWriter()
                for page_num in range(start, end + 1):
                    writer.add_page(reader.pages[page_num - 1])

                output_bytes, page_count = self._render_writer_bytes(writer)
                document_id = uuid.uuid4()
                stored_filename, relative_path = self.storage.save_pdf(
                    user_id=current_user.id,
                    document_id=document_id,
                    content=output_bytes,
                )
                created_paths.append(relative_path)

                suffix = f"page_{start}" if start == end else f"part_{idx}_{start}-{end}"
                output_name = derive_output_name(source_doc.original_filename, suffix)

                doc = Document(
                    id=document_id,
                    user_id=current_user.id,
                    original_filename=output_name,
                    stored_filename=stored_filename,
                    storage_path=relative_path,
                    file_size=len(output_bytes),
                    mime_type="application/pdf",
                    page_count=page_count,
                )
                self.db.add(doc)
                created_docs.append(doc)

            self.db.commit()
            for doc in created_docs:
                self.db.refresh(doc)
        except HTTPException:
            self.db.rollback()
            for rel_path in created_paths:
                self.storage.delete_file(rel_path)
            raise
        except SQLAlchemyError as exc:
            self.db.rollback()
            for rel_path in created_paths:
                self.storage.delete_file(rel_path)
            logger.error("Failed persisting split PDF records; cleaned up generated files.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save split PDF documents.",
            ) from exc

        return SplitPdfResponse(
            documents=[DocumentResponse.model_validate(doc) for doc in created_docs],
            created_count=len(created_docs),
        )

    def organize_pdf(self, payload: OrganizePdfRequest, current_user: User) -> Document:
        """Reorder all pages of a PDF after validating every page appears exactly once."""
        source_doc, reader = self._get_owned_document_and_reader(
            payload.document_id, current_user
        )
        total_pages = len(reader.pages)
        expected_pages = list(range(1, total_pages + 1))

        if len(payload.page_order) != total_pages or sorted(payload.page_order) != expected_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"page_order must contain every page from 1 to {total_pages} exactly once.",
            )

        writer = PdfWriter()
        for page_num in payload.page_order:
            writer.add_page(reader.pages[page_num - 1])

        output_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "organized"),
        )
        return self._persist_generated_pdf(
            current_user=current_user,
            original_filename=output_name,
            writer=writer,
        )

    def rotate_pdf(self, payload: RotatePdfRequest, current_user: User) -> Document:
        """Rotate selected pages or all pages by 90, 180, or 270 degrees."""
        source_doc, reader = self._get_owned_document_and_reader(
            payload.document_id, current_user
        )
        total_pages = len(reader.pages)

        if payload.apply_to_all:
            target_pages = set(range(1, total_pages + 1))
        else:
            if not payload.pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Select at least one page to rotate or enable apply_to_all.",
                )
            target_pages = set(
                resolve_page_selection(
                    pages=payload.pages,
                    ranges=None,
                    total_pages=total_pages,
                )
            )

        writer = PdfWriter()
        for page_idx, page in enumerate(reader.pages, start=1):
            added = writer.add_page(page)
            if page_idx in target_pages:
                added.rotate(payload.rotation)

        output_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, f"rotated_{payload.rotation}"),
        )
        return self._persist_generated_pdf(
            current_user=current_user,
            original_filename=output_name,
            writer=writer,
        )

    def extract_pages(self, payload: ExtractPdfRequest, current_user: User) -> Document:
        """Extract selected pages or ranges into a new PDF in original document order."""
        source_doc, reader = self._get_owned_document_and_reader(
            payload.document_id, current_user
        )
        total_pages = len(reader.pages)
        selected_pages = resolve_page_selection(
            pages=payload.pages,
            ranges=payload.ranges,
            total_pages=total_pages,
        )

        writer = PdfWriter()
        for page_num in selected_pages:
            writer.add_page(reader.pages[page_num - 1])

        output_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "extracted"),
        )
        return self._persist_generated_pdf(
            current_user=current_user,
            original_filename=output_name,
            writer=writer,
        )

    def remove_pages(self, payload: RemovePagesRequest, current_user: User) -> Document:
        """Remove selected pages from a PDF while preventing an empty output PDF."""
        source_doc, reader = self._get_owned_document_and_reader(
            payload.document_id, current_user
        )
        total_pages = len(reader.pages)
        to_remove = set(
            resolve_page_selection(
                pages=payload.pages,
                ranges=payload.ranges,
                total_pages=total_pages,
            )
        )

        if len(to_remove) >= total_pages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot remove all pages from the PDF; at least one page must remain.",
            )

        writer = PdfWriter()
        for page_num in range(1, total_pages + 1):
            if page_num not in to_remove:
                writer.add_page(reader.pages[page_num - 1])

        output_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "pages_removed"),
        )
        return self._persist_generated_pdf(
            current_user=current_user,
            original_filename=output_name,
            writer=writer,
        )

    def add_page_numbers(
        self, payload: PageNumbersRequest, current_user: User
    ) -> Document:
        """Overlay configurable page numbers onto each page of a PDF copy."""
        source_doc, reader = self._get_owned_document_and_reader(
            payload.document_id, current_user
        )

        writer = PdfWriter()
        for index, page in enumerate(reader.pages):
            copied_page = writer.add_page(page)
            mediabox = copied_page.mediabox
            origin_x = float(mediabox.left)
            origin_y = float(mediabox.bottom)
            page_width = float(mediabox.width)
            page_height = float(mediabox.height)

            label = str(payload.start_number + index)
            overlay_reader = build_page_number_overlay(
                page_width=page_width,
                page_height=page_height,
                origin_x=origin_x,
                origin_y=origin_y,
                label=label,
                placement=payload.placement,
                font_size=payload.font_size,
            )
            copied_page.merge_page(overlay_reader.pages[0])

        output_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "numbered"),
        )
        return self._persist_generated_pdf(
            current_user=current_user,
            original_filename=output_name,
            writer=writer,
        )
