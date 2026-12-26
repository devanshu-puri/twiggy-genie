"""LLMRouter with 5-tier Gemini + Groq failover and per-key sliding-window rate limiting."""

from __future__ import annotations

import asyncio
import logging
import os
import random
import time
from collections import defaultdict, deque
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from langchain_core.messages import AIMessage, BaseMessage

from app.config import get_settings

logger = logging.getLogger(__name__)

# Exact verified bare model IDs (no `models/` prefix), tried in strict failover order.
PRIMARY_MODEL_NAME = "gemini-3.5-flash-lite"
GEMINI_SECONDARY_MODEL_NAME = "gemini-3.5-flash"
GEMINI_TERTIARY_MODEL_NAME = "gemini-2.5-flash"
FALLBACK_MODEL_NAME = "llama-3.3-70b-versatile"
GROQ_INSTANT_MODEL_NAME = "llama-3.1-8b-instant"

_HARD_SKIP_SIGNALS = (
    "403",
    "permission_denied",
    "billing",
    "not available for this project",
)
_PROVIDER_COOLDOWN_SECONDS = 300.0
_provider_skip_until: dict[str, float] = {}

_FALLBACK_SIGNALS = (
    "429",
    "400",
    "404",
    "503",
    "504",
    "not_found",
    "not found",
    "rate limit",
    "rate_limit",
    "ratelimit",
    "resource_exhausted",
    "resourceexhausted",
    "quota",
    "timeout",
    "timed out",
    "overloaded",
    "unavailable",
    "tool_use_failed",
    "failed to call a function",
    "badrequesterror",
)
_RATE_LIMIT_SIGNALS = ("429", "rate limit", "rate_limit", "ratelimit", "resource_exhausted")
_TOOL_400_SIGNALS = ("badrequesterror", "tool_use_failed", "failed to call a function", "400")


class LLMUnavailableError(RuntimeError):
    """Raised when no LLM provider is configured or all providers fail."""


@dataclass(frozen=True)
class LLMCallResult:
    """Normalized LLM output with provider attribution and token telemetry."""

    message: AIMessage
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    used_fallback: bool


class SlidingWindowRateLimiter:
    """Simple per-key in-memory sliding-window limiter protecting free LLM quotas."""

    def __init__(self, max_requests: int = 30, window_seconds: int = 60) -> None:
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._events: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        cutoff = now - self._window_seconds
        bucket = self._events[key]
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self._max_requests:
            return False
        bucket.append(now)
        return True


def is_fallback_worthy_error(exc: Exception) -> bool:
    """Return True for transient quota, rate-limit, bad-model (400/404), timeout, or overload."""
    if isinstance(exc, TimeoutError):
        return True
    status_code = getattr(exc, "status_code", None)
    if status_code in (400, 404, 429, 503, 504):
        return True
    text = f"{type(exc).__name__}: {exc}".lower()
    return any(signal in text for signal in _FALLBACK_SIGNALS)


def _extract_tokens(message: AIMessage) -> tuple[int, int]:
    usage = getattr(message, "usage_metadata", None) or {}
    in_tok = int(usage.get("input_tokens") or 0)
    out_tok = int(usage.get("output_tokens") or 0)
    return in_tok, out_tok


def _to_tool_declarations(tool_specs: Sequence[Any]) -> list[dict[str, Any]]:
    """Convert MCPToolSpec objects into portable function-calling tool schemas."""
    declarations: list[dict[str, Any]] = []
    for spec in tool_specs:
        declarations.append(
            {
                "type": "function",
                "function": {
                    "name": spec.name,
                    "description": spec.description,
                    "parameters": spec.input_schema,
                },
            }
        )
    return declarations


class LLMRouter:
    """Routes tool-calling requests across 5 tiers (3 Gemini + 2 Groq) with fast failover."""

    def __init__(
        self,
        *,
        primary_llm: Any | None = None,
        fallback_llm: Any | None = None,
        gemini_api_key: str | None = None,
        groq_api_key: str | None = None,
        max_retries_per_provider: int = 1,
        retry_base_delay: float = 0.4,
    ) -> None:
        settings = get_settings()
        if gemini_api_key is not None:
            self._gemini_key = gemini_api_key.strip()
        else:
            self._gemini_key = (
                settings.gemini_api_key.strip()
                or settings.google_api_key.strip()
                or os.getenv("GEMINI_API_KEY", "").strip()
                or os.getenv("GOOGLE_API_KEY", "").strip()
            )
        if groq_api_key is not None:
            self._groq_key = groq_api_key.strip()
        else:
            self._groq_key = (
                settings.groq_api_key.strip() or os.getenv("GROQ_API_KEY", "").strip()
            )
        self._primary_override = primary_llm
        self._fallback_override = fallback_llm
        self._max_retries = max(0, max_retries_per_provider)
        self._retry_base_delay = max(0.0, retry_base_delay)

    def describe_providers(self) -> list[str]:
        """Return configured provider/model pairs in failover order (never exposes keys)."""
        chain: list[str] = []
        if self._primary_override is not None:
            chain.append(f"gemini:{PRIMARY_MODEL_NAME}(override)")
        elif self._gemini_key:
            chain.append(f"gemini:{PRIMARY_MODEL_NAME}")
            chain.append(f"gemini-3.5-flash:{GEMINI_SECONDARY_MODEL_NAME}")
            chain.append(f"gemini-2.5-flash:{GEMINI_TERTIARY_MODEL_NAME}")
        if self._fallback_override is not None:
            chain.append(f"groq:{FALLBACK_MODEL_NAME}(override)")
        elif self._groq_key:
            chain.append(f"groq:{FALLBACK_MODEL_NAME}")
            chain.append(f"groq-instant:{GROQ_INSTANT_MODEL_NAME}")
        return chain

    def _build_providers(self) -> list[tuple[str, str, Any]]:
        """Instantiate configured providers in strict 5-tier failover order."""
        providers: list[tuple[str, str, Any]] = []
        now_mono = time.monotonic()

        if self._primary_override is not None:
            providers.append(("gemini", PRIMARY_MODEL_NAME, self._primary_override))
        elif self._gemini_key:
            from langchain_google_genai import ChatGoogleGenerativeAI

            for provider_name, model_name in (
                ("gemini", PRIMARY_MODEL_NAME),
                ("gemini-3.5-flash", GEMINI_SECONDARY_MODEL_NAME),
                ("gemini-2.5-flash", GEMINI_TERTIARY_MODEL_NAME),
            ):
                if now_mono >= _provider_skip_until.get(provider_name, 0.0):
                    providers.append(
                        (
                            provider_name,
                            model_name,
                            ChatGoogleGenerativeAI(
                                model=model_name,
                                google_api_key=self._gemini_key,
                                temperature=0.1,
                                max_retries=0,
                                timeout=15,
                            ),
                        )
                    )

        if self._fallback_override is not None:
            providers.append(("groq", FALLBACK_MODEL_NAME, self._fallback_override))
        elif self._groq_key:
            from langchain_groq import ChatGroq

            for provider_name, model_name in (
                ("groq", FALLBACK_MODEL_NAME),
                ("groq-instant", GROQ_INSTANT_MODEL_NAME),
            ):
                if now_mono >= _provider_skip_until.get(provider_name, 0.0):
                    providers.append(
                        (
                            provider_name,
                            model_name,
                            ChatGroq(
                                model=model_name,
                                api_key=self._groq_key,
                                temperature=0.1,
                                max_retries=0,
                                timeout=15,
                            ),
                        )
                    )

        return providers

    async def ainvoke_with_tools(
        self,
        messages: Sequence[BaseMessage],
        tool_specs: Sequence[Any],
    ) -> LLMCallResult:
        """Invoke bound-tool LLMs across 5 tiers with fast failover and server-side logging."""
        declarations = _to_tool_declarations(tool_specs)
        providers = self._build_providers()

        if not providers:
            logger.warning(
                "No LLM providers available (GEMINI/GOOGLE_API_KEY and GROQ_API_KEY missing or cooling down)."
            )
            raise LLMUnavailableError("No LLM provider is currently available.")

        last_exc: Exception | None = None
        for idx, (provider_name, model_name, llm) in enumerate(providers):
            bound = llm.bind_tools(declarations) if declarations and hasattr(llm, "bind_tools") else llm
            for attempt in range(self._max_retries + 1):
                try:
                    response = await bound.ainvoke(list(messages))
                    if not isinstance(response, AIMessage):
                        response = AIMessage(content=str(response))
                    in_tok, out_tok = _extract_tokens(response)
                    return LLMCallResult(
                        message=response,
                        provider=provider_name,
                        model=model_name,
                        input_tokens=in_tok,
                        output_tokens=out_tok,
                        used_fallback=idx > 0,
                    )
                except Exception as exc:
                    last_exc = exc
                    status_code = getattr(exc, "status_code", None)
                    logger.warning(
                        "LLM tier failed: provider=%s model=%s attempt=%d/%d status=%s error=%s: %s",
                        provider_name,
                        model_name,
                        attempt + 1,
                        self._max_retries + 1,
                        status_code,
                        type(exc).__name__,
                        exc,
                    )
                    err_lower = f"{type(exc).__name__}: {exc}".lower()
                    if any(sig in err_lower for sig in _HARD_SKIP_SIGNALS):
                        _provider_skip_until[provider_name] = time.monotonic() + _PROVIDER_COOLDOWN_SECONDS
                        break

                    has_next = idx + 1 < len(providers)
                    is_rate_limit = status_code == 429 or any(
                        sig in err_lower for sig in _RATE_LIMIT_SIGNALS
                    )
                    is_tool_400 = status_code == 400 or any(
                        sig in err_lower for sig in _TOOL_400_SIGNALS
                    )
                    # Fail over immediately across tiers when a fallback exists (429/400/404/timeout).
                    if has_next and (is_fallback_worthy_error(exc) or is_rate_limit or is_tool_400):
                        break
                    # Only retry briefly on the final tier for transient rate limits / tool 400s.
                    can_retry = attempt < self._max_retries and (is_rate_limit or is_tool_400)
                    if can_retry:
                        delay = self._retry_base_delay * (2**attempt) + random.uniform(0.1, 0.3)
                        await asyncio.sleep(min(delay, 1.5))
                        continue

                    if has_next:
                        break

                    raise LLMUnavailableError("All configured LLM tiers failed.") from exc

        raise LLMUnavailableError(
            f"All LLM providers failed (last error: {type(last_exc).__name__})."
        )
