"""PDF password protection (AES-256) and authorized decryption service."""

from datetime import datetime, timezone
import io
import logging
from pathlib import Path
import re
import secrets
import uuid

from asn1crypto import x509 as asn1_x509
from cryptography import x509 as crypto_x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from fastapi import HTTPException, UploadFile, status
from pyhanko import stamp
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign import fields, signers, validation
from pyhanko.sign.diff_analysis import ModificationLevel
from pyhanko.sign.validation.status import SignatureCoverageLevel
from pyhanko_certvalidator import ValidationContext
import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.constants import UserAccessPermissions
from pypdf.errors import FileNotDecryptedError, PdfReadError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.document import DocumentResponse
from app.schemas.security_tools import (
    PdfMetadataResponse,
    PdfSignaturesListResponse,
    ProtectPdfRequest,
    ProtectPdfResponse,
    RedactPdfRequest,
    RedactPdfResponse,
    SignatureInfoItem,
    SignPdfInput,
    SignPdfResponse,
    UnlockPdfInput,
    UnlockPdfResponse,
    UpdateMetadataRequest,
    UpdateMetadataResponse,
    VerifySignaturesRequest,
    VerifySignaturesResponse,
)
from app.services.pdf_editing_service import _norm_to_pdf_rect, hex_to_rgb
from app.services.pdf_organization_service import (
    derive_output_name,
    sanitize_output_filename,
)
from app.services.storage_service import DocumentStorageBackend, get_document_storage
from app.utils.pdf_validator import CHUNK_SIZE, CONTROL_CHARS_RE, PDF_SIGNATURE, sanitize_pdf_filename

logger = logging.getLogger(__name__)

IMAGE_REDACT_MODES = {
    "remove": pymupdf.PDF_REDACT_IMAGE_REMOVE,
    "pixels": pymupdf.PDF_REDACT_IMAGE_PIXELS,
    "none": pymupdf.PDF_REDACT_IMAGE_NONE,
}

MAX_PKCS12_BYTES = 5 * 1024 * 1024
ALLOWED_PKCS12_EXTENSIONS = {".p12", ".pfx"}
SIGNATURE_FORMAT_LABEL = "PAdES (/ETSI.CAdES.detached)"
MIN_RSA_SIGNING_KEY_BITS = 2048
MIN_EC_CURVE_BITS = 256
ALLOWED_EC_CURVES = {
    "secp256r1",
    "secp384r1",
    "secp521r1",
    "brainpoolP256r1",
    "brainpoolP384r1",
    "brainpoolP512r1",
}
STRONG_DIGEST_ALGORITHMS = {
    "sha256",
    "sha384",
    "sha512",
    "sha3_256",
    "sha3_384",
    "sha3_512",
}


class PdfSecurityService:
    """Handles AES-256 PDF encryption and password-authenticated PDF unlocking."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
    ) -> None:
        self.db = db
        self.repo = DocumentRepository(db)
        self.storage = storage or get_document_storage()

    def _load_owned_pdf_raw(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, bytes]:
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

        if not raw_bytes or not raw_bytes.startswith(PDF_SIGNATURE):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source file is not a valid PDF document.",
            )

        if len(raw_bytes) > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Source PDF exceeds the maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )

        return document, raw_bytes

    @staticmethod
    async def _read_uploaded_pdf_raw(upload_file: UploadFile) -> tuple[str, bytes]:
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
                detail="Invalid PDF file signature. File content does not appear to be a valid PDF.",
            )

        return safe_name, data

    def _persist_pdf_document(
        self,
        *,
        current_user: User,
        target_filename: str,
        pdf_bytes: bytes,
        page_count: int,
    ) -> Document:
        """Save PDF bytes with UUID storage and create DB row with rollback cleanup."""
        if len(pdf_bytes) > settings.max_upload_size_bytes * 2:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Processed PDF exceeds maximum allowed output size.",
            )

        new_doc_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=new_doc_id,
            content=pdf_bytes,
        )

        try:
            saved = self.repo.create(
                document_id=new_doc_id,
                user_id=current_user.id,
                original_filename=target_filename,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=len(pdf_bytes),
                mime_type="application/pdf",
                page_count=page_count,
                is_generated=True,
                source_tool="pdf_security",
            )
            from app.services.activity_recorder import record_activity_safe

            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="pdf_secured",
                category="security",
                title=f"Processed PDF security: {saved.original_filename}",
                description=f"Generated security-processed PDF '{saved.original_filename}'.",
                document_id=saved.id,
                target_route="/documents",
            )
            return saved
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting security-processed PDF; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save processed PDF document.",
            ) from exc

    @staticmethod
    def _build_permission_flags(payload: ProtectPdfRequest) -> UserAccessPermissions:
        flags = UserAccessPermissions(0)
        if payload.allow_printing:
            flags |= (
                UserAccessPermissions.PRINT
                | UserAccessPermissions.PRINT_TO_REPRESENTATION
            )
        if payload.allow_copying:
            flags |= (
                UserAccessPermissions.EXTRACT
                | UserAccessPermissions.EXTRACT_TEXT_AND_GRAPHICS
            )
        if payload.allow_modifying:
            flags |= (
                UserAccessPermissions.MODIFY
                | UserAccessPermissions.ASSEMBLE_DOC
            )
        if payload.allow_annotations:
            flags |= (
                UserAccessPermissions.ADD_OR_MODIFY
                | UserAccessPermissions.FILL_FORM_FIELDS
            )
        return flags

    def protect_pdf(
        self,
        payload: ProtectPdfRequest,
        current_user: User,
    ) -> ProtectPdfResponse:
        """Encrypt an owned unencrypted PDF with AES-256 and permission flags."""
        source_doc, raw_bytes = self._load_owned_pdf_raw(
            payload.document_id, current_user
        )

        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Source PDF is already password-protected.",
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

            writer = PdfWriter()
            writer.append(reader)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Protect PDF failed parsing source (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc

        user_pw = payload.user_password.get_secret_value()
        all_perms_enabled = (
            payload.allow_printing
            and payload.allow_copying
            and payload.allow_modifying
            and payload.allow_annotations
        )
        if payload.owner_password is not None:
            owner_pw: str | None = payload.owner_password.get_secret_value()
        elif not all_perms_enabled:
            # Keep owner password distinct so user password enforces restricted permissions
            owner_pw = secrets.token_urlsafe(32)
        else:
            owner_pw = None

        permissions_flag = self._build_permission_flags(payload)

        try:
            try:
                writer.encrypt(
                    user_password=user_pw,
                    owner_password=owner_pw,
                    permissions_flag=permissions_flag,
                    algorithm="AES-256",
                )
                out_buf = io.BytesIO()
                writer.write(out_buf)
                protected_bytes = out_buf.getvalue()
            except Exception as exc:
                logger.error("AES-256 encryption failed (%s)", type(exc).__name__)
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Unable to encrypt PDF with AES-256.",
                ) from exc

            # Verify generated PDF requires authentication, enforces AES-256 (/V=5, /Length=256), and opens with user_pw
            try:
                if not protected_bytes.startswith(PDF_SIGNATURE):
                    raise ValueError("Missing PDF header.")
                verify_reader = PdfReader(io.BytesIO(protected_bytes), strict=False)
                if not verify_reader.is_encrypted:
                    raise ValueError("Output PDF was not encrypted.")
                encrypt_ref = verify_reader.trailer.get("/Encrypt")
                encrypt_dict = encrypt_ref.get_object() if encrypt_ref is not None else {}
                if encrypt_dict.get("/V") != 5 or encrypt_dict.get("/Length") != 256:
                    raise ValueError("Output PDF encryption algorithm is not AES-256.")
                with pymupdf.open(stream=protected_bytes, filetype="pdf") as fitz_verify:
                    if not fitz_verify.needs_pass:
                        raise ValueError("Output PDF does not require a password.")
                    if fitz_verify.authenticate(user_pw) == 0:
                        raise ValueError("Generated PDF failed password verification.")
                    if len(fitz_verify) != page_count:
                        raise ValueError("Page count mismatch in encrypted PDF.")
            except Exception as exc:
                logger.error("Encrypted PDF verification failed (%s)", type(exc).__name__)
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Encrypted PDF failed output verification.",
                ) from exc
        finally:
            del user_pw
            del owner_pw

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "protected"),
        )
        saved_doc = self._persist_pdf_document(
            current_user=current_user,
            target_filename=target_name,
            pdf_bytes=protected_bytes,
            page_count=page_count,
        )

        permissions_summary = {
            "allow_printing": payload.allow_printing,
            "allow_copying": payload.allow_copying,
            "allow_modifying": payload.allow_modifying,
            "allow_annotations": payload.allow_annotations,
        }

        return ProtectPdfResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            protected_filename=saved_doc.original_filename,
            encryption_algorithm="AES-256",
            permissions=permissions_summary,
            page_count=saved_doc.page_count,
            file_size=len(protected_bytes),
            message="PDF encrypted with AES-256 successfully.",
            document=DocumentResponse.model_validate(saved_doc),
        )

    async def unlock_pdf(
        self,
        *,
        payload: UnlockPdfInput,
        upload_file: UploadFile | None,
        current_user: User,
    ) -> UnlockPdfResponse:
        """Decrypt an owned or directly uploaded encrypted PDF using the supplied password."""
        has_doc_id = payload.document_id is not None
        has_file = upload_file is not None and bool(upload_file.filename)

        if has_doc_id == has_file:
            if upload_file is not None:
                await upload_file.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Provide either a document_id or a PDF file upload to unlock.",
            )

        if has_doc_id:
            if upload_file is not None:
                await upload_file.close()
            assert payload.document_id is not None
            source_doc, raw_bytes = self._load_owned_pdf_raw(
                payload.document_id, current_user
            )
            source_filename = source_doc.original_filename
        else:
            assert upload_file is not None
            source_filename, raw_bytes = await self._read_uploaded_pdf_raw(upload_file)

        supplied_pw = payload.password.get_secret_value()

        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if not reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="PDF is not password-protected.",
                )

            decrypt_status = reader.decrypt(supplied_pw)
            if decrypt_status == 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Incorrect password for this PDF.",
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

            writer = PdfWriter()
            writer.append(reader)
            out_buf = io.BytesIO()
            writer.write(out_buf)
            unlocked_bytes = out_buf.getvalue()
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("PDF unlock failed (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PDF is corrupted, unsupported, or cannot be decrypted.",
            ) from exc
        finally:
            del supplied_pw

        try:
            if not unlocked_bytes.startswith(PDF_SIGNATURE):
                raise ValueError("Missing PDF header.")
            verify_reader = PdfReader(io.BytesIO(unlocked_bytes), strict=False)
            if verify_reader.is_encrypted or len(verify_reader.pages) != page_count:
                raise ValueError("Unlocked PDF verification failed.")
            _ = verify_reader.pages[0]
        except Exception as exc:
            logger.error("Unlocked PDF verification failed (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Unlocked PDF failed structure verification.",
            ) from exc

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_filename, "unlocked"),
        )
        saved_doc = self._persist_pdf_document(
            current_user=current_user,
            target_filename=target_name,
            pdf_bytes=unlocked_bytes,
            page_count=page_count,
        )

        return UnlockPdfResponse(
            document_id=saved_doc.id,
            original_filename=source_filename,
            unlocked_filename=saved_doc.original_filename,
            was_encrypted=True,
            page_count=saved_doc.page_count,
            file_size=len(unlocked_bytes),
            message="PDF unlocked successfully.",
            document=DocumentResponse.model_validate(saved_doc),
        )

    def _load_owned_unencrypted_pdf(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, bytes, int]:
        """Load an owned PDF and verify it is readable, unencrypted, and within page bounds."""
        source_doc, raw_bytes = self._load_owned_pdf_raw(document_id, current_user)
        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Encrypted PDFs must be unlocked before this operation.",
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
        except Exception as exc:
            logger.warning("PDF unencrypted inspection failed (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF is corrupted or unreadable.",
            ) from exc

        return source_doc, raw_bytes, page_count

    @staticmethod
    def _verify_unencrypted_output_pdf(pdf_bytes: bytes, expected_pages: int) -> None:
        """Confirm generated PDF bytes are unencrypted, readable, and preserve page count."""
        try:
            if not pdf_bytes.startswith(PDF_SIGNATURE):
                raise ValueError("Missing PDF header.")
            verify_reader = PdfReader(io.BytesIO(pdf_bytes), strict=False)
            if verify_reader.is_encrypted or len(verify_reader.pages) != expected_pages:
                raise ValueError("Output PDF verification failed.")
            _ = verify_reader.pages[0]
        except Exception as exc:
            logger.error("Security output PDF failed verification (%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Processed PDF failed structure verification.",
            ) from exc

    @staticmethod
    def _find_matching_rects(
        page: pymupdf.Page,
        term: str,
        *,
        case_sensitive: bool,
        whole_word: bool,
    ) -> list[pymupdf.Rect]:
        """Locate visual page rectangles matching term with case-sensitive and whole-word filters."""
        candidates = page.search_for(term)
        if not candidates:
            return []
        if not case_sensitive and not whole_word:
            return [pymupdf.Rect(r) for r in candidates]

        flags = 0 if case_sensitive else re.IGNORECASE
        whole_pattern = re.compile(rf"(?<!\w){re.escape(term)}(?!\w)", flags)
        matched: list[pymupdf.Rect] = []
        for cand in candidates:
            rect = pymupdf.Rect(cand)
            hit_text = page.get_textbox(rect + (-1.5, -1.5, 1.5, 1.5)).strip()
            if case_sensitive and term not in hit_text:
                continue
            if not case_sensitive and term.lower() not in hit_text.lower():
                continue
            if whole_word:
                surrounding = page.get_textbox(rect + (-8.0, -1.5, 8.0, 1.5)).strip()
                if not whole_pattern.search(surrounding):
                    continue
            matched.append(rect)
        return matched

    @staticmethod
    def _metadata_dict_to_response(
        document: Document,
        fitz_doc: pymupdf.Document,
    ) -> PdfMetadataResponse:
        meta = fitz_doc.metadata or {}
        has_xmp = bool((fitz_doc.get_xml_metadata() or "").strip())
        return PdfMetadataResponse(
            document_id=document.id,
            original_filename=document.original_filename,
            title=str(meta.get("title") or ""),
            author=str(meta.get("author") or ""),
            subject=str(meta.get("subject") or ""),
            keywords=str(meta.get("keywords") or ""),
            creator=str(meta.get("creator") or ""),
            producer=str(meta.get("producer") or ""),
            creation_date=str(meta.get("creationDate") or ""),
            mod_date=str(meta.get("modDate") or ""),
            has_xmp_metadata=has_xmp,
        )

    def redact_pdf(
        self,
        payload: RedactPdfRequest,
        current_user: User,
    ) -> RedactPdfResponse:
        """Permanently redact rectangles and/or matching text & overlapping images from a PDF."""
        source_doc, raw_bytes, expected_pages = self._load_owned_unencrypted_pdf(
            payload.document_id, current_user
        )

        for idx, box in enumerate(payload.rectangles, start=1):
            if box.page_number > expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Redaction box #{idx} targets page {box.page_number}, "
                        f"but the PDF has {expected_pages} page(s)."
                    ),
                )

        fill_rgb = hex_to_rgb(payload.fill_color)
        luminance = 0.2126 * fill_rgb[0] + 0.7152 * fill_rgb[1] + 0.0722 * fill_rgb[2]
        text_rgb = (1.0, 1.0, 1.0) if luminance < 0.5 else (0.0, 0.0, 0.0)
        label_text = payload.replacement_text or ""
        image_flag = IMAGE_REDACT_MODES[payload.image_redaction_mode]

        rect_boxes_by_page: dict[int, list[pymupdf.Rect]] = {}
        pages_touched: set[int] = set()
        rectangles_applied = 0
        text_matches_found = 0

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Source PDF cannot be redacted.",
                    )

                for box in payload.rectangles:
                    page = fitz_doc[box.page_number - 1]
                    visual_rect = _norm_to_pdf_rect(
                        page.rect, box.x, box.y, box.width, box.height
                    )
                    # add_redact_annot operates in unrotated page space; map visual rect via derotation_matrix
                    pdf_rect = visual_rect * page.derotation_matrix
                    rect_boxes_by_page.setdefault(box.page_number, []).append(pdf_rect)

                for page_idx, page in enumerate(fitz_doc, start=1):
                    page_redacts: list[pymupdf.Rect] = list(
                        rect_boxes_by_page.get(page_idx, [])
                    )
                    rectangles_applied += len(page_redacts)

                    for term in payload.search_terms:
                        hits = self._find_matching_rects(
                            page,
                            term,
                            case_sensitive=payload.case_sensitive,
                            whole_word=payload.whole_word,
                        )
                        text_matches_found += len(hits)
                        page_redacts.extend(hits)

                    if page_redacts:
                        for target_rect in page_redacts:
                            page.add_redact_annot(
                                target_rect,
                                text=label_text,
                                fill=fill_rgb,
                                text_color=text_rgb,
                            )
                        page.apply_redactions(
                            images=image_flag,
                            graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                            text=pymupdf.PDF_REDACT_TEXT_REMOVE,
                        )
                        pages_touched.add(page_idx)

                if rectangles_applied == 0 and text_matches_found == 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="No matching text found for the supplied search terms.",
                    )

                if payload.clean_metadata:
                    fitz_doc.set_metadata({})
                    fitz_doc.del_xml_metadata()

                redacted_bytes = fitz_doc.tobytes(garbage=4, deflate=True)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "PDF redaction failed for doc=%s (%s)",
                payload.document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to apply redactions to PDF document.",
            ) from exc

        self._verify_unencrypted_output_pdf(redacted_bytes, expected_pages)

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "redacted"),
        )
        saved_doc = self._persist_pdf_document(
            current_user=current_user,
            target_filename=target_name,
            pdf_bytes=redacted_bytes,
            page_count=expected_pages,
        )

        return RedactPdfResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            redacted_filename=saved_doc.original_filename,
            rectangles_applied=rectangles_applied,
            text_matches_found=text_matches_found,
            pages_modified=len(pages_touched),
            images_removed=payload.image_redaction_mode != "none",
            page_count=saved_doc.page_count,
            file_size=len(redacted_bytes),
            message=(
                f"Permanently redacted {rectangles_applied} rectangle(s) and "
                f"{text_matches_found} text match(es) across {len(pages_touched)} page(s)."
            ),
            document=DocumentResponse.model_validate(saved_doc),
        )

    def get_metadata(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> PdfMetadataResponse:
        """Read standard Info dictionary fields and XMP status for an owned PDF."""
        source_doc, raw_bytes, expected_pages = self._load_owned_unencrypted_pdf(
            document_id, current_user
        )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Unable to inspect PDF metadata.",
                    )
                return self._metadata_dict_to_response(source_doc, fitz_doc)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Metadata read failed doc=%s (%s)",
                document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to read PDF metadata.",
            ) from exc

    def update_metadata(
        self,
        document_id: uuid.UUID,
        payload: UpdateMetadataRequest,
        current_user: User,
    ) -> UpdateMetadataResponse:
        """Update selected PDF metadata fields or strip all Info/XMP metadata into a new PDF."""
        source_doc, raw_bytes, expected_pages = self._load_owned_unencrypted_pdf(
            document_id, current_user
        )

        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                if fitz_doc.needs_pass or len(fitz_doc) != expected_pages:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Unable to update PDF metadata.",
                    )

                if payload.strip_all:
                    fitz_doc.set_metadata({})
                    fitz_doc.del_xml_metadata()
                else:
                    existing = dict(fitz_doc.metadata or {})
                    updated_meta = {
                        "title": payload.title
                        if payload.title is not None
                        else str(existing.get("title") or ""),
                        "author": payload.author
                        if payload.author is not None
                        else str(existing.get("author") or ""),
                        "subject": payload.subject
                        if payload.subject is not None
                        else str(existing.get("subject") or ""),
                        "keywords": payload.keywords
                        if payload.keywords is not None
                        else str(existing.get("keywords") or ""),
                        "creator": payload.creator
                        if payload.creator is not None
                        else str(existing.get("creator") or ""),
                        "producer": payload.producer
                        if payload.producer is not None
                        else str(existing.get("producer") or ""),
                    }
                    if existing.get("creationDate"):
                        updated_meta["creationDate"] = str(existing["creationDate"])
                    if existing.get("modDate"):
                        updated_meta["modDate"] = str(existing["modDate"])
                    fitz_doc.set_metadata(updated_meta)

                updated_bytes = fitz_doc.tobytes(garbage=4, deflate=True)

            with pymupdf.open(stream=updated_bytes, filetype="pdf") as verify_fitz:
                final_meta = self._metadata_dict_to_response(source_doc, verify_fitz)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Metadata update failed doc=%s (%s)",
                document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to update PDF metadata.",
            ) from exc

        self._verify_unencrypted_output_pdf(updated_bytes, expected_pages)

        suffix = "clean_metadata" if payload.strip_all else "metadata"
        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, suffix),
        )
        saved_doc = self._persist_pdf_document(
            current_user=current_user,
            target_filename=target_name,
            pdf_bytes=updated_bytes,
            page_count=expected_pages,
        )
        final_meta.document_id = saved_doc.id
        final_meta.original_filename = saved_doc.original_filename

        msg = (
            "All Info and XMP metadata stripped cleanly."
            if payload.strip_all
            else "PDF metadata updated successfully."
        )
        return UpdateMetadataResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            updated_filename=saved_doc.original_filename,
            stripped_all=payload.strip_all,
            metadata=final_meta,
            page_count=saved_doc.page_count,
            file_size=len(updated_bytes),
            message=msg,
            document=DocumentResponse.model_validate(saved_doc),
        )

    @staticmethod
    async def _read_uploaded_pkcs12_bytes(upload_file: UploadFile) -> bytes:
        """Read and validate an uploaded PKCS#12 (.p12/.pfx) bundle up to 5 MB."""
        raw_name = (upload_file.filename or "").strip()
        if (
            not raw_name
            or CONTROL_CHARS_RE.search(raw_name)
            or "%00" in raw_name.lower()
            or ".." in raw_name
            or "/" in raw_name
            or "\\" in raw_name
            or ":" in raw_name
        ):
            await upload_file.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unsafe PKCS#12 certificate filename rejected.",
            )
        ext = Path(raw_name).suffix.lower()
        if ext not in ALLOWED_PKCS12_EXTENSIONS:
            await upload_file.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only .p12 or .pfx PKCS#12 certificate bundles are supported.",
            )

        chunks: list[bytes] = []
        total_bytes = 0
        try:
            while True:
                chunk = await upload_file.read(CHUNK_SIZE)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_PKCS12_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail="Certificate bundle exceeds the maximum allowed size of 5 MB.",
                    )
                chunks.append(chunk)
        finally:
            await upload_file.close()

        if total_bytes == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded PKCS#12 certificate bundle cannot be empty.",
            )

        return b"".join(chunks)

    @staticmethod
    def _validate_and_load_pkcs12_signer(
        p12_bytes: bytes,
        passphrase_bytes: bytes,
    ) -> tuple[signers.SimpleSigner, str, str, str]:
        """Validate PKCS#12 bundle, key strength/algorithm, cert window, and digest policy."""
        try:
            private_key, cert, additional_certs = pkcs12.load_key_and_certificates(
                p12_bytes, passphrase_bytes
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid PKCS#12 certificate bundle or incorrect certificate passphrase.",
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to parse the supplied PKCS#12 certificate bundle.",
            ) from exc

        if private_key is None or cert is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PKCS#12 bundle must contain both a signing certificate and a private key.",
            )

        selected_digest = "sha256"
        if isinstance(private_key, rsa.RSAPrivateKey):
            if private_key.key_size < MIN_RSA_SIGNING_KEY_BITS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"RSA signing key size must be at least {MIN_RSA_SIGNING_KEY_BITS} bits."
                    ),
                )
        elif isinstance(private_key, ec.EllipticCurvePrivateKey):
            curve = private_key.curve
            if curve.key_size < MIN_EC_CURVE_BITS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Elliptic-curve signing key must use at least a {MIN_EC_CURVE_BITS}-bit curve."
                    ),
                )
            if curve.name not in ALLOWED_EC_CURVES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Unsupported elliptic-curve signing algorithm in PKCS#12 bundle.",
                )
            if curve.key_size >= 512:
                selected_digest = "sha512"
            elif curve.key_size >= 384:
                selected_digest = "sha384"
        elif isinstance(private_key, ed25519.Ed25519PrivateKey):
            selected_digest = "sha512"
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unsupported or weak signing private key algorithm in PKCS#12 bundle.",
            )

        if selected_digest not in STRONG_DIGEST_ALGORITHMS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Signature digest algorithm must be SHA-256 or stronger.",
            )

        cert_hash_algo = cert.signature_hash_algorithm
        if cert_hash_algo is not None and isinstance(cert_hash_algo, (hashes.MD5, hashes.SHA1)):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Signing certificate uses a weak signature hash algorithm; "
                    "SHA-256 or stronger is required."
                ),
            )

        now_utc = datetime.now(timezone.utc)
        if cert.not_valid_before_utc > now_utc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Signing certificate is not yet valid.",
            )
        if cert.not_valid_after_utc < now_utc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Signing certificate has expired.",
            )

        try:
            key_usage_ext = cert.extensions.get_extension_for_class(crypto_x509.KeyUsage).value
            if not (key_usage_ext.digital_signature or key_usage_ext.content_commitment):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Certificate KeyUsage does not permit digital signatures.",
                )
        except crypto_x509.ExtensionNotFound:
            pass

        extra_asn1_certs = [
            asn1_x509.Certificate.load(extra.public_bytes(serialization.Encoding.DER))
            for extra in (additional_certs or [])
        ]

        try:
            signer = signers.SimpleSigner.load_pkcs12_data(
                p12_bytes,
                other_certs=extra_asn1_certs,
                passphrase=passphrase_bytes,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid PKCS#12 certificate bundle or incorrect certificate passphrase.",
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to initialize digital signer from PKCS#12 bundle.",
            ) from exc

        subject_str = cert.subject.rfc4514_string() or "Unknown Subject"
        issuer_str = cert.issuer.rfc4514_string() or "Unknown Issuer"
        return signer, subject_str, issuer_str, selected_digest

    @staticmethod
    def _collect_existing_field_names(raw_bytes: bytes) -> set[str]:
        names: set[str] = set()
        try:
            hanko_reader = PdfFileReader(io.BytesIO(raw_bytes))
            for sig in hanko_reader.embedded_signatures:
                if sig.field_name:
                    names.add(sig.field_name)
        except Exception:
            pass

        try:
            pypdf_reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            fields_map = pypdf_reader.get_fields() or {}
            names.update(str(k) for k in fields_map.keys())
        except Exception:
            pass
        return names

    @staticmethod
    def _choose_signature_field_name(
        requested_name: str | None,
        existing_names: set[str],
    ) -> str:
        if requested_name is not None:
            if requested_name in existing_names:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Signature field '{requested_name}' already exists in this PDF.",
                )
            return requested_name

        idx = 1
        while f"Signature{idx}" in existing_names:
            idx += 1
        return f"Signature{idx}"

    @staticmethod
    def _visible_sig_pdf_box(
        raw_bytes: bytes,
        page_number: int,
        x: float,
        y: float,
        width: float,
        height: float,
    ) -> tuple[int, int, int, int]:
        """Map visual normalized [0, 1] box to PDF bottom-left box handling /Rotate cleanly."""
        with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
            page = fitz_doc[page_number - 1]
            vis_rect = _norm_to_pdf_rect(page.rect, x, y, width, height)
            pdf_space = vis_rect * (~page.transformation_matrix)
            llx = int(round(pdf_space.x0))
            lly = int(round(pdf_space.y0))
            urx = max(llx + 2, int(round(pdf_space.x1)))
            ury = max(lly + 2, int(round(pdf_space.y1)))
            return (llx, lly, urx, ury)

    @staticmethod
    def _visible_signature_fields_map(raw_bytes: bytes) -> set[str]:
        """Return AcroForm signature widget names that have a non-zero visual bounding box."""
        visible_fields: set[str] = set()
        try:
            with pymupdf.open(stream=raw_bytes, filetype="pdf") as fitz_doc:
                for page in fitz_doc:
                    for widget in page.widgets():
                        if widget.field_name and widget.rect.width > 0 and widget.rect.height > 0:
                            visible_fields.add(str(widget.field_name))
        except Exception:
            pass
        return visible_fields

    @staticmethod
    def _build_signature_info_item(
        sig: object,
        sig_status: validation.status.PdfSignatureStatus | None,
        visible_names: set[str],
    ) -> SignatureInfoItem:
        """Normalize a pyHanko EmbeddedPdfSignature + validation result into SignatureInfoItem."""
        field_name = sig.field_name or "UnnamedSignature"
        signer_cert = sig.signer_cert
        signer_subject = (
            signer_cert.subject.human_friendly
            if signer_cert is not None
            else "Unknown Signer"
        )
        cert_issuer = (
            signer_cert.issuer.human_friendly
            if signer_cert is not None
            else "Unknown Issuer"
        )
        is_self_signed = bool(
            signer_cert is not None and signer_cert.issuer == signer_cert.subject
        )

        sig_obj = sig.sig_object
        raw_subfilter = sig_obj.get("/SubFilter")
        subfilter = str(raw_subfilter) if raw_subfilter is not None else None
        raw_reason = sig_obj.get("/Reason")
        reason = str(raw_reason) if raw_reason is not None else None
        raw_location = sig_obj.get("/Location")
        location = str(raw_location) if raw_location is not None else None

        if sig_status is not None:
            intact = bool(sig_status.intact)
            cms_valid = bool(sig_status.valid)
            cryptographically_valid = intact and cms_valid

            mod_enum = sig_status.modification_level
            mod_level = mod_enum.name.lower() if mod_enum is not None else "unknown"
            cov_enum = sig_status.coverage
            coverage_level = cov_enum.name.lower() if cov_enum is not None else "unknown"

            document_modified = bool(
                (not intact)
                or (sig_status.docmdp_ok is False)
                or (mod_enum == ModificationLevel.OTHER)
                or (
                    cov_enum
                    not in (
                        SignatureCoverageLevel.ENTIRE_FILE,
                        SignatureCoverageLevel.ENTIRE_REVISION,
                    )
                )
            )

            trusted = bool(sig_status.trusted)
            sig_algo = sig_status.pkcs7_signature_mechanism
            digest_algo = sig_status.md_algorithm
            signing_time = sig_status.signer_reported_dt or sig.self_reported_timestamp
        else:
            cryptographically_valid = False
            document_modified = True
            mod_level = "invalid"
            coverage_level = "unknown"
            trusted = False
            sig_algo = None
            digest_algo = None
            signing_time = sig.self_reported_timestamp

        trust_status = "trusted" if trusted else "untrusted"
        if trusted:
            trust_details = "Certificate chain verified against configured trust store."
        elif is_self_signed:
            trust_details = (
                "Self-signed signer certificate cannot be automatically trusted without an "
                "explicit trust store; cryptographic signature integrity is verified independently."
            )
        else:
            trust_details = (
                "Signer certificate chain is not anchored in a configured trust store; "
                "cryptographic signature integrity is verified independently."
            )

        return SignatureInfoItem(
            field_name=field_name,
            signer_subject=signer_subject,
            certificate_issuer=cert_issuer,
            is_self_signed=is_self_signed,
            signing_time=signing_time,
            signature_algorithm=sig_algo,
            digest_algorithm=digest_algo,
            subfilter=subfilter,
            reason=reason,
            location=location,
            has_visible_appearance=field_name in visible_names,
            cryptographically_valid=cryptographically_valid,
            document_modified=document_modified,
            modification_level=mod_level,
            coverage_level=coverage_level,
            trust_status=trust_status,
            trust_details=trust_details,
        )

    @staticmethod
    def _prepare_embedded_signatures(
        raw_bytes: bytes,
    ) -> tuple[list[object], set[str], ValidationContext]:
        visible_names = PdfSecurityService._visible_signature_fields_map(raw_bytes)
        try:
            pdf_reader = PdfFileReader(io.BytesIO(raw_bytes), strict=False)
            embedded = list(pdf_reader.embedded_signatures)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to inspect digital signatures in this PDF.",
            ) from exc
        # Explicit empty trust store avoids false trust on self-signed/untrusted certs while verifying integrity.
        return embedded, visible_names, ValidationContext(trust_roots=[])

    @staticmethod
    def _inspect_embedded_signatures(raw_bytes: bytes) -> list[SignatureInfoItem]:
        """Extract and cryptographically verify every signature revision synchronously."""
        embedded, visible_names, validation_ctx = (
            PdfSecurityService._prepare_embedded_signatures(raw_bytes)
        )
        results: list[SignatureInfoItem] = []
        for sig in embedded:
            sig_status = None
            try:
                sig_status = validation.validate_pdf_signature(
                    sig, signer_validation_context=validation_ctx
                )
            except Exception as exc:
                logger.warning(
                    "Signature verification encountered malformed signature '%s' (%s)",
                    sig.field_name or "UnnamedSignature",
                    type(exc).__name__,
                )
            results.append(
                PdfSecurityService._build_signature_info_item(sig, sig_status, visible_names)
            )
        return results

    @staticmethod
    async def _async_inspect_embedded_signatures(raw_bytes: bytes) -> list[SignatureInfoItem]:
        """Extract and cryptographically verify every signature revision asynchronously."""
        embedded, visible_names, validation_ctx = (
            PdfSecurityService._prepare_embedded_signatures(raw_bytes)
        )
        results: list[SignatureInfoItem] = []
        for sig in embedded:
            sig_status = None
            try:
                sig_status = await validation.async_validate_pdf_signature(
                    sig, signer_validation_context=validation_ctx
                )
            except Exception as exc:
                logger.warning(
                    "Signature verification encountered malformed signature '%s' (%s)",
                    sig.field_name or "UnnamedSignature",
                    type(exc).__name__,
                )
            results.append(
                PdfSecurityService._build_signature_info_item(sig, sig_status, visible_names)
            )
        return results

    async def sign_pdf(
        self,
        *,
        payload: SignPdfInput,
        certificate_file: UploadFile,
        current_user: User,
    ) -> SignPdfResponse:
        """Sign an owned unencrypted PDF with a genuine incremental PAdES CMS signature."""
        p12_bytes = await self._read_uploaded_pkcs12_bytes(certificate_file)
        source_doc, raw_bytes, expected_pages = self._load_owned_unencrypted_pdf(
            payload.document_id, current_user
        )

        if payload.visible_signature is not None:
            if payload.visible_signature.page_number > expected_pages:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Visible signature targets page {payload.visible_signature.page_number}, "
                        f"but the PDF has {expected_pages} page(s)."
                    ),
                )

        existing_fields = self._collect_existing_field_names(raw_bytes)
        target_field_name = self._choose_signature_field_name(
            payload.field_name, existing_fields
        )

        passphrase_bytes = payload.passphrase.get_secret_value().encode("utf-8")
        try:
            signer, subject_str, issuer_str, selected_digest = (
                self._validate_and_load_pkcs12_signer(p12_bytes, passphrase_bytes)
            )

            sig_box: tuple[int, int, int, int] | None = None
            on_page_idx = 0
            stamp_style: stamp.TextStampStyle | None = None
            appearance_params: dict[str, str] | None = None

            if payload.visible_signature is not None:
                vis = payload.visible_signature
                on_page_idx = vis.page_number - 1
                sig_box = self._visible_sig_pdf_box(
                    raw_bytes,
                    vis.page_number,
                    vis.x,
                    vis.y,
                    vis.width,
                    vis.height,
                )
                stamp_style = stamp.TextStampStyle(
                    stamp_text="Digitally signed by %(signer)s\n%(ts)s"
                )
                appearance_params = {"signer": subject_str}

            sig_meta = signers.PdfSignatureMetadata(
                field_name=target_field_name,
                md_algorithm=selected_digest,
                reason=payload.reason,
                location=payload.location,
                contact_info=payload.contact_info,
                subfilter=fields.SigSeedSubFilter.PADES,
                certify=False,
            )
            field_spec = fields.SigFieldSpec(
                sig_field_name=target_field_name,
                on_page=on_page_idx,
                box=sig_box,
            )
            pdf_signer = signers.PdfSigner(
                sig_meta,
                signer=signer,
                stamp_style=stamp_style,
                new_field_spec=field_spec,
            )

            out_buffer = io.BytesIO()
            incremental_writer = IncrementalPdfFileWriter(io.BytesIO(raw_bytes))
            await pdf_signer.async_sign_pdf(
                incremental_writer,
                appearance_text_params=appearance_params,
                output=out_buffer,
            )
            signed_bytes = out_buffer.getvalue()
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "Cryptographic PDF signing failed for doc=%s (%s)",
                payload.document_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to apply digital signature to the PDF document.",
            ) from exc
        finally:
            del p12_bytes
            del passphrase_bytes

        self._verify_unencrypted_output_pdf(signed_bytes, expected_pages)
        verified_items = await self._async_inspect_embedded_signatures(signed_bytes)
        created_sig = next(
            (item for item in verified_items if item.field_name == target_field_name),
            None,
        )
        if (
            created_sig is None
            or not created_sig.cryptographically_valid
            or (created_sig.digest_algorithm or "").lower() not in STRONG_DIGEST_ALGORITHMS
        ):
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Generated digital signature failed post-signing verification.",
            )

        target_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "signed"),
        )
        saved_doc = self._persist_pdf_document(
            current_user=current_user,
            target_filename=target_name,
            pdf_bytes=signed_bytes,
            page_count=expected_pages,
        )

        return SignPdfResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            signed_filename=saved_doc.original_filename,
            field_name=target_field_name,
            signature_format=SIGNATURE_FORMAT_LABEL,
            cryptographic_signature=True,
            has_visible_appearance=payload.visible_signature is not None,
            signer_subject=subject_str,
            certificate_issuer=issuer_str,
            signature=created_sig,
            page_count=saved_doc.page_count,
            file_size=len(signed_bytes),
            message=(
                f"PDF signed cryptographically using {SIGNATURE_FORMAT_LABEL} "
                f"(field '{target_field_name}')."
            ),
            document=DocumentResponse.model_validate(saved_doc),
        )

    def list_signatures(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> PdfSignaturesListResponse:
        """Inspect all digital signatures inside an owned PDF without modifying it."""
        source_doc, raw_bytes, _ = self._load_owned_unencrypted_pdf(
            document_id, current_user
        )
        signatures = self._inspect_embedded_signatures(raw_bytes)
        count = len(signatures)
        msg = (
            f"Found {count} digital signature(s)."
            if count > 0
            else "Document contains no digital signatures."
        )
        return PdfSignaturesListResponse(
            document_id=source_doc.id,
            original_filename=source_doc.original_filename,
            has_signatures=count > 0,
            signature_count=count,
            signatures=signatures,
            message=msg,
        )

    def verify_signatures(
        self,
        payload: VerifySignaturesRequest,
        current_user: User,
    ) -> VerifySignaturesResponse:
        """Verify cryptographic integrity and trust status for all PDF signatures."""
        listed = self.list_signatures(payload.document_id, current_user)
        signatures = listed.signatures
        count = len(signatures)

        if count == 0:
            return VerifySignaturesResponse(
                document_id=listed.document_id,
                original_filename=listed.original_filename,
                has_signatures=False,
                signature_count=0,
                all_cryptographically_valid=False,
                any_document_modified=False,
                all_trusted=False,
                overall_status="unsigned",
                summary="Document contains no digital signatures to verify.",
                signatures=[],
            )

        all_valid = all(s.cryptographically_valid for s in signatures)
        any_modified = any(s.document_modified for s in signatures)
        all_trusted = all(s.trust_status == "trusted" for s in signatures)

        if not all_valid:
            overall = "invalid"
            summary = "One or more digital signatures failed cryptographic integrity verification."
        elif any_modified:
            overall = "modified_after_signing"
            summary = (
                "Signature mathematics verified, but the document was modified after signing."
            )
        elif all_trusted:
            overall = "valid_and_trusted"
            summary = "All digital signatures are cryptographically valid, unmodified, and trusted."
        else:
            overall = "cryptographically_valid_untrusted"
            summary = (
                "All digital signatures are cryptographically valid and unmodified, "
                "but signer certificate trust could not be verified against a configured trust store."
            )

        return VerifySignaturesResponse(
            document_id=listed.document_id,
            original_filename=listed.original_filename,
            has_signatures=True,
            signature_count=count,
            all_cryptographically_valid=all_valid,
            any_document_modified=any_modified,
            all_trusted=all_trusted,
            overall_status=overall,
            summary=summary,
            signatures=signatures,
        )
