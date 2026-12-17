"""Authenticated API endpoint for Phase 6 PDF compression and optimization."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.compression import CompressPdfRequest, CompressPdfResponse
from app.services.pdf_compression_service import PdfCompressionService

router = APIRouter(prefix="/compression", tags=["PDF Compression"])


@router.post(
    "/compress",
    response_model=CompressPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Compress and optimize an uploaded PDF document",
)
def compress_pdf(
    payload: CompressPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CompressPdfResponse:
    """Compress a user-owned PDF and save the result as a new Document."""
    return PdfCompressionService(db).compress_pdf(payload, current_user)
