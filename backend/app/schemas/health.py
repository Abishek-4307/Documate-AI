"""Schemas for root and health-check responses."""

from pydantic import BaseModel


class RootResponse(BaseModel):
    """Response model for the root service status endpoint."""

    message: str


class HealthResponse(BaseModel):
    """Response model for the API health check endpoint."""

    status: str
    application: str
    database: str
    environment: str
