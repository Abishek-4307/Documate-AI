"""Version 1 API router registry."""

from fastapi import APIRouter

from app.api.v1.ai_chat import router as ai_chat_router
from app.api.v1.ai_intelligence import router as ai_intelligence_router
from app.api.v1.ai_research import router as ai_research_router
from app.api.v1.ai_translation import router as ai_translation_router
from app.api.v1.ai_workflows import router as ai_workflows_router
from app.api.v1.auth import router as auth_router
from app.api.v1.compression import router as compression_router
from app.api.v1.conversion import router as conversion_router
from app.api.v1.dashboard import router as dashboard_router
from app.api.v1.documents import router as documents_router
from app.api.v1.editing import router as editing_router
from app.api.v1.folders import router as folders_router
from app.api.v1.health import router as health_router
from app.api.v1.ocr import router as ocr_router
from app.api.v1.organization import router as organization_router
from app.api.v1.security import router as security_router
from app.api.v1.users import router as users_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(auth_router)
api_v1_router.include_router(users_router)
api_v1_router.include_router(documents_router)
api_v1_router.include_router(organization_router)
api_v1_router.include_router(compression_router)
api_v1_router.include_router(conversion_router)
api_v1_router.include_router(editing_router)
api_v1_router.include_router(security_router)
api_v1_router.include_router(ocr_router)
api_v1_router.include_router(ai_chat_router)
api_v1_router.include_router(ai_intelligence_router)
api_v1_router.include_router(ai_research_router)
api_v1_router.include_router(ai_translation_router)
api_v1_router.include_router(ai_workflows_router)
api_v1_router.include_router(dashboard_router)
api_v1_router.include_router(folders_router)
