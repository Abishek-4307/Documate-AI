"""Modular OCR & document scanning service using RapidOCR (ONNX CPU) and optional Tesseract."""

from dataclasses import dataclass
import io
import logging
from pathlib import Path
import shutil
import tempfile
import threading
import time
import uuid

import cv2
from fastapi import HTTPException, UploadFile, status
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
import pymupdf
from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PdfReadError
import pytesseract
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.document import DocumentResponse
from app.schemas.ocr import (
    ImageOcrResponse,
    OcrCapabilitiesResponse,
    OcrLanguageOption,
    OcrPageResult,
    OcrPdfRequest,
    OcrPdfResponse,
    OcrTextLine,
    SearchablePdfRequest,
    SearchablePdfResponse,
)
from app.services.pdf_organization_service import (
    derive_output_name,
    parse_page_ranges,
    sanitize_output_filename,
)
from app.services.storage_service import DocumentStorageBackend, get_document_storage
from app.utils.pdf_validator import (
    CHUNK_SIZE,
    CONTROL_CHARS_RE,
    PDF_SIGNATURE,
    sanitize_pdf_filename,
)

logger = logging.getLogger(__name__)

SUPPORTED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"}
SUPPORTED_PILLOW_FORMATS = {"PNG", "JPEG", "TIFF", "BMP", "WEBP"}

LANGUAGE_LABELS: dict[str, str] = {
    "eng": "English",
    "hin": "Hindi",
    "tam": "Tamil",
    "fra": "French",
    "deu": "German",
    "spa": "Spanish",
    "por": "Portuguese",
    "ita": "Italian",
    "nld": "Dutch",
    "ara": "Arabic",
    "rus": "Russian",
    "jpn": "Japanese",
    "kor": "Korean",
    "chi_sim": "Chinese (Simplified)",
    "chi_tra": "Chinese (Traditional)",
}

LANGUAGE_ALIASES: dict[str, str] = {
    "en": "eng",
    "hi": "hin",
    "ta": "tam",
    "fr": "fra",
    "de": "deu",
    "es": "spa",
    "pt": "por",
    "it": "ita",
    "nl": "nld",
    "ar": "ara",
    "ru": "rus",
    "ja": "jpn",
    "ko": "kor",
    "zh-cn": "chi_sim",
    "zh-tw": "chi_tra",
}

PLANNED_LANGUAGE_CODES = ("eng", "hin", "tam", "fra", "deu", "spa")

_RAPID_OCR_LOCK = threading.Lock()
_RAPID_OCR_ENGINE: object | None = None
_RAPID_OCR_CHECKED = False
_RAPID_OCR_AVAILABLE = False


def _get_rapidocr_engine() -> object | None:
    """Lazily initialize and cache the singleton RapidOCR CPU ONNX engine."""
    global _RAPID_OCR_ENGINE, _RAPID_OCR_CHECKED, _RAPID_OCR_AVAILABLE
    if _RAPID_OCR_CHECKED:
        return _RAPID_OCR_ENGINE

    with _RAPID_OCR_LOCK:
        if _RAPID_OCR_CHECKED:
            return _RAPID_OCR_ENGINE
        try:
            from rapidocr_onnxruntime import RapidOCR

            _RAPID_OCR_ENGINE = RapidOCR()
            _RAPID_OCR_AVAILABLE = True
        except Exception as exc:
            logger.warning("RapidOCR initialization unavailable (%s)", type(exc).__name__)
            _RAPID_OCR_ENGINE = None
            _RAPID_OCR_AVAILABLE = False
        finally:
            _RAPID_OCR_CHECKED = True
        return _RAPID_OCR_ENGINE


def find_tesseract_binary() -> str | None:
    """Locate the Tesseract OCR executable if installed on the host."""
    configured = (settings.TESSERACT_CMD or "").strip()
    if configured:
        cfg_path = Path(configured)
        if cfg_path.is_file():
            return str(cfg_path)

    found = shutil.which("tesseract")
    if found:
        return found

    windows_paths = (
        Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe"),
        Path(r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"),
    )
    for win_path in windows_paths:
        if win_path.is_file():
            return str(win_path)
    return None


def get_tesseract_languages(binary_path: str | None) -> set[str]:
    """Return installed Tesseract language codes excluding pseudo-models like 'osd'."""
    if not binary_path:
        return set()
    try:
        pytesseract.pytesseract.tesseract_cmd = binary_path
        langs = pytesseract.get_languages(config="")
        return {str(lang).strip().lower() for lang in langs if lang and lang != "osd"}
    except Exception as exc:
        logger.warning("Unable to query Tesseract languages (%s)", type(exc).__name__)
        return set()


def _normalize_language_code(raw_language: str) -> str:
    parts = [part.strip().lower() for part in raw_language.split("+") if part.strip()]
    if not parts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="OCR language cannot be empty.",
        )
    mapped = [LANGUAGE_ALIASES.get(part, part) for part in parts]
    # Deduplicate preserving order
    unique: list[str] = []
    for code in mapped:
        if code not in unique:
            unique.append(code)
    return "+".join(unique)


def _normalize_latin_text_for_pdf(text: str) -> str:
    """Replace common Unicode punctuation with WinAnsi-safe equivalents for Helvetica overlay."""
    return (
        text.replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u2013", "-")
        .replace("\u2014", "-")
        .replace("\u00a0", " ")
    )


def _validate_image_filename(raw_filename: str | None) -> str:
    if not raw_filename or not isinstance(raw_filename, str):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An image filename is required.",
        )
    cleaned_raw = raw_filename.strip()
    if (
        not cleaned_raw
        or CONTROL_CHARS_RE.search(cleaned_raw)
        or "%00" in cleaned_raw.lower()
        or ".." in cleaned_raw
        or "/" in cleaned_raw
        or "\\" in cleaned_raw
        or ":" in cleaned_raw
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsafe image filename rejected.",
        )
    ext = Path(cleaned_raw).suffix.lower()
    if ext not in SUPPORTED_IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Unsupported image format. Allowed formats: "
                + ", ".join(sorted(SUPPORTED_IMAGE_EXTENSIONS))
            ),
        )
    if len(cleaned_raw) > 255:
        cleaned_raw = f"{cleaned_raw[: 255 - len(ext)]}{ext}"
    return cleaned_raw


@dataclass(frozen=True)
class _ValidatedImageData:
    filename: str
    image_format: str
    width: int
    height: int
    rgb_image: Image.Image


class OcrService:
    """Provides capability discovery, image OCR, PDF OCR, and searchable PDF creation."""

    def __init__(
        self,
        db: Session | None = None,
        storage: DocumentStorageBackend | None = None,
    ) -> None:
        self.db = db
        self.repo = DocumentRepository(db) if db is not None else None
        self.storage = storage or get_document_storage()

    @staticmethod
    def get_capabilities() -> OcrCapabilitiesResponse:
        """Report installed OCR engines, verified languages, and resource limits."""
        rapid_engine = _get_rapidocr_engine()
        rapid_ok = rapid_engine is not None
        tess_bin = find_tesseract_binary()
        tess_langs = get_tesseract_languages(tess_bin)
        tess_ok = bool(tess_bin and tess_langs)

        lang_engines: dict[str, list[str]] = {}
        if rapid_ok:
            lang_engines.setdefault("eng", []).append("rapidocr")
        for code in sorted(tess_langs):
            lang_engines.setdefault(code, []).append("tesseract")

        available_languages = [
            OcrLanguageOption(
                code=code,
                label=LANGUAGE_LABELS.get(code, code.upper()),
                installed=True,
                engines=engines,
            )
            for code, engines in sorted(lang_engines.items())
        ]

        planned_codes = list(PLANNED_LANGUAGE_CODES)
        for installed_code in sorted(lang_engines.keys()):
            if installed_code not in planned_codes:
                planned_codes.append(installed_code)

        planned_languages = [
            OcrLanguageOption(
                code=code,
                label=LANGUAGE_LABELS.get(code, code.upper()),
                installed=code in lang_engines,
                engines=lang_engines.get(code, []),
            )
            for code in planned_codes
        ]

        notes: list[str] = []
        if rapid_ok:
            notes.append(
                "RapidOCR (CPU ONNX Runtime) is active for English ('eng') without external binaries."
            )
        if tess_ok:
            notes.append(
                "Tesseract OCR is available for installed traineddata languages and '+' combinations."
            )
        else:
            notes.append(
                "Tesseract OCR binary was not detected on this host. Additional languages such as "
                "Hindi ('hin') and Tamil ('tam') require installing Tesseract OCR and their "
                ".traineddata packs."
            )

        primary_engine = (
            "rapidocr" if rapid_ok else ("tesseract" if tess_ok else None)
        )

        return OcrCapabilitiesResponse(
            ocr_available=bool(rapid_ok or tess_ok),
            primary_engine=primary_engine,
            rapidocr_available=rapid_ok,
            tesseract_available=tess_ok,
            supports_combined_languages=tess_ok,
            available_languages=available_languages,
            planned_languages=planned_languages,
            supported_image_formats=["png", "jpg", "jpeg", "tiff", "tif", "bmp", "webp"],
            max_upload_size_mb=settings.MAX_UPLOAD_SIZE_MB,
            max_pdf_pages=settings.MAX_PDF_PAGES,
            max_image_dimension=settings.OCR_MAX_IMAGE_DIMENSION,
            max_image_pixels=settings.OCR_MAX_IMAGE_PIXELS,
            default_dpi=settings.OCR_DEFAULT_DPI,
            max_dpi=settings.OCR_MAX_DPI,
            notes=notes,
        )

    @staticmethod
    def resolve_engine_and_language(raw_language: str) -> tuple[str, str, str | None]:
        """Select an executable OCR engine or raise an informative 400/503 error."""
        normalized = _normalize_language_code(raw_language)
        parts = normalized.split("+")

        rapid_ok = _get_rapidocr_engine() is not None
        tess_bin = find_tesseract_binary()
        tess_langs = get_tesseract_languages(tess_bin)
        tess_ok = bool(tess_bin and tess_langs)

        if not rapid_ok and not tess_ok:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No OCR engine is currently available on this server.",
            )

        # Single English language can run cleanly on RapidOCR or Tesseract
        if parts == ["eng"]:
            if rapid_ok:
                return "rapidocr", "eng", None
            if "eng" in tess_langs:
                return "tesseract", "eng", tess_bin

        # Non-English or multi-language requests require Tesseract with all traineddata packs
        if tess_ok and all(part in tess_langs for part in parts):
            return "tesseract", normalized, tess_bin

        available_codes = sorted(
            ({"eng"} if rapid_ok else set()) | tess_langs
        )
        missing = [part for part in parts if part not in tess_langs]
        if not tess_ok:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Requested OCR language '{normalized}' is unavailable because Tesseract OCR "
                    f"is not installed on this host. Installed languages: "
                    f"{', '.join(available_codes) or 'none'}."
                ),
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Requested OCR language '{normalized}' is unavailable (missing traineddata for: "
                f"{', '.join(missing)}). Installed languages: {', '.join(available_codes)}."
            ),
        )

    @staticmethod
    def _preprocess_rgb_image(
        rgb_img: Image.Image,
        *,
        preprocess: bool,
        deskew: bool,
        enhance_contrast: bool,
        denoise: bool,
    ) -> Image.Image:
        """Apply targeted, non-destructive image normalization before OCR."""
        working = rgb_img
        w, h = working.size

        if preprocess and min(w, h) < 800 and max(w * 2, h * 2) <= settings.OCR_MAX_IMAGE_DIMENSION:
            working = working.resize((w * 2, h * 2), Image.Resampling.BICUBIC)

        if not (denoise or enhance_contrast or deskew):
            return working

        arr = np.array(working)
        if denoise:
            arr = cv2.bilateralFilter(arr, d=5, sigmaColor=50, sigmaSpace=50)

        if enhance_contrast:
            gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
            clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
            enhanced = clahe.apply(gray)
            arr = cv2.cvtColor(enhanced, cv2.COLOR_GRAY2RGB)

        if deskew:
            gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
            _, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
            coords = np.column_stack(np.where(thresh > 0))
            if len(coords) >= 50:
                rect = cv2.minAreaRect(coords)
                angle = rect[-1]
                if angle < -45:
                    angle = -(90 + angle)
                else:
                    angle = -angle
                if 0.5 <= abs(angle) <= 15.0:
                    rh, rw = arr.shape[:2]
                    center = (rw / 2.0, rh / 2.0)
                    rot_mat = cv2.getRotationMatrix2D(center, angle, 1.0)
                    arr = cv2.warpAffine(
                        arr,
                        rot_mat,
                        (rw, rh),
                        flags=cv2.INTER_CUBIC,
                        borderMode=cv2.BORDER_CONSTANT,
                        borderValue=(255, 255, 255),
                    )

        return Image.fromarray(arr)

    @staticmethod
    def _run_ocr_on_pil_image(
        rgb_img: Image.Image,
        *,
        engine: str,
        language: str,
        tesseract_bin: str | None,
    ) -> list[OcrTextLine]:
        """Execute selected OCR engine on a preprocessed RGB Pillow image."""
        if engine == "rapidocr":
            rapid_engine = _get_rapidocr_engine()
            if rapid_engine is None:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="RapidOCR engine is unavailable.",
                )
            result, _ = rapid_engine(np.array(rgb_img))
            lines: list[OcrTextLine] = []
            for item in result or []:
                if len(item) < 2:
                    continue
                raw_box, raw_text = item[0], item[1]
                raw_conf = item[2] if len(item) > 2 else None
                text_str = str(raw_text).strip()
                if not text_str:
                    continue
                bbox = (
                    [[float(pt[0]), float(pt[1])] for pt in raw_box]
                    if raw_box is not None
                    else None
                )
                conf_val = (
                    round(float(raw_conf), 4)
                    if raw_conf is not None and np.isfinite(float(raw_conf))
                    else None
                )
                lines.append(OcrTextLine(text=text_str, confidence=conf_val, bbox=bbox))
            return lines

        # Tesseract path (supports multi-language and non-Latin traineddata packs)
        assert tesseract_bin is not None
        pytesseract.pytesseract.tesseract_cmd = tesseract_bin
        data = pytesseract.image_to_data(
            rgb_img,
            lang=language,
            output_type=pytesseract.Output.DICT,
        )
        grouped: dict[tuple[int, int, int], list[tuple[str, float, int, int, int, int]]] = {}
        count = len(data.get("text", []))
        for idx in range(count):
            word = str(data["text"][idx] or "").strip()
            if not word:
                continue
            key = (
                int(data["block_num"][idx]),
                int(data["par_num"][idx]),
                int(data["line_num"][idx]),
            )
            conf_raw = float(data["conf"][idx]) if data["conf"][idx] != "-1" else -1.0
            left = int(data["left"][idx])
            top = int(data["top"][idx])
            width = int(data["width"][idx])
            height = int(data["height"][idx])
            grouped.setdefault(key, []).append(
                (word, conf_raw, left, top, left + width, top + height)
            )

        tess_lines: list[OcrTextLine] = []
        for words in grouped.values():
            line_text = " ".join(w[0] for w in words).strip()
            if not line_text:
                continue
            valid_confs = [w[1] / 100.0 for w in words if w[1] >= 0]
            avg_conf = round(sum(valid_confs) / len(valid_confs), 4) if valid_confs else None
            x0 = min(w[2] for w in words)
            y0 = min(w[3] for w in words)
            x1 = max(w[4] for w in words)
            y1 = max(w[5] for w in words)
            bbox = [
                [float(x0), float(y0)],
                [float(x1), float(y0)],
                [float(x1), float(y1)],
                [float(x0), float(y1)],
            ]
            tess_lines.append(
                OcrTextLine(text=line_text, confidence=avg_conf, bbox=bbox)
            )
        return tess_lines

    @staticmethod
    async def _read_and_validate_image_upload(upload_file: UploadFile) -> _ValidatedImageData:
        safe_name = _validate_image_filename(upload_file.filename)
        max_bytes = settings.max_upload_size_bytes
        chunks: list[bytes] = []
        total_bytes = 0

        try:
            while True:
                chunk = await upload_file.read(CHUNK_SIZE)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail=f"Image exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
                    )
                chunks.append(chunk)
        finally:
            await upload_file.close()

        if total_bytes == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded image file is empty.",
            )

        raw_bytes = b"".join(chunks)
        prev_max_pixels = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = settings.OCR_MAX_IMAGE_PIXELS
        try:
            with Image.open(io.BytesIO(raw_bytes)) as img_probe:
                img_format = (img_probe.format or "").upper()
                if img_format not in SUPPORTED_PILLOW_FORMATS:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Image file signature does not match a supported image format.",
                    )
                width, height = img_probe.size
                if width <= 0 or height <= 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Image has invalid dimensions.",
                    )
                if (
                    width > settings.OCR_MAX_IMAGE_DIMENSION
                    or height > settings.OCR_MAX_IMAGE_DIMENSION
                    or (width * height) > settings.OCR_MAX_IMAGE_PIXELS
                ):
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail=(
                            f"Image dimensions exceed limits "
                            f"(max {settings.OCR_MAX_IMAGE_DIMENSION}px per side, "
                            f"{settings.OCR_MAX_IMAGE_PIXELS:,} total pixels)."
                        ),
                    )
                img_probe.load()
                oriented = ImageOps.exif_transpose(img_probe)
                if oriented.mode in ("RGBA", "LA", "PA") or (
                    oriented.mode == "P" and "transparency" in oriented.info
                ):
                    rgba = oriented.convert("RGBA")
                    white_bg = Image.new("RGB", rgba.size, (255, 255, 255))
                    white_bg.paste(rgba, mask=rgba.split()[3])
                    rgb_img = white_bg
                else:
                    rgb_img = oriented.convert("RGB")
                final_w, final_h = rgb_img.size
        except HTTPException:
            raise
        except Image.DecompressionBombError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Image exceeds maximum safe pixel limit.",
            ) from exc
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is corrupted or not a valid image.",
            ) from exc
        finally:
            Image.MAX_IMAGE_PIXELS = prev_max_pixels

        return _ValidatedImageData(
            filename=safe_name,
            image_format=img_format,
            width=final_w,
            height=final_h,
            rgb_image=rgb_img,
        )

    @staticmethod
    async def _read_uploaded_pdf_bytes(upload_file: UploadFile) -> tuple[str, bytes]:
        safe_name = sanitize_pdf_filename(upload_file.filename)
        max_bytes = settings.max_upload_size_bytes
        chunks: list[bytes] = []
        total_bytes = 0

        try:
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
        finally:
            await upload_file.close()

        if total_bytes == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded PDF file is empty.",
            )
        data = b"".join(chunks)
        if not data.startswith(PDF_SIGNATURE):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid PDF file signature.",
            )
        return safe_name, data

    def _load_owned_unencrypted_pdf(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, bytes, int]:
        if self.repo is None:
            raise RuntimeError("Database repository is required for stored document OCR.")
        document = self.repo.get_by_id_for_user(document_id, current_user.id)
        if document is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )
        if document.mime_type and document.mime_type != "application/pdf":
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

        page_count = self._validate_pdf_bytes_bounds(raw_bytes)
        return document, raw_bytes, page_count

    @staticmethod
    def _validate_pdf_bytes_bounds(raw_bytes: bytes) -> int:
        if not raw_bytes or not raw_bytes.startswith(PDF_SIGNATURE):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source file is not a valid PDF document.",
            )
        if len(raw_bytes) > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Source PDF exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )
        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Encrypted PDFs must be unlocked before OCR processing.",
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
        except Exception as exc:
            logger.warning("PDF OCR pre-validation failed (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc

    @staticmethod
    def _render_page_rgb(page: pymupdf.Page, dpi: int) -> tuple[Image.Image, int, int]:
        """Render a PyMuPDF page once into RGB Pillow image within pixel bounds."""
        effective_dpi = min(dpi, settings.OCR_MAX_DPI)
        pix = page.get_pixmap(dpi=effective_dpi, alpha=False)
        # Scale down if ultra-large physical PDF page dimensions exceed safe pixel budget
        if (
            pix.width > settings.OCR_MAX_IMAGE_DIMENSION
            or pix.height > settings.OCR_MAX_IMAGE_DIMENSION
            or (pix.width * pix.height) > settings.OCR_MAX_IMAGE_PIXELS
        ):
            scale = min(
                settings.OCR_MAX_IMAGE_DIMENSION / max(1, pix.width),
                settings.OCR_MAX_IMAGE_DIMENSION / max(1, pix.height),
                (settings.OCR_MAX_IMAGE_PIXELS / max(1, pix.width * pix.height)) ** 0.5,
            )
            fallback_dpi = max(72, int(effective_dpi * scale * 0.95))
            pix = page.get_pixmap(dpi=fallback_dpi, alpha=False)

        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        return img, pix.width, pix.height

    def _extract_pdf_bytes_ocr(
        self,
        *,
        document_id: uuid.UUID | None,
        original_filename: str,
        raw_bytes: bytes,
        expected_pages: int,
        language: str,
        force_ocr: bool,
        dpi: int,
        preprocess: bool,
        deskew: bool,
        enhance_contrast: bool,
        denoise: bool,
        page_ranges: str | None = None,
    ) -> OcrPdfResponse:
        engine, resolved_lang, tess_bin = self.resolve_engine_and_language(language)
        started_ns = time.monotonic_ns()

        if page_ranges and page_ranges.strip():
            ranges = parse_page_ranges(page_ranges, expected_pages)
            target_pages: list[int] = []
            seen: set[int] = set()
            for start, end in ranges:
                for p_num in range(start, end + 1):
                    if p_num not in seen:
                        seen.add(p_num)
                        target_pages.append(p_num)
        else:
            target_pages = list(range(1, expected_pages + 1))

        page_results: list[OcrPageResult] = []
        ocr_pages_count = 0
        digital_pages_count = 0
        empty_pages_count = 0

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be processed for OCR.",
                    )

                for page_num in target_pages:
                    page = fitz_doc[page_num - 1]
                    existing_text = (page.get_text("text") or "").strip()

                    if (
                        not force_ocr
                        and len(existing_text) >= settings.OCR_PAGE_TEXT_MIN_CHARS
                    ):
                        digital_pages_count += 1
                        line_count = len(
                            [ln for ln in existing_text.splitlines() if ln.strip()]
                        )
                        page_results.append(
                            OcrPageResult(
                                page_number=page_num,
                                source="digital_text",
                                ocr_applied=False,
                                text=existing_text,
                                character_count=len(existing_text),
                                line_count=line_count,
                                average_confidence=None,
                            )
                        )
                        continue

                    rendered_img, _, _ = self._render_page_rgb(page, dpi)
                    prepared_img = self._preprocess_rgb_image(
                        rendered_img,
                        preprocess=preprocess,
                        deskew=deskew,
                        enhance_contrast=enhance_contrast,
                        denoise=denoise,
                    )
                    lines = self._run_ocr_on_pil_image(
                        prepared_img,
                        engine=engine,
                        language=resolved_lang,
                        tesseract_bin=tess_bin,
                    )
                    ocr_text = "\n".join(ln.text for ln in lines).strip()
                    confs = [
                        ln.confidence for ln in lines if ln.confidence is not None
                    ]
                    avg_conf = (
                        round(sum(confs) / len(confs), 4) if confs else None
                    )

                    if ocr_text:
                        ocr_pages_count += 1
                        source_label = "ocr"
                    elif existing_text:
                        digital_pages_count += 1
                        ocr_text = existing_text
                        source_label = "digital_text"
                    else:
                        empty_pages_count += 1
                        source_label = "empty"

                    page_results.append(
                        OcrPageResult(
                            page_number=page_num,
                            source=source_label,
                            ocr_applied=source_label == "ocr",
                            text=ocr_text,
                            character_count=len(ocr_text),
                            line_count=len(lines) if source_label == "ocr" else (
                                len([ln for ln in ocr_text.splitlines() if ln.strip()])
                            ),
                            average_confidence=avg_conf if source_label == "ocr" else None,
                        )
                    )
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "PDF OCR processing failed doc=%s (%s)",
                document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to extract OCR text from this PDF document.",
            ) from exc

        elapsed_ms = int((time.monotonic_ns() - started_ns) / 1_000_000)
        full_text = "\n\n".join(
            f"--- Page {item.page_number} ---\n{item.text}"
            for item in page_results
            if item.text
        )

        logger.info(
            "OCR PDF completed doc=%s pages=%d ocr=%d digital=%d engine=%s lang=%s ms=%d",
            document_id,
            len(page_results),
            ocr_pages_count,
            digital_pages_count,
            engine,
            resolved_lang,
            elapsed_ms,
        )

        return OcrPdfResponse(
            document_id=document_id,
            original_filename=original_filename,
            language=resolved_lang,
            engine_used=engine,
            total_pages=expected_pages,
            pages_processed=len(page_results),
            ocr_pages_count=ocr_pages_count,
            digital_pages_count=digital_pages_count,
            empty_pages_count=empty_pages_count,
            full_text=full_text,
            pages=page_results,
            processing_time_ms=elapsed_ms,
        )

    def ocr_stored_pdf(
        self,
        payload: OcrPdfRequest,
        current_user: User,
    ) -> OcrPdfResponse:
        """Perform page-by-page OCR on an owned stored PDF without altering it."""
        doc, raw_bytes, expected_pages = self._load_owned_unencrypted_pdf(
            payload.document_id, current_user
        )
        return self._extract_pdf_bytes_ocr(
            document_id=doc.id,
            original_filename=doc.original_filename,
            raw_bytes=raw_bytes,
            expected_pages=expected_pages,
            language=payload.language,
            force_ocr=payload.force_ocr,
            dpi=payload.dpi,
            preprocess=payload.preprocess,
            deskew=payload.deskew,
            enhance_contrast=payload.enhance_contrast,
            denoise=payload.denoise,
            page_ranges=payload.page_ranges,
        )

    async def ocr_uploaded_pdf(
        self,
        *,
        upload_file: UploadFile,
        language: str,
        force_ocr: bool,
        dpi: int,
        preprocess: bool,
        deskew: bool,
        enhance_contrast: bool,
        denoise: bool,
        page_ranges: str | None,
    ) -> OcrPdfResponse:
        """Perform transient OCR on a directly uploaded PDF without persisting user files."""
        filename, raw_bytes = await self._read_uploaded_pdf_bytes(upload_file)
        expected_pages = self._validate_pdf_bytes_bounds(raw_bytes)
        return self._extract_pdf_bytes_ocr(
            document_id=None,
            original_filename=filename,
            raw_bytes=raw_bytes,
            expected_pages=expected_pages,
            language=language,
            force_ocr=force_ocr,
            dpi=dpi,
            preprocess=preprocess,
            deskew=deskew,
            enhance_contrast=enhance_contrast,
            denoise=denoise,
            page_ranges=page_ranges,
        )

    async def ocr_image(
        self,
        *,
        upload_file: UploadFile,
        language: str,
        preprocess: bool,
        deskew: bool,
        enhance_contrast: bool,
        denoise: bool,
    ) -> ImageOcrResponse:
        """Validate an uploaded image and extract recognized OCR text."""
        engine, resolved_lang, tess_bin = self.resolve_engine_and_language(language)
        started_ns = time.monotonic_ns()
        img_data = await self._read_and_validate_image_upload(upload_file)

        try:
            prepared_img = self._preprocess_rgb_image(
                img_data.rgb_image,
                preprocess=preprocess,
                deskew=deskew,
                enhance_contrast=enhance_contrast,
                denoise=denoise,
            )
            lines = self._run_ocr_on_pil_image(
                prepared_img,
                engine=engine,
                language=resolved_lang,
                tesseract_bin=tess_bin,
            )
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Image OCR failed (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to extract OCR text from the uploaded image.",
            ) from exc

        elapsed_ms = int((time.monotonic_ns() - started_ns) / 1_000_000)
        text = "\n".join(ln.text for ln in lines).strip()
        confs = [ln.confidence for ln in lines if ln.confidence is not None]
        avg_conf = round(sum(confs) / len(confs), 4) if confs else None

        logger.info(
            "Image OCR completed fmt=%s dims=%dx%d lines=%d engine=%s lang=%s ms=%d",
            img_data.image_format,
            img_data.width,
            img_data.height,
            len(lines),
            engine,
            resolved_lang,
            elapsed_ms,
        )

        return ImageOcrResponse(
            filename=img_data.filename,
            image_format=img_data.image_format,
            width=img_data.width,
            height=img_data.height,
            language=resolved_lang,
            engine_used=engine,
            text=text,
            line_count=len(lines),
            average_confidence=avg_conf,
            lines=lines,
            processing_time_ms=elapsed_ms,
        )

    @staticmethod
    def _overlay_ocr_lines_on_page(
        page: pymupdf.Page,
        lines: list[OcrTextLine],
        img_width: int,
        img_height: int,
    ) -> int:
        """Insert invisible OCR text (render_mode=3) aligned with page visual coordinates."""
        if not lines or img_width <= 0 or img_height <= 0:
            return 0

        sx = page.rect.width / img_width
        sy = page.rect.height / img_height
        text_rotate = page.rotation % 360
        added_chars = 0

        for item in lines:
            clean_txt = _normalize_latin_text_for_pdf(item.text).strip()
            if not clean_txt or not item.bbox or len(item.bbox) < 2:
                continue
            xs = [pt[0] * sx for pt in item.bbox]
            ys = [pt[1] * sy for pt in item.bbox]
            x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
            box_h = max(6.0, y1 - y0)
            baseline_y = y1 - box_h * 0.15
            font_size = max(5.0, min(72.0, box_h * 0.8))

            insert_pt = pymupdf.Point(x0, baseline_y)
            if page.rotation != 0:
                insert_pt = insert_pt * page.derotation_matrix

            page.insert_text(
                insert_pt,
                clean_txt,
                fontsize=font_size,
                fontname="helv",
                rotate=text_rotate,
                render_mode=3,
            )
            added_chars += len(clean_txt)

        return added_chars

    def generate_searchable_pdf(
        self,
        payload: SearchablePdfRequest,
        current_user: User,
    ) -> SearchablePdfResponse:
        """Add an invisible searchable OCR text layer onto scanned pages and save as a new Document."""
        if self.repo is None:
            raise RuntimeError("Database repository is required to persist searchable PDF.")

        engine, resolved_lang, tess_bin = self.resolve_engine_and_language(payload.language)
        source_doc, raw_bytes, expected_pages = self._load_owned_unencrypted_pdf(
            payload.document_id, current_user
        )
        started_ns = time.monotonic_ns()
        pages_ocr_applied = 0
        pages_preserved_digital = 0
        extracted_chars_added = 0

        # Non-ASCII Tesseract runs use native Tesseract PDF page generation for full Unicode fonts
        use_tesseract_pdf_pages = engine == "tesseract" and resolved_lang != "eng"

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be processed into a searchable PDF.",
                    )

                with tempfile.TemporaryDirectory(prefix="documate_ocr_") as _tmp_dir:
                    for page_idx, page in enumerate(fitz_doc):
                        existing_text = (page.get_text("text") or "").strip()
                        if (
                            not payload.force_ocr
                            and len(existing_text) >= settings.OCR_PAGE_TEXT_MIN_CHARS
                        ):
                            pages_preserved_digital += 1
                            continue

                        rendered_img, _, _ = self._render_page_rgb(page, payload.dpi)
                        prepared_img = self._preprocess_rgb_image(
                            rendered_img,
                            preprocess=payload.preprocess,
                            deskew=payload.deskew,
                            enhance_contrast=payload.enhance_contrast,
                            denoise=payload.denoise,
                        )
                        prep_w, prep_h = prepared_img.size

                        if use_tesseract_pdf_pages:
                            assert tess_bin is not None
                            pytesseract.pytesseract.tesseract_cmd = tess_bin
                            tess_pdf_bytes = pytesseract.image_to_pdf_or_hocr(
                                prepared_img,
                                lang=resolved_lang,
                                extension="pdf",
                            )
                            with pymupdf.open(stream=tess_pdf_bytes, filetype="pdf") as ocr_page_doc:
                                ocr_page_text = (ocr_page_doc[0].get_text("text") or "").strip()
                                if ocr_page_text:
                                    # Replace visual+text page cleanly at original PDF geometry
                                    target_rect = page.rect
                                    new_page = fitz_doc.new_page(
                                        pno=page_idx,
                                        width=target_rect.width,
                                        height=target_rect.height,
                                    )
                                    new_page.show_pdf_page(new_page.rect, ocr_page_doc, 0)
                                    fitz_doc.delete_page(page_idx + 1)
                                    pages_ocr_applied += 1
                                    extracted_chars_added += len(ocr_page_text)
                        else:
                            lines = self._run_ocr_on_pil_image(
                                prepared_img,
                                engine=engine,
                                language=resolved_lang,
                                tesseract_bin=tess_bin,
                            )
                            chars = self._overlay_ocr_lines_on_page(
                                page, lines, prep_w, prep_h
                            )
                            if chars > 0:
                                pages_ocr_applied += 1
                                extracted_chars_added += chars

                output_bytes = fitz_doc.tobytes(garbage=3, deflate=True)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Searchable PDF generation failed doc=%s (%s)",
                payload.document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to generate searchable PDF.",
            ) from exc

        # Validate generated PDF integrity and page count
        validated_pages = self._validate_pdf_bytes_bounds(output_bytes)
        if validated_pages != expected_pages:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Generated searchable PDF failed page count verification.",
            )

        if len(output_bytes) > settings.max_upload_size_bytes * 2:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Generated searchable PDF exceeds maximum allowed output size.",
            )

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "searchable"),
        )
        new_doc_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=new_doc_id,
            content=output_bytes,
        )

        try:
            saved_doc = self.repo.create(
                document_id=new_doc_id,
                user_id=current_user.id,
                original_filename=target_name,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=len(output_bytes),
                mime_type="application/pdf",
                page_count=validated_pages,
                is_generated=True,
                source_tool="ocr",
            )
            from app.services.activity_recorder import record_activity_safe

            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="ocr_searchable_pdf",
                category="ocr",
                title=f"OCR Searchable PDF: {saved_doc.original_filename}",
                description=f"Generated searchable OCR PDF '{saved_doc.original_filename}' ({validated_pages} page(s)).",
                document_id=saved_doc.id,
                target_route="/documents",
            )
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting searchable PDF; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save generated searchable PDF.",
            ) from exc

        elapsed_ms = int((time.monotonic_ns() - started_ns) / 1_000_000)
        logger.info(
            "Searchable PDF generated src=%s out=%s ocr_pages=%d digital_pages=%d chars=%d ms=%d",
            source_doc.id,
            saved_doc.id,
            pages_ocr_applied,
            pages_preserved_digital,
            extracted_chars_added,
            elapsed_ms,
        )

        msg = (
            f"Generated searchable PDF with OCR applied to {pages_ocr_applied} page(s) "
            f"and digital text preserved on {pages_preserved_digital} page(s)."
        )
        return SearchablePdfResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            searchable_filename=saved_doc.original_filename,
            language=resolved_lang,
            engine_used=engine,
            total_pages=expected_pages,
            pages_ocr_applied=pages_ocr_applied,
            pages_preserved_digital=pages_preserved_digital,
            extracted_chars_added=extracted_chars_added,
            page_count=saved_doc.page_count,
            file_size=len(output_bytes),
            processing_time_ms=elapsed_ms,
            message=msg,
            document=DocumentResponse.model_validate(saved_doc),
        )
