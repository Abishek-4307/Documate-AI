"""Unified document storage abstraction supporting local disk and private Supabase Storage."""

from abc import ABC, abstractmethod
import atexit
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
import hashlib
import logging
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
from urllib.parse import quote
import uuid

import httpx

from app.core.config import normalize_supabase_project_url, settings

logger = logging.getLogger(__name__)

_DEFAULT_CHUNK_SIZE = 65536
_SAFE_STORAGE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")

_request_temp_files: ContextVar[list[Path] | None] = ContextVar(
    "documate_request_temp_files", default=None
)
_unscoped_temp_files: set[Path] = set()


def _cleanup_unscoped_temp_files() -> None:
    for temp_path in list(_unscoped_temp_files):
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass
    _unscoped_temp_files.clear()


atexit.register(_cleanup_unscoped_temp_files)


def _register_request_temp_file(temp_path: Path) -> None:
    """Track a materialized Supabase temp file for deterministic cleanup."""
    tracked = _request_temp_files.get()
    if tracked is not None:
        tracked.append(temp_path)
    else:
        _unscoped_temp_files.add(temp_path)


def begin_request_temp_scope() -> object:
    """Start a per-request temp file tracking list and return its ContextVar token."""
    return _request_temp_files.set([])


def cleanup_request_temp_files(token: object | None = None) -> int:
    """Unlink all temporary storage files registered during the current request."""
    tracked = _request_temp_files.get()
    removed = 0
    if tracked:
        for temp_path in tracked:
            try:
                if temp_path.exists():
                    temp_path.unlink(missing_ok=True)
                    removed += 1
            except OSError:
                logger.warning("Failed removing temporary document file cleanly.")
        tracked.clear()
    if token is not None:
        try:
            _request_temp_files.reset(token)
        except ValueError:
            pass
    return removed


class StorageSecurityError(ValueError):
    """Raised when a storage path violates directory or object path confinement rules."""


class StorageBackendError(RuntimeError):
    """Raised when a storage backend operation fails unexpectedly."""


@dataclass(frozen=True)
class StoredObjectMetadata:
    """Non-sensitive metadata describing a stored document object."""

    storage_path: str
    size_bytes: int | None = None
    content_type: str | None = None
    sha256: str | None = None


def normalize_and_validate_storage_path(relative_path: str) -> str:
    """Validate and normalize a relative object path (`{user_id}/{stored_filename}`)."""
    if not isinstance(relative_path, str):
        raise StorageSecurityError("Invalid relative storage path.")

    stripped = relative_path.strip()
    if (
        not stripped
        or stripped != relative_path
        or "\\" in stripped
        or ":" in stripped
        or "\x00" in stripped
        or stripped.startswith("/")
    ):
        raise StorageSecurityError("Unsafe relative storage path rejected.")

    posix = PurePosixPath(stripped)
    parts = posix.parts
    if not parts or any(part in ("", ".", "..") for part in parts):
        raise StorageSecurityError("Path traversal segments are not allowed.")

    if not all(_SAFE_STORAGE_SEGMENT_RE.fullmatch(part) for part in parts):
        raise StorageSecurityError("Storage path contains disallowed characters.")

    return "/".join(parts)


class DocumentStorageBackend(ABC):
    """Abstract interface for private per-user PDF/document persistence."""

    @abstractmethod
    def save_bytes(
        self,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        content: bytes,
        extension: str = ".pdf",
    ) -> tuple[str, str]:
        """Persist bytes under `{user_id}/{document_id}{extension}`."""

    def save_pdf(
        self,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        content: bytes,
    ) -> tuple[str, str]:
        """Persist PDF bytes under `{user_id}/{document_id}.pdf`."""
        return self.save_bytes(
            user_id=user_id,
            document_id=document_id,
            content=content,
            extension=".pdf",
        )

    @abstractmethod
    def exists(self, relative_path: str) -> bool:
        """Return True if the validated object path exists in storage."""

    @abstractmethod
    def get_file_metadata(self, relative_path: str) -> StoredObjectMetadata | None:
        """Return metadata for an existing object or None if missing."""

    @abstractmethod
    def open_stream(
        self, relative_path: str, *, chunk_size: int = _DEFAULT_CHUNK_SIZE
    ) -> Iterator[bytes]:
        """Yield raw file bytes in bounded chunks without buffering the full object in RAM."""

    @abstractmethod
    @contextmanager
    def local_file(self, relative_path: str) -> Iterator[Path | None]:
        """Context manager yielding a local filesystem Path (temp-backed for cloud backends)."""

    @abstractmethod
    def resolve_existing_file(self, relative_path: str) -> Path | None:
        """Return a readable local Path for existing objects, or None when unavailable."""

    @abstractmethod
    def delete_file(self, relative_path: str) -> bool:
        """Delete a stored object safely if present."""

    @abstractmethod
    def is_managed_local_path(self, candidate: Path) -> bool:
        """Verify that a local filesystem Path lies within storage's managed root/temp folder."""

    def compute_sha256(self, relative_path: str) -> str | None:
        """Compute hex SHA-256 of an existing stored object in bounded memory chunks."""
        if not self.exists(relative_path):
            return None
        digest = hashlib.sha256()
        for chunk in self.open_stream(relative_path):
            digest.update(chunk)
        return digest.hexdigest()


class LocalDocumentStorage(DocumentStorageBackend):
    """Manages UUID-named PDF storage partitioned safely on the local filesystem."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = base_dir

    @property
    def base_dir(self) -> Path:
        root = (self._base_dir or settings.storage_root).resolve()
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _safe_resolve(self, relative_path: str) -> Path:
        """Resolve a validated relative storage path strictly inside base_dir."""
        normalized = normalize_and_validate_storage_path(relative_path)
        candidate = (self.base_dir / normalized).resolve()
        if not candidate.is_relative_to(self.base_dir):
            raise StorageSecurityError("Resolved storage path escapes storage root.")
        return candidate

    def is_managed_local_path(self, candidate: Path) -> bool:
        resolved = candidate.resolve()
        return resolved.is_relative_to(self.base_dir)

    def save_bytes(
        self,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        content: bytes,
        extension: str = ".pdf",
    ) -> tuple[str, str]:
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

    def exists(self, relative_path: str) -> bool:
        return self.resolve_existing_file(relative_path) is not None

    def get_file_metadata(self, relative_path: str) -> StoredObjectMetadata | None:
        target_path = self.resolve_existing_file(relative_path)
        if target_path is None:
            return None
        stat = target_path.stat()
        content_type = (
            "application/pdf"
            if target_path.suffix.lower() == ".pdf"
            else "application/octet-stream"
        )
        return StoredObjectMetadata(
            storage_path=normalize_and_validate_storage_path(relative_path),
            size_bytes=stat.st_size,
            content_type=content_type,
        )

    def open_stream(
        self, relative_path: str, *, chunk_size: int = _DEFAULT_CHUNK_SIZE
    ) -> Iterator[bytes]:
        target_path = self.resolve_existing_file(relative_path)
        if target_path is None:
            raise FileNotFoundError("Document file is unavailable on local storage.")

        def _iter() -> Iterator[bytes]:
            with target_path.open("rb") as handle:
                while True:
                    chunk = handle.read(chunk_size)
                    if not chunk:
                        break
                    yield chunk

        return _iter()

    @contextmanager
    def local_file(self, relative_path: str) -> Iterator[Path | None]:
        yield self.resolve_existing_file(relative_path)

    def resolve_existing_file(self, relative_path: str) -> Path | None:
        """Return resolved Path if the stored file exists inside storage root, else None."""
        try:
            target_path = self._safe_resolve(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage path resolution attempt.")
            return None

        if not target_path.is_file():
            return None
        return target_path

    def delete_file(self, relative_path: str) -> bool:
        """Delete a stored file safely if present inside storage root."""
        try:
            target_path = self._safe_resolve(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage path deletion attempt.")
            return False

        if target_path.is_file():
            target_path.unlink()
            return True
        return False


class SupabaseDocumentStorage(DocumentStorageBackend):
    """Manages private per-user documents inside a private Supabase Storage bucket."""

    def __init__(
        self,
        *,
        supabase_url: str | None = None,
        service_role_key: str | None = None,
        bucket: str | None = None,
        timeout_seconds: float | None = None,
        temp_dir: Path | None = None,
        http_client: httpx.Client | None = None,
    ) -> None:
        raw_url = (
            settings.normalized_supabase_url
            if supabase_url is None
            else normalize_supabase_project_url(supabase_url)
        )
        raw_key = (
            settings.SUPABASE_SERVICE_ROLE_KEY.strip()
            if service_role_key is None
            else service_role_key.strip()
        )
        raw_bucket = (
            settings.SUPABASE_STORAGE_BUCKET.strip()
            if bucket is None
            else bucket.strip()
        )
        if not raw_url or not raw_key or not raw_bucket:
            raise StorageBackendError(
                "Supabase Storage is not configured cleanly in backend settings."
            )

        self._supabase_url = raw_url
        self._service_role_key = raw_key
        self._bucket = raw_bucket
        self._timeout = httpx.Timeout(
            settings.SUPABASE_STORAGE_TIMEOUT_SECONDS
            if timeout_seconds is None
            else timeout_seconds
        )
        self._temp_dir = temp_dir
        self._injected_client = http_client

    @property
    def temp_root(self) -> Path:
        root = (
            self._temp_dir or (Path(tempfile.gettempdir()) / "documate_supabase_tmp")
        ).resolve()
        root.mkdir(parents=True, exist_ok=True)
        return root

    def is_managed_local_path(self, candidate: Path) -> bool:
        resolved = candidate.resolve()
        return resolved.is_relative_to(self.temp_root)

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self._service_role_key}",
            "apikey": self._service_role_key,
        }
        if extra:
            headers.update(extra)
        return headers

    def _object_url(self, relative_path: str) -> str:
        normalized = normalize_and_validate_storage_path(relative_path)
        encoded_bucket = quote(self._bucket, safe="")
        encoded_path = "/".join(quote(part, safe="") for part in normalized.split("/"))
        return f"{self._supabase_url}/storage/v1/object/{encoded_bucket}/{encoded_path}"

    def _delete_collection_url(self) -> str:
        encoded_bucket = quote(self._bucket, safe="")
        return f"{self._supabase_url}/storage/v1/object/{encoded_bucket}"

    def _client_cm(self):
        if self._injected_client is not None:

            @contextmanager
            def _existing():
                yield self._injected_client

            return _existing()

        return httpx.Client(timeout=self._timeout)

    def upload_object(
        self,
        relative_path: str,
        content: bytes,
        *,
        content_type: str = "application/pdf",
        upsert: bool = False,
    ) -> str:
        """Upload raw bytes to an exact validated private object path."""
        normalized = normalize_and_validate_storage_path(relative_path)
        url = self._object_url(normalized)
        headers = self._headers(
            {
                "Content-Type": content_type,
                "x-upsert": "true" if upsert else "false",
            }
        )
        try:
            with self._client_cm() as client:
                response = client.post(url, content=content, headers=headers)
        except httpx.HTTPError as exc:
            logger.error("Supabase Storage upload transport failure: %s", exc.__class__.__name__)
            raise StorageBackendError("Failed communicating with document storage.") from exc

        if response.status_code not in (200, 201):
            logger.error(
                "Supabase Storage upload rejected with status=%s", response.status_code
            )
            raise StorageBackendError(
                f"Document storage upload failed (status {response.status_code})."
            )
        return normalized

    def save_bytes(
        self,
        user_id: uuid.UUID,
        document_id: uuid.UUID,
        content: bytes,
        extension: str = ".pdf",
    ) -> tuple[str, str]:
        normalized_ext = extension if extension.startswith(".") else f".{extension}"
        normalized_ext = normalized_ext.lower()
        stored_filename = f"{document_id}{normalized_ext}"
        relative_path = f"{user_id}/{stored_filename}"
        content_type = (
            "application/pdf"
            if normalized_ext == ".pdf"
            else "application/octet-stream"
        )
        self.upload_object(
            relative_path,
            content,
            content_type=content_type,
            upsert=False,
        )
        return stored_filename, relative_path

    def get_file_metadata(self, relative_path: str) -> StoredObjectMetadata | None:
        try:
            normalized = normalize_and_validate_storage_path(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage metadata path attempt.")
            return None

        url = self._object_url(normalized)
        try:
            with self._client_cm() as client:
                response = client.head(url, headers=self._headers())
        except httpx.HTTPError as exc:
            logger.error("Supabase Storage metadata transport failure: %s", exc.__class__.__name__)
            raise StorageBackendError("Failed communicating with document storage.") from exc

        if response.status_code in (400, 404):
            return None
        if response.status_code != 200:
            raise StorageBackendError(
                f"Document storage metadata lookup failed (status {response.status_code})."
            )

        raw_len = response.headers.get("content-length")
        size_bytes = int(raw_len) if raw_len and raw_len.isdigit() else None
        content_type = response.headers.get("content-type")
        return StoredObjectMetadata(
            storage_path=normalized,
            size_bytes=size_bytes,
            content_type=content_type,
        )

    def exists(self, relative_path: str) -> bool:
        return self.get_file_metadata(relative_path) is not None

    def open_stream(
        self, relative_path: str, *, chunk_size: int = _DEFAULT_CHUNK_SIZE
    ) -> Iterator[bytes]:
        normalized = normalize_and_validate_storage_path(relative_path)
        url = self._object_url(normalized)
        headers = self._headers()

        def _iter() -> Iterator[bytes]:
            try:
                with self._client_cm() as client:
                    with client.stream("GET", url, headers=headers) as response:
                        if response.status_code in (400, 404):
                            raise FileNotFoundError(
                                "Document file is unavailable on Supabase Storage."
                            )
                        if response.status_code != 200:
                            raise StorageBackendError(
                                f"Document download failed (status {response.status_code})."
                            )
                        for chunk in response.iter_bytes(chunk_size=chunk_size):
                            if chunk:
                                yield chunk
            except httpx.HTTPError as exc:
                logger.error("Supabase Storage stream error: %s", exc.__class__.__name__)
                raise StorageBackendError("Failed downloading document from storage.") from exc

        return _iter()

    def _download_to_temp_file(self, relative_path: str) -> Path | None:
        try:
            normalized = normalize_and_validate_storage_path(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage path resolution attempt.")
            return None

        suffix = PurePosixPath(normalized).suffix or ".pdf"
        self.temp_root
        fd, raw_temp = tempfile.mkstemp(prefix="doc_", suffix=suffix, dir=str(self.temp_root))
        temp_path = Path(raw_temp)
        try:
            with os.fdopen(fd, "wb") as handle:
                for chunk in self.open_stream(normalized):
                    handle.write(chunk)
        except FileNotFoundError:
            temp_path.unlink(missing_ok=True)
            return None
        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

        return temp_path

    @contextmanager
    def local_file(self, relative_path: str) -> Iterator[Path | None]:
        temp_path = self._download_to_temp_file(relative_path)
        try:
            yield temp_path
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)

    def resolve_existing_file(self, relative_path: str) -> Path | None:
        temp_path = self._download_to_temp_file(relative_path)
        if temp_path is not None:
            _register_request_temp_file(temp_path)
        return temp_path

    def delete_file(self, relative_path: str) -> bool:
        try:
            normalized = normalize_and_validate_storage_path(relative_path)
        except StorageSecurityError:
            logger.warning("Blocked unsafe storage path deletion attempt.")
            return False

        url = self._delete_collection_url()
        try:
            with self._client_cm() as client:
                response = client.request(
                    "DELETE",
                    url,
                    json={"prefixes": [normalized]},
                    headers=self._headers({"Content-Type": "application/json"}),
                )
        except httpx.HTTPError as exc:
            logger.error("Supabase Storage delete transport failure: %s", exc.__class__.__name__)
            raise StorageBackendError("Failed deleting document from storage.") from exc

        if response.status_code in (400, 404):
            return False
        if response.status_code not in (200, 204):
            raise StorageBackendError(
                f"Document deletion failed (status {response.status_code})."
            )
        if response.content:
            try:
                payload = response.json()
                if isinstance(payload, list):
                    return len(payload) > 0
            except ValueError:
                pass
        return True

    def create_signed_url(self, relative_path: str, *, expires_in_seconds: int = 60) -> str:
        """Create a short-lived private signed URL (caller must enforce ownership first)."""
        normalized = normalize_and_validate_storage_path(relative_path)
        bounded_ttl = max(1, min(int(expires_in_seconds), 300))
        encoded_bucket = quote(self._bucket, safe="")
        encoded_path = "/".join(quote(part, safe="") for part in normalized.split("/"))
        url = f"{self._supabase_url}/storage/v1/object/sign/{encoded_bucket}/{encoded_path}"
        try:
            with self._client_cm() as client:
                response = client.post(
                    url,
                    json={"expiresIn": bounded_ttl},
                    headers=self._headers({"Content-Type": "application/json"}),
                )
        except httpx.HTTPError as exc:
            logger.error("Supabase signed URL request failed: %s", exc.__class__.__name__)
            raise StorageBackendError("Failed generating signed document URL.") from exc

        if response.status_code != 200:
            raise StorageBackendError(
                f"Signed document URL generation failed (status {response.status_code})."
            )
        data = response.json()
        signed_path = str(data.get("signedURL") or data.get("signedUrl") or "").strip()
        if not signed_path:
            raise StorageBackendError("Supabase did not return a signed URL.")
        if signed_path.startswith("http"):
            return signed_path
        if signed_path.startswith("/storage/v1"):
            return f"{self._supabase_url}{signed_path}"
        if signed_path.startswith("/"):
            return f"{self._supabase_url}/storage/v1{signed_path}"
        return f"{self._supabase_url}/storage/v1/{signed_path}"


def get_document_storage() -> DocumentStorageBackend:
    """Return the active configured storage backend (`local` or `supabase`)."""
    if settings.DOCUMENT_STORAGE_BACKEND == "supabase":
        return SupabaseDocumentStorage()
    return LocalDocumentStorage()
