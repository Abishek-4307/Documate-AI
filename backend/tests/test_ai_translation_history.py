"""Backend tests for Phase 13 Task 8: Persistent Translation History & Preferences."""

from collections.abc import Generator
import json
from pathlib import Path
import uuid

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import pymupdf
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.repositories.translation_history_repository import TranslationHistoryRepository
from app.services import ai_chat_service
from app.services.ai_provider import (
    AIProviderRateLimitError,
    BaseAIProvider,
    ChatCompletionResult,
    EmbeddingBatchResult,
)
from main import app

TEST_SECRET_KEY = "test-only-translation-history-secret-do-not-use-prod"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


class FakeHistoryAiProvider(BaseAIProvider):
    """Mocked AI provider for translation, contextual, and cross-language history tests."""

    def __init__(self) -> None:
        self.provider_name = "openai"
        self.llm_model = "gpt-4o-mini-history-test"
        self.embedding_model = "text-embedding-3-small-test"
        self.received_api_keys: list[str] = []
        self.chat_calls: list[list[dict[str, str]]] = []
        self.responses_queue: list[str] = []
        self.next_error: Exception | None = None

    def bind_key(self, api_key: str) -> "FakeHistoryAiProvider":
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
            return ChatCompletionResult(content=self.responses_queue.pop(0), model=self.llm_model)
        raise AssertionError("FakeHistoryAiProvider responses_queue was exhausted unexpectedly.")


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture
def history_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[tuple[TestClient, FakeHistoryAiProvider], None, None]:
    fake_provider = FakeHistoryAiProvider()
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
            "full_name": "History Tester",
            "email": email,
            "password": pw,
            "confirm_password": pw,
        },
    )
    res = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _save_byok(
    client: TestClient,
    headers: dict[str, str],
    key: str = "sk-test-history-byok-secret-9999",
) -> None:
    res = client.put("/api/v1/ai-chat/config", headers=headers, json={"api_key": key})
    assert res.status_code == 200


def _upload_pdf(client: TestClient, headers: dict[str, str], filename: str, text: str) -> dict:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    if text:
        page.insert_textbox(pymupdf.Rect(40, 40, 555, 800), text, fontsize=11)
    try:
        raw = doc.tobytes()
    finally:
        doc.close()

    res = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert res.status_code == 201
    return res.json()


def _lang_detect(code: str = "en") -> str:
    return json.dumps(
        {
            "primary_language_code": code,
            "detected_languages": [{"code": code, "confidence": 0.94}],
            "is_mixed_language": False,
            "ambiguous": False,
            "note": "Detected cleanly.",
        }
    )


def _translation_batch_json(translated_text: str) -> str:
    return json.dumps(
        {
            "segments": [
                {
                    "page_number": 1,
                    "segment_index": 0,
                    "translated_text": translated_text,
                    "uncertain_phrases": [],
                    "untranslated_segments": [],
                }
            ]
        }
    )


def _contextual_json(*, invalid_page: int | None = None) -> str:
    refs = [1, invalid_page] if invalid_page else [1]
    return json.dumps(
        {
            "overall_summary": "Strategic clean-energy policy memorandum.",
            "document_purpose": {
                "primary_intent": "Outline phased grid storage deployment.",
                "secondary_intents": [],
                "communication_purpose": "analytical",
                "context_type": "Energy Policy",
                "background_context": [
                    {"statement": "Summer peak loads exceeded 90%.", "basis": "explicit", "page_references": refs}
                ],
            },
            "section_relationships": [],
            "key_arguments": [],
            "conclusions": [{"statement": "Phase 1 storage starts 2027.", "basis": "explicit", "page_references": [1]}],
            "main_themes": [],
            "secondary_themes": [],
            "recurring_topics": ["Grid storage"],
            "theme_connections": [],
            "thematic_progression": "",
            "tone_and_style": {
                "overall_tone": "Formal",
                "formality": "formal",
                "technical_complexity": "moderate",
                "writing_style": "Policy brief",
                "communication_purpose": "analytical",
                "intended_audience": {
                    "description": "Utility regulators",
                    "inferred_characteristics": ["Technical literacy"],
                    "inference_basis": "Policy terms",
                    "reasonably_inferable": True,
                },
            },
            "assumptions": [],
            "evidence_gaps": [],
            "contradictions": [],
            "unanswered_questions": [],
            "ambiguous_statements": [],
            "rhetorical_signals": [],
            "supporting_quotations": [],
            "page_references": [{"page_number": 1, "note": "Main brief"}],
            "uncertainty_indicators": [],
        }
    )


def _cross_json(doc_a_id: str, doc_b_id: str) -> str:
    return json.dumps(
        {
            "overall_summary": "Comparison across both policy documents.",
            "shared_themes": [],
            "unique_themes": [],
            "similarities": [],
            "differences": [],
            "agreements": [],
            "disagreements": [],
            "potential_contradictions": [],
            "terminology_differences": [],
            "missing_information": [],
            "document_conclusions": [],
            "combined_conclusions": [
                {
                    "statement": "Both documents support renewable transition.",
                    "basis": "explicit",
                    "confidence": "high",
                    "citations": [
                        {"document_id": doc_a_id, "page_references": [1]},
                        {"document_id": doc_b_id, "page_references": [1]},
                    ],
                }
            ],
            "supporting_quotations": [],
            "page_references": [
                {"document_id": doc_a_id, "page_number": 1},
                {"document_id": doc_b_id, "page_number": 1},
            ],
            "confidence_indicators": [],
            "uncertainty_indicators": [],
        }
    )


def test_history_auth_isolation_validation_and_missing_records(
    history_client: tuple[TestClient, FakeHistoryAiProvider],
) -> None:
    client, _ = history_client

    # Unauthorized checks across all 6 history/preferences endpoints
    client.cookies.clear()
    fake_id = "00000000-0000-0000-0000-000000000001"
    assert client.get("/api/v1/ai-translation/history/preferences").status_code == 401
    assert client.put("/api/v1/ai-translation/history/preferences", json={"history_enabled": False}).status_code == 401
    assert client.get("/api/v1/ai-translation/history").status_code == 401
    assert client.get(f"/api/v1/ai-translation/history/{fake_id}").status_code == 401
    assert client.delete(f"/api/v1/ai-translation/history/{fake_id}").status_code == 401
    assert client.delete("/api/v1/ai-translation/history").status_code == 401

    headers_a = _auth_headers(client, "hist_a@example.com")
    headers_b = _auth_headers(client, "hist_b@example.com")

    # Invalid UUID and missing record checks
    assert client.get("/api/v1/ai-translation/history/not-a-valid-uuid", headers=headers_a).status_code == 422
    assert client.get(f"/api/v1/ai-translation/history/{uuid.uuid4()}", headers=headers_a).status_code == 404
    assert client.delete(f"/api/v1/ai-translation/history/{uuid.uuid4()}", headers=headers_a).status_code == 404

    # Preference defaults to enabled for User B too
    pref_b = client.get("/api/v1/ai-translation/history/preferences", headers=headers_b)
    assert pref_b.status_code == 200
    assert pref_b.json()["history_enabled"] is True


def test_history_recording_all_operations_pagination_filtering_restore_and_deletion(
    history_client: tuple[TestClient, FakeHistoryAiProvider],
) -> None:
    client, provider = history_client
    headers_a = _auth_headers(client, "hist_full_a@example.com")
    headers_b = _auth_headers(client, "hist_full_b@example.com")
    secret_key = "sk-test-never-store-in-history-8888"
    _save_byok(client, headers_a, secret_key)

    doc1 = _upload_pdf(
        client,
        headers_a,
        "energy_plan.pdf",
        "Regional grid storage plan for 2027 expansion across municipal substations.",
    )
    doc2 = _upload_pdf(
        client,
        headers_a,
        "tariffs_es.pdf",
        "Plan de tarifas industriales para redes solares regionales antes de 2030.",
    )

    # 1. Translation recorded
    provider.responses_queue = [
        _lang_detect("en"),
        _translation_batch_json("Plan de almacenamiento de red regional para expansión 2027."),
    ]
    tr_res = client.post(
        "/api/v1/ai-translation/translate",
        headers=headers_a,
        json={"document_id": doc1["id"], "target_language": "es", "tone": "formal"},
    )
    assert tr_res.status_code == 200
    tr_payload = tr_res.json()

    # 2. Translated PDF generation recorded
    pdf_res = client.post(
        "/api/v1/ai-translation/generate-pdf",
        headers=headers_a,
        json={"translation": tr_payload, "output_format": "translated_only"},
    )
    assert pdf_res.status_code == 201
    gen_doc_id = pdf_res.json()["document"]["id"]

    # 3. Contextual analysis with partial result (hallucinated page 99 stripped -> partial)
    provider.responses_queue = [_lang_detect("en"), _contextual_json(invalid_page=99)]
    ctx_res = client.post(
        "/api/v1/ai-translation/contextual-analysis",
        headers=headers_a,
        json={"document_id": doc1["id"], "analysis_language": "en"},
    )
    assert ctx_res.status_code == 200
    assert ctx_res.json()["completeness_status"] == "partial"

    # 4. Cross-language analysis recorded
    provider.responses_queue = [_lang_detect("en"), _lang_detect("es"), _cross_json(doc1["id"], doc2["id"])]
    cross_res = client.post(
        "/api/v1/ai-translation/cross-language-analysis",
        headers=headers_a,
        json={"document_ids": [doc1["id"], doc2["id"]], "analysis_language": "en"},
    )
    assert cross_res.status_code == 200

    # List & pagination & sorting
    page1 = client.get("/api/v1/ai-translation/history?page=1&page_size=2&sort_order=desc", headers=headers_a)
    assert page1.status_code == 200
    p1_body = page1.json()
    assert p1_body["total"] == 4
    assert p1_body["total_pages"] == 2
    assert len(p1_body["items"]) == 2
    assert p1_body["history_enabled"] is True

    page2 = client.get("/api/v1/ai-translation/history?page=2&page_size=2&sort_order=desc", headers=headers_a)
    assert page2.status_code == 200
    assert len(page2.json()["items"]) == 2

    # Filter by operation_type
    ctx_list = client.get("/api/v1/ai-translation/history?operation_type=contextual_analysis", headers=headers_a).json()
    assert ctx_list["total"] == 1
    assert ctx_list["items"][0]["status"] == "partial"

    # Filter by document_id finds single-doc AND cross-language involving doc2
    doc2_list = client.get(f"/api/v1/ai-translation/history?document_id={doc2['id']}", headers=headers_a).json()
    assert doc2_list["total"] == 1
    assert doc2_list["items"][0]["operation_type"] == "cross_language_analysis"

    # Cross-user isolation: User B sees 0 records, gets 404 accessing User A's record,
    # and User B clearing history or toggling preferences does NOT affect User A
    assert client.get("/api/v1/ai-translation/history", headers=headers_b).json()["total"] == 0
    assert (
        client.put(
            "/api/v1/ai-translation/history/preferences",
            headers=headers_b,
            json={"history_enabled": False},
        ).status_code
        == 200
    )
    assert client.get("/api/v1/ai-translation/history/preferences", headers=headers_a).json()["history_enabled"] is True
    assert client.delete("/api/v1/ai-translation/history", headers=headers_b).json()["deleted_count"] == 0
    assert client.get("/api/v1/ai-translation/history", headers=headers_a).json()["total"] == 4

    tr_hist_id = client.get("/api/v1/ai-translation/history?operation_type=translation", headers=headers_a).json()["items"][0]["id"]
    assert client.get(f"/api/v1/ai-translation/history/{tr_hist_id}", headers=headers_b).status_code == 404
    assert client.delete(f"/api/v1/ai-translation/history/{tr_hist_id}", headers=headers_b).status_code == 404

    # Verify sort_order asc vs desc produces opposite ordering
    asc_ids = [
        item["id"]
        for item in client.get("/api/v1/ai-translation/history?page_size=10&sort_order=asc", headers=headers_a).json()["items"]
    ]
    desc_ids = [
        item["id"]
        for item in client.get("/api/v1/ai-translation/history?page_size=10&sort_order=desc", headers=headers_a).json()["items"]
    ]
    assert asc_ids == list(reversed(desc_ids))

    # Restore saved result WITHOUT calling AI provider again
    calls_before_restore = len(provider.chat_calls)
    detail_tr = client.get(f"/api/v1/ai-translation/history/{tr_hist_id}", headers=headers_a)
    assert detail_tr.status_code == 200
    d_body = detail_tr.json()
    assert d_body["result"]["target_language"]["code"] == "es"
    assert d_body["source_document_available"] is True
    assert len(provider.chat_calls) == calls_before_restore
    assert secret_key not in json.dumps(d_body)

    # Deleted generated PDF & deleted source PDF handled gracefully without stale links
    pdf_hist_id = client.get("/api/v1/ai-translation/history?operation_type=translated_pdf", headers=headers_a).json()["items"][0]["id"]
    assert client.get(f"/api/v1/ai-translation/history/{pdf_hist_id}", headers=headers_a).json()["translated_document_available"] is True

    assert client.delete(f"/api/v1/documents/{gen_doc_id}", headers=headers_a).status_code == 200
    after_gen_del = client.get(f"/api/v1/ai-translation/history/{pdf_hist_id}", headers=headers_a).json()
    assert after_gen_del["translated_document_available"] is False
    assert after_gen_del["translated_document_id"] is None
    assert after_gen_del["download_url"] is None
    assert after_gen_del["result"]["download_url"] is None
    assert after_gen_del["result"]["document"] is None
    assert any("deleted" in w.lower() for w in after_gen_del["availability_warnings"])

    assert client.delete(f"/api/v1/documents/{doc2['id']}", headers=headers_a).status_code == 200
    cross_hist_id = doc2_list["items"][0]["id"]
    after_src_del = client.get(f"/api/v1/ai-translation/history/{cross_hist_id}", headers=headers_a).json()
    assert after_src_del["source_document_available"] is True  # doc1 still exists
    assert len(after_src_del["available_document_ids"]) == 1
    assert any("deleted" in w.lower() for w in after_src_del["availability_warnings"])

    # Delete sole remaining source document doc1 -> single-doc translation detail degrades gracefully
    assert client.delete(f"/api/v1/documents/{doc1['id']}", headers=headers_a).status_code == 200
    after_sole_del = client.get(f"/api/v1/ai-translation/history/{tr_hist_id}", headers=headers_a).json()
    assert after_sole_del["source_document_available"] is False
    assert after_sole_del["document_id"] is None
    assert any("no longer available" in w.lower() for w in after_sole_del["availability_warnings"])

    # Delete one item & clear all remaining items cleanly
    del_one = client.delete(f"/api/v1/ai-translation/history/{tr_hist_id}", headers=headers_a)
    assert del_one.status_code == 200
    assert del_one.json()["deleted_count"] == 1
    assert client.get(f"/api/v1/ai-translation/history/{tr_hist_id}", headers=headers_a).status_code == 404

    clear_all = client.delete("/api/v1/ai-translation/history", headers=headers_a)
    assert clear_all.status_code == 200
    assert clear_all.json()["deleted_count"] == 3
    assert client.get("/api/v1/ai-translation/history", headers=headers_a).json()["total"] == 0


def test_history_preferences_toggle_failed_recording_and_db_failure_handling(
    history_client: tuple[TestClient, FakeHistoryAiProvider],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, provider = history_client
    headers = _auth_headers(client, "hist_pref@example.com")
    _save_byok(client, headers, "sk-test-secret-pref-5555")

    doc = _upload_pdf(
        client,
        headers,
        "pref_brief.pdf",
        "Municipal solar capacity deployment timeline for northern industrial zones.",
    )

    # 1. Failed AI operation recorded cleanly without leaking secret key
    provider.responses_queue = [_lang_detect("en")]
    provider.next_error = AIProviderRateLimitError("Upstream limit hit for key sk-test-secret-pref-5555.")
    fail_res = client.post(
        "/api/v1/ai-translation/translate",
        headers=headers,
        json={"document_id": doc["id"], "target_language": "es"},
    )
    assert fail_res.status_code == 429

    hist_after_fail = client.get("/api/v1/ai-translation/history", headers=headers).json()
    assert hist_after_fail["total"] == 1
    assert hist_after_fail["items"][0]["status"] == "failed"
    assert hist_after_fail["items"][0]["has_result"] is False
    assert "sk-test-secret-pref-5555" not in (hist_after_fail["items"][0]["error_message"] or "")

    # 2. Disable history recording -> existing record remains, operations still succeed, no new records written
    upd_off = client.put(
        "/api/v1/ai-translation/history/preferences",
        headers=headers,
        json={"history_enabled": False},
    )
    assert upd_off.status_code == 200
    assert upd_off.json()["history_enabled"] is False
    assert "existing saved records remain available" in upd_off.json()["retention_note"].lower()

    provider.responses_queue = [
        _lang_detect("en"),
        _translation_batch_json("Calendario de capacidad solar municipal."),
    ]
    tr_ok = client.post(
        "/api/v1/ai-translation/translate",
        headers=headers,
        json={"document_id": doc["id"], "target_language": "es"},
    )
    assert tr_ok.status_code == 200

    provider.responses_queue = [_lang_detect("en"), _contextual_json()]
    ctx_ok = client.post(
        "/api/v1/ai-translation/contextual-analysis",
        headers=headers,
        json={"document_id": doc["id"], "analysis_language": "en"},
    )
    assert ctx_ok.status_code == 200

    # Existing failed record stays (total == 1); no new entries added while disabled
    assert client.get("/api/v1/ai-translation/history", headers=headers).json()["total"] == 1

    # 3. Re-enable history -> new operations record again
    upd_on = client.put(
        "/api/v1/ai-translation/history/preferences",
        headers=headers,
        json={"history_enabled": True},
    )
    assert upd_on.status_code == 200
    assert upd_on.json()["history_enabled"] is True

    provider.responses_queue = [_lang_detect("en"), _contextual_json()]
    assert (
        client.post(
            "/api/v1/ai-translation/contextual-analysis",
            headers=headers,
            json={"document_id": doc["id"], "analysis_language": "en"},
        ).status_code
        == 200
    )
    assert client.get("/api/v1/ai-translation/history", headers=headers).json()["total"] == 2

    # 4. Database failure handling:
    # (a) DB failure during recording does NOT crash translation endpoint
    def boom_create(*args, **kwargs):
        raise SQLAlchemyError("Simulated write outage")

    monkeypatch.setattr(TranslationHistoryRepository, "create_record", boom_create)
    provider.responses_queue = [
        _lang_detect("en"),
        _translation_batch_json("Calendario solar resiliency."),
    ]
    still_ok = client.post(
        "/api/v1/ai-translation/translate",
        headers=headers,
        json={"document_id": doc["id"], "target_language": "es"},
    )
    assert still_ok.status_code == 200

    # (b) DB failure on direct history list & detail endpoints return sanitized HTTP 500
    def boom_list(*args, **kwargs):
        raise SQLAlchemyError("Simulated read outage")

    monkeypatch.setattr(TranslationHistoryRepository, "list_by_user", boom_list)
    db_err = client.get("/api/v1/ai-translation/history", headers=headers)
    assert db_err.status_code == 500
    assert "simulated" not in db_err.json()["detail"].lower()

    def boom_detail(*args, **kwargs):
        raise SQLAlchemyError("Simulated detail outage")

    monkeypatch.setattr(TranslationHistoryRepository, "get_by_id_for_user", boom_detail)
    detail_err = client.get(f"/api/v1/ai-translation/history/{uuid.uuid4()}", headers=headers)
    assert detail_err.status_code == 500
    assert "simulated" not in detail_err.json()["detail"].lower()
