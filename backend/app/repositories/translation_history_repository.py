"""Data access repository for Phase 13 translation history records and preferences."""

import uuid

from sqlalchemy import Text, cast, delete, func, or_, select
from sqlalchemy.orm import Session

from app.models.ai_translation_history import (
    TranslationHistoryPreference,
    TranslationHistoryRecord,
)
from app.models.document import Document


class TranslationHistoryRepository:
    """Encapsulates strictly user-scoped queries for translation history & preferences."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_preference_for_user(
        self,
        user_id: uuid.UUID,
    ) -> TranslationHistoryPreference | None:
        stmt = select(TranslationHistoryPreference).where(
            TranslationHistoryPreference.user_id == user_id
        )
        return self.db.scalar(stmt)

    def upsert_preference(
        self,
        *,
        user_id: uuid.UUID,
        history_enabled: bool,
    ) -> TranslationHistoryPreference:
        pref = self.get_preference_for_user(user_id)
        if pref is None:
            pref = TranslationHistoryPreference(
                user_id=user_id,
                history_enabled=history_enabled,
            )
            self.db.add(pref)
        else:
            pref.history_enabled = history_enabled
        self.db.commit()
        self.db.refresh(pref)
        return pref

    def create_record(
        self,
        *,
        user_id: uuid.UUID,
        operation_type: str,
        status: str,
        document_id: uuid.UUID | None = None,
        translated_document_id: uuid.UUID | None = None,
        document_ids: list[str] | None = None,
        source_filename: str | None = None,
        source_language: str | None = None,
        target_language: str | None = None,
        analysis_language: str | None = None,
        model_used: str | None = None,
        settings_payload: dict | None = None,
        result_payload: dict | None = None,
        error_message: str | None = None,
    ) -> TranslationHistoryRecord:
        record = TranslationHistoryRecord(
            user_id=user_id,
            document_id=document_id,
            translated_document_id=translated_document_id,
            document_ids=document_ids,
            operation_type=operation_type,
            source_filename=source_filename,
            source_language=source_language,
            target_language=target_language,
            analysis_language=analysis_language,
            status=status,
            model_used=model_used,
            settings_payload=settings_payload or {},
            result_payload=result_payload,
            error_message=error_message,
        )
        self.db.add(record)
        self.db.commit()
        self.db.refresh(record)
        return record

    def _filtered_conditions(
        self,
        *,
        user_id: uuid.UUID,
        operation_type: str | None = None,
        document_id: uuid.UUID | None = None,
    ) -> list:
        conditions = [TranslationHistoryRecord.user_id == user_id]
        if operation_type:
            conditions.append(TranslationHistoryRecord.operation_type == operation_type)
        if document_id is not None:
            doc_str = str(document_id)
            conditions.append(
                or_(
                    TranslationHistoryRecord.document_id == document_id,
                    TranslationHistoryRecord.translated_document_id == document_id,
                    cast(TranslationHistoryRecord.document_ids, Text).contains(doc_str),
                )
            )
        return conditions

    def list_by_user(
        self,
        *,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 20,
        operation_type: str | None = None,
        document_id: uuid.UUID | None = None,
        sort_order: str = "desc",
    ) -> tuple[list[TranslationHistoryRecord], int]:
        conditions = self._filtered_conditions(
            user_id=user_id,
            operation_type=operation_type,
            document_id=document_id,
        )
        total = (
            self.db.scalar(
                select(func.count())
                .select_from(TranslationHistoryRecord)
                .where(*conditions)
            )
            or 0
        )

        order_expr = (
            TranslationHistoryRecord.created_at.asc()
            if sort_order == "asc"
            else TranslationHistoryRecord.created_at.desc()
        )
        offset = (page - 1) * page_size
        stmt = (
            select(TranslationHistoryRecord)
            .where(*conditions)
            .order_by(order_expr, TranslationHistoryRecord.id.desc())
            .offset(offset)
            .limit(page_size)
        )
        items = list(self.db.scalars(stmt).all())
        return items, total

    def get_by_id_for_user(
        self,
        history_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> TranslationHistoryRecord | None:
        stmt = select(TranslationHistoryRecord).where(
            TranslationHistoryRecord.id == history_id,
            TranslationHistoryRecord.user_id == user_id,
        )
        return self.db.scalar(stmt)

    def delete_one_for_user(
        self,
        history_id: uuid.UUID,
        user_id: uuid.UUID,
    ) -> bool:
        stmt = delete(TranslationHistoryRecord).where(
            TranslationHistoryRecord.id == history_id,
            TranslationHistoryRecord.user_id == user_id,
        )
        res = self.db.execute(stmt)
        self.db.commit()
        return (res.rowcount or 0) > 0

    def delete_all_for_user(self, user_id: uuid.UUID) -> int:
        stmt = delete(TranslationHistoryRecord).where(
            TranslationHistoryRecord.user_id == user_id
        )
        res = self.db.execute(stmt)
        self.db.commit()
        return int(res.rowcount or 0)

    def existing_owned_document_ids(
        self,
        *,
        user_id: uuid.UUID,
        candidate_ids: set[uuid.UUID],
    ) -> set[uuid.UUID]:
        """Return subset of candidate_ids currently existing and owned by user_id."""
        if not candidate_ids:
            return set()
        stmt = select(Document.id).where(
            Document.user_id == user_id,
            Document.id.in_(list(candidate_ids)),
        )
        return set(self.db.scalars(stmt).all())
