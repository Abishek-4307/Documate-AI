"""Pydantic schemas and canonical language registry for Phase 13 Task 1 AI PDF Translation."""

from datetime import datetime
from dataclasses import dataclass
import re
from typing import Any, Literal
import unicodedata
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.document import DocumentResponse

TranslationTone = Literal["formal", "neutral", "technical", "legal", "simplified"]
TranslationPdfLayout = Literal["translated_only", "bilingual"]
TranslationPdfPageSize = Literal["a4", "letter"]
TranslationPdfFontSize = Literal["compact", "standard", "large"]
ExtractionSourceType = Literal["digital_text", "ocr", "empty"]
TextDirection = Literal["ltr", "rtl", "mixed"]
ConfidenceBand = Literal["high", "medium", "low"]
DetectionMethod = Literal[
    "user_specified",
    "script_heuristic",
    "ai_confirmed",
    "heuristic_and_ai",
]
CompletenessStatus = Literal["complete", "partial", "incomplete"]

CONTROL_CHAR_STRIP_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
OCR_LANGUAGE_RE = re.compile(r"^[a-zA-Z]{2,3}(?:\+[a-zA-Z]{2,3})*$")
FORBIDDEN_PROMPT_BOUNDARY_RE = re.compile(
    r"</?(?:document_page|user_glossary|custom_instructions|previous_context_readonly|document_source|map_digest|previous_segment_context|cross_document_digest)\b",
    re.IGNORECASE,
)

MAX_TRANSLATION_PAGES = 20
MAX_BATCH_INPUT_CHARS = 7500
MAX_TRANSLATION_BATCHES = 20
MAX_GLOSSARY_TERMS = 50
MAX_CUSTOM_INSTRUCTIONS_CHARS = 500


@dataclass(frozen=True)
class CanonicalLanguageSpec:
    """Immutable metadata entry describing a supported translation language."""

    code: str
    english_name: str
    native_name: str
    script: str
    script_family: str
    bcp47_tag: str
    rtl: bool
    compact_script: bool
    ocr_code: str
    aliases: tuple[str, ...] = ()

    @property
    def direction(self) -> Literal["ltr", "rtl"]:
        return "rtl" if self.rtl else "ltr"


CANONICAL_LANGUAGES: tuple[CanonicalLanguageSpec, ...] = (
    CanonicalLanguageSpec(
        code="en",
        english_name="English",
        native_name="English",
        script="Latin",
        script_family="latin",
        bcp47_tag="en",
        rtl=False,
        compact_script=False,
        ocr_code="eng",
        aliases=("eng", "english", "en-us", "en-gb"),
    ),
    CanonicalLanguageSpec(
        code="es",
        english_name="Spanish",
        native_name="Español",
        script="Latin",
        script_family="latin",
        bcp47_tag="es",
        rtl=False,
        compact_script=False,
        ocr_code="spa",
        aliases=("spa", "spanish", "espanol", "español"),
    ),
    CanonicalLanguageSpec(
        code="fr",
        english_name="French",
        native_name="Français",
        script="Latin",
        script_family="latin",
        bcp47_tag="fr",
        rtl=False,
        compact_script=False,
        ocr_code="fra",
        aliases=("fra", "fre", "french", "francais", "français"),
    ),
    CanonicalLanguageSpec(
        code="de",
        english_name="German",
        native_name="Deutsch",
        script="Latin",
        script_family="latin",
        bcp47_tag="de",
        rtl=False,
        compact_script=False,
        ocr_code="deu",
        aliases=("deu", "ger", "german", "deutsch"),
    ),
    CanonicalLanguageSpec(
        code="pt",
        english_name="Portuguese",
        native_name="Português",
        script="Latin",
        script_family="latin",
        bcp47_tag="pt",
        rtl=False,
        compact_script=False,
        ocr_code="por",
        aliases=("por", "portuguese", "portugues", "português", "pt-br", "pt-pt"),
    ),
    CanonicalLanguageSpec(
        code="it",
        english_name="Italian",
        native_name="Italiano",
        script="Latin",
        script_family="latin",
        bcp47_tag="it",
        rtl=False,
        compact_script=False,
        ocr_code="ita",
        aliases=("ita", "italian", "italiano"),
    ),
    CanonicalLanguageSpec(
        code="nl",
        english_name="Dutch",
        native_name="Nederlands",
        script="Latin",
        script_family="latin",
        bcp47_tag="nl",
        rtl=False,
        compact_script=False,
        ocr_code="nld",
        aliases=("nld", "dut", "dutch", "nederlands"),
    ),
    CanonicalLanguageSpec(
        code="ru",
        english_name="Russian",
        native_name="Русский",
        script="Cyrillic",
        script_family="cyrillic",
        bcp47_tag="ru",
        rtl=False,
        compact_script=False,
        ocr_code="rus",
        aliases=("rus", "russian", "русский"),
    ),
    CanonicalLanguageSpec(
        code="ar",
        english_name="Arabic",
        native_name="العربية",
        script="Arabic",
        script_family="arabic",
        bcp47_tag="ar",
        rtl=True,
        compact_script=True,
        ocr_code="ara",
        aliases=("ara", "arabic", "العربية"),
    ),
    CanonicalLanguageSpec(
        code="hi",
        english_name="Hindi",
        native_name="हिन्दी",
        script="Devanagari",
        script_family="devanagari",
        bcp47_tag="hi",
        rtl=False,
        compact_script=True,
        ocr_code="hin",
        aliases=("hin", "hindi", "हिन्दी", "हिंदी"),
    ),
    CanonicalLanguageSpec(
        code="ta",
        english_name="Tamil",
        native_name="தமிழ்",
        script="Tamil",
        script_family="tamil",
        bcp47_tag="ta",
        rtl=False,
        compact_script=True,
        ocr_code="tam",
        aliases=("tam", "tamil", "தமிழ்"),
    ),
    CanonicalLanguageSpec(
        code="zh-CN",
        english_name="Simplified Chinese",
        native_name="简体中文",
        script="Han (Simplified)",
        script_family="han",
        bcp47_tag="zh-Hans",
        rtl=False,
        compact_script=True,
        ocr_code="chi_sim",
        aliases=(
            "zh",
            "zh-cn",
            "zh_cn",
            "zh-hans",
            "chi_sim",
            "simplified chinese",
            "chinese simplified",
            "chinese (simplified)",
        ),
    ),
    CanonicalLanguageSpec(
        code="zh-TW",
        english_name="Traditional Chinese",
        native_name="繁體中文",
        script="Han (Traditional)",
        script_family="han",
        bcp47_tag="zh-Hant",
        rtl=False,
        compact_script=True,
        ocr_code="chi_tra",
        aliases=(
            "zh-tw",
            "zh_tw",
            "zh-hant",
            "zh-hk",
            "chi_tra",
            "traditional chinese",
            "chinese traditional",
            "chinese (traditional)",
        ),
    ),
    CanonicalLanguageSpec(
        code="ja",
        english_name="Japanese",
        native_name="日本語",
        script="Japanese (Kanji, Hiragana, Katakana)",
        script_family="japanese",
        bcp47_tag="ja",
        rtl=False,
        compact_script=True,
        ocr_code="jpn",
        aliases=("jpn", "japanese", "日本語"),
    ),
    CanonicalLanguageSpec(
        code="ko",
        english_name="Korean",
        native_name="한국어",
        script="Hangul",
        script_family="korean",
        bcp47_tag="ko",
        rtl=False,
        compact_script=True,
        ocr_code="kor",
        aliases=("kor", "korean", "한국어"),
    ),
)

LANGUAGE_BY_CODE: dict[str, CanonicalLanguageSpec] = {
    lang.code: lang for lang in CANONICAL_LANGUAGES
}

LANGUAGE_ALIAS_MAP: dict[str, str] = {}
for _spec in CANONICAL_LANGUAGES:
    LANGUAGE_ALIAS_MAP[_spec.code.lower()] = _spec.code
    LANGUAGE_ALIAS_MAP[_spec.english_name.lower()] = _spec.code
    LANGUAGE_ALIAS_MAP[_spec.native_name.lower()] = _spec.code
    for _alias in _spec.aliases:
        LANGUAGE_ALIAS_MAP[_alias.lower()] = _spec.code


def resolve_canonical_language_code(raw_value: str) -> str:
    """Resolve supported language ISO code or name to canonical code, else raise ValueError."""
    normalized = unicodedata.normalize("NFC", str(raw_value or ""))
    cleaned = CONTROL_CHAR_STRIP_RE.sub("", normalized).strip()
    if not cleaned:
        raise ValueError("Language code cannot be empty.")
    canonical = LANGUAGE_ALIAS_MAP.get(cleaned.lower())
    if canonical is None:
        supported = ", ".join(lang.code for lang in CANONICAL_LANGUAGES)
        raise ValueError(
            f"Unsupported language '{cleaned}'. Supported language codes: {supported}."
        )
    return canonical


class LanguageSummary(BaseModel):
    """Canonical language metadata included in translation responses."""

    code: str
    english_name: str
    native_name: str
    script: str
    script_family: str = "latin"
    bcp47_tag: str = "en"
    direction: Literal["ltr", "rtl"] = "ltr"
    rtl: bool
    compact_script: bool = False


class TranslationLanguageInfo(LanguageSummary):
    """Canonical language metadata paired with live server OCR capability details."""

    ocr_code: str
    ocr_installed: bool
    ocr_engines: list[str]
    ocr_note: str | None = None


class TranslationOcrCapabilitiesSummary(BaseModel):
    """Concise live OCR engine readiness summary surfaced with supported languages."""

    ocr_available: bool
    primary_engine: str | None = None
    rapidocr_available: bool
    tesseract_available: bool
    installed_ocr_languages: list[str]
    notes: list[str]


class SupportedLanguagesResponse(BaseModel):
    """Response for GET /api/v1/ai-translation/languages."""

    supported_languages: list[TranslationLanguageInfo]
    supported_tones: list[TranslationTone]
    max_pages_per_request: int
    max_batch_input_chars: int
    ocr_capabilities: TranslationOcrCapabilitiesSummary


class GlossaryTermInput(BaseModel):
    """User-supplied terminology constraint binding source phrase to target translation."""

    model_config = ConfigDict(extra="forbid")

    source_term: str = Field(..., min_length=1, max_length=120)
    target_term: str = Field(..., min_length=1, max_length=120)

    @field_validator("source_term", "target_term")
    @classmethod
    def validate_term(cls, value: str) -> str:
        normalized = unicodedata.normalize("NFC", value)
        cleaned = CONTROL_CHAR_STRIP_RE.sub("", normalized).strip()
        if not cleaned:
            raise ValueError("Glossary terms cannot be empty or whitespace.")
        if FORBIDDEN_PROMPT_BOUNDARY_RE.search(cleaned):
            raise ValueError("Glossary term contains disallowed prompt delimiter markup.")
        return cleaned


class TranslatePdfRequest(BaseModel):
    """Request contract for POST /api/v1/ai-translation/translate."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    source_language: str | None = Field(default=None, max_length=64)
    target_language: str = Field(..., min_length=2, max_length=64)
    page_range: str | None = Field(default=None, max_length=200)
    ocr_language: str | None = Field(default=None, min_length=2, max_length=64)
    tone: TranslationTone = "neutral"
    glossary: list[GlossaryTermInput] = Field(default_factory=list, max_length=MAX_GLOSSARY_TERMS)
    custom_instructions: str | None = Field(default=None, max_length=MAX_CUSTOM_INSTRUCTIONS_CHARS)

    @field_validator("source_language")
    @classmethod
    def validate_source_language(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = CONTROL_CHAR_STRIP_RE.sub("", value).strip()
        if not cleaned or cleaned.lower() == "auto":
            return None
        return resolve_canonical_language_code(cleaned)

    @field_validator("target_language")
    @classmethod
    def validate_target_language(cls, value: str) -> str:
        return resolve_canonical_language_code(value)

    @field_validator("page_range")
    @classmethod
    def validate_page_range(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = CONTROL_CHAR_STRIP_RE.sub("", value).strip()
        return cleaned or None

    @field_validator("ocr_language")
    @classmethod
    def validate_ocr_language(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = CONTROL_CHAR_STRIP_RE.sub("", value).strip().lower()
        if not cleaned:
            return None
        if not OCR_LANGUAGE_RE.fullmatch(cleaned):
            raise ValueError(
                "Invalid OCR language code. Use codes like 'eng', 'hin', 'tam', or combined 'eng+hin'."
            )
        return cleaned

    @field_validator("custom_instructions")
    @classmethod
    def validate_custom_instructions(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = unicodedata.normalize("NFC", value)
        cleaned = CONTROL_CHAR_STRIP_RE.sub(" ", normalized).strip()
        if not cleaned:
            return None
        if FORBIDDEN_PROMPT_BOUNDARY_RE.search(cleaned):
            raise ValueError("Custom instructions contain disallowed boundary markup.")
        return cleaned

    @model_validator(mode="after")
    def validate_distinct_languages_and_glossary(self) -> "TranslatePdfRequest":
        if self.source_language is not None and self.source_language == self.target_language:
            raise ValueError(
                "Explicit source_language and target_language must differ. Use source_language='auto' for mixed documents."
            )

        seen_terms: set[str] = set()
        deduped: list[GlossaryTermInput] = []
        for entry in self.glossary:
            key = entry.source_term.casefold()
            if key in seen_terms:
                raise ValueError(f"Duplicate glossary source term '{entry.source_term}'.")
            seen_terms.add(key)
            deduped.append(entry)
        self.glossary = deduped
        return self


class DetectedLanguageDetail(BaseModel):
    """Confidence-scored language detection observation for a document or segment."""

    language: LanguageSummary | None = None
    raw_code: str
    confidence: float = Field(..., ge=0.0, le=1.0)
    confidence_band: ConfidenceBand
    script_detected: str | None = None


class SourceLanguageInfo(BaseModel):
    """Complete source language detection summary for the translated document."""

    detected_primary_language: LanguageSummary | None = None
    detected_languages: list[DetectedLanguageDetail]
    is_mixed_language: bool
    ambiguous: bool
    detection_method: DetectionMethod
    confidence: float = Field(..., ge=0.0, le=1.0)
    confidence_band: ConfidenceBand
    notes: list[str]


class UncertainPhraseItem(BaseModel):
    """Ambiguous or context-sensitive phrase flagged during translation."""

    page_number: int = Field(..., ge=1)
    source_phrase: str
    rendered_translation: str
    reason: str


class UntranslatedSegmentItem(BaseModel):
    """Source segment left untranslated (e.g. code, identifier, or uncertain text)."""

    page_number: int = Field(..., ge=1)
    text: str
    reason: str


class TranslatedPageItem(BaseModel):
    """Single page-aligned record pairing original and translated text."""

    page_number: int = Field(..., ge=1)
    extraction_source: ExtractionSourceType
    original_text: str
    translated_text: str
    source_direction: TextDirection = "ltr"
    target_direction: TextDirection = "ltr"
    contains_rtl: bool = False
    mixed_direction: bool = False
    detected_scripts: list[str] = Field(default_factory=list)
    is_complete: bool
    potentially_incomplete: bool = False
    uncertain_phrases: list[UncertainPhraseItem] = Field(default_factory=list)
    untranslated_segments: list[UntranslatedSegmentItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class TranslationProcessingMetadata(BaseModel):
    """Execution bounds, extraction counts, and batching telemetry."""

    digital_pages_count: int = Field(..., ge=0)
    ocr_pages_count: int = Field(..., ge=0)
    empty_pages_count: int = Field(..., ge=0)
    batches_processed: int = Field(..., ge=0)
    total_batches: int = Field(..., ge=0)
    max_pages_limit: int
    max_batch_input_chars: int
    partial_due_to_budget: bool
    ocr_language_used: str
    glossary_terms_applied: int = Field(..., ge=0)
    prompt_injection_guards_applied: bool = True


class TranslatePdfResponse(BaseModel):
    """Structured response for POST /api/v1/ai-translation/translate."""

    document_id: uuid.UUID
    document_filename: str
    source_language: SourceLanguageInfo
    target_language: LanguageSummary
    tone: TranslationTone
    model_used: str
    total_document_pages: int = Field(..., ge=1)
    requested_page_numbers: list[int]
    translated_page_count: int = Field(..., ge=0)
    pages: list[TranslatedPageItem]
    uncertain_phrases: list[UncertainPhraseItem]
    untranslated_segments: list[UntranslatedSegmentItem]
    completeness_warnings: list[str]
    completeness_status: CompletenessStatus
    metadata: TranslationProcessingMetadata


class GenerateTranslatedPdfRequest(BaseModel):
    """Request contract for POST /api/v1/ai-translation/generate-pdf."""

    model_config = ConfigDict(extra="forbid")

    translation: TranslatePdfResponse
    output_format: TranslationPdfLayout = "translated_only"
    page_size: TranslationPdfPageSize = "a4"
    font_size: TranslationPdfFontSize = "standard"
    include_page_references: bool = True
    include_warnings_summary: bool = True
    output_filename: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def validate_translation_payload(self) -> "GenerateTranslatedPdfRequest":
        pages = self.translation.pages
        if not pages:
            raise ValueError("Translation payload must include at least one page.")
        if len(pages) > MAX_TRANSLATION_PAGES:
            raise ValueError(
                f"PDF generation supports at most {MAX_TRANSLATION_PAGES} translated pages per output."
            )

        seen_pages: set[int] = set()
        non_empty_translated = 0
        total_chars = 0
        for item in pages:
            if item.page_number in seen_pages:
                raise ValueError(f"Duplicate page_number {item.page_number} in translation payload.")
            if item.page_number > self.translation.total_document_pages:
                raise ValueError(
                    f"Page number {item.page_number} exceeds total_document_pages ({self.translation.total_document_pages})."
                )
            seen_pages.add(item.page_number)
            if item.translated_text.strip():
                non_empty_translated += 1
            total_chars += len(item.original_text) + len(item.translated_text)

        if non_empty_translated == 0:
            raise ValueError(
                "Cannot generate a translated PDF because all pages have empty translated text."
            )
        if total_chars > 400_000:
            raise ValueError(
                "Translation payload exceeds the maximum text volume allowed for single PDF export."
            )
        return self


class GenerateTranslatedPdfResponse(BaseModel):
    """Structured metadata returned after storing a generated translated PDF document."""

    document: DocumentResponse
    source_document_id: uuid.UUID
    source_filename: str
    output_format: TranslationPdfLayout
    page_size: TranslationPdfPageSize
    source_language_label: str
    target_language: LanguageSummary
    generated_pages_count: int = Field(..., ge=1)
    source_pages_included: list[int]
    download_url: str
    fonts_used: list[str]
    layout_notes: list[str]


AnalysisDepth = Literal["standard", "detailed"]
EvidenceBasis = Literal["explicit", "inferred"]
FormalityLevel = Literal["very_formal", "formal", "neutral", "informal", "mixed"]
ComplexityLevel = Literal["low", "moderate", "high", "specialized"]
CommunicationPurpose = Literal[
    "informative",
    "persuasive",
    "instructional",
    "descriptive",
    "analytical",
]
AssumptionType = Literal["explicit", "implicit"]

MAX_CONTEXTUAL_ANALYSIS_PAGES = 40
MAX_CONTEXTUAL_BATCH_CHARS = 9000
MAX_CONTEXTUAL_BATCHES = 10


class ContextualAnalysisRequest(BaseModel):
    """Request contract for POST /api/v1/ai-translation/contextual-analysis."""

    model_config = ConfigDict(extra="forbid")

    document_id: uuid.UUID
    analysis_language: str = Field(default="en", min_length=2, max_length=64)
    analysis_depth: AnalysisDepth = "standard"
    page_start: int | None = Field(default=None, ge=1, le=10000)
    page_end: int | None = Field(default=None, ge=1, le=10000)
    ocr_language: str | None = Field(default=None, min_length=2, max_length=64)

    @field_validator("analysis_language")
    @classmethod
    def validate_analysis_language(cls, value: str) -> str:
        return resolve_canonical_language_code(value)

    @field_validator("ocr_language")
    @classmethod
    def validate_ocr_lang(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = CONTROL_CHAR_STRIP_RE.sub("", value).strip().lower()
        if not cleaned:
            return None
        if not OCR_LANGUAGE_RE.fullmatch(cleaned):
            raise ValueError(
                "Invalid OCR language code. Use codes like 'eng', 'hin', 'tam', or combined 'eng+hin'."
            )
        return cleaned

    @model_validator(mode="after")
    def validate_page_bounds(self) -> "ContextualAnalysisRequest":
        if (
            self.page_start is not None
            and self.page_end is not None
            and self.page_start > self.page_end
        ):
            raise ValueError("page_start cannot exceed page_end.")
        if self.page_start is not None and self.page_end is not None:
            if (self.page_end - self.page_start + 1) > MAX_CONTEXTUAL_ANALYSIS_PAGES:
                raise ValueError(
                    f"Requested page range cannot exceed {MAX_CONTEXTUAL_ANALYSIS_PAGES} pages per request."
                )
        return self


class ContextualFactItem(BaseModel):
    """Contextual or background observation tagged as explicit vs inferred."""

    statement: str
    basis: EvidenceBasis
    page_references: list[int] = Field(default_factory=list)


class DocumentPurposeInfo(BaseModel):
    """Document intent, situational context, and primary communication goal."""

    primary_intent: str
    secondary_intents: list[str] = Field(default_factory=list)
    communication_purpose: CommunicationPurpose = "informative"
    context_type: str
    background_context: list[ContextualFactItem] = Field(default_factory=list)


class SectionRelationshipItem(BaseModel):
    """Describes how a document section relates to the wider argument or structure."""

    section_or_stage: str
    relationship: str
    page_references: list[int] = Field(default_factory=list)


class ArgumentItem(BaseModel):
    """Key claim and supporting reasoning identified in the document."""

    claim: str
    reasoning: str
    basis: EvidenceBasis = "explicit"
    supporting_quote: str | None = None
    page_references: list[int] = Field(default_factory=list)


class ConclusionItem(BaseModel):
    """Key conclusion drawn by or directly supported by the document."""

    statement: str
    basis: EvidenceBasis = "explicit"
    page_references: list[int] = Field(default_factory=list)


class QuotedEvidenceItem(BaseModel):
    """Grounded verbatim quotation preserving source-language script and direction."""

    quote: str
    translated_gloss: str | None = None
    language_code: str | None = None
    direction: TextDirection = "ltr"
    page_number: int = Field(..., ge=1)
    extraction_source: ExtractionSourceType = "digital_text"


class ThemeAnalysisItem(BaseModel):
    """Main or secondary theme grounded in subthemes, evidence, and page citations."""

    theme: str
    description: str
    subthemes: list[str] = Field(default_factory=list)
    supporting_evidence: list[str] = Field(default_factory=list)
    supporting_quotations: list[QuotedEvidenceItem] = Field(default_factory=list)
    page_references: list[int] = Field(default_factory=list)


class IntendedAudienceInfo(BaseModel):
    """Reasonably inferable audience profile and explanation of the inference."""

    description: str
    inferred_characteristics: list[str] = Field(default_factory=list)
    inference_basis: str
    reasonably_inferable: bool = True


class ToneStyleAudienceInfo(BaseModel):
    """Tone, formality, complexity, writing style, communication purpose, and audience."""

    overall_tone: str
    formality: FormalityLevel = "neutral"
    technical_complexity: ComplexityLevel = "moderate"
    writing_style: str
    communication_purpose: CommunicationPurpose = "informative"
    intended_audience: IntendedAudienceInfo


class AssumptionItem(BaseModel):
    """Explicit or implicit premise relied upon by the document."""

    statement: str
    assumption_type: AssumptionType = "implicit"
    rationale: str
    page_references: list[int] = Field(default_factory=list)


class EvidenceGapItem(BaseModel):
    """Missing, unverified, or insufficient supporting evidence noted safely."""

    topic: str
    description: str
    page_references: list[int] = Field(default_factory=list)


class ContradictionItem(BaseModel):
    """Internal tension or contradiction identified across document statements."""

    description: str
    conflicting_elements: list[str] = Field(default_factory=list)
    page_references: list[int] = Field(default_factory=list)


class AmbiguousStatementItem(BaseModel):
    """Ambiguous phrasing or open interpretation surfaced without labeling it false."""

    statement: str
    ambiguity_reason: str
    page_references: list[int] = Field(default_factory=list)


class RhetoricalSignalItem(BaseModel):
    """Rhetorical technique or framing observation grounded in the text."""

    technique: str
    framing_effect: str
    quote: str | None = None
    page_references: list[int] = Field(default_factory=list)


class AnalysisPageReference(BaseModel):
    """Validated page citation linking analysis back to extracted source PDF pages."""

    page_number: int = Field(..., ge=1)
    extraction_source: ExtractionSourceType
    note: str | None = None


class AnalysisDocumentInfo(BaseModel):
    """Document scope and extraction telemetry for contextual analysis."""

    document_id: uuid.UUID
    filename: str
    total_document_pages: int = Field(..., ge=1)
    analyzed_pages: list[int]
    page_start: int = Field(..., ge=1)
    page_end: int = Field(..., ge=1)
    digital_pages_count: int = Field(..., ge=0)
    ocr_pages_count: int = Field(..., ge=0)
    empty_pages_count: int = Field(..., ge=0)
    ocr_language_used: str


class ContextualAnalysisMetadata(BaseModel):
    """Bounded execution metadata for contextual & thematic analysis."""

    analysis_depth: AnalysisDepth
    map_reduce_used: bool
    batches_processed: int = Field(..., ge=0)
    total_batches: int = Field(..., ge=0)
    partial_due_to_budget: bool
    max_pages_limit: int
    max_batch_input_chars: int
    prompt_injection_guards_applied: bool = True


class ContextualAnalysisResponse(BaseModel):
    """Structured response for POST /api/v1/ai-translation/contextual-analysis."""

    document: AnalysisDocumentInfo
    analysis_language: LanguageSummary
    source_language: SourceLanguageInfo
    model_used: str
    overall_summary: str
    document_purpose: DocumentPurposeInfo
    section_relationships: list[SectionRelationshipItem] = Field(default_factory=list)
    key_arguments: list[ArgumentItem] = Field(default_factory=list)
    conclusions: list[ConclusionItem] = Field(default_factory=list)
    main_themes: list[ThemeAnalysisItem] = Field(default_factory=list)
    secondary_themes: list[ThemeAnalysisItem] = Field(default_factory=list)
    recurring_topics: list[str] = Field(default_factory=list)
    theme_connections: list[str] = Field(default_factory=list)
    thematic_progression: str = ""
    tone_and_style: ToneStyleAudienceInfo
    assumptions: list[AssumptionItem] = Field(default_factory=list)
    evidence_gaps: list[EvidenceGapItem] = Field(default_factory=list)
    contradictions: list[ContradictionItem] = Field(default_factory=list)
    unanswered_questions: list[str] = Field(default_factory=list)
    ambiguous_statements: list[AmbiguousStatementItem] = Field(default_factory=list)
    rhetorical_signals: list[RhetoricalSignalItem] = Field(default_factory=list)
    supporting_quotations: list[QuotedEvidenceItem] = Field(default_factory=list)
    page_references: list[AnalysisPageReference] = Field(default_factory=list)
    uncertainty_indicators: list[str] = Field(default_factory=list)
    completeness_status: CompletenessStatus
    processing_warnings: list[str] = Field(default_factory=list)
    metadata: ContextualAnalysisMetadata


MIN_CROSS_LANGUAGE_DOCUMENTS = 2
MAX_CROSS_LANGUAGE_DOCUMENTS = 5
MAX_CROSS_DOC_PAGES_PER_DOC = 25
MAX_CROSS_DOC_DIRECT_CHARS = 14000
MAX_CROSS_DOC_DIRECT_PAGES = 16
MAX_CROSS_DOC_PER_DOC_BATCHES = 3
MAX_CROSS_DOC_TOTAL_BATCHES = 10

ExtractionQualityLevel = Literal["high", "mixed", "ocr_dependent"]
DifferenceCategory = Literal[
    "factual_claim",
    "recommendation",
    "conclusion",
    "scope_emphasis",
    "terminology",
    "general",
]
ContradictionNature = Literal[
    "direct_contradiction",
    "scope_difference",
    "context_difference",
    "uncertain_tension",
]


class CrossDocPageRange(BaseModel):
    """Optional per-document inclusive 1-based page bounds."""

    model_config = ConfigDict(extra="forbid")

    page_start: int | None = Field(default=None, ge=1, le=10000)
    page_end: int | None = Field(default=None, ge=1, le=10000)

    @model_validator(mode="after")
    def validate_bounds(self) -> "CrossDocPageRange":
        if (
            self.page_start is not None
            and self.page_end is not None
            and self.page_start > self.page_end
        ):
            raise ValueError("page_start cannot exceed page_end.")
        if (
            self.page_start is not None
            and self.page_end is not None
            and (self.page_end - self.page_start + 1) > MAX_CROSS_DOC_PAGES_PER_DOC
        ):
            raise ValueError(
                f"Per-document page range cannot exceed {MAX_CROSS_DOC_PAGES_PER_DOC} pages per request."
            )
        return self


class CrossLanguageAnalysisRequest(BaseModel):
    """Request contract for POST /api/v1/ai-translation/cross-language-analysis."""

    model_config = ConfigDict(extra="forbid")

    document_ids: list[uuid.UUID] = Field(
        ...,
        min_length=MIN_CROSS_LANGUAGE_DOCUMENTS,
        max_length=MAX_CROSS_LANGUAGE_DOCUMENTS,
    )
    analysis_language: str = Field(default="en", min_length=2, max_length=64)
    analysis_depth: AnalysisDepth = "standard"
    page_ranges: dict[uuid.UUID, CrossDocPageRange] | None = Field(default=None)
    ocr_language: str | None = Field(default=None, min_length=2, max_length=64)
    custom_instructions: str | None = Field(
        default=None, max_length=MAX_CUSTOM_INSTRUCTIONS_CHARS
    )

    @field_validator("document_ids")
    @classmethod
    def validate_unique_documents(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise ValueError("Duplicate document IDs are not permitted.")
        return value

    @field_validator("analysis_language")
    @classmethod
    def validate_analysis_language(cls, value: str) -> str:
        return resolve_canonical_language_code(value)

    @field_validator("ocr_language")
    @classmethod
    def validate_ocr_lang(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = CONTROL_CHAR_STRIP_RE.sub("", value).strip().lower()
        if not cleaned:
            return None
        if not OCR_LANGUAGE_RE.fullmatch(cleaned):
            raise ValueError(
                "Invalid OCR language code. Use codes like 'eng', 'hin', 'tam', or combined 'eng+hin'."
            )
        return cleaned

    @field_validator("custom_instructions")
    @classmethod
    def validate_custom_instructions(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = unicodedata.normalize("NFC", value)
        cleaned = CONTROL_CHAR_STRIP_RE.sub(" ", normalized).strip()
        if not cleaned:
            return None
        if FORBIDDEN_PROMPT_BOUNDARY_RE.search(cleaned):
            raise ValueError("Custom instructions contain disallowed boundary markup.")
        return cleaned

    @model_validator(mode="after")
    def validate_page_range_keys(self) -> "CrossLanguageAnalysisRequest":
        if self.page_ranges:
            selected_set = set(self.document_ids)
            unknown = [str(doc_id) for doc_id in self.page_ranges if doc_id not in selected_set]
            if unknown:
                raise ValueError(
                    "page_ranges contains document ID(s) not present in document_ids."
                )
        return self


class CrossDocumentCitation(BaseModel):
    """Strict document-scoped page citation referencing validated pages of one document."""

    document_id: uuid.UUID
    filename: str
    page_references: list[int] = Field(default_factory=list)


class CrossQuotedEvidenceItem(BaseModel):
    """Original-language quotation anchored to a specific source document and page."""

    document_id: uuid.UUID
    filename: str
    quote: str
    translated_gloss: str | None = None
    language_code: str | None = None
    direction: TextDirection = "ltr"
    page_number: int = Field(..., ge=1)
    extraction_source: ExtractionSourceType = "digital_text"


class CrossDocumentEvidence(BaseModel):
    """Supporting claim or note tied to one document with validated page numbers."""

    document_id: uuid.UUID
    filename: str
    evidence: str
    page_references: list[int] = Field(default_factory=list)


class CrossSharedThemeItem(BaseModel):
    """Theme or concept shared across two or more selected documents."""

    theme: str
    description: str
    related_concepts: list[str] = Field(default_factory=list)
    supporting_evidence: list[CrossDocumentEvidence] = Field(default_factory=list)
    document_ids: list[uuid.UUID] = Field(default_factory=list)
    citations: list[CrossDocumentCitation] = Field(default_factory=list)


class CrossUniqueThemeItem(BaseModel):
    """Theme or language-specific context appearing prominently in one document."""

    document_id: uuid.UUID
    filename: str
    language_code: str | None = None
    theme: str
    description: str
    language_specific_context: str | None = None
    supporting_evidence: list[str] = Field(default_factory=list)
    page_references: list[int] = Field(default_factory=list)


class CrossComparisonPoint(BaseModel):
    """Similarity, difference, agreement, or disagreement grounded across documents."""

    topic: str
    category: DifferenceCategory = "general"
    description: str
    citations: list[CrossDocumentCitation] = Field(default_factory=list)
    confidence: ConfidenceBand = "medium"


class CrossLanguageContradictionItem(BaseModel):
    """Potential contradiction distinguishing direct clashes from scope/context differences."""

    description: str
    document_a_id: uuid.UUID
    document_a_quote: CrossQuotedEvidenceItem
    document_b_id: uuid.UUID
    document_b_quote: CrossQuotedEvidenceItem
    nature_of_disagreement: ContradictionNature = "uncertain_tension"
    is_direct_contradiction: bool = False
    explanation: str
    confidence: ConfidenceBand = "medium"
    uncertainty_note: str | None = None


class CrossTermEntry(BaseModel):
    """Terminology usage for a shared concept in one selected document and language."""

    document_id: uuid.UUID
    filename: str
    language_code: str | None = None
    term: str
    direction: TextDirection = "ltr"
    context_note: str | None = None
    page_references: list[int] = Field(default_factory=list)


class CrossTerminologyDifferenceItem(BaseModel):
    """Cross-language or cross-domain terminology variance for a related concept."""

    concept: str
    terms_by_document: list[CrossTermEntry] = Field(default_factory=list)
    nuance_explanation: str


class CrossMissingInformationItem(BaseModel):
    """Information verified in one or more documents but absent from others."""

    topic: str
    description: str
    present_in_document_ids: list[uuid.UUID] = Field(default_factory=list)
    missing_from_document_ids: list[uuid.UUID] = Field(default_factory=list)
    citations: list[CrossDocumentCitation] = Field(default_factory=list)


class CrossDocumentConclusionItem(BaseModel):
    """Conclusions attributed to an individual selected document."""

    document_id: uuid.UUID
    filename: str
    language_code: str | None = None
    conclusions: list[ConclusionItem] = Field(default_factory=list)


class CrossCombinedConclusionItem(BaseModel):
    """Synthesized cross-document conclusion anchored to source citations."""

    statement: str
    basis: EvidenceBasis = "explicit"
    confidence: ConfidenceBand = "medium"
    citations: list[CrossDocumentCitation] = Field(default_factory=list)


class CrossDocumentPageReference(BaseModel):
    """Document-scoped validated page citation entry."""

    document_id: uuid.UUID
    filename: str
    page_number: int = Field(..., ge=1)
    extraction_source: ExtractionSourceType
    note: str | None = None


class CrossAnalyzedDocumentInfo(BaseModel):
    """Extraction, language, direction, and scope telemetry for one compared document."""

    document_id: uuid.UUID
    filename: str
    total_document_pages: int = Field(..., ge=1)
    analyzed_pages: list[int]
    page_start: int = Field(..., ge=1)
    page_end: int = Field(..., ge=1)
    digital_pages_count: int = Field(..., ge=0)
    ocr_pages_count: int = Field(..., ge=0)
    empty_pages_count: int = Field(..., ge=0)
    extraction_quality: ExtractionQualityLevel
    ocr_language_used: str
    source_language: SourceLanguageInfo
    has_rtl: bool = False
    has_mixed_direction: bool = False
    language_uncertainty_notes: list[str] = Field(default_factory=list)
    fully_processed: bool = True


class CrossExtractionQualitySummary(BaseModel):
    """Aggregate extraction telemetry across all selected documents."""

    total_digital_pages: int = Field(..., ge=0)
    total_ocr_pages: int = Field(..., ge=0)
    total_empty_pages: int = Field(..., ge=0)
    overall_quality: ExtractionQualityLevel
    notes: list[str] = Field(default_factory=list)


class CrossLanguageAnalysisMetadata(BaseModel):
    """Execution bounds and security metadata for cross-language analysis."""

    analysis_depth: AnalysisDepth
    document_count: int = Field(..., ge=2, le=5)
    map_reduce_used: bool
    batches_processed: int = Field(..., ge=0)
    total_batches: int = Field(..., ge=0)
    partial_due_to_budget: bool
    max_documents_limit: int = MAX_CROSS_LANGUAGE_DOCUMENTS
    max_pages_per_document_limit: int = MAX_CROSS_DOC_PAGES_PER_DOC
    max_direct_input_chars: int = MAX_CROSS_DOC_DIRECT_CHARS
    custom_instructions_applied: bool = False
    prompt_injection_guards_applied: bool = True


class CrossLanguageAnalysisResponse(BaseModel):
    """Structured response for POST /api/v1/ai-translation/cross-language-analysis."""

    metadata: CrossLanguageAnalysisMetadata
    documents: list[CrossAnalyzedDocumentInfo]
    analysis_language: LanguageSummary
    detected_source_languages: list[LanguageSummary] = Field(default_factory=list)
    extraction_quality_summary: CrossExtractionQualitySummary
    model_used: str
    overall_summary: str
    shared_themes: list[CrossSharedThemeItem] = Field(default_factory=list)
    unique_themes: list[CrossUniqueThemeItem] = Field(default_factory=list)
    similarities: list[CrossComparisonPoint] = Field(default_factory=list)
    differences: list[CrossComparisonPoint] = Field(default_factory=list)
    agreements: list[CrossComparisonPoint] = Field(default_factory=list)
    disagreements: list[CrossComparisonPoint] = Field(default_factory=list)
    potential_contradictions: list[CrossLanguageContradictionItem] = Field(default_factory=list)
    terminology_differences: list[CrossTerminologyDifferenceItem] = Field(default_factory=list)
    missing_information: list[CrossMissingInformationItem] = Field(default_factory=list)
    document_conclusions: list[CrossDocumentConclusionItem] = Field(default_factory=list)
    combined_conclusions: list[CrossCombinedConclusionItem] = Field(default_factory=list)
    supporting_quotations: list[CrossQuotedEvidenceItem] = Field(default_factory=list)
    page_references: list[CrossDocumentPageReference] = Field(default_factory=list)
    confidence_indicators: list[str] = Field(default_factory=list)
    uncertainty_indicators: list[str] = Field(default_factory=list)
    completeness_status: CompletenessStatus
    processing_warnings: list[str] = Field(default_factory=list)


HistoryOperationType = Literal[
    "translation",
    "translated_pdf",
    "contextual_analysis",
    "cross_language_analysis",
]
HistoryRecordStatus = Literal["completed", "partial", "failed"]
HistorySortOrder = Literal["desc", "asc"]


class TranslationHistoryPreferenceUpdate(BaseModel):
    """Request body for enabling or disabling translation history recording."""

    model_config = ConfigDict(extra="forbid")

    history_enabled: bool


class TranslationHistoryPreferenceResponse(BaseModel):
    """Current user history recording preference and privacy retention notice."""

    history_enabled: bool
    retention_note: str
    updated_at: datetime | None = None


class TranslationHistorySummaryItem(BaseModel):
    """Bounded summary metadata for one saved translation or analysis record."""

    id: uuid.UUID
    operation_type: HistoryOperationType
    status: HistoryRecordStatus
    document_id: uuid.UUID | None = None
    translated_document_id: uuid.UUID | None = None
    document_ids: list[uuid.UUID] = Field(default_factory=list)
    source_filename: str | None = None
    source_language: str | None = None
    target_language: str | None = None
    analysis_language: str | None = None
    model_used: str | None = None
    settings: dict[str, Any] = Field(default_factory=dict)
    has_result: bool = False
    error_message: str | None = None
    source_document_available: bool = False
    translated_document_available: bool = False
    download_url: str | None = None
    created_at: datetime
    updated_at: datetime


class TranslationHistoryListResponse(BaseModel):
    """Paginated list of user-owned translation & analysis history records."""

    items: list[TranslationHistorySummaryItem]
    total: int = Field(..., ge=0)
    page: int = Field(..., ge=1)
    page_size: int = Field(..., ge=1)
    total_pages: int = Field(..., ge=0)
    history_enabled: bool


class TranslationHistoryDetailResponse(TranslationHistorySummaryItem):
    """Full saved translation or analysis result restored without rerunning AI calls."""

    available_document_ids: list[uuid.UUID] = Field(default_factory=list)
    availability_warnings: list[str] = Field(default_factory=list)
    result: dict[str, Any] | None = None


class TranslationHistoryDeleteResponse(BaseModel):
    """Confirmation payload after deleting one or all history records."""

    deleted_count: int = Field(..., ge=0)
    message: str
