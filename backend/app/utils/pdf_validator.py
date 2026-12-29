"""Secure PDF upload validation and metadata extraction via pypdf."""

from dataclasses import dataclass
import io
from pathlib import PurePosixPath, PureWindowsPath
import re

from fastapi import HTTPException, UploadFile, status
from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PdfReadError

from app.core.config import settings

PDF_SIGNATURE = b"%PDF-"
CHUNK_SIZE = 64 * 1024
CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


@dataclass(frozen=True)
class ValidatedPdf:
    """Result of validating an uploaded PDF file."""

    original_filename: str
    content: bytes
    file_size: int
    page_count: int
    mime_type: str = "application/pdf"


def sanitize_pdf_filename(raw_filename: str | None) -> str:
    """Validate and sanitize an uploaded filename against path traversal and unsafe characters."""
    if not raw_filename or not isinstance(raw_filename, str):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A filename is required.",
        )

    if "\x00" in raw_filename or ".." in raw_filename or ":" in raw_filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsafe filename rejected.",
        )

    # Reject explicit path separators before basename extraction to flag traversal attempts
    if "/" in raw_filename or "\\" in raw_filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsafe filename containing path separators is not allowed.",
        )

    base_name = PurePosixPath(PureWindowsPath(raw_filename).name).name
    cleaned = CONTROL_CHARS_RE.sub("", base_name).strip()

    if not cleaned or cleaned in {".", ".."}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid filename.",
        )

    if not cleaned.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only .pdf files are allowed.",
        )

    if len(cleaned) > 255:
        stem = cleaned[:-4][:251]
        cleaned = f"{stem}.pdf"

    return cleaned


async def read_and_validate_pdf(upload_file: UploadFile) -> ValidatedPdf:
    """Read an UploadFile incrementally and validate extension, signature, size, and PDF structure."""
    safe_name = sanitize_pdf_filename(upload_file.filename)
    max_bytes = settings.max_upload_size_bytes

    chunks: list[bytes] = []
    total_bytes = 0

    while True:
        chunk = await upload_file.read(CHUNK_SIZE)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"File exceeds the maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded PDF file is empty.",
        )

    data = b"".join(chunks)

    # Validate actual PDF magic signature; never trust client-supplied Content-Type
    if not data.startswith(PDF_SIGNATURE):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF file signature. File content does not appear to be a valid PDF.",
        )

    try:
        reader = PdfReader(io.BytesIO(data), strict=False)
        if reader.is_encrypted:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Password-protected or encrypted PDFs are not supported for upload.",
            )
        page_count = len(reader.pages)
        if page_count <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PDF contains no readable pages.",
            )
        if page_count > settings.MAX_PDF_PAGES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"PDF exceeds the maximum allowed limit of {settings.MAX_PDF_PAGES} pages.",
            )
        # Touch first page dictionary to verify page tree integrity
        _ = reader.pages[0]
    except HTTPException:
        raise
    except (PdfReadError, FileNotDecryptedError, KeyError, IndexError, ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded PDF is corrupted or unreadable.",
        ) from exc

    return ValidatedPdf(
        original_filename=safe_name,
        content=data,
        file_size=total_bytes,
        page_count=page_count,
        mime_type="application/pdf",
    )
