"""Authenticated API endpoints for Phase 13 AI PDF Translation & Translated PDF Export."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_translation import (
    GenerateTranslatedPdfRequest,
    GenerateTranslatedPdfResponse,
    SupportedLanguagesResponse,
    TranslatePdfRequest,
    TranslatePdfResponse,
)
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
