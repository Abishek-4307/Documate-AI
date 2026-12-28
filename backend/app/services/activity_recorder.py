"""Non-intrusive helper to persist privacy-safe activity logs for user actions."""

from datetime import datetime, timezone
import logging
import re
import uuid

from sqlalchemy.orm import Session

from app.models.dashboard import UserActivityLog

logger = logging.getLogger(__name__)
SECRET_SCRUB_RE = re.compile(r"(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+)", re.IGNORECASE)


def _safe_text(raw: str, max_len: int) -> str:
    cleaned = SECRET_SCRUB_RE.sub("[REDACTED]", str(raw or ""))
    cleaned = " ".join(cleaned.strip().split())
    return cleaned[:max_len]


def record_activity_safe(
    db: Session,
    *,
    user_id: uuid.UUID,
    event_type: str,
    category: str,
    title: str,
    description: str,
    document_id: uuid.UUID | None = None,
    target_route: str | None = None,
    commit: bool = True,
) -> None:
    """Persist a non-sensitive UserActivityLog entry cleanly without interrupting caller flows."""
    try:
        entry = UserActivityLog(
            user_id=user_id,
            event_type=_safe_text(event_type, 48),
            category=_safe_text(category, 32),
            title=_safe_text(title, 220),
            description=_safe_text(description, 500),
            document_id=document_id,
            target_route=_safe_text(target_route, 240) if target_route else None,
            created_at=datetime.now(timezone.utc),
        )
        db.add(entry)
        if commit:
            db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        logger.debug("Skipped activity log recording due to non-fatal error.", exc_info=True)
