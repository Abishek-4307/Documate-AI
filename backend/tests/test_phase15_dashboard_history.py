"""Comprehensive backend tests for Phase 15 User Dashboard, Folders, Favorites, Document Search & History."""

from collections.abc import Generator
from datetime import date, datetime, timezone
import io
from pathlib import Path
import uuid

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import pymupdf
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import login_rate_limiter, token_revocation_store
from app.models.ai_chat import ChatSession, DocumentIndexStatus
from app.models.ai_research import ResearchMessage, ResearchSession
from app.models.ai_translation_history import TranslationHistoryRecord
from app.models.ai_workflow import AiWorkflow, WorkflowExecution
from app.models.user import User
from main import app

TEST_SECRET_KEY = "test-only-phase15-secret-do-not-use-in-production-2468"
TEST_AI_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")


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
def phase15_client(
    db_session: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    monkeypatch.setattr(settings, "SECRET_KEY", TEST_SECRET_KEY)
    monkeypatch.setattr(settings, "DOCUMENT_STORAGE_PATH", str(tmp_path))
    monkeypatch.setattr(settings, "AI_ENCRYPTION_KEY", TEST_AI_ENCRYPTION_KEY)

    token_revocation_store.clear()
    login_rate_limiter.clear_all()

    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def _create_pdf_bytes(text: str, extra_padding: str = "") -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 72), f"{text}\n{extra_padding}", fontsize=11)
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


def _auth_headers(client: TestClient, email: str) -> dict[str, str]:
    pw = "StrongPass123!"
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Phase15 Tester", "email": email, "password": pw, "confirm_password": pw},
    )
    assert reg.status_code == 201, reg.text
    login = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert login.status_code == 200
    token = login.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


def _upload_pdf(client: TestClient, headers: dict[str, str], filename: str, raw: bytes) -> dict:
    res = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": (filename, raw, "application/pdf")},
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_unauthenticated_and_empty_dashboard_and_history(phase15_client: TestClient) -> None:
    client = phase15_client
    for path in (
        "/api/v1/dashboard/overview",
        "/api/v1/dashboard/ai-history",
        "/api/v1/dashboard/timeline",
        "/api/v1/folders",
    ):
        assert client.get(path).status_code == 401

    headers = _auth_headers(client, "empty_user@example.com")
    ov = client.get("/api/v1/dashboard/overview", headers=headers)
    assert ov.status_code == 200
    body = ov.json()
    assert body["total_uploaded_documents"] == 0
    assert body["total_generated_documents"] == 0
    assert body["total_documents_processed"] == 0
    assert body["research_sessions_count"] == 0
    assert body["workflow_summary"]["total_executions"] == 0
    assert body["recent_documents"] == []
    assert body["recent_ai_activities"] == []
    assert body["recent_timeline"] == []


def test_folders_favorites_search_filter_sort_and_safe_rename(phase15_client: TestClient) -> None:
    client = phase15_client
    headers_a = _auth_headers(client, "org_a@example.com")
    headers_b = _auth_headers(client, "org_b@example.com")

    doc_small = _upload_pdf(client, headers_a, "alpha_budget.pdf", _create_pdf_bytes("Budget summary"))
    doc_big = _upload_pdf(
        client,
        headers_a,
        "zeta_contract.pdf",
        _create_pdf_bytes("Contract details", "x " * 1500),
    )
    # Create a generated PDF via existing merge endpoint
    merged_res = client.post(
        "/api/v1/organization/merge",
        headers=headers_a,
        json={"document_ids": [doc_small["id"], doc_big["id"]], "output_filename": "combined_pack.pdf"},
    )
    assert merged_res.status_code == 201, merged_res.text
    doc_merged = merged_res.json()
    assert doc_merged["is_generated"] is True
    assert doc_merged["source_tool"] == "pdf_organization"

    # Folder CRUD + duplicate conflict + path traversal check + cross-user isolation
    assert client.post("/api/v1/folders", headers=headers_a, json={"name": "../evil"}).status_code == 422
    f1_res = client.post("/api/v1/folders", headers=headers_a, json={"name": "Finance 2026"})
    assert f1_res.status_code == 201
    folder_id = f1_res.json()["id"]

    # Case-insensitive duplicate rejected with 409
    assert client.post("/api/v1/folders", headers=headers_a, json={"name": "finance 2026"}).status_code == 409

    # Cross-user folder access blocked (404)
    assert client.get("/api/v1/folders", headers=headers_b).json()["total"] == 0
    assert client.patch(f"/api/v1/folders/{folder_id}", headers=headers_b, json={"name": "Hack"}).status_code == 404
    assert client.delete(f"/api/v1/folders/{folder_id}", headers=headers_b).status_code == 404

    # Rename folder + move docs
    ren_f = client.patch(f"/api/v1/folders/{folder_id}", headers=headers_a, json={"name": "Audits"})
    assert ren_f.status_code == 200
    assert ren_f.json()["name"] == "Audits"

    move_res = client.post(
        f"/api/v1/folders/{folder_id}/documents",
        headers=headers_a,
        json={"document_ids": [doc_small["id"]]},
    )
    assert move_res.status_code == 200
    assert move_res.json()[0]["folder_id"] == folder_id
    assert move_res.json()[0]["folder_name"] == "Audits"

    # Favorite & rename validation
    assert (
        client.patch(
            f"/api/v1/documents/{doc_small['id']}",
            headers=headers_a,
            json={"original_filename": "../../secret.pdf"},
        ).status_code
        == 422
    )
    assert client.post(f"/api/v1/documents/{doc_small['id']}/favorite", headers=headers_a).json()["is_favorite"] is True
    renamed_doc = client.patch(
        f"/api/v1/documents/{doc_small['id']}",
        headers=headers_a,
        json={"original_filename": "alpha_budget_final"},
    )
    assert renamed_doc.status_code == 200
    assert renamed_doc.json()["original_filename"] == "alpha_budget_final.pdf"

    # Filtering & sorting verification
    fav_list = client.get("/api/v1/documents/", headers=headers_a, params={"favorites_only": True}).json()
    assert fav_list["total"] == 1
    assert fav_list["items"][0]["id"] == doc_small["id"]

    search_list = client.get("/api/v1/documents/", headers=headers_a, params={"search": "budget_final"}).json()
    assert search_list["total"] == 1

    gen_list = client.get("/api/v1/documents/", headers=headers_a, params={"origin": "generated"}).json()
    assert gen_list["total"] == 1
    assert gen_list["items"][0]["id"] == doc_merged["id"]

    up_list = client.get("/api/v1/documents/", headers=headers_a, params={"origin": "uploaded"}).json()
    assert up_list["total"] == 2

    folder_docs = client.get("/api/v1/documents/", headers=headers_a, params={"folder_id": folder_id}).json()
    assert folder_docs["total"] == 1

    size_sorted = client.get(
        "/api/v1/documents/",
        headers=headers_a,
        params={"sort_by": "file_size", "sort_order": "asc"},
    ).json()["items"]
    assert size_sorted[0]["file_size"] <= size_sorted[-1]["file_size"]

    today_str = date.today().isoformat()
    assert (
        client.get(
            "/api/v1/documents/",
            headers=headers_a,
            params={"date_from": today_str, "date_to": today_str},
        ).status_code
        == 200
    )
    assert (
        client.get(
            "/api/v1/documents/",
            headers=headers_a,
            params={"date_from": "2027-01-10", "date_to": "2026-01-01"},
        ).status_code
        == 400
    )

    # Deleting folder keeps documents intact and moves doc_small back to Root
    del_f = client.delete(f"/api/v1/folders/{folder_id}", headers=headers_a)
    assert del_f.status_code == 200
    root_docs = client.get("/api/v1/documents/", headers=headers_a, params={"root_only": True}).json()
    assert root_docs["total"] == 3


def test_dashboard_overview_unified_ai_history_and_timeline_with_isolation(
    phase15_client: TestClient,
    db_session: Session,
) -> None:
    client = phase15_client
    headers_a = _auth_headers(client, "hist_a@example.com")
    headers_b = _auth_headers(client, "hist_b@example.com")

    owner_a = db_session.query(User).filter(User.email == "hist_a@example.com").one()
    doc1 = _upload_pdf(client, headers_a, "source_doc.pdf", _create_pdf_bytes("Source content"))
    doc2 = _upload_pdf(client, headers_a, "second_doc.pdf", _create_pdf_bytes("Second doc"))

    # Mark doc1 processed via DocumentIndexStatus, plus add generated report doc & domain rows
    db_session.add(
        DocumentIndexStatus(
            document_id=uuid.UUID(doc1["id"]),
            user_id=owner_a.id,
            document_sha256="sha-p15",
            embedding_provider="openai",
            embedding_model="text-embedding-3-small",
            status="ready",
            chunk_count=3,
        )
    )
    chat_sess = ChatSession(
        user_id=owner_a.id,
        document_id=uuid.UUID(doc1["id"]),
        title="Contract Clause Review",
    )
    res_sess = ResearchSession(user_id=owner_a.id, title="Vendor Risk Research", status="active")
    db_session.add_all([chat_sess, res_sess])
    db_session.flush()

    rep_msg = ResearchMessage(
        session_id=res_sess.id,
        user_id=owner_a.id,
        role="report",
        content="Executive summary report",
        response_metadata={
            "report_title": "Q4 Vendor Risk Report",
            "report_type": "executive_summary",
        },
    )
    trans_rec = TranslationHistoryRecord(
        user_id=owner_a.id,
        document_id=uuid.UUID(doc1["id"]),
        source_filename="source_doc.pdf",
        operation_type="translated_pdf",
        source_language="English",
        target_language="Spanish",
        status="completed",
        settings_payload={},
        result_payload={},
    )
    analysis_rec = TranslationHistoryRecord(
        user_id=owner_a.id,
        document_id=uuid.UUID(doc1["id"]),
        source_filename="source_doc.pdf",
        operation_type="contextual_analysis",
        source_language="English",
        status="completed",
        settings_payload={},
        result_payload={},
    )
    wf = AiWorkflow(
        user_id=owner_a.id,
        name="Auto Pipeline",
        configuration={},
        is_enabled=True,
    )
    db_session.add(wf)
    db_session.flush()
    wf_exec = WorkflowExecution(
        workflow_id=wf.id,
        user_id=owner_a.id,
        research_session_id=res_sess.id,
        workflow_name_snapshot="Auto Pipeline",
        status="completed",
        total_steps=2,
        completed_steps=2,
        failed_steps=0,
        configuration_snapshot={},
        output_document_ids=[],
        started_at=datetime.now(timezone.utc),
        completed_at=datetime.now(timezone.utc),
    )
    db_session.add_all([rep_msg, trans_rec, analysis_rec, wf_exec])
    db_session.commit()

    # Delete doc2 to ensure deleted document snapshot triggers timeline event safely
    assert client.delete(f"/api/v1/documents/{doc2['id']}", headers=headers_a).status_code == 200

    # Verify Dashboard Overview for User A
    ov = client.get("/api/v1/dashboard/overview", headers=headers_a)
    assert ov.status_code == 200, ov.text
    ov_data = ov.json()
    assert ov_data["total_uploaded_documents"] == 1
    assert ov_data["total_documents_processed"] >= 1
    assert ov_data["research_sessions_count"] == 1
    assert ov_data["ai_chat_sessions_count"] == 1
    assert ov_data["translation_history_count"] == 2
    assert ov_data["generated_reports_count"] == 1
    assert ov_data["workflow_summary"]["completed_executions"] == 1

    # Verify Unified AI History filters & pagination
    all_ai = client.get("/api/v1/dashboard/ai-history", headers=headers_a).json()
    assert all_ai["total"] == 6
    assert "api_key" not in str(all_ai).lower()

    for act_type in (
        "ai_chat",
        "research_session",
        "research_report",
        "translation",
        "document_analysis",
        "workflow_execution",
    ):
        filtered = client.get(
            "/api/v1/dashboard/ai-history",
            headers=headers_a,
            params={"activity_type": act_type},
        ).json()
        assert filtered["total"] == 1

    # Verify Unified Activity Timeline includes deleted doc log + domain events
    tl = client.get("/api/v1/dashboard/timeline", headers=headers_a).json()
    assert any(item["event_type"] == "document_deleted" for item in tl["items"])
    assert any(item["event_type"] == "document_uploaded" for item in tl["items"])

    # Strict cross-user isolation: User B sees zero of User A's records
    ov_b = client.get("/api/v1/dashboard/overview", headers=headers_b).json()
    assert ov_b["total_documents"] == 0
    assert ov_b["research_sessions_count"] == 0
    assert client.get("/api/v1/dashboard/ai-history", headers=headers_b).json()["total"] == 0
    assert client.get("/api/v1/dashboard/timeline", headers=headers_b).json()["total"] == 0
