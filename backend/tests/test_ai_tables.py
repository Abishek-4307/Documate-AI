"""Backend tests for Phase 12 Task 4: Table and Structured Data Extraction."""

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
from app.schemas.ai_intelligence import ExtractedTableItem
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

TEST_SECRET_KEY = "test-only-ai-tables-secret-do-not-use-in-production-9876"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


class FakeTablesProvider(BaseAIProvider):
    """Mocked AI provider capturing BYOK keys and returning structured table JSON."""

    def __init__(self) -> None:
        self.provider_name = "openai"
        self.llm_model = "gpt-4o-mini-tables-test"
        self.embedding_model = "text-embedding-3-small-test"
        self.received_api_keys: list[str] = []
        self.chat_calls: list[list[dict[str, str]]] = []
        self.responses_queue: list[str] = []
        self.next_error: Exception | None = None

    def bind_key(self, api_key: str) -> "FakeTablesProvider":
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
            "tables": [
                {
                    "title": "Borderless Expense Schedule",
                    "page_numbers": [1, 999],
                    "headers": ["Item", "Cost", "Status"],
                    "rows": [
                        {"cells": ["Hosting", "$320.00", "Paid"]},
                        {"cells": ["Domain", "$18.50", "Pending"]},
                    ],
                    "confidence": "medium",
                }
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
def tables_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[tuple[TestClient, FakeTablesProvider], None, None]:
    fake_provider = FakeTablesProvider()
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
            "full_name": "Table Tester",
            "email": email,
            "password": pw,
            "confirm_password": pw,
        },
    )
    res = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _save_byok(
    client: TestClient, headers: dict[str, str], key: str = "sk-test-tables-byok-1122"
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


def _draw_grid_table(
    page: pymupdf.Page,
    *,
    x0: float,
    y0: float,
    col_widths: list[float],
    row_height: float,
    rows: list[list[str]],
    title: str | None = None,
) -> None:
    """Draw a vector-bordered table with text so PyMuPDF page.find_tables() extracts it deterministically."""
    if title:
        page.insert_text((x0, y0 - 12), title, fontsize=11)

    total_w = sum(col_widths)
    total_h = row_height * len(rows)
    page.draw_rect(pymupdf.Rect(x0, y0, x0 + total_w, y0 + total_h), width=0.8)

    cur_x = x0
    for w in col_widths[:-1]:
        cur_x += w
        page.draw_line((cur_x, y0), (cur_x, y0 + total_h), width=0.8)

    for r_idx in range(1, len(rows)):
        y_line = y0 + r_idx * row_height
        page.draw_line((x0, y_line), (x0 + total_w, y_line), width=0.8)

    for r_idx, row in enumerate(rows):
        cur_x = x0
        baseline_y = y0 + r_idx * row_height + row_height * 0.65
        for c_idx, cell_text in enumerate(row):
            if cell_text:
                page.insert_text((cur_x + 6, baseline_y), cell_text, fontsize=9.5)
            cur_x += col_widths[c_idx]


def _build_deterministic_multi_table_pdf() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    _draw_grid_table(
        p1,
        x0=50,
        y0=90,
        col_widths=[120, 140, 130],
        row_height=28,
        title="Table 1: Quarterly Revenue",
        rows=[
            ["SKU", "Region", "Amount"],
            ["A-100", "North America", "$1,250.50"],
            ["B-200", "", "-4.25%"],
        ],
    )
    _draw_grid_table(
        p1,
        x0=50,
        y0=260,
        col_widths=[180, 160],
        row_height=28,
        title="Table 2: Currency Summary",
        rows=[
            ["Currency", "Balance"],
            ["EUR", "900.00 EUR"],
            ["GBP", "£450.25"],
        ],
    )
    raw = doc.tobytes()
    doc.close()
    return raw


def _build_multipage_continuation_pdf() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    _draw_grid_table(
        p1,
        x0=50,
        y0=90,
        col_widths=[140, 160, 120],
        row_height=28,
        title="Annual Ledger",
        rows=[
            ["Code", "Department", "Budget"],
            ["D-01", "Engineering", "$120,000"],
            ["D-02", "Research", "$85,000"],
        ],
    )
    p2 = doc.new_page(width=595, height=842)
    _draw_grid_table(
        p2,
        x0=50,
        y0=90,
        col_widths=[140, 160, 120],
        row_height=28,
        title="Annual Ledger (Continued)",
        rows=[
            ["Code", "Department", "Budget"],
            ["D-03", "Operations", "$64,500"],
            ["D-04", "Security", "$92,000"],
        ],
    )
    raw = doc.tobytes()
    doc.close()
    return raw


def _build_borderless_table_pdf() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text(
        (50, 80),
        (
            "Quarterly Expense Breakdown\n"
            "Item            Cost          Status\n"
            "Hosting         $320.00       Paid\n"
            "Domain          $18.50        Pending\n"
            "CDN             $42.00        Paid\n"
        ),
        fontsize=11,
    )
    raw = doc.tobytes()
    doc.close()
    return raw


def _build_prose_only_pdf() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text(
        (50, 80),
        (
            "This narrative memorandum explains company policies.\n"
            "There are no tabular schedules or structured data grids inside this text.\n"
            "All team members must follow standard documentation procedures."
        ),
        fontsize=11,
    )
    raw = doc.tobytes()
    doc.close()
    return raw


def _build_scanned_table_pdf() -> bytes:
    img = Image.new("RGB", (1100, 360), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 34)
    except OSError:
        font = ImageFont.load_default()
    draw.text((40, 50), "Invoice Summary", fill=(0, 0, 0), font=font)
    draw.text((40, 130), "Item       Amount", fill=(0, 0, 0), font=font)
    draw.text((40, 200), "Hosting    320.00 USD", fill=(0, 0, 0), font=font)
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


def test_extract_tables_auth_ownership_and_validation(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, _fake_provider = tables_client
    random_id = str(uuid.uuid4())

    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            json={"document_id": random_id},
        ).status_code
        == 401
    )

    owner_headers = _auth_headers(client, "tbl-owner@example.com")
    other_headers = _auth_headers(client, "tbl-other@example.com")
    uploaded = _upload_pdf(
        client, owner_headers, "grids.pdf", _build_deterministic_multi_table_pdf()
    )
    doc_id = uploaded["id"]

    # Cross-user document access must return 404
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=other_headers,
            json={"document_id": doc_id},
        ).status_code
        == 404
    )

    # Validation checks
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=owner_headers,
            json={"document_id": "invalid-uuid"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=owner_headers,
            json={"document_id": str(uuid.uuid4())},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=owner_headers,
            json={"document_id": doc_id, "api_key": "sk-spoof"},
        ).status_code
        == 422
    )


def test_deterministic_digital_grid_extraction_without_byok(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-det@example.com")
    # Note: intentionally DO NOT configure BYOK key!
    doc = _upload_pdf(
        client, headers, "revenue_grids.pdf", _build_deterministic_multi_table_pdf()
    )

    res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert res.status_code == 200
    payload = res.json()

    assert payload["document_id"] == doc["id"]
    assert payload["total_tables"] == 2
    assert payload["ai_assisted"] is False
    assert payload["model_used"] is None
    assert payload["truncated"] is False
    assert payload["insufficient_information"] is False
    assert len(fake_provider.chat_calls) == 0

    t1, t2 = payload["tables"]
    assert t1["table_id"] == "table_1"
    assert t1["title"] == "Table 1: Quarterly Revenue"
    assert t1["headers"] == ["SKU", "Region", "Amount"]
    assert t1["rows"][0]["cells"] == ["A-100", "North America", "$1,250.50"]
    # Blank cell & percentage formatting preserved verbatim
    assert t1["rows"][1]["cells"] == ["B-200", "", "-4.25%"]
    assert t1["extraction_source"] == "digital_text"
    assert t1["extraction_method"] == "native_pdf"
    assert t1["merged_across_pages"] is False
    assert t1["confidence"] == "high"
    assert t1["page_numbers"] == [1]

    assert t2["table_id"] == "table_2"
    assert t2["headers"] == ["Currency", "Balance"]
    assert t2["rows"][0]["cells"] == ["EUR", "900.00 EUR"]


def test_prose_pdf_returns_empty_tables_and_blank_pdf_returns_400(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-empty@example.com")
    prose_doc = _upload_pdf(client, headers, "memo.pdf", _build_prose_only_pdf())
    blank_doc = _upload_pdf(client, headers, "blank.pdf", _build_blank_pdf())

    prose_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": prose_doc["id"]},
    )
    assert prose_res.status_code == 200
    data = prose_res.json()
    assert data["total_tables"] == 0
    assert data["tables"] == []
    assert data["insufficient_information"] is True
    assert data["ai_assisted"] is False
    assert len(fake_provider.chat_calls) == 0

    blank_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": blank_doc["id"]},
    )
    assert blank_res.status_code == 400


def test_borderless_table_requires_byok_and_structures_with_ai(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-ai@example.com")
    doc = _upload_pdf(client, headers, "borderless.pdf", _build_borderless_table_pdf())

    # Without BYOK, borderless candidate triggers clean 400 without calling provider
    missing_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert missing_res.status_code == 400
    assert len(fake_provider.chat_calls) == 0

    _save_byok(client, headers, "sk-test-borderless-key-99")
    res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert res.status_code == 200
    payload = res.json()

    assert payload["ai_assisted"] is True
    assert payload["model_used"] == fake_provider.llm_model
    assert payload["total_tables"] == 1
    assert fake_provider.received_api_keys == ["sk-test-borderless-key-99"]

    # Prompt safety: untrusted-data framing wraps document excerpt
    prompt_user_msg = fake_provider.chat_calls[0][1]["content"]
    assert "<document_excerpt" in prompt_user_msg

    # Invalid page number 999 was stripped
    tbl = payload["tables"][0]
    assert tbl["page_numbers"] == [1]
    assert tbl["extraction_method"] == "ai_assisted"
    assert tbl["rows"][0]["cells"] == ["Hosting", "$320.00", "Paid"]


def test_missing_headers_and_inconsistent_row_lengths_preserved(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-ragged@example.com")

    # 1. Native PDF vector grid with empty top header row works without BYOK
    headerless_doc = pymupdf.open()
    p1 = headerless_doc.new_page(width=595, height=842)
    _draw_grid_table(
        p1,
        x0=50,
        y0=90,
        col_widths=[140, 140],
        row_height=28,
        rows=[
            ["", ""],
            ["Alpha", "100"],
            ["Beta", "200"],
        ],
    )
    raw_hl = headerless_doc.tobytes()
    headerless_doc.close()
    uploaded_hl = _upload_pdf(client, headers, "headerless_grid.pdf", raw_hl)

    hl_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": uploaded_hl["id"]},
    )
    assert hl_res.status_code == 200
    hl_data = hl_res.json()
    assert hl_data["total_tables"] == 1
    assert hl_data["tables"][0]["extraction_method"] == "native_pdf"
    assert hl_data["tables"][0]["row_count"] >= 1
    assert len(fake_provider.chat_calls) == 0

    # 2. AI response with missing headers and inconsistent/ragged row lengths pads cleanly
    _save_byok(client, headers, "sk-test-ragged-rows")
    borderless = _upload_pdf(
        client, headers, "ragged_borderless.pdf", _build_borderless_table_pdf()
    )
    fake_provider.responses_queue.append(
        json.dumps(
            {
                "tables": [
                    {
                        "title": "Ragged Schedule",
                        "page_numbers": [1],
                        "headers": [],
                        "rows": [
                            {"cells": ["Item A", "$10", "Paid"]},
                            {"cells": ["Incomplete Row"]},
                        ],
                        "confidence": "medium",
                    }
                ],
                "insufficient_information": False,
            }
        )
    )
    rag_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": borderless["id"]},
    )
    assert rag_res.status_code == 200
    rag_tbl = rag_res.json()["tables"][0]
    assert rag_tbl["headers"] == []
    assert rag_tbl["column_count"] == 3
    assert rag_tbl["row_count"] == 2
    assert rag_tbl["rows"][1]["cells"] == ["Incomplete Row", "", ""]


def test_scanned_pdf_ocr_fallback_for_table_extraction(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-ocr@example.com")
    _save_byok(client, headers, "sk-test-ocr-table-key")
    doc = _upload_pdf(client, headers, "scanned_invoice.pdf", _build_scanned_table_pdf())

    fake_provider.responses_queue.append(
        json.dumps(
            {
                "tables": [
                    {
                        "title": "Invoice Summary",
                        "page_numbers": [1],
                        "headers": ["Item", "Amount"],
                        "rows": [{"cells": ["Hosting", "320.00 USD"]}],
                        "confidence": "medium",
                    }
                ],
                "insufficient_information": False,
            }
        )
    )

    res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["ocr_pages_count"] == 1
    assert payload["digital_pages_count"] == 0
    assert payload["ai_assisted"] is True
    assert payload["total_tables"] == 1
    assert payload["tables"][0]["extraction_source"] == "ocr"
    assert payload["tables"][0]["extraction_method"] == "ocr"


def test_multipage_continuation_merging_and_duplicate_deduplication(
    tables_client: tuple[TestClient, FakeTablesProvider],
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-merge@example.com")
    doc = _upload_pdf(
        client, headers, "annual_ledger.pdf", _build_multipage_continuation_pdf()
    )

    res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert res.status_code == 200
    payload = res.json()

    # Consecutive pages with matching headers merged into 1 table
    assert payload["total_tables"] == 1
    merged = payload["tables"][0]
    assert merged["page_numbers"] == [1, 2]
    assert merged["merged_across_pages"] is True
    assert merged["row_count"] == 4
    assert [r["row_index"] for r in merged["rows"]] == [0, 1, 2, 3]
    assert [r["cells"][0] for r in merged["rows"]] == ["D-01", "D-02", "D-03", "D-04"]

    # Unrelated non-matching tables on consecutive pages are NOT forced into a merge
    unrelated_doc = pymupdf.open()
    up1 = unrelated_doc.new_page(width=595, height=842)
    _draw_grid_table(
        up1,
        x0=50,
        y0=90,
        col_widths=[140, 140],
        row_height=28,
        rows=[["Employee", "Role"], ["Sam", "Engineer"]],
    )
    up2 = unrelated_doc.new_page(width=595, height=842)
    _draw_grid_table(
        up2,
        x0=50,
        y0=90,
        col_widths=[120, 120, 120],
        row_height=28,
        rows=[["Asset", "Site", "Cost"], ["Laptop", "HQ", "$1,500"]],
    )
    raw_unrel = unrelated_doc.tobytes()
    unrelated_doc.close()
    unrel_uploaded = _upload_pdf(client, headers, "unrelated_pages.pdf", raw_unrel)
    unrel_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": unrel_uploaded["id"]},
    )
    assert unrel_res.status_code == 200
    unrel_data = unrel_res.json()
    assert unrel_data["total_tables"] == 2
    assert all(t["merged_across_pages"] is False for t in unrel_data["tables"])

    # Also verify duplicate signature deduplication directly on helper
    merged_item = ExtractedTableItem(**merged)
    dup_res = ai_intelligence_service._merge_and_dedupe_tables(
        [merged_item, merged_item],
        valid_page_sources={1: "digital_text", 2: "digital_text"},
    )
    assert len(dup_res) == 1
    assert len(fake_provider.chat_calls) == 0


def test_invalid_ai_json_provider_errors_truncation_and_rate_limit(
    tables_client: tuple[TestClient, FakeTablesProvider],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, fake_provider = tables_client
    headers = _auth_headers(client, "tbl-err@example.com")
    _save_byok(client, headers, "sk-test-tbl-errors")
    doc = _upload_pdf(client, headers, "borderless.pdf", _build_borderless_table_pdf())

    # 1. Invalid JSON -> 502 (never fabricate rows)
    fake_provider.responses_queue.append("not valid json {{{")
    res_bad_json = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": doc["id"]},
    )
    assert res_bad_json.status_code == 502

    # 2. Provider auth/rate/timeout mapping
    fake_provider.next_error = AIProviderAuthError("Invalid key")
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 502
    )

    fake_provider.next_error = AIProviderRateLimitError("Rate limited")
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 429
    )

    fake_provider.next_error = AIProviderTimeoutError("Timed out")
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 504
    )

    # 3. Large-document truncation notice when batches exceed cap
    big_doc = pymupdf.open()
    for page_idx in range(1, 5):
        p = big_doc.new_page(width=595, height=842)
        p.insert_text(
            (50, 80),
            (
                f"Page {page_idx} Schedule\n"
                "ColA          ColB          ColC\n"
                f"Val{page_idx}A       Val{page_idx}B       100.00\n"
                f"Val{page_idx}C       Val{page_idx}D       200.00\n"
            ),
            fontsize=11,
        )
    big_bytes = big_doc.tobytes()
    big_doc.close()
    big_uploaded = _upload_pdf(client, headers, "many_pages.pdf", big_bytes)

    monkeypatch.setattr(ai_intelligence_service, "MAX_BATCH_INPUT_CHARS", 120)
    monkeypatch.setattr(ai_intelligence_service, "MAX_SUMMARY_BATCHES", 2)
    fake_provider.responses_queue.extend(
        [
            json.dumps(
                {
                    "tables": [
                        {
                            "title": "Sampled Table A",
                            "page_numbers": [1],
                            "headers": ["ColA", "ColB"],
                            "rows": [{"cells": ["Val1A", "Val1B"]}],
                            "confidence": "medium",
                        }
                    ]
                }
            ),
            json.dumps({"tables": []}),
        ]
    )
    trunc_res = client.post(
        "/api/v1/ai-intelligence/extract-tables",
        headers=headers,
        json={"document_id": big_uploaded["id"]},
    )
    assert trunc_res.status_code == 200
    trunc_data = trunc_res.json()
    assert trunc_data["truncated"] is True
    assert len(trunc_data["warnings"]) >= 1

    # 4. Shared AI rate limiter enforcement -> 429
    monkeypatch.setattr(settings, "AI_CHAT_RATE_LIMIT_REQUESTS", 1)
    ai_chat_service.ai_chat_rate_limiter.clear_all()
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/v1/ai-intelligence/extract-tables",
            headers=headers,
            json={"document_id": doc["id"]},
        ).status_code
        == 429
    )
