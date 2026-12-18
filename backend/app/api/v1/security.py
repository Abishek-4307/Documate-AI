"""Authenticated API endpoints for Phase 9 PDF password protection and unlocking."""

import uuid

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from fastapi.exceptions import RequestValidationError
from pydantic import SecretStr, ValidationError
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.security_tools import (
    PdfMetadataResponse,
    PdfSignaturesListResponse,
    ProtectPdfRequest,
    ProtectPdfResponse,
    RedactPdfRequest,
    RedactPdfResponse,
    SignPdfInput,
    SignPdfResponse,
    UnlockPdfInput,
    UnlockPdfResponse,
    UpdateMetadataRequest,
    UpdateMetadataResponse,
    VerifySignaturesRequest,
    VerifySignaturesResponse,
    VisibleSignatureBox,
)
from app.services.pdf_security_service import PdfSecurityService

router = APIRouter(prefix="/security", tags=["PDF Security"])


@router.post(
    "/protect",
    response_model=ProtectPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Encrypt a stored PDF with AES-256 and permission controls",
)
def protect_pdf(
    payload: ProtectPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProtectPdfResponse:
    """Protect an owned unencrypted PDF with AES-256 password encryption."""
    return PdfSecurityService(db).protect_pdf(payload, current_user)


@router.post(
    "/unlock",
    response_model=UnlockPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Unlock an encrypted PDF using an authorized user-supplied password",
)
async def unlock_pdf(
    password: str = Form(...),
    document_id: uuid.UUID | None = Form(default=None),
    output_filename: str | None = Form(default=None),
    file: UploadFile | None = File(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UnlockPdfResponse:
    """Decrypt a stored or directly uploaded PDF using the user-supplied password."""
    try:
        payload = UnlockPdfInput(
            document_id=document_id,
            password=SecretStr(password),
            output_filename=output_filename,
        )
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc

    return await PdfSecurityService(db).unlock_pdf(
        payload=payload,
        upload_file=file,
        current_user=current_user,
    )


@router.post(
    "/redact",
    response_model=RedactPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Permanently redact rectangles, matching text, and intersecting images from a PDF",
)
def redact_pdf(
    payload: RedactPdfRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RedactPdfResponse:
    """Apply permanent PyMuPDF redactions to an owned PDF and save as a new Document."""
    return PdfSecurityService(db).redact_pdf(payload, current_user)


@router.get(
    "/documents/{document_id}/metadata",
    response_model=PdfMetadataResponse,
    summary="Inspect PDF Info dictionary fields and XMP metadata status",
)
def get_pdf_metadata(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PdfMetadataResponse:
    """Return metadata fields and XMP presence for an owned unencrypted PDF."""
    return PdfSecurityService(db).get_metadata(document_id, current_user)


@router.post(
    "/documents/{document_id}/metadata",
    response_model=UpdateMetadataResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Update or strip PDF metadata and save as a new Document",
)
def update_pdf_metadata(
    document_id: uuid.UUID,
    payload: UpdateMetadataRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UpdateMetadataResponse:
    """Update specific metadata fields or strip all Info/XMP metadata non-destructively."""
    return PdfSecurityService(db).update_metadata(document_id, payload, current_user)


@router.post(
    "/sign",
    response_model=SignPdfResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Cryptographically sign an owned PDF using a PKCS#12 (.p12/.pfx) certificate",
)
async def sign_pdf(
    document_id: uuid.UUID = Form(...),
    passphrase: str = Form(...),
    certificate: UploadFile = File(...),
    field_name: str | None = Form(default=None),
    reason: str | None = Form(default=None),
    location: str | None = Form(default=None),
    contact_info: str | None = Form(default=None),
    output_filename: str | None = Form(default=None),
    visible_signature: bool = Form(default=False),
    visible_page: int | None = Form(default=None),
    visible_x: float | None = Form(default=None),
    visible_y: float | None = Form(default=None),
    visible_width: float | None = Form(default=None),
    visible_height: float | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SignPdfResponse:
    """Apply an incremental PAdES cryptographic signature to an owned PDF."""
    visible_parts = (visible_page, visible_x, visible_y, visible_width, visible_height)
    any_visible_part = any(part is not None for part in visible_parts)

    visible_box: VisibleSignatureBox | None = None
    try:
        if visible_signature or any_visible_part:
            if not all(part is not None for part in visible_parts):
                raise RequestValidationError(
                    [
                        {
                            "loc": ("body", "visible_signature"),
                            "msg": (
                                "visible_page, visible_x, visible_y, visible_width, and "
                                "visible_height are all required for a visible signature."
                            ),
                            "type": "value_error",
                        }
                    ]
                )
            visible_box = VisibleSignatureBox(
                page_number=visible_page,  # type: ignore[arg-type]
                x=visible_x,  # type: ignore[arg-type]
                y=visible_y,  # type: ignore[arg-type]
                width=visible_width,  # type: ignore[arg-type]
                height=visible_height,  # type: ignore[arg-type]
            )

        payload = SignPdfInput(
            document_id=document_id,
            passphrase=SecretStr(passphrase),
            field_name=field_name,
            reason=reason,
            location=location,
            contact_info=contact_info,
            output_filename=output_filename,
            visible_signature=visible_box,
        )
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc

    return await PdfSecurityService(db).sign_pdf(
        payload=payload,
        certificate_file=certificate,
        current_user=current_user,
    )


@router.get(
    "/documents/{document_id}/signatures",
    response_model=PdfSignaturesListResponse,
    summary="List and verify all digital signatures in an owned PDF",
)
def get_pdf_signatures(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PdfSignaturesListResponse:
    """Inspect embedded cryptographic signatures and tamper status for an owned PDF."""
    return PdfSecurityService(db).list_signatures(document_id, current_user)


@router.post(
    "/verify",
    response_model=VerifySignaturesResponse,
    summary="Verify cryptographic integrity and trust status of all signatures in an owned PDF",
)
def verify_pdf_signatures(
    payload: VerifySignaturesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VerifySignaturesResponse:
    """Verify all embedded digital signatures inside an owned PDF."""
    return PdfSecurityService(db).verify_signatures(payload, current_user)
