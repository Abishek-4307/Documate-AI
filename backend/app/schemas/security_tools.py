"""Pydantic schemas for Phase 9 PDF password protection and unlocking endpoints."""

from datetime import datetime
import re
import secrets
from typing import Annotated, Literal
import uuid

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, SecretStr, model_validator

from app.schemas.document import DocumentResponse
from app.schemas.editing import HexColor, NonEmptyText, _BoxBoundsMixin

MIN_PDF_PASSWORD_LENGTH = 4
MAX_PDF_PASSWORD_BYTES = 127
MAX_REDACTION_BOXES = 200
MAX_SEARCH_TERMS = 50
MAX_METADATA_FIELD_LENGTH = 500
METADATA_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


def _sanitize_metadata_value(value: str | None) -> str | None:
    if value is None:
        return None
    if METADATA_CONTROL_CHARS_RE.search(value):
        raise ValueError("Metadata fields cannot contain control characters.")
    return value.strip()


CleanMetadataStr = Annotated[str | None, AfterValidator(_sanitize_metadata_value)]


def validate_pdf_password_secret(secret: SecretStr, label: str = "Password") -> str:
    """Validate PDF password constraints without returning or logging secrets in errors."""
    raw = secret.get_secret_value()
    if not raw or not raw.strip():
        raise ValueError(f"{label} cannot be empty or whitespace only.")
    if len(raw) < MIN_PDF_PASSWORD_LENGTH:
        raise ValueError(
            f"{label} must be at least {MIN_PDF_PASSWORD_LENGTH} characters long."
        )
    if len(raw.encode("utf-8")) > MAX_PDF_PASSWORD_BYTES:
        raise ValueError(
            f"{label} cannot exceed {MAX_PDF_PASSWORD_BYTES} UTF-8 bytes."
        )
    return raw


class ProtectPdfRequest(BaseModel):
    """Request payload for AES-256 PDF password encryption and permission controls."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    user_password: SecretStr
    owner_password: SecretStr | None = None
    allow_printing: bool = True
    allow_copying: bool = True
    allow_modifying: bool = False
    allow_annotations: bool = True
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_passwords(self) -> "ProtectPdfRequest":
        user_raw = validate_pdf_password_secret(self.user_password, "User password")
        if self.owner_password is not None:
            raw_owner = self.owner_password.get_secret_value()
            if raw_owner == "":
                self.owner_password = None
            else:
                owner_raw = validate_pdf_password_secret(
                    self.owner_password, "Owner password"
                )
                if secrets.compare_digest(user_raw, owner_raw):
                    raise ValueError(
                        "Owner password must be different from user password."
                    )
        return self


class ProtectPdfResponse(BaseModel):
    """Structured response returned after encrypting a PDF with AES-256."""

    document_id: uuid.UUID
    original_filename: str
    protected_filename: str
    encryption_algorithm: str = "AES-256"
    permissions: dict[str, bool]
    page_count: int
    file_size: int
    message: str
    document: DocumentResponse


class UnlockPdfInput(BaseModel):
    """Validated non-sensitive options and SecretStr password for unlocking a PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID | None = None
    password: SecretStr
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_unlock_password(self) -> "UnlockPdfInput":
        raw = self.password.get_secret_value()
        if not raw:
            raise ValueError("Password is required to unlock the PDF.")
        if len(raw.encode("utf-8")) > MAX_PDF_PASSWORD_BYTES:
            raise ValueError(
                f"Password cannot exceed {MAX_PDF_PASSWORD_BYTES} UTF-8 bytes."
            )
        return self


class UnlockPdfResponse(BaseModel):
    """Structured response returned after decrypting an authorized PDF."""

    document_id: uuid.UUID
    original_filename: str
    unlocked_filename: str
    was_encrypted: bool = True
    page_count: int
    file_size: int
    message: str
    document: DocumentResponse


class RedactionBox(_BoxBoundsMixin):
    """Normalized [0.0, 1.0] rectangle targeting a specific 1-based PDF page."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    page_number: int = Field(..., ge=1)


class RedactPdfRequest(BaseModel):
    """Request payload for permanent PDF content redaction by box and/or text search."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    document_id: uuid.UUID
    rectangles: list[RedactionBox] = Field(
        default_factory=list, max_length=MAX_REDACTION_BOXES
    )
    search_terms: list[NonEmptyText] = Field(
        default_factory=list, max_length=MAX_SEARCH_TERMS
    )
    case_sensitive: bool = False
    whole_word: bool = False
    fill_color: HexColor = "#000000"
    replacement_text: str | None = Field(default=None, max_length=64)
    image_redaction_mode: Literal["remove", "pixels", "none"] = "remove"
    clean_metadata: bool = False
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_redaction_targets(self) -> "RedactPdfRequest":
        if not self.rectangles and not self.search_terms:
            raise ValueError(
                "At least one redaction rectangle or search term must be provided."
            )
        cleaned_terms: list[str] = []
        for term in self.search_terms:
            trimmed = term.strip()
            if len(trimmed) > 200:
                raise ValueError("Each search term must be at most 200 characters.")
            cleaned_terms.append(trimmed)
        self.search_terms = cleaned_terms

        if self.replacement_text is not None:
            if METADATA_CONTROL_CHARS_RE.search(self.replacement_text):
                raise ValueError("Replacement text contains unsupported control characters.")
            self.replacement_text = self.replacement_text.strip()
        return self


class RedactPdfResponse(BaseModel):
    """Structured response returned after permanently redacting PDF content."""

    document_id: uuid.UUID
    original_filename: str
    redacted_filename: str
    rectangles_applied: int
    text_matches_found: int
    pages_modified: int
    images_removed: bool
    page_count: int
    file_size: int
    message: str
    document: DocumentResponse


class PdfMetadataResponse(BaseModel):
    """PDF document Info dictionary fields and XMP metadata presence indicator."""

    document_id: uuid.UUID
    original_filename: str
    title: str = ""
    author: str = ""
    subject: str = ""
    keywords: str = ""
    creator: str = ""
    producer: str = ""
    creation_date: str = ""
    mod_date: str = ""
    has_xmp_metadata: bool = False


class UpdateMetadataRequest(BaseModel):
    """Request payload for updating selected PDF metadata fields or stripping all metadata."""

    model_config = ConfigDict(extra="forbid")

    title: CleanMetadataStr = Field(default=None, max_length=MAX_METADATA_FIELD_LENGTH)
    author: CleanMetadataStr = Field(default=None, max_length=MAX_METADATA_FIELD_LENGTH)
    subject: CleanMetadataStr = Field(default=None, max_length=MAX_METADATA_FIELD_LENGTH)
    keywords: CleanMetadataStr = Field(default=None, max_length=MAX_METADATA_FIELD_LENGTH)
    creator: CleanMetadataStr = Field(default=None, max_length=MAX_METADATA_FIELD_LENGTH)
    producer: CleanMetadataStr = Field(default=None, max_length=MAX_METADATA_FIELD_LENGTH)
    strip_all: bool = False
    output_filename: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_action_present(self) -> "UpdateMetadataRequest":
        has_field = any(
            getattr(self, key) is not None
            for key in ("title", "author", "subject", "keywords", "creator", "producer")
        )
        if not self.strip_all and not has_field:
            raise ValueError(
                "Provide at least one metadata field to update or set strip_all=true."
            )
        return self


class UpdateMetadataResponse(BaseModel):
    """Response returned after updating or stripping PDF metadata into a new document."""

    document_id: uuid.UUID
    original_filename: str
    updated_filename: str
    stripped_all: bool
    metadata: PdfMetadataResponse
    page_count: int
    file_size: int
    message: str
    document: DocumentResponse


MAX_SIGNATURE_FIELD_NAME_LENGTH = 64
MAX_SIGNATURE_REASON_LENGTH = 500
MAX_SIGNATURE_LOCATION_LENGTH = 255
SIGNATURE_FIELD_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def _clean_optional_sig_text(value: str | None) -> str | None:
    if value is None:
        return None
    if METADATA_CONTROL_CHARS_RE.search(value):
        raise ValueError("Signature metadata fields cannot contain control characters.")
    cleaned = value.strip()
    return cleaned or None


CleanSignatureText = Annotated[str | None, AfterValidator(_clean_optional_sig_text)]


class VisibleSignatureBox(_BoxBoundsMixin):
    """Normalized [0, 1] bounding box for optional visible signature appearance."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    page_number: int = Field(ge=1)
    x: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    y: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    width: float = Field(gt=0.0, le=1.0, allow_inf_nan=False)
    height: float = Field(gt=0.0, le=1.0, allow_inf_nan=False)


class SignPdfInput(BaseModel):
    """Validated metadata and passphrase inputs for cryptographic PDF signing."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    passphrase: SecretStr
    field_name: str | None = Field(default=None, max_length=MAX_SIGNATURE_FIELD_NAME_LENGTH)
    reason: CleanSignatureText = Field(default=None, max_length=MAX_SIGNATURE_REASON_LENGTH)
    location: CleanSignatureText = Field(default=None, max_length=MAX_SIGNATURE_LOCATION_LENGTH)
    contact_info: CleanSignatureText = Field(default=None, max_length=MAX_SIGNATURE_LOCATION_LENGTH)
    output_filename: str | None = Field(default=None, max_length=255)
    visible_signature: VisibleSignatureBox | None = None

    @model_validator(mode="after")
    def validate_signing_inputs(self) -> "SignPdfInput":
        raw_pw = self.passphrase.get_secret_value()
        if not raw_pw or not raw_pw.strip():
            raise ValueError("Certificate passphrase cannot be empty or whitespace only.")
        if len(raw_pw.encode("utf-8")) > 512:
            raise ValueError("Certificate passphrase exceeds maximum allowed length.")
        if self.field_name is not None:
            cleaned_field = self.field_name.strip()
            if not SIGNATURE_FIELD_NAME_RE.fullmatch(cleaned_field):
                raise ValueError(
                    "Signature field_name may only contain letters, digits, '.', '_', or '-'."
                )
            self.field_name = cleaned_field
        return self


class SignatureInfoItem(BaseModel):
    """Inspection and cryptographic verification summary for one PDF signature field."""

    field_name: str
    signer_subject: str
    certificate_issuer: str
    is_self_signed: bool
    signing_time: datetime | None = None
    signature_algorithm: str | None = None
    digest_algorithm: str | None = None
    subfilter: str | None = None
    reason: str | None = None
    location: str | None = None
    has_visible_appearance: bool
    cryptographically_valid: bool
    document_modified: bool
    modification_level: str
    coverage_level: str
    trust_status: Literal["trusted", "untrusted"]
    trust_details: str


class SignPdfResponse(BaseModel):
    """Response returned after creating a cryptographically signed PDF document."""

    document_id: uuid.UUID
    original_filename: str
    signed_filename: str
    field_name: str
    signature_format: str
    cryptographic_signature: bool = True
    has_visible_appearance: bool
    signer_subject: str
    certificate_issuer: str
    signature: SignatureInfoItem
    page_count: int
    file_size: int
    message: str
    document: DocumentResponse


class PdfSignaturesListResponse(BaseModel):
    """List of digital signatures and verification metadata found inside a PDF."""

    document_id: uuid.UUID
    original_filename: str
    has_signatures: bool
    signature_count: int
    signatures: list[SignatureInfoItem]
    message: str


class VerifySignaturesRequest(BaseModel):
    """Request body for verifying all digital signatures in an owned PDF."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID


class VerifySignaturesResponse(BaseModel):
    """Aggregated cryptographic verification report across all PDF signatures."""

    document_id: uuid.UUID
    original_filename: str
    has_signatures: bool
    signature_count: int
    all_cryptographically_valid: bool
    any_document_modified: bool
    all_trusted: bool
    overall_status: Literal[
        "unsigned",
        "valid_and_trusted",
        "cryptographically_valid_untrusted",
        "modified_after_signing",
        "invalid",
    ]
    summary: str
    signatures: list[SignatureInfoItem]
