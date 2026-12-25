"""Service managing Phase 13 persistent translation/analysis history & preferences."""

from copy import deepcopy
import json
import logging
import math
import re
import uuid

from fastapi import HTTPException, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.ai_translation_history import TranslationHistoryRecord
from app.models.user import User
from app.repositories.translation_history_repository import TranslationHistoryRepository
from app.schemas.ai_translation import (
    HistoryOperationType,
    HistoryRecordStatus,
    HistorySortOrder,
    TranslationHistoryDeleteResponse,
    TranslationHistoryDetailResponse,
    TranslationHistoryListResponse,
    TranslationHistoryPreferenceResponse,
    TranslationHistoryPreferenceUpdate,
    TranslationHistorySummaryItem,
)

logger = logging.getLogger(__name__)

MAX_HISTORY_RESULT_BYTES = 1_500_000
RETENTION_NOTICE_ENABLED = (
    "Translation and analysis history recording is enabled for your account. "
    "Disabling future recording stops new entries without automatically deleting existing history."
)
RETENTION_NOTICE_DISABLED = (
    "Translation and analysis history recording is currently disabled. "
    "Existing saved records remain available until you delete them explicitly."
)

REDACT_SECRET_RE = re.compile(r"(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+)", re.IGNORECASE)


def _sanitize_error_text(raw: str | None) -> str | None:
    if not raw:
        return None
    cleaned = REDACT_SECRET_RE.sub("[REDACTED]", str(raw))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:295] or None


def _map_status(completeness_status: str | None) -> HistoryRecordStatus:
    if completeness_status in {"partial", "incomplete"}:
        return "partial"
    return "completed"


def _bound_result_payload(payload: dict | None) -> dict | None:
    """Protect storage against oversized JSON blobs while keeping restored results usable."""
    if payload is None:
        return None
    cloned = deepcopy(payload)
    try:
        serialized = json.dumps(cloned, ensure_ascii=False)
    except (TypeError, ValueError):
        return None

    if len(serialized.encode("utf-8")) <= MAX_HISTORY_RESULT_BYTES:
        return cloned

    # Trim verbose raw source page extracts first before trimming any outputs
    if isinstance(cloned.get("pages"), list):
        for page in cloned["pages"]:
            if isinstance(page, dict) and isinstance(page.get("original_text"), str):
                if len(page["original_text"]) > 800:
                    page["original_text"] = page["original_text"][:800] + " ... [trimmed for history storage]"
        cloned.setdefault("completeness_warnings", [])
        if isinstance(cloned["completeness_warnings"], list):
            cloned["completeness_warnings"].append(
                "Original source text inside saved history was trimmed to respect storage size limits."
            )
    return cloned


class AiTranslationHistoryService:
    """Coordinates opt-in/opt-out recording, listing, restoration, and deletion of history."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = TranslationHistoryRepository(db)

    def get_preferences(self, current_user: User) -> TranslationHistoryPreferenceResponse:
        try:
            pref = self.repo.get_preference_for_user(current_user.id)
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.error(
                "Failed loading history preferences user_id=%s (%s)",
                current_user.id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to retrieve translation history preferences.",
            ) from exc

        enabled = True if pref is None else bool(pref.history_enabled)
        return TranslationHistoryPreferenceResponse(
            history_enabled=enabled,
            retention_note=RETENTION_NOTICE_ENABLED if enabled else RETENTION_NOTICE_DISABLED,
            updated_at=pref.updated_at if pref is not None else None,
        )

    def update_preferences(
        self,
        payload: TranslationHistoryPreferenceUpdate,
        current_user: User,
    ) -> TranslationHistoryPreferenceResponse:
        try:
            pref = self.repo.upsert_preference(
                user_id=current_user.id,
                history_enabled=payload.history_enabled,
            )
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.error(
                "Failed updating history preferences user_id=%s (%s)",
                current_user.id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to update translation history preferences.",
            ) from exc

        return TranslationHistoryPreferenceResponse(
            history_enabled=pref.history_enabled,
            retention_note=(
                RETENTION_NOTICE_ENABLED if pref.history_enabled else RETENTION_NOTICE_DISABLED
            ),
            updated_at=pref.updated_at,
        )

    def is_history_enabled(self, user_id: uuid.UUID) -> bool:
        try:
            pref = self.repo.get_preference_for_user(user_id)
            return True if pref is None else bool(pref.history_enabled)
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.warning(
                "History preference lookup failed user_id=%s (%s)",
                user_id,
                type(exc).__name__,
            )
            return False

    def record_operation(
        self,
        *,
        user_id: uuid.UUID,
        operation_type: HistoryOperationType,
        status_value: HistoryRecordStatus,
        document_id: uuid.UUID | None = None,
        translated_document_id: uuid.UUID | None = None,
        document_ids: list[uuid.UUID] | None = None,
        source_filename: str | None = None,
        source_language: str | None = None,
        target_language: str | None = None,
        analysis_language: str | None = None,
        model_used: str | None = None,
        settings_payload: dict | None = None,
        result_payload: dict | None = None,
        error_message: str | None = None,
    ) -> TranslationHistoryRecord | None:
        """Persist a history record only when enabled for user_id; rolls back safely on DB error."""
        if not self.is_history_enabled(user_id):
            return None

        str_doc_ids = [str(did) for did in document_ids] if document_ids else None
        bounded_result = _bound_result_payload(result_payload)
        safe_error = _sanitize_error_text(error_message)
        safe_filename = (source_filename or "")[:255] or None

        try:
            return self.repo.create_record(
                user_id=user_id,
                operation_type=operation_type,
                status=status_value,
                document_id=document_id,
                translated_document_id=translated_document_id,
                document_ids=str_doc_ids,
                source_filename=safe_filename,
                source_language=(source_language or "")[:64] or None,
                target_language=(target_language or "")[:32] or None,
                analysis_language=(analysis_language or "")[:32] or None,
                model_used=(model_used or "")[:120] or None,
                settings_payload=settings_payload or {},
                result_payload=bounded_result,
                error_message=safe_error,
            )
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.warning(
                "Could not persist translation history op=%s user_id=%s (%s)",
                operation_type,
                user_id,
                type(exc).__name__,
            )
            return None

    @staticmethod
    def _parse_doc_ids(raw: list[str] | None) -> list[uuid.UUID]:
        out: list[uuid.UUID] = []
        if not raw:
            return out
        for item in raw:
            try:
                out.append(uuid.UUID(str(item)))
            except ValueError:
                continue
        return out

    def _collect_candidate_doc_ids(
        self, records: list[TranslationHistoryRecord]
    ) -> set[uuid.UUID]:
        candidates: set[uuid.UUID] = set()
        for rec in records:
            if rec.document_id is not None:
                candidates.add(rec.document_id)
            if rec.translated_document_id is not None:
                candidates.add(rec.translated_document_id)
            for did in self._parse_doc_ids(rec.document_ids):
                candidates.add(did)
        return candidates

    def _build_summary(
        self,
        rec: TranslationHistoryRecord,
        owned_docs: set[uuid.UUID],
    ) -> TranslationHistorySummaryItem:
        parsed_doc_ids = self._parse_doc_ids(rec.document_ids)
        src_avail = (
            rec.document_id in owned_docs
            if rec.document_id is not None
            else any(did in owned_docs for did in parsed_doc_ids)
        )
        trans_avail = (
            rec.translated_document_id is not None
            and rec.translated_document_id in owned_docs
        )
        live_download_url = (
            f"/api/v1/documents/{rec.translated_document_id}/download"
            if trans_avail
            else None
        )
        return TranslationHistorySummaryItem(
            id=rec.id,
            operation_type=rec.operation_type,  # type: ignore[arg-type]
            status=rec.status,  # type: ignore[arg-type]
            document_id=rec.document_id if (rec.document_id in owned_docs) else None,
            translated_document_id=(
                rec.translated_document_id if trans_avail else None
            ),
            document_ids=parsed_doc_ids,
            source_filename=rec.source_filename,
            source_language=rec.source_language,
            target_language=rec.target_language,
            analysis_language=rec.analysis_language,
            model_used=rec.model_used,
            settings=rec.settings_payload or {},
            has_result=rec.result_payload is not None,
            error_message=rec.error_message,
            source_document_available=src_avail,
            translated_document_available=trans_avail,
            download_url=live_download_url,
            created_at=rec.created_at,
            updated_at=rec.updated_at,
        )

    def list_history(
        self,
        *,
        current_user: User,
        page: int = 1,
        page_size: int = 20,
        operation_type: HistoryOperationType | None = None,
        document_id: uuid.UUID | None = None,
        sort_order: HistorySortOrder = "desc",
    ) -> TranslationHistoryListResponse:
        try:
            records, total = self.repo.list_by_user(
                user_id=current_user.id,
                page=page,
                page_size=page_size,
                operation_type=operation_type,
                document_id=document_id,
                sort_order=sort_order,
            )
            candidates = self._collect_candidate_doc_ids(records)
            owned_docs = self.repo.existing_owned_document_ids(
                user_id=current_user.id,
                candidate_ids=candidates,
            )
            pref = self.repo.get_preference_for_user(current_user.id)
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.error(
                "Failed listing translation history user_id=%s (%s)",
                current_user.id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to retrieve translation history.",
            ) from exc

        total_pages = math.ceil(total / page_size) if total > 0 else 0
        summaries = [self._build_summary(rec, owned_docs) for rec in records]
        return TranslationHistoryListResponse(
            items=summaries,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
            history_enabled=True if pref is None else bool(pref.history_enabled),
        )

    def get_history_detail(
        self,
        *,
        history_id: uuid.UUID,
        current_user: User,
    ) -> TranslationHistoryDetailResponse:
        try:
            rec = self.repo.get_by_id_for_user(history_id, current_user.id)
            if rec is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Translation history record not found.",
                )
            candidates = self._collect_candidate_doc_ids([rec])
            owned_docs = self.repo.existing_owned_document_ids(
                user_id=current_user.id,
                candidate_ids=candidates,
            )
        except HTTPException:
            raise
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.error(
                "Failed fetching translation history id=%s (%s)",
                history_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to retrieve translation history record.",
            ) from exc

        summary = self._build_summary(rec, owned_docs)
        parsed_doc_ids = summary.document_ids
        available_doc_ids: list[uuid.UUID] = []
        if rec.document_id is not None and rec.document_id in owned_docs:
            available_doc_ids.append(rec.document_id)
        for did in parsed_doc_ids:
            if did in owned_docs and did not in available_doc_ids:
                available_doc_ids.append(did)

        avail_warnings: list[str] = []
        restored = deepcopy(rec.result_payload) if rec.result_payload is not None else None

        if rec.operation_type == "cross_language_analysis":
            missing_cross = [did for did in parsed_doc_ids if did not in owned_docs]
            if missing_cross:
                avail_warnings.append(
                    f"{len(missing_cross)} source document(s) from this cross-language analysis have been deleted or are no longer accessible."
                )
        elif rec.document_id is None or rec.document_id not in owned_docs:
            avail_warnings.append(
                "Original source PDF is no longer available in your document library."
            )

        if rec.operation_type == "translated_pdf":
            if not summary.translated_document_available:
                avail_warnings.append(
                    "Generated translated PDF has been deleted and is no longer downloadable."
                )
                if isinstance(restored, dict):
                    restored["download_url"] = None
                    if isinstance(restored.get("document"), dict):
                        restored["document"] = None

        return TranslationHistoryDetailResponse(
            **summary.model_dump(),
            available_document_ids=available_doc_ids,
            availability_warnings=avail_warnings,
            result=restored,
        )

    def delete_history_item(
        self,
        *,
        history_id: uuid.UUID,
        current_user: User,
    ) -> TranslationHistoryDeleteResponse:
        try:
            deleted = self.repo.delete_one_for_user(history_id, current_user.id)
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.error(
                "Failed deleting translation history id=%s (%s)",
                history_id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to delete translation history record.",
            ) from exc

        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Translation history record not found.",
            )
        return TranslationHistoryDeleteResponse(
            deleted_count=1,
            message="Translation history record deleted.",
        )

    def clear_history(self, *, current_user: User) -> TranslationHistoryDeleteResponse:
        try:
            count = self.repo.delete_all_for_user(current_user.id)
        except SQLAlchemyError as exc:
            self.db.rollback()
            logger.error(
                "Failed clearing translation history user_id=%s (%s)",
                current_user.id,
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to clear translation history.",
            ) from exc

        return TranslationHistoryDeleteResponse(
            deleted_count=count,
            message=f"Deleted {count} translation history record(s).",
        )
