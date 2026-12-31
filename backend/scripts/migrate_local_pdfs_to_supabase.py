"""Safe, idempotent CLI utility to copy existing local PDFs to private Supabase Storage.

Safety guarantees:
- Reads existing Document rows from PostgreSQL without modifying/inserting/deleting DB records.
- Reads local files via LocalDocumentStorage without deleting or modifying local files.
- Skips already-uploaded objects whose remote size and SHA-256 checksum match cleanly.
- Verifies object existence, exact file size, and SHA-256 checksum after each upload.
- Supports --dry-run mode to preview planned actions safely.
- Never prints database credentials, Supabase keys, or signed URLs.

Usage (from backend directory):
  .\\.venv\\Scripts\\python.exe -m scripts.migrate_local_pdfs_to_supabase --dry-run
  .\\.venv\\Scripts\\python.exe -m scripts.migrate_local_pdfs_to_supabase
"""

import argparse
from dataclasses import dataclass, field
import hashlib
import logging
from pathlib import Path
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

# Ensure backend root is importable when run directly
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import SessionLocal  # noqa: E402
from app.models.document import Document  # noqa: E402
from app.services.storage_service import (  # noqa: E402
    LocalDocumentStorage,
    StorageBackendError,
    StorageSecurityError,
    SupabaseDocumentStorage,
    normalize_and_validate_storage_path,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DocumentMigrationOutcome:
    """Result for one document processed by the migration utility."""

    document_id: str
    storage_path: str
    status: str  # skipped_matching | uploaded | would_upload | missing_local | failed
    size_bytes: int | None = None
    sha256: str | None = None
    detail: str = ""


@dataclass
class MigrationReport:
    """Aggregated non-sensitive report across all scanned Document records."""

    dry_run: bool
    total_records: int = 0
    uploaded: int = 0
    would_upload: int = 0
    skipped_matching: int = 0
    missing_local: int = 0
    failed: int = 0
    outcomes: list[DocumentMigrationOutcome] = field(default_factory=list)

    def add(self, outcome: DocumentMigrationOutcome) -> None:
        self.outcomes.append(outcome)
        if outcome.status == "uploaded":
            self.uploaded += 1
        elif outcome.status == "would_upload":
            self.would_upload += 1
        elif outcome.status == "skipped_matching":
            self.skipped_matching += 1
        elif outcome.status == "missing_local":
            self.missing_local += 1
        else:
            self.failed += 1


def _compute_local_file_sha256(file_path: Path) -> tuple[int, str]:
    """Compute (byte_size, sha256_hex) of a local file in bounded 64 KB chunks."""
    digest = hashlib.sha256()
    total = 0
    with file_path.open("rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            digest.update(chunk)
            total += len(chunk)
    return total, digest.hexdigest()


def migrate_local_documents_to_supabase(
    db: Session,
    local_storage: LocalDocumentStorage,
    supabase_storage: SupabaseDocumentStorage,
    *,
    dry_run: bool = False,
) -> MigrationReport:
    """Copy existing local files referenced by `documents` into Supabase Storage idempotently."""
    report = MigrationReport(dry_run=dry_run)
    rows = db.execute(
        select(Document).order_by(Document.created_at.asc(), Document.id.asc())
    ).scalars().all()
    report.total_records = len(rows)

    for doc in rows:
        doc_id_str = str(doc.id)
        try:
            validated_path = normalize_and_validate_storage_path(doc.storage_path)
        except StorageSecurityError as exc:
            report.add(
                DocumentMigrationOutcome(
                    document_id=doc_id_str,
                    storage_path=str(doc.storage_path),
                    status="failed",
                    detail=f"Unsafe storage path rejected: {exc}",
                )
            )
            continue

        local_path = local_storage.resolve_existing_file(validated_path)
        if local_path is None:
            report.add(
                DocumentMigrationOutcome(
                    document_id=doc_id_str,
                    storage_path=validated_path,
                    status="missing_local",
                    detail="Local file does not exist on disk.",
                )
            )
            continue

        local_size, local_sha256 = _compute_local_file_sha256(local_path)
        try:
            remote_meta = supabase_storage.get_file_metadata(validated_path)
            if remote_meta is not None and remote_meta.size_bytes == local_size:
                remote_sha256 = supabase_storage.compute_sha256(validated_path)
                if remote_sha256 == local_sha256:
                    report.add(
                        DocumentMigrationOutcome(
                            document_id=doc_id_str,
                            storage_path=validated_path,
                            status="skipped_matching",
                            size_bytes=local_size,
                            sha256=local_sha256,
                            detail="Remote object exists with matching size and SHA-256.",
                        )
                    )
                    continue

            if dry_run:
                report.add(
                    DocumentMigrationOutcome(
                        document_id=doc_id_str,
                        storage_path=validated_path,
                        status="would_upload",
                        size_bytes=local_size,
                        sha256=local_sha256,
                        detail="Dry-run: would upload file to Supabase Storage.",
                    )
                )
                continue

            content = local_path.read_bytes()
            supabase_storage.upload_object(
                validated_path,
                content,
                content_type=doc.mime_type or "application/pdf",
                upsert=(remote_meta is not None),
            )

            verified_meta = supabase_storage.get_file_metadata(validated_path)
            if verified_meta is None:
                raise StorageBackendError("Uploaded object missing during existence check.")
            if verified_meta.size_bytes != local_size:
                raise StorageBackendError(
                    f"Size mismatch after upload (expected {local_size}, got {verified_meta.size_bytes})."
                )
            verified_sha256 = supabase_storage.compute_sha256(validated_path)
            if verified_sha256 != local_sha256:
                raise StorageBackendError("SHA-256 checksum mismatch after upload.")

            report.add(
                DocumentMigrationOutcome(
                    document_id=doc_id_str,
                    storage_path=validated_path,
                    status="uploaded",
                    size_bytes=local_size,
                    sha256=local_sha256,
                    detail="Uploaded and verified existence, size, and SHA-256.",
                )
            )
        except (StorageBackendError, OSError) as exc:
            report.add(
                DocumentMigrationOutcome(
                    document_id=doc_id_str,
                    storage_path=validated_path,
                    status="failed",
                    size_bytes=local_size,
                    sha256=local_sha256,
                    detail=str(exc),
                )
            )

    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Safely copy local DocuMate AI PDFs to private Supabase Storage."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Inspect DB records, local files, and remote checksums without uploading.",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(message)s")

    db = SessionLocal()
    try:
        local_storage = LocalDocumentStorage()
        supabase_storage = SupabaseDocumentStorage()
        report = migrate_local_documents_to_supabase(
            db,
            local_storage,
            supabase_storage,
            dry_run=args.dry_run,
        )
    finally:
        db.close()

    print(
        f"Migration summary (dry_run={report.dry_run}): "
        f"total={report.total_records}, uploaded={report.uploaded}, "
        f"would_upload={report.would_upload}, skipped_matching={report.skipped_matching}, "
        f"missing_local={report.missing_local}, failed={report.failed}"
    )
    for item in report.outcomes:
        print(
            f"- [{item.status}] doc={item.document_id} path={item.storage_path} "
            f"size={item.size_bytes} detail={item.detail}"
        )

    return 1 if report.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
