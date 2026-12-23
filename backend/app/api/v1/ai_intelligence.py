"""Authenticated API endpoints for Phase 12 AI Document Intelligence."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ai_intelligence import (
    ClassifyDocumentRequest,
    ClassifyDocumentResponse,
    CompareDocumentsRequest,
    CompareDocumentsResponse,
    ExportReportRequest,
    ExtractActionItemsRequest,
    ExtractActionItemsResponse,
    ExtractInformationRequest,
    ExtractInformationResponse,
    ExtractInsightsRequest,
    ExtractInsightsResponse,
    ExtractTablesRequest,
    ExtractTablesResponse,
    GenerateReportRequest,
    GenerateReportResponse,
    RecognizeEntitiesRequest,
    RecognizeEntitiesResponse,
    SummarizePdfRequest,
    SummarizePdfResponse,
)
from app.services.ai_intelligence_service import AiIntelligenceService
from app.services.report_export_service import ReportExportService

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


@router.post(
    "/extract-insights",
    response_model=ExtractInsightsResponse,
    summary="Extract important points, observations, risks, SWOT, and key figures using BYOK AI",
)
async def extract_pdf_insights(
    payload: ExtractInsightsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExtractInsightsResponse:
    """Analyze an owned digital or OCR PDF to surface prioritized insights and key figures."""
    return await AiIntelligenceService(db).extract_insights(payload, current_user)


@router.post(
    "/extract-action-items",
    response_model=ExtractActionItemsResponse,
    summary="Extract action items, deadlines, responsibilities, and recurring tasks using BYOK AI",
)
async def extract_pdf_action_items(
    payload: ExtractActionItemsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExtractActionItemsResponse:
    """Identify tasks, dates, owners, follow-ups, and recurring actions in an owned PDF."""
    return await AiIntelligenceService(db).extract_action_items(payload, current_user)


@router.post(
    "/compare-documents",
    response_model=CompareDocumentsResponse,
    summary="Compare two owned PDFs semantically and deterministically using BYOK OpenAI credentials",
)
async def compare_pdf_documents(
    payload: CompareDocumentsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CompareDocumentsResponse:
    """Compare content, financials, dates, entities, and sections between Document A and Document B."""
    return await AiIntelligenceService(db).compare_documents(payload, current_user)


@router.post(
    "/generate-report",
    response_model=GenerateReportResponse,
    summary="Generate a structured, customizable AI report for an owned PDF using BYOK credentials",
)
async def generate_pdf_report(
    payload: GenerateReportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GenerateReportResponse:
    """Analyze an owned digital or OCR PDF and return a customizable structured report."""
    return await AiIntelligenceService(db).generate_report(payload, current_user)


@router.post(
    "/export-report",
    summary="Export a generated AI report as sanitized JSON, TXT, CSV, or PDF",
)
async def export_pdf_report(
    payload: ExportReportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Validate document ownership and stream a sanitized JSON, TXT, CSV, or PDF download."""
    AiIntelligenceService(db)._get_owned_pdf_or_404(payload.report.document.document_id, current_user)
    content, media_type, safe_filename = ReportExportService.export_report(
        payload.report, payload.export_format
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{safe_filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
