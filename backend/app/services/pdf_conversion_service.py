"""Real document conversion service supporting PDF-to-Office/Image and Image/Office-to-PDF."""

import io
import logging
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import shutil
import statistics
import subprocess
import tempfile
import uuid
import zipfile

from docx import Document as DocxDocument
from fastapi import HTTPException, UploadFile, status
import fitz
from openpyxl import Workbook
from openpyxl.styles import Font
import pdfplumber
from PIL import Image, ImageOps, UnidentifiedImageError
from pptx import Presentation
from pptx.util import Inches, Pt
from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PdfReadError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.conversion import (
    ConversionCapabilitiesResponse,
    ConversionSettings,
    ConversionType,
    ConvertDocumentRequest,
    ConvertDocumentResponse,
    OtherToPdfType,
)
from app.schemas.document import DocumentResponse
from app.services.storage_service import DocumentStorageBackend, get_document_storage

logger = logging.getLogger(__name__)

CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
CHUNK_SIZE = 64 * 1024

MIME_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".zip": "application/zip",
}

EXPECTED_SOURCE_EXTENSIONS: dict[ConversionType, tuple[str, ...]] = {
    "pdf_to_word": (".pdf",),
    "pdf_to_excel": (".pdf",),
    "pdf_to_powerpoint": (".pdf",),
    "pdf_to_jpg": (".pdf",),
    "pdf_to_png": (".pdf",),
    "word_to_pdf": (".docx",),
    "excel_to_pdf": (".xlsx",),
    "powerpoint_to_pdf": (".pptx",),
    "jpg_to_pdf": (".jpg", ".jpeg"),
    "png_to_pdf": (".png",),
}

OOXML_MARKERS = {
    ".docx": "word/document.xml",
    ".xlsx": "xl/workbook.xml",
    ".pptx": "ppt/presentation.xml",
}


def find_libreoffice_binary() -> str | None:
    """Locate headless LibreOffice (soffice) binary if installed on the host."""
    for candidate_name in ("soffice", "libreoffice"):
        found = shutil.which(candidate_name)
        if found:
            return found

    windows_paths = (
        Path(r"C:\Program Files\LibreOffice\program\soffice.exe"),
        Path(r"C:\Program Files (x86)\LibreOffice\program\soffice.exe"),
    )
    for win_path in windows_paths:
        if win_path.is_file():
            return str(win_path)
    return None


def sanitize_filename(
    raw_name: str | None,
    allowed_extensions: tuple[str, ...] | None = None,
) -> str:
    """Sanitize a filename against path traversal, separators, and unsafe characters."""
    if not raw_name or not isinstance(raw_name, str):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A filename is required.",
        )

    if "\x00" in raw_name or ".." in raw_name or "/" in raw_name or "\\" in raw_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsafe filename rejected.",
        )

    base = PurePosixPath(PureWindowsPath(raw_name).name).name
    cleaned = CONTROL_CHARS_RE.sub("", base).strip()
    if not cleaned or cleaned in {".", ".."}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid filename.",
        )

    if allowed_extensions is not None and not cleaned.lower().endswith(allowed_extensions):
        expected_str = ", ".join(allowed_extensions)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file extension. Allowed: {expected_str}.",
        )

    if len(cleaned) > 255:
        ext = Path(cleaned).suffix
        cleaned = f"{cleaned[: 255 - len(ext)]}{ext}"
    return cleaned


def sanitize_output_filename(
    raw_name: str | None,
    default_name: str,
    required_ext: str,
) -> str:
    """Sanitize requested output filename and enforce the expected target extension."""
    if not raw_name or not raw_name.strip():
        return default_name

    cleaned = sanitize_filename(raw_name)
    stem = Path(cleaned).stem or Path(default_name).stem
    ext = required_ext if required_ext.startswith(".") else f".{required_ext}"
    candidate = f"{stem[:240]}{ext}"
    return candidate


def validate_ooxml_bytes(raw_bytes: bytes, extension: str) -> None:
    """Verify OOXML archive structure and guard against zip-slip archive paths."""
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded Office document is empty.",
        )

    if not zipfile.is_zipfile(io.BytesIO(raw_bytes)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid or corrupted {extension} file structure.",
        )

    marker = OOXML_MARKERS[extension]
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
            names = zf.namelist()
            for member in names:
                if member.startswith(("/", "\\")) or ".." in PurePosixPath(member).parts:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Unsafe archive entry detected inside Office document.",
                    )
            if marker not in names:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"File content does not appear to be a valid {extension} document.",
                )
    except HTTPException:
        raise
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Corrupted {extension} archive.",
        ) from exc


def validate_image_bytes(raw_bytes: bytes, expected_formats: tuple[str, ...]) -> Image.Image:
    """Verify image structure using Pillow without trusting browser Content-Type."""
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file is empty.",
        )
    try:
        with Image.open(io.BytesIO(raw_bytes)) as probe:
            img_format = (probe.format or "").upper()
            probe.verify()
        if img_format not in expected_formats:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid image signature. Expected {', '.join(expected_formats)}.",
            )
        img = Image.open(io.BytesIO(raw_bytes))
        img.load()
        return img
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Corrupted or unsupported image file.",
        ) from exc


def validate_pdf_bytes(raw_bytes: bytes) -> int:
    """Validate PDF signature, encryption status, and page-count limits; return page_count."""
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source PDF file is empty.",
        )
    if not raw_bytes.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF signature.",
        )
    try:
        reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
        if reader.is_encrypted:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Encrypted PDFs cannot be converted.",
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
                detail=f"PDF exceeds the maximum limit of {settings.MAX_PDF_PAGES} pages.",
            )
        _ = reader.pages[0]
        return page_count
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


async def read_bounded_upload(
    upload_file: UploadFile,
    allowed_extensions: tuple[str, ...],
) -> tuple[str, bytes]:
    """Read an UploadFile incrementally up to MAX_UPLOAD_SIZE_MB."""
    safe_name = sanitize_filename(upload_file.filename, allowed_extensions)
    max_bytes = settings.max_upload_size_bytes
    chunks: list[bytes] = []
    total = 0

    while True:
        chunk = await upload_file.read(CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"File exceeds the maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )
        chunks.append(chunk)

    if total == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Uploaded file '{safe_name}' is empty.",
        )
    return safe_name, b"".join(chunks)


class PdfConversionService:
    """Performs PDF-to-other and other-to-PDF conversions using local storage."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
    ) -> None:
        self.db = db
        self.repo = DocumentRepository(db)
        self.storage = storage or get_document_storage()

    @staticmethod
    def get_capabilities() -> ConversionCapabilitiesResponse:
        libreoffice_available = find_libreoffice_binary() is not None
        return ConversionCapabilitiesResponse(
            libreoffice_available=libreoffice_available,
            office_to_pdf_supported=libreoffice_available,
        )

    def _load_owned_source(
        self,
        document_id: uuid.UUID,
        current_user: User,
        expected_extensions: tuple[str, ...],
    ) -> tuple[Document, bytes]:
        document = self.repo.get_by_id_for_user(document_id, current_user.id)
        if document is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )

        if not document.original_filename.lower().endswith(expected_extensions):
            expected_label = ", ".join(expected_extensions)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Selected document format does not match conversion requirement ({expected_label}).",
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
                detail="Unable to read source document.",
            ) from exc

        if len(raw_bytes) > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Source document exceeds {settings.MAX_UPLOAD_SIZE_MB} MB limit.",
            )

        return document, raw_bytes

    def _save_converted_document(
        self,
        *,
        current_user: User,
        original_filename: str,
        output_bytes: bytes,
        output_ext: str,
        mime_type: str,
        page_count: int,
        source_filename: str,
        source_format: str,
        output_format: str,
        original_file_size: int,
        message: str,
    ) -> ConvertDocumentResponse:
        if len(output_bytes) > settings.max_upload_size_bytes * 2:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Converted output exceeds maximum allowed output size.",
            )

        new_doc_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_bytes(
            user_id=current_user.id,
            document_id=new_doc_id,
            content=output_bytes,
            extension=output_ext,
        )

        try:
            saved_doc = self.repo.create(
                document_id=new_doc_id,
                user_id=current_user.id,
                original_filename=original_filename,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=len(output_bytes),
                mime_type=mime_type,
                page_count=max(1, page_count),
                is_generated=True,
                source_tool="pdf_conversion",
            )
            from app.services.activity_recorder import record_activity_safe

            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="pdf_converted",
                category="conversion",
                title=f"Converted {source_filename} -> {output_format}",
                description=f"Saved converted output as '{saved_doc.original_filename}'.",
                document_id=saved_doc.id,
                target_route="/documents",
            )
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting converted document; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save converted document.",
            ) from exc

        return ConvertDocumentResponse(
            document_id=saved_doc.id,
            original_filename=source_filename,
            converted_filename=saved_doc.original_filename,
            source_format=source_format,
            output_format=output_format,
            mime_type=mime_type,
            original_file_size=original_file_size,
            converted_file_size=len(output_bytes),
            page_count=saved_doc.page_count,
            conversion_status="completed",
            message=message,
            document=DocumentResponse.model_validate(saved_doc),
        )

    def _convert_pdf_to_word(self, pdf_bytes: bytes) -> tuple[bytes, int]:
        page_count = validate_pdf_bytes(pdf_bytes)
        docx = DocxDocument()

        try:
            with fitz.open(stream=pdf_bytes, filetype="pdf") as fitz_doc, pdfplumber.open(
                io.BytesIO(pdf_bytes)
            ) as plumber_doc:
                # Estimate median body font size across document to detect headings
                span_sizes: list[float] = []
                for page in fitz_doc:
                    page_dict = page.get_text("dict")
                    for block in page_dict.get("blocks", []):
                        for line in block.get("lines", []):
                            for span in line.get("spans", []):
                                if span.get("text", "").strip() and span.get("size"):
                                    span_sizes.append(float(span["size"]))

                median_size = statistics.median(span_sizes) if span_sizes else 11.0
                heading_threshold = median_size * 1.25

                for page_idx, page in enumerate(fitz_doc):
                    if page_idx > 0:
                        docx.add_page_break()

                    page_dict = page.get_text("dict")
                    wrote_content = False

                    for block in page_dict.get("blocks", []):
                        if block.get("type", 0) != 0:
                            continue
                        lines_text: list[str] = []
                        max_line_size = 0.0
                        for line in block.get("lines", []):
                            spans = [s.get("text", "") for s in line.get("spans", [])]
                            line_str = "".join(spans).strip()
                            if line_str:
                                lines_text.append(line_str)
                                for s in line.get("spans", []):
                                    max_line_size = max(max_line_size, float(s.get("size", 0.0)))

                        block_text = " ".join(lines_text).strip()
                        if not block_text:
                            continue

                        wrote_content = True
                        if (
                            max_line_size >= heading_threshold
                            and len(block_text) <= 120
                            and len(lines_text) <= 2
                        ):
                            docx.add_heading(block_text, level=2)
                        else:
                            docx.add_paragraph(block_text)

                    # Extract structured tables via pdfplumber where detected
                    plumber_page = plumber_doc.pages[page_idx]
                    tables = plumber_page.extract_tables() or []
                    for table in tables:
                        clean_rows = [
                            [(cell or "").strip() for cell in row]
                            for row in table
                            if row and any((c or "").strip() for c in row)
                        ]
                        if not clean_rows:
                            continue
                        wrote_content = True
                        num_cols = max(len(r) for r in clean_rows)
                        word_table = docx.add_table(rows=len(clean_rows), cols=num_cols)
                        word_table.style = "Table Grid"
                        for r_idx, row in enumerate(clean_rows):
                            for c_idx in range(num_cols):
                                value = row[c_idx] if c_idx < len(row) else ""
                                word_table.cell(r_idx, c_idx).text = value

                    if not wrote_content:
                        docx.add_paragraph(
                            f"[Page {page_idx + 1}: No extractable text detected — page may contain scanned images.]"
                        )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to extract text from PDF for Word conversion.",
            ) from exc

        buf = io.BytesIO()
        docx.save(buf)
        return buf.getvalue(), page_count

    def _convert_pdf_to_excel(self, pdf_bytes: bytes) -> tuple[bytes, int]:
        page_count = validate_pdf_bytes(pdf_bytes)
        workbook = Workbook()
        default_sheet = workbook.active
        sheets_added = 0

        try:
            with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
                for page_idx, page in enumerate(pdf.pages, start=1):
                    tables = page.extract_tables() or []
                    if tables:
                        for tbl_idx, table in enumerate(tables, start=1):
                            clean_rows = [
                                [(cell or "").strip() for cell in row]
                                for row in table
                                if row and any((c or "").strip() for c in row)
                            ]
                            if not clean_rows:
                                continue
                            sheet_title = f"Page_{page_idx}_Table_{tbl_idx}"[:31]
                            ws = (
                                default_sheet
                                if sheets_added == 0
                                else workbook.create_sheet(title=sheet_title)
                            )
                            if sheets_added == 0:
                                ws.title = sheet_title
                            sheets_added += 1

                            for r_idx, row in enumerate(clean_rows, start=1):
                                ws.append(row)
                                if r_idx == 1:
                                    for cell in ws[1]:
                                        cell.font = Font(bold=True)
                    else:
                        # Fallback: split lines by multi-space columns so rows/columns remain structured
                        page_text = (page.extract_text() or "").strip()
                        if page_text:
                            sheet_title = f"Page_{page_idx}"[:31]
                            ws = (
                                default_sheet
                                if sheets_added == 0
                                else workbook.create_sheet(title=sheet_title)
                            )
                            if sheets_added == 0:
                                ws.title = sheet_title
                            sheets_added += 1
                            for line in page_text.splitlines():
                                cols = [
                                    part.strip()
                                    for part in re.split(r"\s{2,}|\t", line.strip())
                                    if part.strip()
                                ]
                                if cols:
                                    ws.append(cols)

                if sheets_added == 0:
                    default_sheet.title = "Extracted_Data"
                    default_sheet.append(
                        ["Notice", "No structured tables or extractable text were detected in this PDF."]
                    )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to extract tabular data from PDF for Excel conversion.",
            ) from exc

        buf = io.BytesIO()
        workbook.save(buf)
        return buf.getvalue(), page_count

    def _convert_pdf_to_powerpoint(self, pdf_bytes: bytes) -> tuple[bytes, int]:
        page_count = validate_pdf_bytes(pdf_bytes)
        prs = Presentation()
        prs.slide_width = Inches(13.333)
        prs.slide_height = Inches(7.5)
        blank_layout = prs.slide_layouts[6]

        try:
            with fitz.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
                for page_idx, page in enumerate(fitz_doc, start=1):
                    slide = prs.slides.add_slide(blank_layout)
                    page_dict = page.get_text("dict")

                    text_blocks: list[tuple[float, str]] = []
                    for block in page_dict.get("blocks", []):
                        if block.get("type", 0) != 0:
                            continue
                        lines: list[str] = []
                        max_size = 0.0
                        for line in block.get("lines", []):
                            line_str = "".join(
                                s.get("text", "") for s in line.get("spans", [])
                            ).strip()
                            if line_str:
                                lines.append(line_str)
                                for s in line.get("spans", []):
                                    max_size = max(max_size, float(s.get("size", 0.0)))
                        joined = " ".join(lines).strip()
                        if joined:
                            text_blocks.append((max_size, joined))

                    title_box = slide.shapes.add_textbox(
                        Inches(0.75), Inches(0.5), Inches(11.8), Inches(1.0)
                    )
                    title_tf = title_box.text_frame
                    title_tf.word_wrap = True
                    title_p = title_tf.paragraphs[0]
                    title_p.font.size = Pt(24)
                    title_p.font.bold = True

                    body_box = slide.shapes.add_textbox(
                        Inches(0.75), Inches(1.6), Inches(11.8), Inches(5.3)
                    )
                    body_tf = body_box.text_frame
                    body_tf.word_wrap = True

                    if text_blocks:
                        title_p.text = text_blocks[0][1][:160]
                        remaining = text_blocks[1:]
                        if remaining:
                            for idx, (_, content) in enumerate(remaining):
                                p = (
                                    body_tf.paragraphs[0]
                                    if idx == 0
                                    else body_tf.add_paragraph()
                                )
                                p.text = content
                                p.font.size = Pt(14)
                                p.space_after = Pt(8)
                        elif len(text_blocks[0][1]) > 160:
                            body_tf.paragraphs[0].text = text_blocks[0][1]
                            body_tf.paragraphs[0].font.size = Pt(14)
                    else:
                        title_p.text = f"Slide {page_idx}"
                        body_tf.paragraphs[0].text = (
                            "No extractable text found on this PDF page."
                        )
                        body_tf.paragraphs[0].font.size = Pt(14)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to convert PDF pages into PowerPoint slides.",
            ) from exc

        buf = io.BytesIO()
        prs.save(buf)
        return buf.getvalue(), page_count

    def _convert_pdf_to_images(
        self,
        pdf_bytes: bytes,
        *,
        image_format: str,
        dpi: int,
        image_quality: int,
    ) -> tuple[bytes, str, str, int]:
        """Render every PDF page as JPG or PNG; return ZIP archive when >1 page."""
        page_count = validate_pdf_bytes(pdf_bytes)
        zoom = dpi / 72.0
        matrix = fitz.Matrix(zoom, zoom)
        ext = ".jpg" if image_format == "jpg" else ".png"
        rendered_images: list[tuple[str, bytes]] = []

        try:
            with fitz.open(stream=pdf_bytes, filetype="pdf") as fitz_doc:
                for page_idx, page in enumerate(fitz_doc, start=1):
                    pix = page.get_pixmap(matrix=matrix, alpha=False)
                    if image_format == "jpg":
                        img_bytes = pix.tobytes("jpeg", jpg_quality=image_quality)
                    else:
                        img_bytes = pix.tobytes("png")
                    rendered_images.append((f"page_{page_idx:03d}{ext}", img_bytes))
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to render PDF pages into images.",
            ) from exc

        if len(rendered_images) == 1:
            return (
                rendered_images[0][1],
                ext,
                MIME_TYPES[ext],
                1,
            )

        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for member_name, img_bytes in rendered_images:
                zf.writestr(member_name, img_bytes)

        return (
            zip_buf.getvalue(),
            ".zip",
            MIME_TYPES[".zip"],
            len(rendered_images),
        )

    def _convert_office_to_pdf(
        self,
        raw_bytes: bytes,
        source_ext: str,
    ) -> tuple[bytes, int]:
        validate_ooxml_bytes(raw_bytes, source_ext)

        soffice = find_libreoffice_binary()
        if not soffice:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "LibreOffice (soffice) is not installed on this server. "
                    "Word, Excel, and PowerPoint to PDF conversion requires LibreOffice headless."
                ),
            )

        with tempfile.TemporaryDirectory(prefix="documate_lo_") as tmp_dir:
            tmp_path = Path(tmp_dir)
            input_file = tmp_path / f"input{source_ext}"
            input_file.write_bytes(raw_bytes)

            try:
                proc = subprocess.run(
                    [
                        soffice,
                        "--headless",
                        "--nologo",
                        "--nofirststartwizard",
                        "--convert-to",
                        "pdf",
                        "--outdir",
                        str(tmp_path),
                        str(input_file),
                    ],
                    capture_output=True,
                    text=True,
                    timeout=60,
                    check=False,
                )
            except (subprocess.SubprocessError, OSError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="LibreOffice conversion process failed to execute.",
                ) from exc

            expected_pdf = tmp_path / "input.pdf"
            if proc.returncode != 0 or not expected_pdf.is_file():
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="LibreOffice failed to convert the Office document to PDF.",
                )

            pdf_bytes = expected_pdf.read_bytes()

        page_count = validate_pdf_bytes(pdf_bytes)
        return pdf_bytes, page_count

    def _convert_images_to_pdf(
        self,
        image_bytes_list: list[bytes],
        expected_formats: tuple[str, ...],
    ) -> tuple[bytes, int]:
        if not image_bytes_list:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one image file must be provided.",
            )
        if len(image_bytes_list) > 50:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot combine more than 50 images in a single conversion.",
            )

        pdf_doc = fitz.open()
        try:
            for raw_bytes in image_bytes_list:
                img = validate_image_bytes(raw_bytes, expected_formats)
                img = ImageOps.exif_transpose(img)

                if img.mode in {"RGBA", "LA"} or (
                    img.mode == "P" and "transparency" in img.info
                ):
                    rgba = img.convert("RGBA")
                    bg = Image.new("RGB", rgba.size, (255, 255, 255))
                    bg.paste(rgba, mask=rgba.split()[3])
                    rgb_img = bg
                elif img.mode != "RGB":
                    rgb_img = img.convert("RGB")
                else:
                    rgb_img = img

                img_w, img_h = rgb_img.size
                if img_w <= 0 or img_h <= 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Invalid image dimensions.",
                    )

                img_buf = io.BytesIO()
                rgb_img.save(img_buf, format="PNG")

                # Preserve exact image aspect ratio on a page scaled nicely to 72 DPI points
                max_pt = 842.0
                scale = min(1.0, max_pt / max(img_w, img_h))
                page_w = max(72.0, img_w * scale)
                page_h = max(72.0, img_h * scale)

                page = pdf_doc.new_page(width=page_w, height=page_h)
                page.insert_image(
                    fitz.Rect(0, 0, page_w, page_h),
                    stream=img_buf.getvalue(),
                    keep_proportion=True,
                )

            pdf_bytes = pdf_doc.tobytes(deflate=True)
        finally:
            pdf_doc.close()

        page_count = validate_pdf_bytes(pdf_bytes)
        return pdf_bytes, page_count

    def convert_existing_document(
        self,
        payload: ConvertDocumentRequest,
        current_user: User,
    ) -> ConvertDocumentResponse:
        """Convert an existing user-owned Document according to conversion_type."""
        expected_exts = EXPECTED_SOURCE_EXTENSIONS[payload.conversion_type]
        source_doc, raw_bytes = self._load_owned_source(
            payload.document_id, current_user, expected_exts
        )
        source_stem = Path(source_doc.original_filename).stem
        source_format = Path(source_doc.original_filename).suffix.lstrip(".").lower()

        if payload.conversion_type == "pdf_to_word":
            out_bytes, page_count = self._convert_pdf_to_word(raw_bytes)
            out_ext = ".docx"
            out_fmt = "docx"
            default_name = f"{source_stem}.docx"
            msg = "PDF converted to Word (.docx). Complex multi-column layouts may simplify."
        elif payload.conversion_type == "pdf_to_excel":
            out_bytes, page_count = self._convert_pdf_to_excel(raw_bytes)
            out_ext = ".xlsx"
            out_fmt = "xlsx"
            default_name = f"{source_stem}.xlsx"
            msg = "PDF tables/text extracted into Excel (.xlsx)."
        elif payload.conversion_type == "pdf_to_powerpoint":
            out_bytes, page_count = self._convert_pdf_to_powerpoint(raw_bytes)
            out_ext = ".pptx"
            out_fmt = "pptx"
            default_name = f"{source_stem}.pptx"
            msg = "PDF converted to editable PowerPoint (.pptx) slides."
        elif payload.conversion_type in {"pdf_to_jpg", "pdf_to_png"}:
            img_fmt = "jpg" if payload.conversion_type == "pdf_to_jpg" else "png"
            out_bytes, out_ext, _, page_count = self._convert_pdf_to_images(
                raw_bytes,
                image_format=img_fmt,
                dpi=payload.settings.dpi,
                image_quality=payload.settings.image_quality,
            )
            out_fmt = "zip" if out_ext == ".zip" else img_fmt
            default_name = (
                f"{source_stem}_{img_fmt}_images.zip"
                if out_ext == ".zip"
                else f"{source_stem}.{img_fmt}"
            )
            msg = (
                f"Rendered {page_count} PDF pages into {img_fmt.upper()} images packaged as a ZIP archive."
                if out_ext == ".zip"
                else f"Rendered PDF page into a {img_fmt.upper()} image."
            )
        elif payload.conversion_type in {"word_to_pdf", "excel_to_pdf", "powerpoint_to_pdf"}:
            src_ext = expected_exts[0]
            out_bytes, page_count = self._convert_office_to_pdf(raw_bytes, src_ext)
            out_ext = ".pdf"
            out_fmt = "pdf"
            default_name = f"{source_stem}.pdf"
            msg = f"Converted {source_format.upper()} document to PDF."
        else:
            img_formats = ("JPEG",) if payload.conversion_type == "jpg_to_pdf" else ("PNG",)
            out_bytes, page_count = self._convert_images_to_pdf([raw_bytes], img_formats)
            out_ext = ".pdf"
            out_fmt = "pdf"
            default_name = f"{source_stem}.pdf"
            msg = f"Converted {source_format.upper()} image to PDF."

        target_name = sanitize_output_filename(
            payload.settings.output_filename, default_name, out_ext
        )
        return self._save_converted_document(
            current_user=current_user,
            original_filename=target_name,
            output_bytes=out_bytes,
            output_ext=out_ext,
            mime_type=MIME_TYPES[out_ext],
            page_count=page_count,
            source_filename=source_doc.original_filename,
            source_format=source_format,
            output_format=out_fmt,
            original_file_size=len(raw_bytes),
            message=msg,
        )

    async def convert_uploaded_to_pdf(
        self,
        *,
        conversion_type: OtherToPdfType,
        upload_files: list[UploadFile],
        current_user: User,
        output_filename: str | None = None,
    ) -> ConvertDocumentResponse:
        """Validate uploaded Office/Image file(s), convert to PDF, and save as a Document."""
        if not upload_files:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one source file is required.",
            )

        expected_exts = EXPECTED_SOURCE_EXTENSIONS[conversion_type]
        is_image_conversion = conversion_type in {"jpg_to_pdf", "png_to_pdf"}

        if not is_image_conversion and len(upload_files) > 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Office-to-PDF conversion accepts one file at a time.",
            )

        loaded_files: list[tuple[str, bytes]] = []
        total_input_size = 0
        try:
            for up_file in upload_files:
                fname, raw = await read_bounded_upload(up_file, expected_exts)
                loaded_files.append((fname, raw))
                total_input_size += len(raw)
        finally:
            for up_file in upload_files:
                await up_file.close()

        first_name, first_bytes = loaded_files[0]
        source_stem = Path(first_name).stem
        source_format = Path(first_name).suffix.lstrip(".").lower()

        if is_image_conversion:
            img_formats = ("JPEG",) if conversion_type == "jpg_to_pdf" else ("PNG",)
            pdf_bytes, page_count = self._convert_images_to_pdf(
                [item[1] for item in loaded_files],
                img_formats,
            )
            default_name = (
                f"{source_stem}.pdf"
                if len(loaded_files) == 1
                else f"{source_stem}_images.pdf"
            )
            msg = f"Converted {len(loaded_files)} {source_format.upper()} image(s) into a {page_count}-page PDF."
        else:
            src_ext = expected_exts[0]
            pdf_bytes, page_count = self._convert_office_to_pdf(first_bytes, src_ext)
            default_name = f"{source_stem}.pdf"
            msg = f"Converted {source_format.upper()} document to PDF."

        target_name = sanitize_output_filename(output_filename, default_name, ".pdf")
        return self._save_converted_document(
            current_user=current_user,
            original_filename=target_name,
            output_bytes=pdf_bytes,
            output_ext=".pdf",
            mime_type=MIME_TYPES[".pdf"],
            page_count=page_count,
            source_filename=first_name
            if len(loaded_files) == 1
            else f"{len(loaded_files)} image files",
            source_format=source_format,
            output_format="pdf",
            original_file_size=total_input_size,
            message=msg,
        )
