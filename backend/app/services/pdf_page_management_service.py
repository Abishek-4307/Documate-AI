"""Authenticated structural PDF page-management engine using PyMuPDF (Step 5)."""

from collections import defaultdict, deque
import io
import logging
import threading
import time
import uuid

from fastapi import HTTPException, status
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
    DeletePagesRequest,
    DuplicatePagesRequest,
    ExtractPagesRequest,
    InsertBlankPageRequest,
    InsertFromPdfRequest,
    MergeDocumentsRequest,
    ReorderPagesRequest,
    RotatePagesRequest,
    SplitDocumentRequest,
)
from app.services.pdf_editing_service import PdfEditingService
from app.services.pdf_organization_service import (
    derive_output_name,
    parse_page_ranges,
    resolve_page_selection,
    sanitize_output_filename,
)
from app.services.storage_service import DocumentStorageBackend, get_document_storage

logger = logging.getLogger(__name__)

STANDARD_PAPER_SIZES_PT: dict[str, tuple[float, float]] = {
    "A4": (595.0, 842.0),
    "A3": (842.0, 1191.0),
    "A5": (420.0, 595.0),
    "Letter": (612.0, 792.0),
    "Legal": (612.0, 1008.0),
}

MAX_SPLIT_OUTPUT_DOCUMENTS = 100
MAX_PAGE_OPS_PER_MINUTE = 60
PAGE_OPS_RATE_WINDOW_SECONDS = 60.0


class PdfPageManagementRateLimiter:
    """Thread-safe sliding-window per-user rate limiter for structural page mutations."""

    def __init__(
        self,
        max_requests: int = MAX_PAGE_OPS_PER_MINUTE,
        window_seconds: float = PAGE_OPS_RATE_WINDOW_SECONDS,
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check_and_consume(self, user_id: uuid.UUID | str) -> None:
        key = str(user_id)
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Rate limit exceeded for PDF page management. Please wait briefly and try again.",
                )
            bucket.append(now)

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()


PAGE_MANAGEMENT_RATE_LIMITER = PdfPageManagementRateLimiter()


def _detect_standard_size_name(width_pt: float, height_pt: float) -> str:
    """Match page point dimensions (portrait or landscape) to nearest standard paper size."""
    small = min(width_pt, height_pt)
    large = max(width_pt, height_pt)
    for name, (pw, ph) in STANDARD_PAPER_SIZES_PT.items():
        if abs(small - pw) <= 4.0 and abs(large - ph) <= 4.0:
            return name
    return "Custom"


def _compute_orientation(width_pt: float, height_pt: float) -> str:
    if abs(width_pt - height_pt) <= 1.0:
        return "square"
    return "portrait" if height_pt > width_pt else "landscape"


def _resolve_ordered_pages(
    *,
    pages: list[int] | None,
    ranges: str | None,
    total_pages: int,
    preserve_order: bool = True,
) -> list[int]:
    """
    Resolve explicit pages and/or ranges into 1-based page numbers, preserving
    exact requested sequence without duplicates when preserve_order=True.
    """
    if not preserve_order:
        return resolve_page_selection(pages=pages, ranges=ranges, total_pages=total_pages)

    ordered: list[int] = []
    seen: set[int] = set()

    if pages:
        for p in pages:
            if p < 1 or p > total_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Page number {p} is out of bounds (1-{total_pages}).",
                )
            if p not in seen:
                seen.add(p)
                ordered.append(p)

    if ranges and ranges.strip():
        for start, end in parse_page_ranges(ranges, total_pages):
            for p in range(start, end + 1):
                if p not in seen:
                    seen.add(p)
                    ordered.append(p)

    if not ordered:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one page or valid page range.",
        )
    return ordered


def _resolve_insert_index(
    position: str,
    target_page: int | None,
    total_pages: int,
) -> int:
    """Resolve 0-based PyMuPDF insert index from position and 1-based target_page."""
    if position == "beginning":
        return 0
    if position == "end":
        return total_pages

    if target_page is None or target_page < 1 or target_page > total_pages:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid target_page {target_page}. Document has {total_pages} page(s).",
        )
    return (target_page - 1) if position == "before" else target_page


def _compute_blank_page_dimensions(
    request: InsertBlankPageRequest,
    fitz_doc: pymupdf.Document,
) -> tuple[float, float]:
    """Compute final (width_pt, height_pt) honoring size preset and orientation."""
    if request.page_size == "custom":
        assert request.custom_width_pt is not None and request.custom_height_pt is not None
        base_w = float(request.custom_width_pt)
        base_h = float(request.custom_height_pt)
    elif request.page_size == "match_target":
        ref_page_num = request.target_page or (
            1 if request.position == "beginning" else len(fitz_doc)
        )
        ref_page_num = max(1, min(len(fitz_doc), ref_page_num))
        ref_rect = fitz_doc[ref_page_num - 1].rect
        return round(float(ref_rect.width), 2), round(float(ref_rect.height), 2)
    else:
        base_w, base_h = STANDARD_PAPER_SIZES_PT[request.page_size]

    small = min(base_w, base_h)
    large = max(base_w, base_h)
    if request.orientation == "landscape":
        return large, small
    return small, large


class PdfPageManagementService:
    """Service providing structural PDF page inspection and page-level mutations."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
        rate_limiter: PdfPageManagementRateLimiter | None = None,
    ) -> None:
        self.db = db
        self.storage = storage or get_document_storage()
        self.repo = DocumentRepository(db)
        self.editing_service = PdfEditingService(db, storage=self.storage)
        self.rate_limiter = rate_limiter or PAGE_MANAGEMENT_RATE_LIMITER

    def _open_owned_fitz(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, bytes, pymupdf.Document]:
        """Validate ownership and return opened PyMuPDF Document cleanly."""
        doc, raw_bytes, expected_pages = self.editing_service._load_validated_owned_pdf(
            document_id, current_user
        )
        try:
            fitz_doc = pymupdf.open(stream=raw_bytes, filetype="pdf")
            if fitz_doc.needs_pass or len(fitz_doc) != expected_pages or len(fitz_doc) <= 0:
                fitz_doc.close()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF cannot be processed for page management.",
                )
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "PyMuPDF failed opening doc=%s (%s)", document_id, type(exc).__name__
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc
        return doc, raw_bytes, fitz_doc

    def _enforce_page_budget(self, resulting_pages: int) -> None:
        if resulting_pages <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Operation cannot produce an empty PDF; at least one page must remain.",
            )
        if resulting_pages > settings.MAX_PDF_PAGES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Resulting PDF exceeds the maximum limit of {settings.MAX_PDF_PAGES} pages.",
            )

    def _save_and_respond(
        self,
        *,
        source_doc: Document,
        previous_page_count: int,
        fitz_doc: pymupdf.Document,
        current_user: User,
        operation: str,
        default_suffix: str,
        output_filename: str | None,
        message: str,
        warnings: list[str] | None = None,
    ) -> dict:
        self._enforce_page_budget(len(fitz_doc))
        edited_bytes = fitz_doc.tobytes(garbage=3, deflate=True)
        resolved_name = sanitize_output_filename(
            output_filename,
            derive_output_name(source_doc.original_filename, default_suffix),
        )
        saved_doc = self.editing_service._validate_and_persist_edited_pdf(
            source_doc_id=source_doc.id,
            current_user=current_user,
            edited_bytes=edited_bytes,
            target_filename=resolved_name,
        )
        return {
            "document_id": saved_doc.id,
            "operation": operation,
            "original_filename": source_doc.original_filename,
            "edited_filename": saved_doc.original_filename,
            "original_file_size": source_doc.file_size,
            "edited_file_size": saved_doc.file_size,
            "previous_page_count": previous_page_count,
            "page_count": saved_doc.page_count,
            "warnings": warnings or [],
            "message": message,
            "document": saved_doc,
        }

    def get_page_info(self, document_id: uuid.UUID, current_user: User) -> dict:
        """Return complete structural metadata for every page of an owned PDF."""
        doc, _, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            pages = []
            has_labels = False
            for idx in range(len(fitz_doc)):
                page = fitz_doc[idx]
                rect = page.rect
                width_pt = round(float(rect.width), 2)
                height_pt = round(float(rect.height), 2)
                rotation = int(page.rotation or 0) % 360
                raw_label = None
                try:
                    lbl = page.get_label()
                    if isinstance(lbl, str) and lbl.strip():
                        raw_label = lbl.strip()
                        has_labels = True
                except Exception:
                    raw_label = None

                annots = list(page.annots() or [])
                images = page.get_image_info(xrefs=False)
                has_text = bool((page.get_text("text") or "").strip())

                pages.append(
                    {
                        "page_number": idx + 1,
                        "width_pt": max(width_pt, 1.0),
                        "height_pt": max(height_pt, 1.0),
                        "rotation": rotation,
                        "orientation": _compute_orientation(width_pt, height_pt),
                        "standard_size": _detect_standard_size_name(width_pt, height_pt),
                        "page_label": raw_label,
                        "annotation_count": len(annots),
                        "image_count": len(images),
                        "has_text": has_text,
                    }
                )

            return {
                "document_id": doc.id,
                "original_filename": doc.original_filename,
                "file_size": doc.file_size,
                "page_count": len(pages),
                "has_page_labels": has_labels,
                "pages": pages,
            }
        finally:
            fitz_doc.close()

    def insert_blank_pages(
        self,
        document_id: uuid.UUID,
        request: InsertBlankPageRequest,
        current_user: User,
    ) -> dict:
        """Insert configurable blank pages at beginning, end, or before/after a target page."""
        self.rate_limiter.check_and_consume(current_user.id)
        doc, _, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            prev_count = len(fitz_doc)
            self._enforce_page_budget(prev_count + request.count)
            insert_idx = _resolve_insert_index(
                request.position, request.target_page, prev_count
            )
            width_pt, height_pt = _compute_blank_page_dimensions(request, fitz_doc)

            for offset in range(request.count):
                fitz_doc.new_page(
                    pno=insert_idx + offset,
                    width=width_pt,
                    height=height_pt,
                )

            return self._save_and_respond(
                source_doc=doc,
                previous_page_count=prev_count,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="insert_blank",
                default_suffix="with_blank_pages",
                output_filename=request.output_filename,
                message=f"Inserted {request.count} blank page(s) successfully.",
            )
        finally:
            fitz_doc.close()

    def insert_pages_from_pdf(
        self,
        document_id: uuid.UUID,
        request: InsertFromPdfRequest,
        current_user: User,
    ) -> dict:
        """Insert all or selected pages from another user-owned PDF at a target position."""
        self.rate_limiter.check_and_consume(current_user.id)
        target_doc, _, target_fitz = self._open_owned_fitz(document_id, current_user)
        _, _, src_fitz = self._open_owned_fitz(request.source_document_id, current_user)
        try:
            prev_count = len(target_fitz)
            src_total = len(src_fitz)
            insert_idx = _resolve_insert_index(
                request.position, request.target_page, prev_count
            )

            if request.pages is not None or (request.ranges and request.ranges.strip()):
                selected = _resolve_ordered_pages(
                    pages=request.pages,
                    ranges=request.ranges,
                    total_pages=src_total,
                    preserve_order=True,
                )
            else:
                selected = list(range(1, src_total + 1))

            self._enforce_page_budget(prev_count + len(selected))

            # Insert cleanly in exact requested sequence preserving resources & links
            for offset, pno in enumerate(selected):
                target_fitz.insert_pdf(
                    src_fitz,
                    from_page=pno - 1,
                    to_page=pno - 1,
                    start_at=insert_idx + offset,
                    links=True,
                    annots=True,
                )

            return self._save_and_respond(
                source_doc=target_doc,
                previous_page_count=prev_count,
                fitz_doc=target_fitz,
                current_user=current_user,
                operation="insert_pdf",
                default_suffix="pages_inserted",
                output_filename=request.output_filename,
                message=f"Inserted {len(selected)} page(s) from selected PDF successfully.",
            )
        finally:
            src_fitz.close()
            target_fitz.close()

    def delete_pages(
        self,
        document_id: uuid.UUID,
        request: DeletePagesRequest,
        current_user: User,
    ) -> dict:
        """Delete one or more selected pages while preserving remaining page order."""
        self.rate_limiter.check_and_consume(current_user.id)
        doc, _, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            prev_count = len(fitz_doc)
            to_delete = set(
                resolve_page_selection(
                    pages=request.pages,
                    ranges=request.ranges,
                    total_pages=prev_count,
                )
            )
            if len(to_delete) >= prev_count:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot delete all pages from the PDF; at least one page must remain.",
                )

            keep_zero_based = [
                idx for idx in range(prev_count) if (idx + 1) not in to_delete
            ]
            fitz_doc.select(keep_zero_based)

            return self._save_and_respond(
                source_doc=doc,
                previous_page_count=prev_count,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="delete",
                default_suffix="pages_deleted",
                output_filename=request.output_filename,
                message=f"Deleted {len(to_delete)} page(s); {len(keep_zero_based)} page(s) remaining.",
            )
        finally:
            fitz_doc.close()

    def reorder_pages(
        self,
        document_id: uuid.UUID,
        request: ReorderPagesRequest,
        current_user: User,
    ) -> dict:
        """Reorder every page in the PDF according to a complete 1..page_count permutation."""
        self.rate_limiter.check_and_consume(current_user.id)
        doc, _, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            prev_count = len(fitz_doc)
            expected = list(range(1, prev_count + 1))
            if len(request.page_order) != prev_count or sorted(request.page_order) != expected:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"page_order must contain every page from 1 to {prev_count} exactly once.",
                )

            fitz_doc.select([pno - 1 for pno in request.page_order])

            return self._save_and_respond(
                source_doc=doc,
                previous_page_count=prev_count,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="reorder",
                default_suffix="reordered",
                output_filename=request.output_filename,
                message="Pages reordered successfully.",
            )
        finally:
            fitz_doc.close()

    def rotate_pages(
        self,
        document_id: uuid.UUID,
        request: RotatePagesRequest,
        current_user: User,
    ) -> dict:
        """Rotate selected or all pages cleanly on top of each page's existing /Rotate."""
        self.rate_limiter.check_and_consume(current_user.id)
        doc, _, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            prev_count = len(fitz_doc)
            if request.apply_to_all:
                targets = list(range(1, prev_count + 1))
            else:
                targets = resolve_page_selection(
                    pages=request.pages,
                    ranges=None,
                    total_pages=prev_count,
                )

            for pno in targets:
                page = fitz_doc[pno - 1]
                current_rot = int(page.rotation or 0)
                page.set_rotation((current_rot + int(request.angle)) % 360)

            return self._save_and_respond(
                source_doc=doc,
                previous_page_count=prev_count,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="rotate",
                default_suffix=f"rotated_{request.angle}",
                output_filename=request.output_filename,
                message=f"Rotated {len(targets)} page(s) by {request.angle}° clockwise.",
            )
        finally:
            fitz_doc.close()

    def duplicate_pages(
        self,
        document_id: uuid.UUID,
        request: DuplicatePagesRequest,
        current_user: User,
    ) -> dict:
        """Duplicate one or more selected pages into the configured insertion position."""
        self.rate_limiter.check_and_consume(current_user.id)
        doc, raw_bytes, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            prev_count = len(fitz_doc)
            selected = resolve_page_selection(
                pages=request.pages,
                ranges=None,
                total_pages=prev_count,
            )
            self._enforce_page_budget(prev_count + len(selected) * request.count)

            # Build explicit target sequence of 0-based original page indices
            selected_set = set(selected)
            sequence: list[int] = []

            if request.insert_position == "after_each":
                for pno in range(1, prev_count + 1):
                    sequence.append(pno - 1)
                    if pno in selected_set:
                        for _ in range(request.count):
                            sequence.append(pno - 1)
            elif request.insert_position == "at_end":
                sequence.extend(range(prev_count))
                for _ in range(request.count):
                    for pno in selected:
                        sequence.append(pno - 1)
            elif request.insert_position == "after_selection":
                max_sel = max(selected)
                for pno in range(1, prev_count + 1):
                    sequence.append(pno - 1)
                    if pno == max_sel:
                        for _ in range(request.count):
                            for spno in selected:
                                sequence.append(spno - 1)
            else:
                # before_selection
                min_sel = min(selected)
                for pno in range(1, prev_count + 1):
                    if pno == min_sel:
                        for _ in range(request.count):
                            for spno in selected:
                                sequence.append(spno - 1)
                    sequence.append(pno - 1)

            # Use a fresh insert_pdf assembly from source doc so duplicated pages stay independent
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as src_copy, pymupdf.open() as out_doc:
                for zero_idx in sequence:
                    out_doc.insert_pdf(
                        src_copy,
                        from_page=zero_idx,
                        to_page=zero_idx,
                        links=True,
                        annots=True,
                    )
                if fitz_doc.metadata:
                    out_doc.set_metadata(fitz_doc.metadata)
                return self._save_and_respond(
                    source_doc=doc,
                    previous_page_count=prev_count,
                    fitz_doc=out_doc,
                    current_user=current_user,
                    operation="duplicate",
                    default_suffix="duplicated",
                    output_filename=request.output_filename,
                    message=f"Duplicated {len(selected)} page(s) ({request.count} copy/copies each).",
                )
        finally:
            fitz_doc.close()

    def extract_pages(
        self,
        document_id: uuid.UUID,
        request: ExtractPagesRequest,
        current_user: User,
    ) -> dict:
        """Extract selected pages into a standalone new PDF owned by the user."""
        self.rate_limiter.check_and_consume(current_user.id)
        doc, _, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            prev_count = len(fitz_doc)
            selected = _resolve_ordered_pages(
                pages=request.pages,
                ranges=request.ranges,
                total_pages=prev_count,
                preserve_order=request.preserve_requested_order,
            )
            fitz_doc.select([pno - 1 for pno in selected])

            return self._save_and_respond(
                source_doc=doc,
                previous_page_count=prev_count,
                fitz_doc=fitz_doc,
                current_user=current_user,
                operation="extract",
                default_suffix="extracted",
                output_filename=request.output_filename,
                message=f"Extracted {len(selected)} page(s) into a new PDF.",
            )
        finally:
            fitz_doc.close()

    def split_document(
        self,
        document_id: uuid.UUID,
        request: SplitDocumentRequest,
        current_user: User,
    ) -> dict:
        """
        Split a PDF transaction-safely into individual pages, equal-sized groups,
        or explicit page ranges without leaving orphan DB rows or files on failure.
        """
        self.rate_limiter.check_and_consume(current_user.id)
        doc, raw_bytes, fitz_doc = self._open_owned_fitz(document_id, current_user)
        try:
            total_pages = len(fitz_doc)
            if request.mode == "every_page":
                segments = [(p, p) for p in range(1, total_pages + 1)]
            elif request.mode == "group_size":
                size = int(request.group_size or 1)
                segments = [
                    (start, min(start + size - 1, total_pages))
                    for start in range(1, total_pages + 1, size)
                ]
            else:
                segments = parse_page_ranges(request.ranges, total_pages)

            if not segments:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Split specification produced no output segments.",
                )
            if len(segments) > MAX_SPLIT_OUTPUT_DOCUMENTS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Split operation exceeds the maximum of {MAX_SPLIT_OUTPUT_DOCUMENTS} "
                        "output documents in a single request."
                    ),
                )

            base_prefix = None
            if request.output_prefix and request.output_prefix.strip():
                sanitized_prefix = sanitize_output_filename(
                    request.output_prefix, "split.pdf"
                )
                base_prefix = (
                    sanitized_prefix[:-4]
                    if sanitized_prefix.lower().endswith(".pdf")
                    else sanitized_prefix
                )

            created_docs: list[Document] = []
            created_paths: list[str] = []

            try:
                for idx, (start, end) in enumerate(segments, start=1):
                    with pymupdf.open(stream=raw_bytes, filetype="pdf") as part_doc:
                        part_doc.select(list(range(start - 1, end)))
                        part_count = len(part_doc)
                        if part_count <= 0:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail="Split segment produced an empty PDF.",
                            )
                        part_bytes = part_doc.tobytes(garbage=3, deflate=True)

                    # Validate structural readability via pypdf before committing
                    try:
                        reader = PdfReader(io.BytesIO(part_bytes), strict=False)
                        if len(reader.pages) != part_count:
                            raise ValueError("Page count mismatch in generated split segment.")
                    except (PdfReadError, FileNotDecryptedError, ValueError) as exc:
                        raise HTTPException(
                            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail="Generated split PDF failed validation.",
                        ) from exc

                    if len(part_bytes) > settings.max_upload_size_bytes * 2:
                        raise HTTPException(
                            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                            detail="Split output file exceeds maximum allowed PDF size.",
                        )

                    suffix = (
                        f"page_{start}"
                        if start == end
                        else f"part_{idx}_p{start}-{end}"
                    )
                    output_name = (
                        f"{base_prefix[:180]}_{suffix}.pdf"
                        if base_prefix
                        else derive_output_name(doc.original_filename, suffix)
                    )
                    new_doc_id = uuid.uuid4()
                    stored_filename, rel_path = self.storage.save_pdf(
                        user_id=current_user.id,
                        document_id=new_doc_id,
                        content=part_bytes,
                    )
                    created_paths.append(rel_path)

                    new_row = Document(
                        id=new_doc_id,
                        user_id=current_user.id,
                        original_filename=output_name,
                        stored_filename=stored_filename,
                        storage_path=rel_path,
                        file_size=len(part_bytes),
                        mime_type="application/pdf",
                        page_count=part_count,
                    )
                    self.db.add(new_row)
                    created_docs.append(new_row)

                self.db.commit()
                for row in created_docs:
                    self.db.refresh(row)
            except HTTPException:
                self.db.rollback()
                for rel_path in created_paths:
                    self.storage.delete_file(rel_path)
                raise
            except SQLAlchemyError as exc:
                self.db.rollback()
                for rel_path in created_paths:
                    self.storage.delete_file(rel_path)
                logger.error(
                    "Failed persisting split PDF records; rolled back DB and cleaned up %d files.",
                    len(created_paths),
                )
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to save split PDF documents.",
                ) from exc

            return {
                "source_document_id": doc.id,
                "mode": request.mode,
                "created_count": len(created_docs),
                "documents": [DocumentResponse.model_validate(d) for d in created_docs],
                "warnings": [],
                "message": f"Split into {len(created_docs)} PDF document(s) successfully.",
            }
        finally:
            fitz_doc.close()

    def merge_documents(
        self,
        request: MergeDocumentsRequest,
        current_user: User,
    ) -> dict:
        """Merge 2..20 owned PDFs (with optional per-source page selection) in order."""
        self.rate_limiter.check_and_consume(current_user.id)

        opened_sources: list[tuple[Document, pymupdf.Document, list[int]]] = []
        total_out_pages = 0

        try:
            for item in request.sources:
                src_doc, _, src_fitz = self._open_owned_fitz(
                    item.document_id, current_user
                )
                src_total = len(src_fitz)
                if item.pages is not None or (item.ranges and item.ranges.strip()):
                    selected = _resolve_ordered_pages(
                        pages=item.pages,
                        ranges=item.ranges,
                        total_pages=src_total,
                        preserve_order=True,
                    )
                else:
                    selected = list(range(1, src_total + 1))

                total_out_pages += len(selected)
                if total_out_pages > settings.MAX_PDF_PAGES:
                    src_fitz.close()
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Merged PDF cannot exceed {settings.MAX_PDF_PAGES} pages.",
                    )
                opened_sources.append((src_doc, src_fitz, selected))

            with pymupdf.open() as merged_doc:
                first_doc, first_fitz, _ = opened_sources[0]
                for _, src_fitz, selected in opened_sources:
                    # Group contiguous selected pages when consecutive to keep links cleanly intact
                    run_start = selected[0]
                    run_end = selected[0]
                    for p in selected[1:]:
                        if p == run_end + 1:
                            run_end = p
                        else:
                            merged_doc.insert_pdf(
                                src_fitz,
                                from_page=run_start - 1,
                                to_page=run_end - 1,
                                links=True,
                                annots=True,
                            )
                            run_start = p
                            run_end = p
                    merged_doc.insert_pdf(
                        src_fitz,
                        from_page=run_start - 1,
                        to_page=run_end - 1,
                        links=True,
                        annots=True,
                    )

                if first_fitz.metadata:
                    merged_doc.set_metadata(first_fitz.metadata)

                return self._save_and_respond(
                    source_doc=first_doc,
                    previous_page_count=len(first_fitz),
                    fitz_doc=merged_doc,
                    current_user=current_user,
                    operation="merge",
                    default_suffix="merged",
                    output_filename=request.output_filename or "merged_document.pdf",
                    message=(
                        f"Merged {len(opened_sources)} PDF documents "
                        f"({total_out_pages} total page(s)) cleanly."
                    ),
                )
        finally:
            for _, src_fitz, _ in opened_sources:
                try:
                    src_fitz.close()
                except Exception:
                    pass
