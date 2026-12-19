"""Extensible AI provider abstraction for LLM chat and text embeddings."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
import logging
import math
from typing import Any

from fastapi import HTTPException, status
import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)


class AIProviderError(RuntimeError):
    """Base exception raised when an external AI provider call fails."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int = status.HTTP_503_SERVICE_UNAVAILABLE,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code

    def to_http_exception(self) -> HTTPException:
        """Convert provider failure into a sanitized HTTPException."""
        return HTTPException(status_code=self.status_code, detail=self.message)


class AIProviderConfigError(AIProviderError):
    """Raised when required AI provider credentials or models are missing."""

    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=status.HTTP_503_SERVICE_UNAVAILABLE)


class AIProviderAuthError(AIProviderError):
    """Raised when upstream AI provider rejects API credentials."""

    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=status.HTTP_502_BAD_GATEWAY)


class AIProviderRateLimitError(AIProviderError):
    """Raised when upstream AI provider rate-limits or quota-caps requests."""

    def __init__(self, message: str, *, retry_after: int | None = None) -> None:
        super().__init__(message, status_code=status.HTTP_429_TOO_MANY_REQUESTS)
        self.retry_after = retry_after


class AIProviderTimeoutError(AIProviderError):
    """Raised when upstream AI provider request exceeds configured timeout."""

    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=status.HTTP_504_GATEWAY_TIMEOUT)


class AIProviderUnavailableError(AIProviderError):
    """Raised when upstream AI provider is unreachable or returns malformed output."""

    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=status.HTTP_503_SERVICE_UNAVAILABLE)


@dataclass(frozen=True)
class EmbeddingBatchResult:
    """Normalized embedding vectors generated for a list of texts."""

    vectors: list[list[float]]
    model: str
    dimensions: int
    total_tokens: int = 0


@dataclass(frozen=True)
class ChatCompletionResult:
    """Structured completion output from an LLM provider."""

    content: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


def normalize_vector(raw_vector: list[float]) -> list[float]:
    """L2-normalize an embedding vector and validate finite numeric entries."""
    if not raw_vector:
        raise AIProviderUnavailableError("AI embedding provider returned an empty vector.")

    cleaned: list[float] = []
    sq_sum = 0.0
    for val in raw_vector:
        fval = float(val)
        if not math.isfinite(fval):
            raise AIProviderUnavailableError(
                "AI embedding provider returned non-finite vector values."
            )
        cleaned.append(fval)
        sq_sum += fval * fval

    norm = math.sqrt(sq_sum)
    if norm <= 0.0:
        return cleaned
    return [val / norm for val in cleaned]


class BaseAIProvider(ABC):
    """Abstract base interface for LLM chat completion and embedding providers."""

    provider_name: str
    llm_model: str
    embedding_model: str

    @abstractmethod
    async def generate_embeddings(self, texts: list[str]) -> EmbeddingBatchResult:
        """Generate one normalized embedding vector per input text in order."""

    @abstractmethod
    async def generate_chat_completion(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
        json_mode: bool = False,
    ) -> ChatCompletionResult:
        """Generate a grounded chat response from ordered role/content messages."""


class OpenAICompatibleProvider(BaseAIProvider):
    """Async REST client for OpenAI and OpenAI-compatible LLM & embedding APIs."""

    EMBEDDING_BATCH_SIZE = 64

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        llm_model: str,
        embedding_model: str,
        embedding_dimensions: int | None = None,
        timeout_seconds: float = 45.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        cleaned_key = api_key.strip()
        if not cleaned_key:
            raise AIProviderConfigError(
                "An OpenAI API key is required for your account. "
                "Add your OpenAI API key in AI Settings before using AI PDF Chat."
            )
        if not llm_model.strip() or not embedding_model.strip():
            raise AIProviderConfigError(
                "AI LLM and embedding models must be configured on the server."
            )

        self.provider_name = "openai"
        self._api_key = cleaned_key
        self._base_url = base_url.strip().rstrip("/") or "https://api.openai.com/v1"
        self.llm_model = llm_model.strip()
        self.embedding_model = embedding_model.strip()
        self._embedding_dimensions = embedding_dimensions
        self._timeout = httpx.Timeout(timeout_seconds)
        self._transport = transport

    def _build_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }

    def _build_client(self) -> httpx.AsyncClient:
        kwargs: dict[str, Any] = {
            "base_url": self._base_url,
            "timeout": self._timeout,
        }
        if self._transport is not None:
            kwargs["transport"] = self._transport
        return httpx.AsyncClient(**kwargs)

    @staticmethod
    def _raise_for_status(response: httpx.Response, *, operation: str) -> None:
        code = response.status_code
        if 200 <= code < 300:
            return

        if code in (401, 403):
            logger.error("AI provider authentication failed during %s (HTTP %s)", operation, code)
            raise AIProviderAuthError(
                "OpenAI rejected your configured API key. Verify or update your key in AI Configuration."
            )

        if code == 429:
            retry_raw = response.headers.get("Retry-After")
            retry_after = int(retry_raw) if retry_raw and retry_raw.isdigit() else None
            logger.warning("AI provider rate limit exceeded during %s", operation)
            raise AIProviderRateLimitError(
                "AI provider rate limit reached. Please wait a moment and try again.",
                retry_after=retry_after,
            )

        if code == 400 or code == 404 or code == 422:
            logger.warning("AI provider rejected %s request (HTTP %s)", operation, code)
            raise AIProviderUnavailableError(
                f"AI provider rejected the {operation} request (HTTP {code}). Check model configuration."
            )

        logger.warning("AI provider %s failed with HTTP %s", operation, code)
        raise AIProviderUnavailableError(
            "AI service is temporarily unavailable. Please try again shortly."
        )

    async def generate_embeddings(self, texts: list[str]) -> EmbeddingBatchResult:
        """Generate ordered L2-normalized embedding vectors in bounded batches."""
        if not texts:
            return EmbeddingBatchResult(
                vectors=[],
                model=self.embedding_model,
                dimensions=self._embedding_dimensions or 0,
                total_tokens=0,
            )

        all_vectors: list[list[float]] = []
        total_tokens = 0
        detected_dims = self._embedding_dimensions or 0
        resolved_model = self.embedding_model

        try:
            async with self._build_client() as client:
                for start in range(0, len(texts), self.EMBEDDING_BATCH_SIZE):
                    batch = texts[start : start + self.EMBEDDING_BATCH_SIZE]
                    payload: dict[str, Any] = {
                        "model": self.embedding_model,
                        "input": batch,
                    }
                    if (
                        self._embedding_dimensions
                        and "text-embedding-3" in self.embedding_model
                    ):
                        payload["dimensions"] = self._embedding_dimensions

                    response = await client.post(
                        "/embeddings",
                        headers=self._build_headers(),
                        json=payload,
                    )
                    self._raise_for_status(response, operation="embedding")

                    body = response.json()
                    data_items = body.get("data")
                    if not isinstance(data_items, list) or len(data_items) != len(batch):
                        raise AIProviderUnavailableError(
                            "AI embedding provider returned an unexpected payload size."
                        )

                    ordered_items = sorted(data_items, key=lambda item: int(item.get("index", 0)))
                    for item in ordered_items:
                        raw_vec = item.get("embedding")
                        if not isinstance(raw_vec, list):
                            raise AIProviderUnavailableError(
                                "AI embedding provider returned an invalid vector format."
                            )
                        norm_vec = normalize_vector(raw_vec)
                        if detected_dims == 0:
                            detected_dims = len(norm_vec)
                        elif len(norm_vec) != detected_dims:
                            raise AIProviderUnavailableError(
                                "AI embedding dimensions were inconsistent across chunks."
                            )
                        all_vectors.append(norm_vec)

                    resolved_model = str(body.get("model") or resolved_model)
                    usage = body.get("usage") or {}
                    total_tokens += int(usage.get("total_tokens", 0) or 0)
        except AIProviderError:
            raise
        except httpx.TimeoutException as exc:
            logger.warning("AI embedding request timed out")
            raise AIProviderTimeoutError(
                "AI embedding request timed out. Please retry shortly."
            ) from exc
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            logger.warning("AI embedding transport failure (%s)", type(exc).__name__)
            raise AIProviderUnavailableError(
                "Unable to reach the configured AI embedding service."
            ) from exc

        return EmbeddingBatchResult(
            vectors=all_vectors,
            model=resolved_model,
            dimensions=detected_dims,
            total_tokens=total_tokens,
        )

    async def generate_chat_completion(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
        json_mode: bool = False,
    ) -> ChatCompletionResult:
        """Generate a chat completion via OpenAI-compatible /chat/completions API."""
        payload: dict[str, Any] = {
            "model": self.llm_model,
            "messages": messages,
            "max_tokens": max_tokens if max_tokens is not None else settings.AI_MAX_OUTPUT_TOKENS,
            "temperature": temperature if temperature is not None else settings.AI_TEMPERATURE,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        try:
            async with self._build_client() as client:
                response = await client.post(
                    "/chat/completions",
                    headers=self._build_headers(),
                    json=payload,
                )
                # Some third-party OpenAI-compatible gateways reject response_format; retry once without it
                if json_mode and response.status_code == 400:
                    fallback_payload = dict(payload)
                    fallback_payload.pop("response_format", None)
                    response = await client.post(
                        "/chat/completions",
                        headers=self._build_headers(),
                        json=fallback_payload,
                    )

                self._raise_for_status(response, operation="chat completion")
                body = response.json()
        except AIProviderError:
            raise
        except httpx.TimeoutException as exc:
            logger.warning("AI chat completion request timed out")
            raise AIProviderTimeoutError(
                "AI response timed out before completion. Please try again."
            ) from exc
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            logger.warning("AI chat completion failure (%s)", type(exc).__name__)
            raise AIProviderUnavailableError(
                "Unable to reach the configured AI chat service."
            ) from exc

        choices = body.get("choices")
        if not isinstance(choices, list) or not choices:
            raise AIProviderUnavailableError("AI service returned no completion choices.")

        first_choice = choices[0] or {}
        message_obj = first_choice.get("message") or {}
        content = message_obj.get("content")
        if not isinstance(content, str) or not content.strip():
            raise AIProviderUnavailableError("AI service returned an empty answer.")

        usage = body.get("usage") or {}
        return ChatCompletionResult(
            content=content.strip(),
            model=str(body.get("model") or self.llm_model),
            prompt_tokens=int(usage.get("prompt_tokens", 0) or 0),
            completion_tokens=int(usage.get("completion_tokens", 0) or 0),
            total_tokens=int(usage.get("total_tokens", 0) or 0),
        )


def get_ai_provider(*, api_key: str) -> BaseAIProvider:
    """Instantiate the configured AI provider strictly using the supplied user API key."""
    if not api_key or not api_key.strip():
        raise AIProviderConfigError(
            "An OpenAI API key is required for your account. "
            "Configure your OpenAI API key in AI Settings first."
        )

    provider_name = settings.AI_PROVIDER.strip().lower()
    if provider_name == "openai":
        return OpenAICompatibleProvider(
            api_key=api_key,
            base_url=settings.normalized_ai_base_url,
            llm_model=settings.AI_LLM_MODEL,
            embedding_model=settings.AI_EMBEDDING_MODEL,
            embedding_dimensions=settings.AI_EMBEDDING_DIMENSIONS,
            timeout_seconds=settings.AI_REQUEST_TIMEOUT_SECONDS,
        )

    raise AIProviderConfigError(
        f"Unsupported AI provider '{settings.AI_PROVIDER}' configured on the server."
    )
