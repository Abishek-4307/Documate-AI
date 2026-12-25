"""Authenticated API endpoints for Phase 13 AI PDF Translation & Translated PDF Export."""

import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_translation import (
    ContextualAnalysisRequest,
    ContextualAnalysisResponse,
    CrossLanguageAnalysisRequest,
    CrossLanguageAnalysisResponse,
    GenerateTranslatedPdfRequest,
    GenerateTranslatedPdfResponse,
    HistoryOperationType,
    HistorySortOrder,
    SupportedLanguagesResponse,
    TranslatePdfRequest,
    TranslatePdfResponse,
    TranslationHistoryDeleteResponse,
    TranslationHistoryDetailResponse,
    TranslationHistoryListResponse,
    TranslationHistoryPreferenceResponse,
    TranslationHistoryPreferenceUpdate,
)
from app.services.ai_contextual_analysis_service import AiContextualAnalysisService
from app.services.ai_cross_language_service import AiCrossLanguageAnalysisService
from app.services.ai_translation_history_service import AiTranslationHistoryService
from app.services.ai_translation_service import AiTranslationService
from app.services.translated_pdf_service import TranslatedPdfService

router = APIRouter(prefix="/ai-translation", tags=["AI PDF Translation"])


@router.get(
    "/languages",
    response_model=SupportedLanguagesResponse,
    summary="List canonical supported translation languages, scripts, and server OCR readiness",
)
def list_supported_translation_languages(
    current_user: User = Depends(get_current_user),
) -> SupportedLanguagesResponse:
    """Return supported source/target languages and OCR capabilities (no BYOK key required)."""
    return AiTranslationService.get_supported_languages()


@router.post(
    "/translate",
    response_model=TranslatePdfResponse,
    summary="Translate selected pages of an owned PDF using BYOK AI and OCR fallback",
)
async def translate_pdf_document(
    payload: TranslatePdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslatePdfResponse:
    """Translate an owned digital, scanned, or mixed PDF with page-aligned output and QA checks."""
    return await AiTranslationService(db).translate_pdf(payload, current_user)


@router.post(
    "/generate-pdf",
    response_model=GenerateTranslatedPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Generate and save a translated or bilingual PDF from translation results",
)
def generate_translated_pdf_document(
    payload: GenerateTranslatedPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GenerateTranslatedPdfResponse:
    """Render a translated or bilingual PDF using Unicode fonts and save under user storage."""
    return TranslatedPdfService(db).generate_translated_pdf(payload, current_user)


@router.post(
    "/contextual-analysis",
    response_model=ContextualAnalysisResponse,
    summary="Perform multilingual contextual, thematic, rhetorical, and evidence-gap PDF analysis",
)
async def analyze_pdf_contextually(
    payload: ContextualAnalysisRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ContextualAnalysisResponse:
    """Analyze themes, arguments, tone, audience, assumptions, and contradictions using BYOK AI."""
    return await AiContextualAnalysisService(db).analyze_document_context(payload, current_user)


@router.post(
    "/cross-language-analysis",
    response_model=CrossLanguageAnalysisResponse,
    summary="Compare 2-5 PDFs across languages for themes, contradictions, and conclusions",
)
async def analyze_cross_language_documents(
    payload: CrossLanguageAnalysisRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CrossLanguageAnalysisResponse:
    """Compare 2-5 owned PDFs across languages with strict citation validation and BYOK AI."""
    return await AiCrossLanguageAnalysisService(db).analyze_cross_language_documents(
        payload, current_user
    )


@router.get(
    "/history/preferences",
    response_model=TranslationHistoryPreferenceResponse,
    summary="Get user translation history recording preference",
)
def get_translation_history_preferences(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslationHistoryPreferenceResponse:
    """Return whether translation/analysis history recording is enabled for the current user."""
    return AiTranslationHistoryService(db).get_preferences(current_user)


@router.put(
    "/history/preferences",
    response_model=TranslationHistoryPreferenceResponse,
    summary="Enable or disable future translation history recording",
)
def update_translation_history_preferences(
    payload: TranslationHistoryPreferenceUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslationHistoryPreferenceResponse:
    """Toggle future history recording without deleting existing saved records."""
    return AiTranslationHistoryService(db).update_preferences(payload, current_user)


@router.get(
    "/history",
    response_model=TranslationHistoryListResponse,
    summary="List paginated translation and analysis history for the current user",
)
def list_translation_history(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    operation_type: HistoryOperationType | None = Query(default=None),
    document_id: uuid.UUID | None = Query(default=None),
    sort_order: HistorySortOrder = Query(default="desc"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslationHistoryListResponse:
    """Return paginated, filtered history summaries scoped strictly to current_user."""
    return AiTranslationHistoryService(db).list_history(
        current_user=current_user,
        page=page,
        page_size=page_size,
        operation_type=operation_type,
        document_id=document_id,
        sort_order=sort_order,
    )


@router.get(
    "/history/{history_id}",
    response_model=TranslationHistoryDetailResponse,
    summary="Retrieve a saved translation or analysis result without rerunning AI",
)
def get_translation_history_detail(
    history_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslationHistoryDetailResponse:
    """Restore a saved history record validating live document ownership and availability."""
    return AiTranslationHistoryService(db).get_history_detail(
        history_id=history_id,
        current_user=current_user,
    )


@router.delete(
    "/history/{history_id}",
    response_model=TranslationHistoryDeleteResponse,
    summary="Delete a single translation history record",
)
def delete_translation_history_item(
    history_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslationHistoryDeleteResponse:
    """Delete one history record owned by the current user."""
    return AiTranslationHistoryService(db).delete_history_item(
        history_id=history_id,
        current_user=current_user,
    )


@router.delete(
    "/history",
    response_model=TranslationHistoryDeleteResponse,
    summary="Delete all translation history records for the current user",
)
def clear_translation_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TranslationHistoryDeleteResponse:
    """Clear all translation and analysis history belonging exclusively to current_user."""
    return AiTranslationHistoryService(db).clear_history(current_user=current_user)
