"""Authenticated API endpoints for Phase 15 User Dashboard, AI History & Timeline."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.dashboard import (
    AiActivityFilterType,
    AiHistoryListResponse,
    DashboardOverviewResponse,
    SortOrderOption,
    TimelineFilterCategory,
    TimelineListResponse,
)
from app.services.dashboard_service import DashboardService

router = APIRouter(prefix="/dashboard", tags=["Dashboard & History"])


@router.get(
    "/overview",
    response_model=DashboardOverviewResponse,
    summary="Retrieve user-scoped dashboard statistics, recent documents, and recent activities",
)
def get_dashboard_overview(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DashboardOverviewResponse:
    """Return aggregated personal dashboard metrics and recent items for current_user."""
    return DashboardService(db).get_overview(current_user)


@router.get(
    "/ai-history",
    response_model=AiHistoryListResponse,
    summary="Retrieve paginated unified AI activity history across chats, research, reports, translations, and workflows",
)
def list_ai_history(
    activity_type: AiActivityFilterType = Query(default="all"),
    sort_order: SortOrderOption = Query(default="desc"),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AiHistoryListResponse:
    """List unified user-owned AI activities without duplicating underlying domain rows."""
    return DashboardService(db).list_ai_history(
        current_user=current_user,
        activity_type=activity_type,
        sort_order=sort_order,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/timeline",
    response_model=TimelineListResponse,
    summary="Retrieve paginated chronological user activity timeline",
)
def list_activity_timeline(
    category: TimelineFilterCategory = Query(default="all"),
    sort_order: SortOrderOption = Query(default="desc"),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TimelineListResponse:
    """List user-scoped chronological activity events combining domain records and action logs."""
    return DashboardService(db).list_timeline(
        current_user=current_user,
        category=category,
        sort_order=sort_order,
        page=page,
        page_size=page_size,
    )
