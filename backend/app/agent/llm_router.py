"""LLMRouter with recursive MCP schema sanitization, 5-tier failover, and rate limiting."""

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

# Exact bare model IDs (no `models/` prefix), tried in strict failover order.
# Note: live Groq diagnostic confirmed `llama-3.3-70b-versatile` & `llama-3.1-8b-instant`
# return 404 model_not_found on this account, while `openai/gpt-oss-120b` (1.37s) and
# `openai/gpt-oss-20b` (2.20s) succeed with valid sanitized tool calls.
PRIMARY_MODEL_NAME = "gemini-3.5-flash-lite"
GEMINI_SECONDARY_MODEL_NAME = "gemini-3.5-flash"
GEMINI_TERTIARY_MODEL_NAME = "gemini-2.5-flash"
FALLBACK_MODEL_NAME = "openai/gpt-oss-120b"
GROQ_INSTANT_MODEL_NAME = "openai/gpt-oss-20b"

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
    "model_not_found",
    "malformed_function_call",
    "malformed function call",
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
_TOOL_400_SIGNALS = (
    "badrequesterror",
    "tool_use_failed",
    "failed to call a function",
    "malformed_function_call",
    "malformed function call",
    "400",
)

_STRIP_SCHEMA_KEYS = frozenset(
    {
        "$defs",
        "definitions",
        "$schema",
        "additionalProperties",
        "title",
        "default",
        "examples",
        "pattern",
    }
)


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


def sanitize_schema_for_llm(
    schema: dict[str, Any],
    *,
    allow_nullable: bool = True,
) -> dict[str, Any]:
    """Recursively sanitize a strict Pydantic/MCP JSON Schema for LLM tool-calling APIs.

    Leaves the authoritative `/mcp` server schemas (`extra="forbid"` / `additionalProperties: false`)
    completely untouched while preventing silent empty tool-calls / 400 errors in Gemini and Groq:
      - resolves `$defs`/`definitions`/`$ref`
      - flattens nullable `anyOf: [{"type": T}, {"type": "null"}]` into `{"type": T, "nullable": True}`
        (or clean `{"type": T}` when `allow_nullable=False` for Groq's validator, which rejects
        emitted `null` values when given OpenAPI `nullable: true`)
      - strips unsupported metadata (`additionalProperties`, `$schema`, `title`, `default`, `examples`, `pattern`)
    """
    if not isinstance(schema, dict):
        return schema

    defs: dict[str, Any] = {}
    raw_defs = schema.get("$defs")
    if isinstance(raw_defs, dict):
        defs.update(raw_defs)
    raw_definitions = schema.get("definitions")
    if isinstance(raw_definitions, dict):
        defs.update(raw_definitions)

    def _resolve(node: Any, seen_refs: frozenset[str]) -> Any:
        if isinstance(node, list):
            return [_resolve(item, seen_refs) for item in node]
        if not isinstance(node, dict):
            return node

        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/"):
            target_name = ref.rsplit("/", 1)[-1]
            if target_name in defs and target_name not in seen_refs:
                merged = dict(defs[target_name])
                for k, v in node.items():
                    if k != "$ref":
                        merged[k] = v
                return _resolve(merged, seen_refs | {target_name})

        out: dict[str, Any] = {}
        any_of = node.get("anyOf")
        if isinstance(any_of, list):
            non_null = [
                opt
                for opt in any_of
                if not (isinstance(opt, dict) and opt.get("type") == "null")
            ]
            has_null = len(non_null) < len(any_of)
            if len(non_null) == 1 and isinstance(non_null[0], dict):
                flattened = _resolve(non_null[0], seen_refs)
                if isinstance(flattened, dict):
                    out.update(flattened)
                    if has_null and allow_nullable and "nullable" not in out:
                        out["nullable"] = True
            else:
                out["anyOf"] = [_resolve(opt, seen_refs) for opt in any_of]

        for key, value in node.items():
            if key in _STRIP_SCHEMA_KEYS or key in ("$ref", "anyOf"):
                continue
            if key == "properties" and isinstance(value, dict):
                out["properties"] = {
                    prop_name: _resolve(prop_schema, seen_refs)
                    for prop_name, prop_schema in value.items()
                }
            elif key == "items":
                out["items"] = _resolve(value, seen_refs)
            else:
                out[key] = _resolve(value, seen_refs)
        return out

    sanitized = _resolve(schema, frozenset())
    return sanitized if isinstance(sanitized, dict) else {"type": "object", "properties": {}}


def is_fallback_worthy_error(exc: Exception) -> bool:
    """Return True for transient quota, rate-limit, bad-model/schema (400/404), timeout, or overload."""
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


def _to_tool_declarations(
    tool_specs: Sequence[Any],
    *,
    allow_nullable: bool = True,
) -> list[dict[str, Any]]:
    """Convert MCPToolSpec objects into sanitized, portable function-calling tool schemas."""
    declarations: list[dict[str, Any]] = []
    for spec in tool_specs:
        raw_schema = spec.input_schema if isinstance(spec.input_schema, dict) else {}
        declarations.append(
            {
                "type": "function",
                "function": {
                    "name": spec.name,
                    "description": spec.description,
                    "parameters": sanitize_schema_for_llm(
                        raw_schema, allow_nullable=allow_nullable
                    ),
                },
            }
        )
    return declarations


class LLMRouter:
    """Routes tool-calling requests across 5 tiers (3 Gemini + 2 Groq) with 6s fast failover."""

    def __init__(
        self,
        *,
        primary_llm: Any | None = None,
        fallback_llm: Any | None = None,
        gemini_api_key: str | None = None,
        groq_api_key: str | None = None,
        max_retries_per_provider: int = 0,
        retry_base_delay: float = 0.3,
        per_tier_timeout_seconds: float = 6.0,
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
        self._timeout = max(1.0, per_tier_timeout_seconds)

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
                                timeout=self._timeout,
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
                                timeout=self._timeout,
                            ),
                        )
                    )

        return providers

    async def ainvoke_with_tools(
        self,
        messages: Sequence[BaseMessage],
        tool_specs: Sequence[Any],
    ) -> LLMCallResult:
        """Invoke bound-tool LLMs across 5 tiers with fast 6s failover and server-side logging."""
        gemini_declarations = _to_tool_declarations(tool_specs, allow_nullable=True)
        groq_declarations = _to_tool_declarations(tool_specs, allow_nullable=False)
        providers = self._build_providers()

        if not providers:
            logger.warning(
                "No LLM providers available (GEMINI/GOOGLE_API_KEY and GROQ_API_KEY missing or cooling down)."
            )
            raise LLMUnavailableError("No LLM provider is currently available.")

        last_exc: Exception | None = None
        for idx, (provider_name, model_name, llm) in enumerate(providers):
            decls = groq_declarations if provider_name.startswith("groq") else gemini_declarations
            bound = llm.bind_tools(decls) if decls and hasattr(llm, "bind_tools") else llm
            for attempt in range(self._max_retries + 1):
                try:
                    response = await asyncio.wait_for(
                        bound.ainvoke(list(messages)),
                        timeout=self._timeout,
                    )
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
                        _provider_skip_until[provider_name] = (
                            time.monotonic() + _PROVIDER_COOLDOWN_SECONDS
                        )
                        break

                    has_next = idx + 1 < len(providers)
                    is_rate_limit = status_code == 429 or any(
                        sig in err_lower for sig in _RATE_LIMIT_SIGNALS
                    )
                    is_tool_400 = status_code == 400 or any(
                        sig in err_lower for sig in _TOOL_400_SIGNALS
                    )
                    if has_next and (is_fallback_worthy_error(exc) or is_rate_limit or is_tool_400):
                        break
                    can_retry = attempt < self._max_retries and (is_rate_limit or is_tool_400)
                    if can_retry:
                        delay = self._retry_base_delay * (2**attempt) + random.uniform(0.05, 0.2)
                        await asyncio.sleep(min(delay, 1.0))
                        continue

                    if has_next:
                        break

                    raise LLMUnavailableError("All configured LLM tiers failed.") from exc

        raise LLMUnavailableError(
            f"All LLM providers failed (last error: {type(last_exc).__name__})."
        )

    async def ainvoke_text(
        self,
        messages: Sequence[BaseMessage],
        *,
        timeout_seconds: float = 6.0,
    ) -> str:
        """Invoke configured LLM tiers WITHOUT tools (used for lightweight chat translation)."""
        providers = self._build_providers()
        if not providers:
            raise LLMUnavailableError("No LLM provider is currently available.")
        eff_timeout = max(1.0, min(timeout_seconds, self._timeout))
        for provider_name, model_name, llm in providers:
            try:
                response = await asyncio.wait_for(
                    llm.ainvoke(list(messages)),
                    timeout=eff_timeout,
                )
                content = response.content if isinstance(response, AIMessage) else str(response)
                text = content if isinstance(content, str) else str(content)
                if text.strip():
                    return text.strip()
            except Exception as exc:  # noqa: BLE001 — fail over across all provider SDK errors
                logger.warning(
                    "LLM text tier failed: provider=%s model=%s error=%s: %s",
                    provider_name,
                    model_name,
                    type(exc).__name__,
                    exc,
                )
                continue
        raise LLMUnavailableError("All LLM text tiers failed.")
