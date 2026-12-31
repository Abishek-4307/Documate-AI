"""PDF text extraction (digital + Phase 10 OCR fallback) and chunking for AI RAG."""

from dataclasses import dataclass
import hashlib
import logging
from pathlib import Path
import re
import uuid

from fastapi import HTTPException, status
import pymupdf

from app.core.config import settings
from app.models.document import Document
from app.services.ocr_service import OcrService
from app.services.storage_service import LocalDocumentStorage, get_document_storage

logger = logging.getLogger(__name__)

CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
HORIZONTAL_WS_RE = re.compile(r"[ \t\f\v]+")
EXCESS_NEWLINES_RE = re.compile(r"\n{3,}")
SOFT_HYPHEN_LINEBREAK_RE = re.compile(r"([A-Za-z0-9])-\n([a-z])")

MIN_DOCUMENT_EXTRACTABLE_CHARS = 15


@dataclass(frozen=True)
class ExtractedChunk:
    """Normalized document chunk carrying full provenance metadata."""

    user_id: uuid.UUID
    document_id: uuid.UUID
    document_filename: str
    chunk_index: int
    page_number: int
    page_end: int
    source_type: str  # "digital_text" or "ocr"
    content: str
    char_count: int
    content_hash: str


@dataclass(frozen=True)
class ExtractionPipelineResult:
    """Complete extraction & chunking output for an owned PDF document."""

    document_sha256: str
    total_pages: int
    digital_pages_count: int
    ocr_pages_count: int
    empty_pages_count: int
    chunks: list[ExtractedChunk]


def compute_file_sha256(file_path: Path) -> str:
    """Stream a file in fixed chunks to compute its SHA-256 digest safely."""
    digest = hashlib.sha256()
    with file_path.open("rb") as handle:
        while True:
            block = handle.read(64 * 1024)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def normalize_extracted_text(raw_text: str) -> str:
    """Clean control bytes and irregular PDF whitespace while preserving meaning."""
    if not raw_text:
        return ""

    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    text = CONTROL_CHARS_RE.sub(" ", text)
    text = SOFT_HYPHEN_LINEBREAK_RE.sub(r"\1\2", text)
    lines = [HORIZONTAL_WS_RE.sub(" ", line).strip() for line in text.split("\n")]
    normalized = "\n".join(lines)
    normalized = EXCESS_NEWLINES_RE.sub("\n\n", normalized)
    return normalized.strip()


def split_text_with_overlap(
    text: str,
    *,
    chunk_size: int,
    chunk_overlap: int,
) -> list[str]:
    """Split normalized page text into overlapping semantic-friendly slices."""
    cleaned = text.strip()
    if not cleaned:
        return []

    if len(cleaned) <= chunk_size:
        return [cleaned]

    safe_overlap = min(chunk_overlap, max(0, chunk_size // 2))
    chunks: list[str] = []
    start = 0
    text_len = len(cleaned)

    while start < text_len:
        target_end = min(start + chunk_size, text_len)
        if target_end >= text_len:
            segment = cleaned[start:text_len].strip()
            if segment:
                chunks.append(segment)
            break

        # Prefer natural boundaries inside the trailing 35% of the window
        min_break = start + max(1, int(chunk_size * 0.65))
        split_at = target_end
        for sep in ("\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " "):
            candidate = cleaned.rfind(sep, min_break, target_end)
            if candidate != -1:
                split_at = candidate + len(sep)
                break

        segment = cleaned[start:split_at].strip()
        if segment:
            chunks.append(segment)

        next_start = max(start + 1, split_at - safe_overlap)
        # Align next_start to whitespace start when backed into mid-word
        if next_start > 0 and next_start < text_len and not cleaned[next_start - 1].isspace():
            ws_pos = cleaned.find(" ", next_start, min(text_len, next_start + 32))
            if ws_pos != -1 and ws_pos + 1 < split_at:
                next_start = ws_pos + 1
        start = next_start

    return chunks


def extract_and_chunk_pdf(
    *,
    document: Document,
    file_path: Path,
    ocr_language: str = "eng",
    force_ocr: bool = False,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
) -> ExtractionPipelineResult:
    """Extract text page-by-page from a stored PDF (reusing Phase 10 OCR only when needed)."""
    if document.mime_type and document.mime_type != "application/pdf":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="AI PDF Chat only supports PDF documents.",
        )

    resolved_path = file_path.resolve()
    active_storage = get_document_storage()
    if (
        not (
            active_storage.is_managed_local_path(resolved_path)
            or LocalDocumentStorage().is_managed_local_path(resolved_path)
        )
        or not resolved_path.is_file()
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF file is unavailable on storage.",
        )

    file_size = file_path.stat().st_size
    if file_size <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source PDF file is empty.",
        )
    if file_size > settings.max_upload_size_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Source PDF exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
        )

    eff_chunk_size = chunk_size or settings.AI_CHUNK_SIZE_CHARS
    eff_overlap = (
        settings.AI_CHUNK_OVERLAP_CHARS if chunk_overlap is None else chunk_overlap
    )
    doc_sha256 = compute_file_sha256(file_path)

    ocr_engine_info: tuple[str, str, str | None] | None = None
    chunks: list[ExtractedChunk] = []
    digital_pages = 0
    ocr_pages = 0
    empty_pages = 0
    total_chars = 0
    chunk_idx = 0

    try:
        with pymupdf.open(str(file_path)) as fitz_doc:
            if fitz_doc.needs_pass:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Encrypted PDFs must be unlocked before AI indexing.",
                )

            total_pages = len(fitz_doc)
            if total_pages <= 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="PDF contains no readable pages.",
                )
            if total_pages > settings.MAX_PDF_PAGES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"PDF exceeds the maximum page limit of {settings.MAX_PDF_PAGES} pages.",
                )

            for zero_idx in range(total_pages):
                page_number = zero_idx + 1
                page = fitz_doc[zero_idx]
                digital_text = normalize_extracted_text(page.get_text("text") or "")

                usable_digital = (
                    not force_ocr
                    and len(digital_text) >= settings.OCR_PAGE_TEXT_MIN_CHARS
                )
                if usable_digital:
                    page_text = digital_text
                    source_type = "digital_text"
                    digital_pages += 1
                else:
                    if ocr_engine_info is None:
                        ocr_engine_info = OcrService.resolve_engine_and_language(
                            ocr_language
                        )
                    engine, resolved_lang, tess_bin = ocr_engine_info
                    rgb_img, _, _ = OcrService._render_page_rgb(
                        page, settings.OCR_DEFAULT_DPI
                    )
                    try:
                        processed_img = OcrService._preprocess_rgb_image(
                            rgb_img,
                            preprocess=True,
                            deskew=False,
                            enhance_contrast=False,
                            denoise=False,
                        )
                        lines = OcrService._run_ocr_on_pil_image(
                            processed_img,
                            engine=engine,
                            language=resolved_lang,
                            tesseract_bin=tess_bin,
                        )
                    finally:
                        rgb_img.close()

                    ocr_text = normalize_extracted_text(
                        "\n".join(line.text for line in lines if line.text)
                    )
                    if len(ocr_text) >= len(digital_text):
                        page_text = ocr_text
                        source_type = "ocr" if ocr_text else "empty"
                    else:
                        page_text = digital_text
                        source_type = "digital_text" if digital_text else "empty"

                    if source_type == "ocr":
                        ocr_pages += 1
                    elif source_type == "digital_text":
                        digital_pages += 1
                    else:
                        empty_pages += 1

                if not page_text:
                    if usable_digital:
                        empty_pages += 1
                    continue

                total_chars += len(page_text)
                page_slices = split_text_with_overlap(
                    page_text,
                    chunk_size=eff_chunk_size,
                    chunk_overlap=eff_overlap,
                )
                for slice_text in page_slices:
                    if chunk_idx >= settings.AI_MAX_CHUNKS_PER_DOCUMENT:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=(
                                f"PDF generates more than the safety limit of "
                                f"{settings.AI_MAX_CHUNKS_PER_DOCUMENT} text chunks."
                            ),
                        )
                    chunks.append(
                        ExtractedChunk(
                            user_id=document.user_id,
                            document_id=document.id,
                            document_filename=document.original_filename,
                            chunk_index=chunk_idx,
                            page_number=page_number,
                            page_end=page_number,
                            source_type=source_type,
                            content=slice_text,
                            char_count=len(slice_text),
                            content_hash=hashlib.sha256(
                                slice_text.encode("utf-8")
                            ).hexdigest(),
                        )
                    )
                    chunk_idx += 1
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(
            "PDF extraction failed for document_id=%s (%s)",
            document.id,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source PDF is corrupted or cannot be processed for AI chat.",
        ) from exc

    if not chunks or total_chars < MIN_DOCUMENT_EXTRACTABLE_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "No usable text could be extracted from this PDF (even after OCR check). "
                "Upload a text-based or clearer scanned PDF."
            ),
        )

    return ExtractionPipelineResult(
        document_sha256=doc_sha256,
        total_pages=total_pages,
        digital_pages_count=digital_pages,
        ocr_pages_count=ocr_pages,
        empty_pages_count=empty_pages,
        chunks=chunks,
    )
