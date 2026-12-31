"""PDF compression and optimization service using pypdf and Pillow."""

import io
import logging
from pathlib import Path
import uuid

from fastapi import HTTPException, status
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.errors import FileNotDecryptedError, PdfReadError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.document import Document
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.schemas.compression import (
    CompressionLevel,
    CompressPdfRequest,
    CompressPdfResponse,
)
from app.schemas.document import DocumentResponse
from app.services.pdf_organization_service import (
    derive_output_name,
    sanitize_output_filename,
)
from app.services.storage_service import DocumentStorageBackend, get_document_storage

logger = logging.getLogger(__name__)

COMPRESSION_PROFILES: dict[CompressionLevel, dict[str, int | None]] = {
    "low": {
        "stream_level": 3,
        "image_quality": 85,
        "max_dimension": None,
    },
    "recommended": {
        "stream_level": 6,
        "image_quality": 65,
        "max_dimension": 2000,
    },
    "high": {
        "stream_level": 9,
        "image_quality": 40,
        "max_dimension": 1400,
    },
}


class PdfCompressionService:
    """Compresses content streams, optimizes embedded images, and optionally strips metadata."""

    def __init__(
        self,
        db: Session,
        storage: DocumentStorageBackend | None = None,
    ) -> None:
        self.db = db
        self.repo = DocumentRepository(db)
        self.storage = storage or get_document_storage()

    def _load_owned_pdf(
        self,
        document_id: uuid.UUID,
        current_user: User,
    ) -> tuple[Document, bytes, PdfReader]:
        """Verify ownership, enforce limits, and open source PDF safely."""
        document = self.repo.get_by_id_for_user(document_id, current_user.id)
        if document is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )

        file_path: Path | None = self.storage.resolve_existing_file(
            document.storage_path
        )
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
                detail="Unable to read source PDF file.",
            ) from exc

        if not raw_bytes or len(raw_bytes) > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source PDF size is invalid or exceeds processing limits.",
            )

        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if reader.is_encrypted:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Encrypted PDFs are not supported for compression.",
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
                    detail=f"Source PDF exceeds the {settings.MAX_PDF_PAGES}-page limit.",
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

        return document, raw_bytes, reader

    def _optimize_page_images(
        self,
        page,
        *,
        image_quality: int,
        max_dimension: int | None,
    ) -> None:
        """Recompress opaque raster images only when the result is smaller."""
        try:
            page_images = list(page.images)
        except Exception:
            return

        for image_file in page_images:
            try:
                pil_img = image_file.image
                if pil_img is None:
                    continue

                # Skip images with transparency/alpha or palette masks to preserve visual fidelity
                if pil_img.mode in {"RGBA", "LA", "P"} or "transparency" in pil_img.info:
                    continue

                working_img = pil_img if pil_img.mode in {"RGB", "L"} else pil_img.convert("RGB")

                if max_dimension is not None and max(working_img.size) > max_dimension:
                    working_img = working_img.copy()
                    working_img.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)

                probe_buf = io.BytesIO()
                working_img.save(probe_buf, format="JPEG", quality=image_quality, optimize=True)
                if len(probe_buf.getvalue()) < len(image_file.data):
                    image_file.replace(working_img, quality=image_quality, optimize=True)
            except Exception:
                # Non-replaceable / inline / unsupported images are left untouched safely
                continue

    def compress_pdf(
        self,
        payload: CompressPdfRequest,
        current_user: User,
    ) -> CompressPdfResponse:
        """Compress PDF content streams, optimize images, and optionally clean metadata."""
        source_doc, original_bytes, reader = self._load_owned_pdf(
            payload.document_id, current_user
        )
        original_size = len(original_bytes)
        profile = COMPRESSION_PROFILES[payload.compression_level]

        writer = PdfWriter()
        for source_page in reader.pages:
            added_page = writer.add_page(source_page)
            self._optimize_page_images(
                added_page,
                image_quality=int(profile["image_quality"] or 65),
                max_dimension=profile["max_dimension"],
            )
            try:
                added_page.compress_content_streams(level=int(profile["stream_level"] or 6))
            except Exception:
                # Leave unreadable/complex stream untouched if stream re-encoding fails
                pass

        if payload.remove_metadata:
            writer.add_metadata({})
            if "/Metadata" in writer._root_object:
                del writer._root_object["/Metadata"]
        elif reader.metadata:
            safe_metadata = {
                str(k): str(v)
                for k, v in reader.metadata.items()
                if isinstance(k, str) and v is not None
            }
            if safe_metadata:
                writer.add_metadata(safe_metadata)

        writer.compress_identical_objects(
            remove_identicals=True,
            remove_orphans=True,
        )

        out_buf = io.BytesIO()
        writer.write(out_buf)
        candidate_bytes = out_buf.getvalue()
        page_count = len(writer.pages)

        if len(candidate_bytes) < original_size:
            final_bytes = candidate_bytes
            bytes_saved = original_size - len(final_bytes)
            percentage_reduction = round((bytes_saved / original_size) * 100, 2)
            processing_status = "compressed"
            message = "PDF compressed successfully."
        else:
            # If metadata cleanup was requested, save the cleaned PDF; otherwise keep original size
            final_bytes = candidate_bytes if payload.remove_metadata else original_bytes
            bytes_saved = 0
            percentage_reduction = 0.0
            processing_status = "already_optimized"
            message = (
                "Metadata cleaned; PDF was already well optimized with no further size reduction."
                if payload.remove_metadata
                else "PDF is already well optimized; no further size reduction was possible."
            )

        compressed_size = len(final_bytes)
        if compressed_size > settings.max_upload_size_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Compressed PDF exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
            )

        output_name = sanitize_output_filename(
            payload.output_filename,
            derive_output_name(source_doc.original_filename, "compressed"),
        )
        new_doc_id = uuid.uuid4()
        stored_filename, relative_path = self.storage.save_pdf(
            user_id=current_user.id,
            document_id=new_doc_id,
            content=final_bytes,
        )

        try:
            saved_doc = self.repo.create(
                document_id=new_doc_id,
                user_id=current_user.id,
                original_filename=output_name,
                stored_filename=stored_filename,
                storage_path=relative_path,
                file_size=compressed_size,
                mime_type="application/pdf",
                page_count=page_count,
                is_generated=True,
                source_tool="pdf_compression",
            )
            from app.services.activity_recorder import record_activity_safe

            record_activity_safe(
                self.repo.db,
                user_id=current_user.id,
                event_type="pdf_compressed",
                category="document",
                title=f"Compressed PDF: {saved_doc.original_filename}",
                description=f"Saved compressed PDF '{saved_doc.original_filename}' ({page_count} page(s)).",
                document_id=saved_doc.id,
                target_route="/documents",
            )
        except SQLAlchemyError as exc:
            self.repo.db.rollback()
            self.storage.delete_file(relative_path)
            logger.error("Failed persisting compressed PDF metadata; cleaned up stored file.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save compressed PDF document.",
            ) from exc

        logger.info(
            "Compressed document id=%s -> new_id=%s level=%s saved_bytes=%s",
            source_doc.id,
            saved_doc.id,
            payload.compression_level,
            bytes_saved,
        )

        return CompressPdfResponse(
            document_id=saved_doc.id,
            original_filename=source_doc.original_filename,
            compressed_filename=saved_doc.original_filename,
            original_file_size=original_size,
            compressed_file_size=compressed_size,
            bytes_saved=bytes_saved,
            percentage_reduction=percentage_reduction,
            compression_level=payload.compression_level,
            remove_metadata=payload.remove_metadata,
            processing_status=processing_status,
            message=message,
            document=DocumentResponse.model_validate(saved_doc),
        )
