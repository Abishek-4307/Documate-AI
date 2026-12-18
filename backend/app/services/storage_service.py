"""Secure local filesystem storage service for uploaded PDF documents."""

import logging
from pathlib import Path, PurePosixPath
import uuid

from app.core.config import settings

logger = logging.getLogger(__name__)


class StorageSecurityError(ValueError):
    """Raised when a storage path violates directory confinement rules."""


class LocalDocumentStorage:
    """Manages UUID-named PDF storage partitioned safely by user ID."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = base_dir

    @property
    def base_dir(self) -> Path:
        root = (self._base_dir or settings.storage_root).resolve()
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _safe_resolve(self, relative_path: str) -> Path:
        """Resolve a relative storage path and verify it stays strictly within base_dir."""
        if not relative_path or ".." in PurePosixPath(relative_path).parts:
            raise StorageSecurityError("Invalid relative storage path.")

        candidate = (self.base_dir / relative_path).resolve()
        if not candidate.is_relative_to(self.base_dir):
            raise StorageSecurityError("Resolved storage path escapes storage root.")
        return candidate

    def save_bytes(
        self,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        content: bytes,
        extension: str = ".pdf",
    ) -> tuple[str, str]:
        """Persist document bytes under <storage_root>/<user_id>/<document_id><extension>.

        Returns (stored_filename, relative_storage_path).
        """
        normalized_ext = extension if extension.startswith(".") else f".{extension}"
        normalized_ext = normalized_ext.lower()
        stored_filename = f"{document_id}{normalized_ext}"
        relative_path = f"{user_id}/{stored_filename}"
        target_path = self._safe_resolve(relative_path)
        target_path.parent.mkdir(parents=True, exist_ok=True)

        temp_path = target_path.with_suffix(".tmp")
        try:
            temp_path.write_bytes(content)
            temp_path.replace(target_path)
        except Exception:
            if temp_path.exists():
                temp_path.unlink(missing_ok=True)
            raise

        return stored_filename, relative_path

    def save_pdf(
        self,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        content: bytes,
    ) -> tuple[str, str]:
        """Persist PDF bytes under <storage_root>/<user_id>/<document_id>.pdf."""
        return self.save_bytes(
            user_id=user_id,
            document_id=document_id,
            content=content,
            extension=".pdf",
        )

    def resolve_existing_file(self, relative_path: str) -> Path | None:
        """Return resolved Path if the stored PDF exists inside storage root, else None."""
        try:
            target_path = self._safe_resolve(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage path resolution attempt.")
            return None

        if not target_path.is_file():
            return None
        return target_path

    def delete_file(self, relative_path: str) -> bool:
        """Delete a stored PDF safely if present inside storage root."""
        try:
            target_path = self._safe_resolve(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage path deletion attempt.")
            return False

        if target_path.is_file():
            target_path.unlink()
            return True
        return False
