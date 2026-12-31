"""Structured logging configuration and secret-redaction filter for DocuMate AI."""

import logging
import re
import sys
import traceback

_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(r"\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{8,}\b"),
        "sk-***REDACTED***",
    ),
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{8,}"), "Bearer ***REDACTED***"),
    (re.compile(r"\bgAAAAA[A-Za-z0-9_=-]{16,}"), "gAAAAA***REDACTED***"),
    (
        re.compile(r"\bsb_secret_[A-Za-z0-9._-]{8,}\b"),
        "sb_secret_***REDACTED***",
    ),
    (
        re.compile(r"(?i)([?&](?:token|apikey)=)[A-Za-z0-9._~+/=-]{8,}"),
        r"\1***REDACTED***",
    ),
)

_LOG_FORMAT = "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s"
_LOG_DATE_FORMAT = "%Y-%m-%d %H:%M:%S"


def scrub_sensitive_text(value: str) -> str:
    """Redact API keys, bearer JWTs, and Fernet ciphertexts from log strings."""
    result = value
    for pattern, replacement in _SECRET_PATTERNS:
        result = pattern.sub(replacement, result)
    return result


class _SensitiveDataFilter(logging.Filter):
    """Logging filter that strips credential-like tokens from messages and tracebacks."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
        except Exception:
            rendered = str(record.msg)

        scrubbed_msg = scrub_sensitive_text(rendered)
        if scrubbed_msg != rendered:
            record.msg = scrubbed_msg
            record.args = ()

        if record.exc_info and record.exc_info[0] is not None:
            formatted_tb = "".join(traceback.format_exception(*record.exc_info)).rstrip(
                "\n"
            )
            record.exc_text = scrub_sensitive_text(formatted_tb)
            record.exc_info = None
        elif record.exc_text:
            record.exc_text = scrub_sensitive_text(record.exc_text)

        return True


class _RedactingFormatter(logging.Formatter):
    """Formatter wrapper that scrubs the final rendered log output as a defense in depth."""

    def format(self, record: logging.LogRecord) -> str:
        return scrub_sensitive_text(super().format(record))


def _attach_redaction_to_logger(target_logger: logging.Logger) -> None:
    """Ensure a logger and all of its attached handlers enforce secret redaction."""
    if not any(isinstance(f, _SensitiveDataFilter) for f in target_logger.filters):
        target_logger.addFilter(_SensitiveDataFilter())
    for handler in target_logger.handlers:
        if not any(isinstance(f, _SensitiveDataFilter) for f in handler.filters):
            handler.addFilter(_SensitiveDataFilter())


def configure_logging(log_level: str = "INFO") -> None:
    """Configure root and uvicorn loggers with a consistent secret-scrubbing format."""
    numeric_level = getattr(logging, log_level.upper(), logging.INFO)

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(
        _RedactingFormatter(_LOG_FORMAT, datefmt=_LOG_DATE_FORMAT)
    )
    stream_handler.addFilter(_SensitiveDataFilter())

    logging.basicConfig(
        level=numeric_level,
        format=_LOG_FORMAT,
        datefmt=_LOG_DATE_FORMAT,
        handlers=[stream_handler],
        force=True,
    )

    root_logger = logging.getLogger()
    _attach_redaction_to_logger(root_logger)
    for logger_name in ("uvicorn", "uvicorn.error", "uvicorn.access", "fastapi"):
        _attach_redaction_to_logger(logging.getLogger(logger_name))

    # Reduce noisy SQLAlchemy engine logs unless explicitly requested
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)
