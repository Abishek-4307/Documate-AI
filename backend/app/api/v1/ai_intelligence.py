"""Authenticated API endpoints for Phase 12 AI Document Intelligence."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_intelligence import (
    ClassifyDocumentRequest,
    ClassifyDocumentResponse,
    ExtractInformationRequest,
    ExtractInformationResponse,
    ExtractTablesRequest,
    ExtractTablesResponse,
    RecognizeEntitiesRequest,
    RecognizeEntitiesResponse,
    SummarizePdfRequest,
    SummarizePdfResponse,
)
from app.services.ai_intelligence_service import AiIntelligenceService

router = APIRouter(prefix="/ai-intelligence", tags=["AI Document Intelligence"])


@router.post(
    "/summarize",
    response_model=SummarizePdfResponse,
    summary="Generate a grounded structured summary of an owned PDF using BYOK OpenAI credentials",
)
async def summarize_pdf(
    payload: SummarizePdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SummarizePdfResponse:
    """Summarize an owned PDF (with OCR fallback when needed) in short, medium, or detailed depth."""
    return await AiIntelligenceService(db).summarize_pdf(payload, current_user)


@router.post(
    "/extract-information",
    response_model=ExtractInformationResponse,
    summary="Extract structured key information from an owned PDF using BYOK OpenAI credentials",
)
async def extract_pdf_information(
    payload: ExtractInformationRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExtractInformationResponse:
    """Extract entities, dates, financials, contacts, and identifiers grounded in PDF pages."""
    return await AiIntelligenceService(db).extract_information(payload, current_user)


@router.post(
    "/recognize-entities",
    response_model=RecognizeEntitiesResponse,
    summary="Recognize and categorize named entities in an owned PDF using BYOK OpenAI credentials",
)
async def recognize_pdf_entities(
    payload: RecognizeEntitiesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecognizeEntitiesResponse:
    """Run Named Entity Recognition (NER) across all 8 categories with page references."""
    return await AiIntelligenceService(db).recognize_entities(payload, current_user)


@router.post(
    "/extract-tables",
    response_model=ExtractTablesResponse,
    summary="Extract structured tables using PyMuPDF first, with OCR and BYOK AI fallback",
)
async def extract_pdf_tables(
    payload: ExtractTablesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExtractTablesResponse:
    """Extract digital, borderless, multi-page, and OCR-derived tables cleanly."""
    return await AiIntelligenceService(db).extract_tables(payload, current_user)


@router.post(
    "/classify-document",
    response_model=ClassifyDocumentResponse,
    summary="Classify an owned PDF document using content analysis and BYOK OpenAI credentials",
)
async def classify_pdf_document(
    payload: ClassifyDocumentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ClassifyDocumentResponse:
    """Classify a digital or scanned PDF into structured categories with confidence and page refs."""
    return await AiIntelligenceService(db).classify_document(payload, current_user)
