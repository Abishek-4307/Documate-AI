"""Structured logging configuration for the DocuMate AI backend."""

import logging
import sys


def configure_logging(log_level: str = "INFO") -> None:
    """Configure root and uvicorn loggers with a consistent format."""
    numeric_level = getattr(logging, log_level.upper(), logging.INFO)

    logging.basicConfig(
        level=numeric_level,
        format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        handlers=[logging.StreamHandler(sys.stdout)],
        force=True,
    )

    # Reduce noisy SQLAlchemy engine logs unless explicitly requested
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)
