"""Backend tests for Phase 12 Task 5: AI Document Classification."""

from collections.abc import Generator
import io
import json
from pathlib import Path
import uuid

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont
import pymupdf
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.services import ai_chat_service, ai_intelligence_service
from app.services.ai_provider import (
    AIProviderAuthError,
    AIProviderRateLimitError,
    AIProviderTimeoutError,
    BaseAIProvider,
    ChatCompletionResult,
    EmbeddingBatchResult,
)
from main import app

TEST_SECRET_KEY = "test-only-ai-classify-secret-do-not-use-in-production-4321"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


class FakeClassifyProvider(BaseAIProvider):
    """Mocked AI provider capturing BYOK keys and returning classification JSON."""

    def __init__(self) -> None:
        self.provider_name = "openai"
        self.llm_model = "gpt-4o-mini-classify-test"
        self.embedding_model = "text-embedding-3-small-test"
        self.received_api_keys: list[str] = []
        self.chat_calls: list[list[dict[str, str]]] = []
        self.responses_queue: list[str] = []
        self.next_error: Exception | None = None

    def bind_key(self, api_key: str) -> "FakeClassifyProvider":
        self.received_api_keys.append(api_key)
        return self

    async def generate_embeddings(self, texts: list[str]) -> EmbeddingBatchResult:
        return EmbeddingBatchResult(vectors=[], model=self.embedding_model, dimensions=5)

    async def generate_chat_completion(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
        json_mode: bool = False,
    ) -> ChatCompletionResult:
        self.chat_calls.append(messages)
        if self.next_error is not None:
            exc = self.next_error
            self.next_error = None
            raise exc

        if self.responses_queue:
            content = self.responses_queue.pop(0)
            return ChatCompletionResult(content=content, model=self.llm_model)

        default_payload = {
            "primary_category": "FINANCIAL",
            "document_type": "Invoice",
            "subcategory": "Sales Invoice",
            "confidence": 0.94,
            "is_mixed_document": False,
            "alternative_categories": [
                {
                    "category": "BUSINESS",
                    "document_type": "Purchase order",
                    "subcategory": None,
                    "confidence": 0.31,
                    "reason": "References buyer purchase order number",
                }
            ],
            "classification_reason": "Contains invoice number, itemized line totals, tax, and due date.",
            "key_indicators": ["Invoice number", "Total amount", "Payment due date"],
            "page_references": [
                {"page_number": 1, "note": "Invoice header and totals"},
                {"page_number": 999, "note": "Hallucinated out-of-range page"},
            ],
            "insufficient_information": False,
        }
        return ChatCompletionResult(content=json.dumps(default_payload), model=self.llm_model)


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()


@pytest.fixture
def classify_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[tuple[TestClient, FakeClassifyProvider], None, None]:
    fake_provider = FakeClassifyProvider()
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    monkeypatch.setattr(settings, "AI_ENCRYPTION_KEY", TEST_AI_ENCRYPTION_KEY)
    monkeypatch.setattr(settings, "AI_LLM_MODEL", fake_provider.llm_model)
    monkeypatch.setattr(
        ai_chat_service,
        "get_ai_provider",
        lambda *, api_key: fake_provider.bind_key(api_key),
    )

    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    ai_chat_service.ai_chat_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, fake_provider
    app.dependency_overrides.clear()
    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    ai_chat_service.ai_chat_rate_limiter.clear_all()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pw = "StrongPass!123"
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Classify Tester",
            "email": email,
            "password": pw,
            "confirm_password": pw,
        },
    )
    res = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _save_byok(
    client: TestClient, headers: dict[str, str], key: str = "sk-test-classify-byok-77"
) -> None:
    res = client.put("/api/v1/ai-chat/config", headers=headers, json={"api_key": key})
    assert res.status_code == 200


def _upload_pdf(
    client: TestClient, headers: dict[str, str], filename: str, raw: bytes
) -> dict:
    res = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert res.status_code == 201
    return res.json()


def _build_text_pdf(pages_text: list[str]) -> bytes:
    doc = pymupdf.open()
    for text in pages_text:
        p = doc.new_page(width=595, height=842)
        p.insert_text((50, 80), text, fontsize=11)
    raw = doc.tobytes()
    doc.close()
    return raw


def _build_scanned_pdf(lines: list[str]) -> bytes:
    img = Image.new("RGB", (1100, 340), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 34)
    except OSError:
        font = ImageFont.load_default()
    for idx, line in enumerate(lines):
        draw.text((40, 60 + idx * 75), line, fill=(0, 0, 0), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    doc = pymupdf.open()
    page = doc.new_page(width=595, height=400)
    page.insert_image(pymupdf.Rect(20, 20, 575, 240), stream=buf.getvalue())
    raw = doc.tobytes()
    doc.close()
    return raw


def _build_blank_pdf() -> bytes:
    doc = pymupdf.open()
    doc.new_page(width=400, height=400)
    raw = doc.tobytes()
    doc.close()
    return raw


def test_classify_auth_ownership_byok_and_validation(
    classify_client: tuple[TestClient, FakeClassifyProvider],
) -> None:
    client, fake_provider = classify_client
    random_id = str(uuid.uuid4())

    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            json={"document_id": random_id},
        ).status_code
        == 401
    )

    owner_headers = _auth_headers(client, "cls-owner@example.com")
    other_headers = _auth_headers(client, "cls-other@example.com")
    doc = _upload_pdf(
        client,
        owner_headers,
        "unrelated_notes.pdf",
        _build_text_pdf(["TAX INVOICE #INV-404\nSubtotal: $500\nTotal Amount Due: $550"]),
    )
    doc_id = doc["id"]

    # Missing BYOK rejected before provider calls
    missing_byok = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=owner_headers,
        json={"document_id": doc_id},
    )
    assert missing_byok.status_code == 400
    assert len(fake_provider.chat_calls) == 0

    _save_byok(client, owner_headers, "sk-test-cls-owner")
    _save_byok(client, other_headers, "sk-test-cls-other")

    # Cross-user access -> 404
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=other_headers,
            json={"document_id": doc_id},
        ).status_code
        == 404
    )

    # Invalid UUID, unknown ID, extra spoofed api_key -> 422 / 404
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=owner_headers,
            json={"document_id": "bad-uuid"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=owner_headers,
            json={"document_id": str(uuid.uuid4())},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=owner_headers,
            json={"document_id": doc_id, "api_key": "sk-spoof"},
        ).status_code
        == 422
    )

    # Valid financial classification preserves key, strips out-of-range page 999, wraps untrusted excerpt
    ok_res = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=owner_headers,
        json={"document_id": doc_id},
    )
    assert ok_res.status_code == 200
    data = ok_res.json()
    assert data["primary_category"] == "FINANCIAL"
    assert data["document_type"] == "Invoice"
    assert data["subcategory"] == "Sales Invoice"
    assert data["confidence"] == 0.94
    assert data["confidence_band"] == "high"
    assert [r["page_number"] for r in data["page_references"]] == [1]
    assert fake_provider.received_api_keys == ["sk-test-cls-owner"]
    assert "<document_excerpt" in fake_provider.chat_calls[0][1]["content"]


@pytest.mark.parametrize(
    ("sample_text", "mock_cat", "mock_type", "mock_sub", "mock_conf"),
    [
        (
            "MASTER SERVICES AGREEMENT\nWhereas the Parties hereby agree to governing law and arbitration clauses.",
            "LEGAL",
            "Contract",
            "Master Services Agreement",
            0.91,
        ),
        (
            "OFFICIAL ACADEMIC TRANSCRIPT\nBachelor of Science Computer Engineering GPA 3.92 / 4.00",
            "EDUCATIONAL",
            "Transcript",
            "University Transcript",
            0.93,
        ),
        (
            "OFFER OF EMPLOYMENT\nPosition: Senior Engineer\nBase Annual Salary: $150,000\nStart Date: Jan 15",
            "EMPLOYMENT",
            "Offer letter",
            "Employment Offer",
            0.89,
        ),
        (
            "CLINICAL LABORATORY REPORT\nHemoglobin: 14.2 g/dL | Physician Diagnosis & Prescription Notes",
            "MEDICAL",
            "Laboratory report",
            "Blood Panel Report",
            0.92,
        ),
        (
            "MUNICIPAL BUSINESS OPERATING PERMIT\nIssued by Department of Revenue License #GOV-9921",
            "GOVERNMENT",
            "Permit",
            "Operating Permit",
            0.88,
        ),
    ],
)
def test_classify_multiple_domain_categories(
    classify_client: tuple[TestClient, FakeClassifyProvider],
    sample_text: str,
    mock_cat: str,
    mock_type: str,
    mock_sub: str,
    mock_conf: float,
) -> None:
    client, fake_provider = classify_client
    headers = _auth_headers(client, f"cls-{mock_cat.lower()}@example.com")
    _save_byok(client, headers)
    doc = _upload_pdf(client, headers, "document.pdf", _build_text_pdf([sample_text]))

    fake_provider.responses_queue.append(
        json.dumps(
            {
                "primary_category": mock_cat,
                "document_type": mock_type,
                "subcategory": mock_sub,
                "confidence": mock_conf,
                "is_mixed_document": False,
                "alternative_categories": [],
                "classification_reason": f"Matched domain terminology for {mock_type}.",
                "key_indicators": [mock_type, mock_sub],
                "page_references": [{"page_number": 1, "note": "Primary document heading"}],
                "insufficient_information": False,
            }
        )
    )

    res = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["primary_category"] == mock_cat
    assert payload["document_type"] == mock_type
    assert payload["subcategory"] == mock_sub
    assert payload["confidence"] == mock_conf
    assert payload["confidence_band"] == "high"
    assert payload["insufficient_information"] is False


def test_classify_mixed_document_insufficient_info_and_confidence_validation(
    classify_client: tuple[TestClient, FakeClassifyProvider],
) -> None:
    client, fake_provider = classify_client
    headers = _auth_headers(client, "cls-mixed@example.com")
    _save_byok(client, headers)
    doc = _upload_pdf(
        client,
        headers,
        "bundle.pdf",
        _build_text_pdf(
            [
                "Invoice #2026-10 Total Amount $450.00",
                "Master Services Agreement Governing Law Clause",
            ]
        ),
    )

    # 1. Mixed document with alternative categories and percentage confidence normalization (82 -> 0.82)
    fake_provider.responses_queue.append(
        json.dumps(
            {
                "primary_category": "OTHER",
                "document_type": "Mixed document",
                "subcategory": "Invoice & Legal Agreement Bundle",
                "confidence": 82,
                "is_mixed_document": True,
                "alternative_categories": [
                    {
                        "category": "FINANCIAL",
                        "document_type": "Invoice",
                        "confidence": 0.86,
                        "reason": "Page 1 billing schedule",
                    },
                    {
                        "category": "LEGAL",
                        "document_type": "Contract",
                        "confidence": 0.84,
                        "reason": "Page 2 contract clauses",
                    },
                ],
                "classification_reason": "Combines invoice line items on page 1 with contract terms on page 2.",
                "key_indicators": ["Invoice #2026-10", "Governing Law Clause"],
                "page_references": [
                    {"page_number": 1, "note": "Invoice section"},
                    {"page_number": 2, "note": "Legal terms"},
                ],
                "insufficient_information": False,
            }
        )
    )
    mixed_res = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert mixed_res.status_code == 200
    mixed = mixed_res.json()
    assert mixed["primary_category"] == "OTHER"
    assert mixed["is_mixed_document"] is True
    assert mixed["confidence"] == 0.82
    assert len(mixed["alternative_categories"]) == 2

    # 2. Insufficient information enforces OTHER category, capped confidence <= 0.35, empty page_refs
    fake_provider.responses_queue.append(
        json.dumps(
            {
                "primary_category": "FINANCIAL",
                "document_type": "Unknown document type",
                "confidence": 0.99,
                "classification_reason": "Too ambiguous to verify category.",
                "key_indicators": [],
                "page_references": [{"page_number": 1, "note": "Should be cleared"}],
                "insufficient_information": True,
            }
        )
    )
    insuff_res = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert insuff_res.status_code == 200
    insuff = insuff_res.json()
    assert insuff["insufficient_information"] is True
    assert insuff["primary_category"] == "OTHER"
    assert insuff["confidence"] <= 0.35
    assert insuff["confidence_band"] == "low"
    assert insuff["page_references"] == []


def test_classify_ocr_fallback_blank_pdf_and_large_doc_sampling(
    classify_client: tuple[TestClient, FakeClassifyProvider],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, fake_provider = classify_client
    headers = _auth_headers(client, "cls-ocr@example.com")
    _save_byok(client, headers)

    # 1. Scanned PDF triggers OCR fallback cleanly
    scanned = _upload_pdf(
        client,
        headers,
        "scan_permit.pdf",
        _build_scanned_pdf(["GOVERNMENT BUILDING PERMIT", "License Number 88421"]),
    )
    fake_provider.responses_queue.append(
        json.dumps(
            {
                "primary_category": "GOVERNMENT",
                "document_type": "Permit",
                "subcategory": "Building Permit",
                "confidence": 0.89,
                "classification_reason": "OCR detected building permit and license number.",
                "key_indicators": ["Permit", "License Number"],
                "page_references": [{"page_number": 1, "note": "Scanned permit header"}],
                "insufficient_information": False,
            }
        )
    )
    scan_res = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=headers,
        json={"document_id": scanned["id"]},
    )
    assert scan_res.status_code == 200
    scan_data = scan_res.json()
    assert scan_data["ocr_pages_count"] == 1
    assert scan_data["digital_pages_count"] == 0
    assert scan_data["page_references"][0]["source_type"] == "ocr"

    # 2. Blank PDF fails safely with 400 before unnecessary classification
    blank = _upload_pdf(client, headers, "blank.pdf", _build_blank_pdf())
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": blank["id"]},
        ).status_code
        == 400
    )

    # 3. Large document uses representative batch map-reduce sampling cleanly
    large_pdf = _upload_pdf(
        client,
        headers,
        "large_manual.pdf",
        _build_text_pdf(
            [
                f"Section {i}: Technical System Specification Architecture Interface " + ("X" * 90)
                for i in range(1, 7)
            ]
        ),
    )
    monkeypatch.setattr(ai_intelligence_service, "MAX_BATCH_INPUT_CHARS", 180)
    monkeypatch.setattr(ai_intelligence_service, "MAX_CLASSIFY_BATCHES", 3)
    fake_provider.responses_queue.extend(
        [
            json.dumps(
                {
                    "candidate_category": "TECHNICAL",
                    "candidate_document_type": "Specification sheet",
                    "confidence": 0.9,
                    "indicators": ["System Specification"],
                    "evidence_summary": "Intro architecture specification",
                    "page_references": [{"page_number": 1, "note": "Intro"}],
                }
            ),
            json.dumps(
                {
                    "candidate_category": "TECHNICAL",
                    "candidate_document_type": "Technical manual",
                    "confidence": 0.88,
                    "indicators": ["Architecture Interface"],
                    "evidence_summary": "Middle technical details",
                    "page_references": [],
                }
            ),
            json.dumps(
                {
                    "candidate_category": "TECHNICAL",
                    "candidate_document_type": "Specification sheet",
                    "confidence": 0.91,
                    "indicators": ["Technical System"],
                    "evidence_summary": "Appendix specs",
                    "page_references": [],
                }
            ),
            json.dumps(
                {
                    "primary_category": "TECHNICAL",
                    "document_type": "Specification sheet",
                    "subcategory": "System Specification",
                    "confidence": 0.92,
                    "is_mixed_document": False,
                    "alternative_categories": [],
                    "classification_reason": "Technical architecture specifications across sampled sections.",
                    "key_indicators": ["System Specification", "Architecture Interface"],
                    "page_references": [{"page_number": 1, "note": "Section 1 heading"}],
                    "insufficient_information": False,
                }
            ),
        ]
    )
    large_res = client.post(
        "/api/v1/ai-intelligence/classify-document",
        headers=headers,
        json={"document_id": large_pdf["id"]},
    )
    assert large_res.status_code == 200
    large_data = large_res.json()
    assert large_data["primary_category"] == "TECHNICAL"
    assert large_data["representative_sampling_used"] is True


def test_classify_invalid_json_provider_errors_and_rate_limit(
    classify_client: tuple[TestClient, FakeClassifyProvider],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, fake_provider = classify_client
    headers = _auth_headers(client, "cls-err@example.com")
    _save_byok(client, headers)
    doc = _upload_pdf(
        client,
        headers,
        "err.pdf",
        _build_text_pdf(["Technical User Guide Configuration Steps"]),
    )

    # 1. Invalid JSON -> 502
    fake_provider.responses_queue.append("not json at all")
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 502
    )

    # 2. Provider error mapping
    fake_provider.next_error = AIProviderAuthError("Bad API key")
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 502
    )
    fake_provider.next_error = AIProviderRateLimitError("Rate limited")
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 429
    )
    fake_provider.next_error = AIProviderTimeoutError("Timed out")
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 504
    )

    # 3. Shared AI rate limiter enforcement
    monkeypatch.setattr(settings, "AI_CHAT_RATE_LIMIT_REQUESTS", 1)
    ai_chat_service.ai_chat_rate_limiter.clear_all()
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/v1/ai-intelligence/classify-document",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 429
    )
