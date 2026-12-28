"""Comprehensive backend tests for Phase 14 Task 5 AI Workflow Automation Engine."""

from collections.abc import Generator
import hashlib
import io
import json
import math
from pathlib import Path
import uuid

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import pymupdf
from pypdf import PdfReader
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.services import ai_chat_service
from app.services.ai_provider import (
    AIProviderUnavailableError,
    BaseAIProvider,
    ChatCompletionResult,
    EmbeddingBatchResult,
)
from app.services.ai_reasoning_engine import reasoning_execution_coordinator
from app.services.ai_workflow_service import (
    workflow_cancellation_registry,
    workflow_concurrency_coordinator,
)
from main import app

TEST_SECRET_KEY = "test-only-ai-workflows-secret-do-not-use-in-production-9876"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


def _wf_embedding(text: str) -> list[float]:
    lowered = text.lower()
    dims = [
        float(sum(kw in lowered for kw in ("revenue", "financial", "margin", "profit", "q4"))),
        float(sum(kw in lowered for kw in ("risk", "supply", "delay", "challenge", "shortage"))),
        float(sum(kw in lowered for kw in ("market", "opportunity", "growth", "strategy", "expansion"))),
        float(sum(kw in lowered for kw in ("compliance", "policy", "security", "audit", "governance"))),
    ]
    if sum(dims) == 0.0:
        return [0.0, 0.0, 0.0, 0.0, 1.0]
    vec = dims + [0.0]
    norm = math.sqrt(sum(v * v for v in vec))
    return [v / norm for v in vec]


class ScriptedWorkflowAIProvider(BaseAIProvider):
    """Fake OpenAI-compatible provider supporting standard RAG, deep reasoning, and PDF report synthesis."""

    def __init__(self) -> None:
        self.provider_name = "openai"
        self.llm_model = "gpt-4o-mini-workflow-test"
        self.embedding_model = "text-embedding-3-small-workflow-test"
        self.received_api_keys: list[str] = []
        self.chat_calls: list[list[dict[str, str]]] = []
        self.scripted_chat_outputs: list[str | Exception] = []
        self.on_chat_call: callable | None = None

    def bind_key(self, api_key: str) -> "ScriptedWorkflowAIProvider":
        self.received_api_keys.append(api_key)
        return self

    async def generate_embeddings(self, texts: list[str]) -> EmbeddingBatchResult:
        return EmbeddingBatchResult(
            vectors=[_wf_embedding(t) for t in texts],
            model=self.embedding_model,
            dimensions=5,
            total_tokens=len(texts) * 10,
        )

    async def generate_chat_completion(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
        json_mode: bool = False,
    ) -> ChatCompletionResult:
        self.chat_calls.append(messages)
        if self.on_chat_call is not None:
            self.on_chat_call(messages)

        if self.scripted_chat_outputs:
            nxt = self.scripted_chat_outputs.pop(0)
            if isinstance(nxt, Exception):
                raise nxt
            return ChatCompletionResult(content=nxt, model=self.llm_model)

        sys_prompt = messages[0]["content"].lower()
        user_prompt = messages[-1]["content"]

        # Report planner call
        if "blueprint planner" in sys_prompt:
            return ChatCompletionResult(
                content=json.dumps(
                    {
                        "report_purpose": "Synthesize multi-document workflow findings.",
                        "intended_audience": "Executive Leadership",
                        "report_title": "Automated Workflow Synthesis Report",
                        "subtitle": "Multi-Document Intelligence Brief",
                        "requires_comparison_table": True,
                        "sections": [
                            {
                                "id": "sec_1",
                                "title": "Financial & Growth Metrics",
                                "purpose": "Summarize Q4 revenue and growth outcomes.",
                                "query": "Q4 revenue financial margin growth strategy",
                                "include_table": True,
                                "include_list": True,
                            },
                            {
                                "id": "sec_2",
                                "title": "Operational Risks & Governance",
                                "purpose": "Examine supply chain risks and compliance controls.",
                                "query": "Supply chain risk delay compliance governance",
                                "include_table": False,
                                "include_list": True,
                            },
                        ],
                    }
                ),
                model=self.llm_model,
            )

        # Deep reasoning question decomposer
        if "decomposition planner" in sys_prompt:
            return ChatCompletionResult(
                content=json.dumps(
                    {
                        "question_complexity": "complex",
                        "requires_comparison": True,
                        "requires_summarization": False,
                        "requires_contradiction_check": True,
                        "requires_trend_analysis": False,
                        "dimensions": ["Financials", "Risks"],
                        "sub_questions": [
                            {
                                "id": "q1",
                                "question": "What are the Q4 financial revenue and margin figures?",
                                "purpose": "Extract financial metrics.",
                                "category": "fact_extraction",
                                "depends_on": [],
                            },
                            {
                                "id": "q2",
                                "question": "What operational risks and compliance issues appear?",
                                "purpose": "Compare operational constraints.",
                                "category": "comparison",
                                "depends_on": ["q1"],
                            },
                        ],
                    }
                ),
                model=self.llm_model,
            )

        # Deep reasoning evidence evaluator
        if "evidence evaluator" in sys_prompt:
            return ChatCompletionResult(
                content=json.dumps(
                    {
                        "coverage_status": "sufficient",
                        "supported_findings": [
                            {
                                "claim": "Revenue increased while regional supply delays occurred.",
                                "status": "supported",
                                "source_documents": ["report_a.pdf", "report_b.pdf"],
                            }
                        ],
                        "partially_supported_findings": [],
                        "conflicting_findings": [],
                        "unsupported_assumptions": [],
                        "missing_information": [],
                        "follow_up_queries": [],
                    }
                ),
                model=self.llm_model,
            )

        # Extract valid ref_ids from evidence prompt
        refs: list[int] = []
        pos = 0
        while True:
            idx = user_prompt.find('ref_id="', pos)
            if idx == -1:
                break
            start = idx + 8
            end = user_prompt.find('"', start)
            if end != -1:
                refs.append(int(user_prompt[start:end]))
            pos = start

        # Report generation final synthesis JSON
        if "planned outline:" in user_prompt.lower() and "report type:" in user_prompt.lower():
            return ChatCompletionResult(
                content=json.dumps(
                    {
                        "title": "Automated Workflow Synthesis Report",
                        "subtitle": "Generated by Phase 14 Workflow Engine",
                        "executive_summary": "Combined workflow analysis confirms 18% Q4 revenue growth with identifiable supplier delays.",
                        "introduction": "Synthesized automatically across attached session PDFs.",
                        "sections": [
                            {
                                "title": "Financial & Growth Metrics",
                                "summary": "Revenue rose across enterprise accounts.",
                                "paragraphs": [
                                    "Financial reporting shows 18% Q4 revenue growth and expanded operating margins."
                                ],
                                "bullets": ["Q4 revenue reached $12.4M."],
                                "numbered_items": ["Expand resilient supplier capacity in Q1."],
                                "tables": [
                                    {
                                        "caption": "Cross-Document Comparison",
                                        "headers": ["Metric", "Report A", "Report B"],
                                        "rows": [
                                            ["Revenue Trend", "+18%", "+14%"],
                                            ["Supply Constraint", "Minimal", "Regional delay noted"],
                                        ],
                                    }
                                ],
                                "subsections": [],
                                "is_ai_interpretation": False,
                                "cited_ref_ids": refs[:2],
                            }
                        ],
                        "key_findings": ["Q4 revenue increased 18% YoY", "Regional supply delays need dual-sourcing"],
                        "recommendations": ["Qualify secondary suppliers before Q2"],
                        "limitations": [],
                        "conclusion": "Growth fundamentals remain strong once supplier resilience is addressed.",
                        "insufficient_evidence": False,
                        "cited_ref_ids": refs[:3],
                    }
                ),
                model=self.llm_model,
            )

        # Deep reasoning or standard research synthesis JSON
        return ChatCompletionResult(
            content=json.dumps(
                {
                    "answer": "Synthesized finding: Q4 revenue expanded 18% while regional supply chain delays created operational risk.",
                    "sections": [
                        {"title": "Summary", "content": "Q4 financial growth alongside supply chain risk."}
                    ],
                    "cited_ref_ids": refs[:3],
                    "contradictions": [],
                    "evidence_gaps": [],
                    "insufficient_evidence": False,
                }
            ),
            model=self.llm_model,
        )


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(test_engine, "connect")
    def _enable_fk(dbapi_conn, _rec) -> None:
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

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
def workflow_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[tuple[TestClient, ScriptedWorkflowAIProvider], None, None]:
    provider = ScriptedWorkflowAIProvider()
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    monkeypatch.setattr(settings, "AI_ENCRYPTION_KEY", TEST_AI_ENCRYPTION_KEY)
    monkeypatch.setattr(settings, "AI_LLM_MODEL", provider.llm_model)
    monkeypatch.setattr(settings, "AI_EMBEDDING_MODEL", provider.embedding_model)
    monkeypatch.setattr(settings, "AI_EMBEDDING_DIMENSIONS", 5)
    monkeypatch.setattr(
        ai_chat_service,
        "get_ai_provider",
        lambda *, api_key: provider.bind_key(api_key),
    )

    token_revocation_store.clear()
    login_rate_limiter.clear_all()
    ai_chat_service.ai_chat_rate_limiter.clear_all()
    reasoning_execution_coordinator._active.clear()
    workflow_concurrency_coordinator.clear_all()
    workflow_cancellation_registry._cancelled.clear()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, provider
    app.dependency_overrides.clear()


def _create_pdf_bytes(pages: list[str]) -> bytes:
    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page()
        if text:
            page.insert_text((50, 72), text, fontsize=11)
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pw = "StrongPass123!"
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Workflow Tester", "email": email, "password": pw, "confirm_password": pw},
    )
    assert reg.status_code == 201, reg.text
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert login.status_code == 200
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _set_byok_key(client: TestClient, headers: dict[str, str], raw_key: str) -> None:
    res = client.put("/api/v1/ai-chat/config", headers=headers, json={"api_key": raw_key})
    assert res.status_code == 200, res.text


def _upload_pdf(
    client: TestClient,
    headers: dict[str, str],
    filename: str,
    pages: list[str],
) -> tuple[str, bytes]:
    raw = _create_pdf_bytes(pages)
    res = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert res.status_code == 201, res.text
    return res.json()["id"], raw


def _create_session(
    client: TestClient,
    headers: dict[str, str],
    doc_ids: list[str],
    title: str = "Workflow Research Workspace",
) -> str:
    res = client.post(
        "/api/v1/ai-research/sessions",
        headers=headers,
        json={"title": title, "document_ids": doc_ids},
    )
    assert res.status_code == 201, res.text
    return res.json()["session"]["id"]


def _sample_six_step_payload() -> dict:
    return {
        "name": "Full Research Pipeline",
        "description": "Indexes PDFs, analyzes findings, runs Q&A, deep reasoning, comparison, and report synthesis.",
        "configuration": {"stop_on_failure": True, "max_retries": 1},
        "is_enabled": True,
        "steps": [
            {
                "step_key": "index_docs",
                "step_order": 1,
                "step_type": "document_indexing",
                "name": "Index PDFs",
                "configuration": {"ocr_language": "eng", "force_reindex": False},
                "depends_on": [],
            },
            {
                "step_key": "analyze_docs",
                "step_order": 2,
                "step_type": "document_analysis",
                "name": "Analyze Themes",
                "configuration": {"focus": "Extract Q4 revenue and risk drivers."},
                "depends_on": ["index_docs"],
            },
            {
                "step_key": "qa_step",
                "step_order": 3,
                "step_type": "research_qa",
                "name": "Research Q&A",
                "configuration": {"question": "What drove Q4 revenue growth?"},
                "depends_on": ["analyze_docs"],
            },
            {
                "step_key": "deep_step",
                "step_order": 4,
                "step_type": "deep_reasoning",
                "name": "Deep Reasoning",
                "configuration": {"question": "Evaluate revenue versus supply chain risks."},
                "depends_on": ["qa_step"],
            },
            {
                "step_key": "compare_step",
                "step_order": 5,
                "step_type": "document_comparison",
                "name": "Cross-Doc Comparison",
                "configuration": {"comparison_focus": "Compare financial and risk profiles across PDFs."},
                "depends_on": ["deep_step"],
            },
            {
                "step_key": "report_step",
                "step_order": 6,
                "step_type": "report_generation",
                "name": "Generate PDF Report",
                "configuration": {
                    "report_type": "comprehensive_research",
                    "instructions": "Produce an executive synthesis report with citations.",
                    "reasoning_mode": "deep",
                    "output_filename": "workflow_synthesis.pdf",
                },
                "depends_on": ["compare_step"],
            },
        ],
    }


def test_workflow_crud_enable_disable_and_validation(
    workflow_client: tuple[TestClient, ScriptedWorkflowAIProvider],
) -> None:
    client, _ = workflow_client
    headers = _auth_headers(client, "crud_owner@example.com")

    # Unauthenticated calls are rejected
    assert client.get("/api/v1/ai-workflows").status_code == 401
    assert client.get("/api/v1/ai-workflows/executions").status_code == 401

    # Reject forbidden credential keys in workflow/step config
    bad_cred = _sample_six_step_payload()
    bad_cred["steps"][0]["configuration"] = {"api_key": "sk-forbidden-secret"}
    assert client.post("/api/v1/ai-workflows", headers=headers, json=bad_cred).status_code == 422

    # Reject unsupported step_type
    bad_type = _sample_six_step_payload()
    bad_type["steps"][0]["step_type"] = "shell_exec"
    assert client.post("/api/v1/ai-workflows", headers=headers, json=bad_type).status_code == 422

    # Reject forward depends_on
    bad_dep = _sample_six_step_payload()
    bad_dep["steps"][0]["depends_on"] = ["analyze_docs"]
    assert client.post("/api/v1/ai-workflows", headers=headers, json=bad_dep).status_code == 422

    # Reject exceeding AI_WORKFLOW_MAX_STEPS
    too_many = {
        "name": "Too Many Steps",
        "steps": [
            {
                "step_key": f"s{i}",
                "step_order": i,
                "step_type": "document_indexing",
                "name": f"Step {i}",
                "configuration": {},
                "depends_on": [],
            }
            for i in range(1, settings.AI_WORKFLOW_MAX_STEPS + 2)
        ],
    }
    assert client.post("/api/v1/ai-workflows", headers=headers, json=too_many).status_code == 422

    # Create valid 6-step workflow
    create_res = client.post("/api/v1/ai-workflows", headers=headers, json=_sample_six_step_payload())
    assert create_res.status_code == 201, create_res.text
    wf = create_res.json()
    wf_id = wf["id"]
    assert wf["step_count"] == 6
    assert wf["is_enabled"] is True

    # List & filter
    list_res = client.get("/api/v1/ai-workflows", headers=headers, params={"is_enabled": True})
    assert list_res.status_code == 200
    assert list_res.json()["total"] == 1

    # Partial update (metadata + steps replacement)
    patch_res = client.patch(
        f"/api/v1/ai-workflows/{wf_id}",
        headers=headers,
        json={
            "name": "Updated Workflow Name",
            "steps": [
                {
                    "step_key": "idx_only",
                    "step_order": 1,
                    "step_type": "document_indexing",
                    "name": "Only Index",
                    "configuration": {"ocr_language": "eng"},
                    "depends_on": [],
                }
            ],
        },
    )
    assert patch_res.status_code == 200, patch_res.text
    assert patch_res.json()["name"] == "Updated Workflow Name"
    assert patch_res.json()["step_count"] == 1

    # Disable & enable
    dis = client.post(f"/api/v1/ai-workflows/{wf_id}/disable", headers=headers)
    assert dis.status_code == 200
    assert dis.json()["is_enabled"] is False

    doc1, _ = _upload_pdf(client, headers, "a.pdf", ["Q4 revenue financial report page 1"])
    doc2, _ = _upload_pdf(client, headers, "b.pdf", ["Supply chain risk assessment page 1"])
    sess_id = _create_session(client, headers, [doc1, doc2])

    exec_disabled = client.post(
        f"/api/v1/ai-workflows/{wf_id}/execute",
        headers=headers,
        json={"research_session_id": sess_id},
    )
    assert exec_disabled.status_code == 400

    en = client.post(f"/api/v1/ai-workflows/{wf_id}/enable", headers=headers)
    assert en.status_code == 200
    assert en.json()["is_enabled"] is True

    # Delete preserves PDFs & research session
    del_res = client.delete(f"/api/v1/ai-workflows/{wf_id}", headers=headers)
    assert del_res.status_code == 200
    assert client.get(f"/api/v1/ai-workflows/{wf_id}", headers=headers).status_code == 404
    assert client.get(f"/api/v1/ai-research/sessions/{sess_id}", headers=headers).status_code == 200


def test_full_six_step_workflow_execution_with_qa_isolation_and_context_passing(
    workflow_client: tuple[TestClient, ScriptedWorkflowAIProvider],
) -> None:
    client, provider = workflow_client
    headers = _auth_headers(client, "runner@example.com")
    user_api_key = "sk-workflow-secret-test-123456"
    _set_byok_key(client, headers, user_api_key)

    doc_a, bytes_a = _upload_pdf(
        client,
        headers,
        "report_a.pdf",
        ["Q4 financial revenue grew 18% with profit margin expansion across enterprise growth accounts."],
    )
    doc_b, bytes_b = _upload_pdf(
        client,
        headers,
        "report_b.pdf",
        ["Regional supply chain risk and delay challenges affected hardware shipments while compliance remained audit-ready."],
    )
    sess_id = _create_session(client, headers, [doc_a, doc_b], title="Q4 Executive Research")

    wf_res = client.post("/api/v1/ai-workflows", headers=headers, json=_sample_six_step_payload())
    assert wf_res.status_code == 201, wf_res.text
    wf_id = wf_res.json()["id"]

    exec_res = client.post(
        f"/api/v1/ai-workflows/{wf_id}/execute",
        headers=headers,
        json={"research_session_id": sess_id},
    )
    assert exec_res.status_code == 201, exec_res.text
    body = exec_res.json()

    assert body["status"] == "completed"
    assert body["total_steps"] == 6
    assert body["completed_steps"] == 6
    assert body["failed_steps"] == 0
    assert body["workflow_id"] == wf_id
    assert body["research_session_id"] == sess_id
    assert len(body["output_document_ids"]) == 1
    assert user_api_key not in exec_res.text
    assert all(k == user_api_key for k in provider.received_api_keys)

    step_statuses = [s["status"] for s in body["step_results"]]
    assert step_statuses == ["completed"] * 6

    report_step = body["step_results"][-1]
    assert report_step["step_type"] == "report_generation"
    assert report_step["generated_document_available"] is True
    out_doc_id = report_step["output_document_id"]
    assert out_doc_id == body["output_document_ids"][0]
    assert report_step["download_url"] == f"/api/v1/documents/{out_doc_id}/download"

    # Download generated PDF and verify real readable text
    dl = client.get(report_step["download_url"], headers=headers)
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF")
    reader = PdfReader(io.BytesIO(dl.content))
    assert len(reader.pages) >= 1
    extracted = "\n".join((p.extract_text() or "") for p in reader.pages)
    assert "Automated Workflow Synthesis Report" in extracted

    # Upstream context passed from prior steps into downstream prompts
    assert any("Prior workflow findings:" in msg[-1]["content"] for msg in provider.chat_calls)

    # Requirement 11: Interactive Q&A messages stay completely unpolluted (only report in /reports)
    qa_msgs = client.get(f"/api/v1/ai-research/sessions/{sess_id}/messages", headers=headers)
    assert qa_msgs.status_code == 200
    assert qa_msgs.json()["total"] == 0

    reports_list = client.get(f"/api/v1/ai-research/sessions/{sess_id}/reports", headers=headers)
    assert reports_list.status_code == 200
    assert reports_list.json()["total"] == 1

    # Original source PDFs remain byte-for-byte unchanged
    assert hashlib.sha256(client.get(f"/api/v1/documents/{doc_a}/download", headers=headers).content).digest() == hashlib.sha256(bytes_a).digest()
    assert hashlib.sha256(client.get(f"/api/v1/documents/{doc_b}/download", headers=headers).content).digest() == hashlib.sha256(bytes_b).digest()

    # Execution progress & history listing endpoints
    prog = client.get(f"/api/v1/ai-workflows/executions/{body['id']}/progress", headers=headers)
    assert prog.status_code == 200
    assert prog.json()["completed_steps"] == 6

    hist = client.get(
        "/api/v1/ai-workflows/executions",
        headers=headers,
        params={"workflow_id": wf_id, "status": "completed"},
    )
    assert hist.status_code == 200
    assert hist.json()["total"] == 1


def test_ownership_byok_missing_and_deleted_resource_lifecycle(
    workflow_client: tuple[TestClient, ScriptedWorkflowAIProvider],
) -> None:
    client, _ = workflow_client
    headers_a = _auth_headers(client, "owner_a@example.com")
    headers_b = _auth_headers(client, "owner_b@example.com")

    doc_a1, _ = _upload_pdf(client, headers_a, "a1.pdf", ["Financial growth report one"])
    doc_a2, _ = _upload_pdf(client, headers_a, "a2.pdf", ["Risk compliance report two"])
    doc_a_unattached, _ = _upload_pdf(client, headers_a, "a3.pdf", ["Separate unattached file"])
    doc_b1, _ = _upload_pdf(client, headers_b, "b1.pdf", ["Foreign user PDF"])

    sess_a = _create_session(client, headers_a, [doc_a1, doc_a2])

    wf_payload = {
        "name": "Short Pipeline",
        "steps": [
            {
                "step_key": "rep",
                "step_order": 1,
                "step_type": "report_generation",
                "name": "Synthesize",
                "configuration": {"instructions": "Summarize key points cleanly."},
                "depends_on": [],
            }
        ],
    }
    wf_a = client.post("/api/v1/ai-workflows", headers=headers_a, json=wf_payload).json()["id"]

    # Missing BYOK key -> clear HTTP 400
    no_key = client.post(
        f"/api/v1/ai-workflows/{wf_a}/execute",
        headers=headers_a,
        json={"research_session_id": sess_a},
    )
    assert no_key.status_code == 400

    _set_byok_key(client, headers_a, "sk-owner-a-key-123456")
    _set_byok_key(client, headers_b, "sk-owner-b-key-123456")

    # Cross-user access blocked (404)
    assert client.get(f"/api/v1/ai-workflows/{wf_a}", headers=headers_b).status_code == 404
    assert client.patch(f"/api/v1/ai-workflows/{wf_a}", headers=headers_b, json={"name": "Hack"}).status_code == 404
    assert client.delete(f"/api/v1/ai-workflows/{wf_a}", headers=headers_b).status_code == 404
    assert (
        client.post(
            f"/api/v1/ai-workflows/{wf_a}/execute",
            headers=headers_b,
            json={"research_session_id": sess_a},
        ).status_code
        == 404
    )

    # Foreign document_id rejected (404); unattached owned document rejected (400)
    assert (
        client.post(
            f"/api/v1/ai-workflows/{wf_a}/execute",
            headers=headers_a,
            json={"research_session_id": sess_a, "document_ids": [doc_b1]},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/ai-workflows/{wf_a}/execute",
            headers=headers_a,
            json={"research_session_id": sess_a, "document_ids": [doc_a_unattached]},
        ).status_code
        == 400
    )

    # Run workflow cleanly, then verify User B cannot inspect User A's execution or progress
    ex = client.post(
        f"/api/v1/ai-workflows/{wf_a}/execute",
        headers=headers_a,
        json={"research_session_id": sess_a},
    ).json()
    ex_id = ex["id"]
    out_doc_id = ex["output_document_ids"][0]
    assert client.get(f"/api/v1/ai-workflows/executions/{ex_id}", headers=headers_b).status_code == 404
    assert client.get(f"/api/v1/ai-workflows/executions/{ex_id}/progress", headers=headers_b).status_code == 404
    assert client.post(f"/api/v1/ai-workflows/executions/{ex_id}/cancel", headers=headers_b).status_code == 404

    # Delete workflow + generated PDF + session -> execution history stays intact with lifecycle-safe flags
    assert client.delete(f"/api/v1/ai-workflows/{wf_a}", headers=headers_a).status_code == 200
    assert client.delete(f"/api/v1/documents/{out_doc_id}", headers=headers_a).status_code == 200
    assert client.delete(f"/api/v1/ai-research/sessions/{sess_a}", headers=headers_a).status_code == 200

    hist_item = client.get(f"/api/v1/ai-workflows/executions/{ex_id}", headers=headers_a)
    assert hist_item.status_code == 200
    data = hist_item.json()
    assert data["workflow_id"] is None
    assert data["research_session_id"] is None
    assert data["session_available"] is False
    assert data["step_results"][0]["generated_document_available"] is False
    assert data["step_results"][0]["download_url"] is None
    assert len(data["availability_warnings"]) >= 1


def test_retries_failure_halting_comparison_validation_and_limits(
    workflow_client: tuple[TestClient, ScriptedWorkflowAIProvider],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, provider = workflow_client
    headers = _auth_headers(client, "limits@example.com")
    _set_byok_key(client, headers, "sk-limits-test-123456")

    doc1, _ = _upload_pdf(client, headers, "single.pdf", ["Q4 revenue increased 18%."])
    doc2, _ = _upload_pdf(client, headers, "second.pdf", ["Supply delays noted."])
    sess_two = _create_session(client, headers, [doc1, doc2], title="Two Doc Session")

    # 1. Transient retry recovers cleanly when max_retries=1
    retry_wf = client.post(
        "/api/v1/ai-workflows",
        headers=headers,
        json={
            "name": "Retry Pipeline",
            "configuration": {"stop_on_failure": True, "max_retries": 1},
            "steps": [
                {
                    "step_key": "qa_retry",
                    "step_order": 1,
                    "step_type": "research_qa",
                    "name": "Retryable Q&A",
                    "configuration": {"question": "What happened to Q4 revenue?"},
                    "depends_on": [],
                }
            ],
        },
    ).json()["id"]

    provider.scripted_chat_outputs = [
        AIProviderUnavailableError("Temporary upstream 503 overload"),
    ]
    retry_ex = client.post(
        f"/api/v1/ai-workflows/{retry_wf}/execute",
        headers=headers,
        json={"research_session_id": sess_two, "document_ids": [doc1]},
    )
    assert retry_ex.status_code == 201, retry_ex.text
    assert retry_ex.json()["status"] == "completed"
    assert retry_ex.json()["step_results"][0]["retry_count"] == 1

    # 2. document_comparison on single-PDF session fails cleanly & halts dependent step
    comp_wf = client.post(
        "/api/v1/ai-workflows",
        headers=headers,
        json={
            "name": "Comparison Failure Pipeline",
            "configuration": {"stop_on_failure": True, "max_retries": 0},
            "steps": [
                {
                    "step_key": "idx",
                    "step_order": 1,
                    "step_type": "document_indexing",
                    "name": "Index",
                    "configuration": {},
                    "depends_on": [],
                },
                {
                    "step_key": "cmp",
                    "step_order": 2,
                    "step_type": "document_comparison",
                    "name": "Compare",
                    "configuration": {"comparison_focus": "Compare two PDFs"},
                    "depends_on": ["idx"],
                },
                {
                    "step_key": "rep",
                    "step_order": 3,
                    "step_type": "report_generation",
                    "name": "Downstream Report",
                    "configuration": {"instructions": "Summarize comparison."},
                    "depends_on": ["cmp"],
                },
            ],
        },
    ).json()["id"]

    comp_res = client.post(
        f"/api/v1/ai-workflows/{comp_wf}/execute",
        headers=headers,
        json={"research_session_id": sess_two, "document_ids": [doc1]},
    )
    assert comp_res.status_code == 201
    comp_body = comp_res.json()
    assert comp_body["status"] == "partially_completed"
    assert [s["status"] for s in comp_body["step_results"]] == ["completed", "failed", "skipped"]

    # 3. AI call budget enforcement
    monkeypatch.setattr(settings, "AI_WORKFLOW_MAX_AI_CALLS", 2)

    budget_wf = client.post(
        "/api/v1/ai-workflows",
        headers=headers,
        json={
            "name": "Budget Test",
            "steps": [
                {
                    "step_key": "s1",
                    "step_order": 1,
                    "step_type": "research_qa",
                    "name": "Q1",
                    "configuration": {"question": "Summarize Q4 revenue."},
                    "depends_on": [],
                },
                {
                    "step_key": "s2",
                    "step_order": 2,
                    "step_type": "deep_reasoning",
                    "name": "Q2",
                    "configuration": {"question": "Analyze supply chain risks in depth."},
                    "depends_on": ["s1"],
                },
            ],
        },
    ).json()["id"]

    budget_ex = client.post(
        f"/api/v1/ai-workflows/{budget_wf}/execute",
        headers=headers,
        json={"research_session_id": sess_two},
    ).json()
    assert budget_ex["status"] == "partially_completed"
    assert budget_ex["step_results"][0]["status"] == "completed"
    assert budget_ex["step_results"][1]["status"] == "failed"
    assert "AI call limit" in (budget_ex["step_results"][1]["error_message"] or "")


def test_concurrency_session_lock_and_cooperative_cancellation(
    workflow_client: tuple[TestClient, ScriptedWorkflowAIProvider],
    db_session: Session,
) -> None:
    client, provider = workflow_client
    headers = _auth_headers(client, "cancel_lock@example.com")
    _set_byok_key(client, headers, "sk-cancel-lock-123456")

    doc1, _ = _upload_pdf(client, headers, "c1.pdf", ["Q4 revenue reached 18% growth."])
    doc2, _ = _upload_pdf(client, headers, "c2.pdf", ["Supply delays posed minor risk."])
    sess_id = _create_session(client, headers, [doc1, doc2])

    wf_id = client.post(
        "/api/v1/ai-workflows",
        headers=headers,
        json={
            "name": "Cancellable Workflow",
            "steps": [
                {
                    "step_key": "s1",
                    "step_order": 1,
                    "step_type": "research_qa",
                    "name": "Step 1",
                    "configuration": {"question": "What happened to revenue?"},
                    "depends_on": [],
                },
                {
                    "step_key": "s2",
                    "step_order": 2,
                    "step_type": "document_analysis",
                    "name": "Step 2",
                    "configuration": {"focus": "Analyze supply risks."},
                    "depends_on": ["s1"],
                },
            ],
        },
    ).json()["id"]

    # Look up current user + session UUIDs cleanly via existing endpoint metadata
    from app.models.ai_workflow import WorkflowExecution
    from app.models.user import User

    owner = db_session.query(User).filter(User.email == "cancel_lock@example.com").one()

    # 1. Per-session lock collision returns 409
    lock_key = f"{owner.id}:{sess_id}"
    assert reasoning_execution_coordinator.try_acquire(lock_key) is True
    try:
        res_409 = client.post(
            f"/api/v1/ai-workflows/{wf_id}/execute",
            headers=headers,
            json={"research_session_id": sess_id},
        )
        assert res_409.status_code == 409
    finally:
        reasoning_execution_coordinator.release(lock_key)

    # 2. Per-user workflow concurrency limit returns 429
    acquired = 0
    for _ in range(settings.AI_WORKFLOW_MAX_CONCURRENT_PER_USER):
        if workflow_concurrency_coordinator.try_acquire(owner.id):
            acquired += 1
    try:
        res_429 = client.post(
            f"/api/v1/ai-workflows/{wf_id}/execute",
            headers=headers,
            json={"research_session_id": sess_id},
        )
        assert res_429.status_code == 429
    finally:
        for _ in range(acquired):
            workflow_concurrency_coordinator.release(owner.id)

    # 3. Cooperative mid-run cancellation during step 1 cancels step 2 cleanly
    def _trigger_cancel(_msgs) -> None:
        running = (
            db_session.query(WorkflowExecution)
            .filter(WorkflowExecution.user_id == owner.id, WorkflowExecution.status == "running")
            .first()
        )
        if running is not None:
            workflow_cancellation_registry.request_cancel(running.id)

    provider.on_chat_call = _trigger_cancel
    cancel_ex = client.post(
        f"/api/v1/ai-workflows/{wf_id}/execute",
        headers=headers,
        json={"research_session_id": sess_id},
    )
    provider.on_chat_call = None
    assert cancel_ex.status_code == 201, cancel_ex.text
    ex_body = cancel_ex.json()
    assert ex_body["status"] == "cancelled"
    assert ex_body["step_results"][0]["status"] == "completed"
    assert ex_body["step_results"][1]["status"] == "cancelled"

    # Cancelling an already-terminal execution rejects cleanly with 400
    assert (
        client.post(f"/api/v1/ai-workflows/executions/{ex_body['id']}/cancel", headers=headers).status_code
        == 400
    )

    # Cancelling an active pending/running execution via POST /executions/{id}/cancel succeeds
    pending_ex = WorkflowExecution(
        user_id=owner.id,
        workflow_id=uuid.UUID(wf_id),
        workflow_name_snapshot="Cancellable Workflow",
        research_session_id=uuid.UUID(sess_id),
        status="running",
        total_steps=1,
    )
    db_session.add(pending_ex)
    db_session.commit()
    db_session.refresh(pending_ex)

    api_cancel = client.post(
        f"/api/v1/ai-workflows/executions/{pending_ex.id}/cancel",
        headers=headers,
    )
    assert api_cancel.status_code == 200
    assert api_cancel.json()["status"] == "cancelled"
