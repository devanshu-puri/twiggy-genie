"""LLMRouter (Gemini 2.5 Flash primary + Groq Llama-3.3-70B fallback) with rate limiting."""

from __future__ import annotations

import asyncio
import random
import time
from collections import defaultdict, deque
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from langchain_core.messages import AIMessage, BaseMessage

from app.config import get_settings

PRIMARY_MODEL_NAME = "gemini-2.5-flash"
GEMINI_SECONDARY_MODEL_NAME = "gemini-2.0-flash"
FALLBACK_MODEL_NAME = "openai/gpt-oss-120b"
TERTIARY_MODEL_NAME = "openai/gpt-oss-20b"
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
    "503",
    "504",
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
    """Return True for transient quota, rate-limit, timeout, or overload errors."""
    if isinstance(exc, TimeoutError):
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
    """Routes tool-calling chat requests to Gemini 2.5 Flash with automatic Groq fallback."""

    def __init__(
        self,
        *,
        primary_llm: Any | None = None,
        fallback_llm: Any | None = None,
        gemini_api_key: str | None = None,
        groq_api_key: str | None = None,
        max_retries_per_provider: int = 2,
        retry_base_delay: float = 0.5,
    ) -> None:
        settings = get_settings()
        self._gemini_key = (
            gemini_api_key if gemini_api_key is not None else settings.gemini_api_key.strip()
        )
        self._groq_key = groq_api_key if groq_api_key is not None else settings.groq_api_key.strip()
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
            chain.append(f"gemini-flash:{GEMINI_SECONDARY_MODEL_NAME}")
        if self._fallback_override is not None:
            chain.append(f"groq:{FALLBACK_MODEL_NAME}(override)")
        elif self._groq_key:
            chain.append(f"groq:{FALLBACK_MODEL_NAME}")
            chain.append(f"groq-fast:{TERTIARY_MODEL_NAME}")
            chain.append(f"groq-instant:{GROQ_INSTANT_MODEL_NAME}")
        return chain

    def _build_primary(self) -> Any | None:
        if self._primary_override is not None:
            return self._primary_override
        if not self._gemini_key:
            return None
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=PRIMARY_MODEL_NAME,
            google_api_key=self._gemini_key,
            temperature=0.1,
            max_retries=0,
            timeout=15,
        )

    def _build_fallback(self) -> Any | None:
        if self._fallback_override is not None:
            return self._fallback_override
        if not self._groq_key:
            return None
        from langchain_groq import ChatGroq

        return ChatGroq(
            model=FALLBACK_MODEL_NAME,
            api_key=self._groq_key,
            temperature=0.1,
            max_retries=0,
            timeout=15,
        )

    async def ainvoke_with_tools(
        self,
        messages: Sequence[BaseMessage],
        tool_specs: Sequence[Any],
    ) -> LLMCallResult:
        """Invoke primary LLM with bound tools; fail over across independent quota buckets."""
        declarations = _to_tool_declarations(tool_specs)
        providers: list[tuple[str, str, Any]] = []

        now_mono = time.monotonic()
        primary = self._build_primary()
        if primary is not None and now_mono >= _provider_skip_until.get("gemini", 0.0):
            providers.append(("gemini", PRIMARY_MODEL_NAME, primary))
            if self._primary_override is None and self._gemini_key:
                from langchain_google_genai import ChatGoogleGenerativeAI

                if now_mono >= _provider_skip_until.get("gemini-flash", 0.0):
                    providers.append(
                        (
                            "gemini-flash",
                            GEMINI_SECONDARY_MODEL_NAME,
                            ChatGoogleGenerativeAI(
                                model=GEMINI_SECONDARY_MODEL_NAME,
                                google_api_key=self._gemini_key,
                                temperature=0.1,
                                max_retries=0,
                                timeout=15,
                            ),
                        )
                    )
        fallback = self._build_fallback()
        if fallback is not None:
            if now_mono >= _provider_skip_until.get("groq", 0.0) or self._fallback_override is not None:
                providers.append(("groq", FALLBACK_MODEL_NAME, fallback))
            if self._fallback_override is None and self._groq_key:
                from langchain_groq import ChatGroq

                if now_mono >= _provider_skip_until.get("groq-fast", 0.0):
                    providers.append(
                        (
                            "groq-fast",
                            TERTIARY_MODEL_NAME,
                            ChatGroq(
                                model=TERTIARY_MODEL_NAME,
                                api_key=self._groq_key,
                                temperature=0.1,
                                max_retries=0,
                                timeout=15,
                            ),
                        )
                    )
                if now_mono >= _provider_skip_until.get("groq-instant", 0.0):
                    providers.append(
                        (
                            "groq-instant",
                            GROQ_INSTANT_MODEL_NAME,
                            ChatGroq(
                                model=GROQ_INSTANT_MODEL_NAME,
                                api_key=self._groq_key,
                                temperature=0.1,
                                max_retries=0,
                                timeout=15,
                            ),
                        )
                    )
        elif primary is not None and not providers:
            providers.append(("gemini", PRIMARY_MODEL_NAME, primary))

        if not providers:
            raise LLMUnavailableError(
                "No LLM API key is configured. Set GEMINI_API_KEY and/or GROQ_API_KEY in `.env`."
            )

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
                    err_lower = f"{type(exc).__name__}: {exc}".lower()
                    if any(sig in err_lower for sig in _HARD_SKIP_SIGNALS):
                        _provider_skip_until[provider_name] = time.monotonic() + _PROVIDER_COOLDOWN_SECONDS
                        break

                    has_next = idx + 1 < len(providers)
                    status_code = getattr(exc, "status_code", None)
                    is_rate_limit = status_code == 429 or any(
                        sig in err_lower for sig in _RATE_LIMIT_SIGNALS
                    )
                    is_tool_400 = status_code == 400 or any(
                        sig in err_lower for sig in _TOOL_400_SIGNALS
                    )
                    # Fail over immediately across providers when a fallback exists (fast recovery);
                    # apply bounded jittered retries on the final provider or Groq tool-call 400s.
                    if has_next and (is_rate_limit or (is_fallback_worthy_error(exc) and not is_tool_400)):
                        break
                    can_retry = attempt < self._max_retries and (
                        (is_rate_limit and not has_next) or (is_tool_400 and attempt == 0)
                    )
                    if can_retry:
                        delay = self._retry_base_delay * (2**attempt) + random.uniform(0.1, 0.35)
                        await asyncio.sleep(min(delay, 1.5))
                        continue

                    if has_next and (
                        is_fallback_worthy_error(exc)
                        or provider_name in ("gemini", "gemini-flash", "groq", "groq-fast")
                    ):
                        break

                    suffix = f" ({status_code})" if status_code is not None else ""
                    raise LLMUnavailableError(
                        f"LLM provider '{provider_name}' failed: {type(exc).__name__}{suffix}."
                    ) from exc

        raise LLMUnavailableError(
            f"All LLM providers failed (last error: {type(last_exc).__name__})."
        )
