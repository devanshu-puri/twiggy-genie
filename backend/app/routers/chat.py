"""SSE streaming Genie chat, deterministic confirm action, sessions, and live order SSE."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from collections.abc import AsyncIterator
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.graph import run_genie_turn
from app.agent.llm_router import LLMRouter, LLMUnavailableError, SlidingWindowRateLimiter
from app.agent.mcp_client import TwiggyMCPClient
from app.database import get_db
from app.models import ChatMessage, ChatSession, Confirmation, User
from app.models.base import utc_now
from app.routers.auth import get_current_user
from app.services.order_service import (
    OrderError,
    get_order_for_user_or_group_member,
    list_user_orders,
)

router = APIRouter(prefix="/api", tags=["agent"])
logger = logging.getLogger(__name__)
_bearer_scheme = HTTPBearer(auto_error=False)
_rate_limiter = SlidingWindowRateLimiter(max_requests=40, window_seconds=60)
# Ephemeral mirrors per chat session (no breaking DB migrations).
_SESSION_ACTIVE_RESULTS: dict[str, list[dict[str, Any]]] = {}
_SESSION_CONSTRAINTS: dict[str, dict[str, Any]] = {}
_SESSION_LOCKS: dict[str, asyncio.Lock] = {}


def _get_session_lock(session_id: str) -> asyncio.Lock:
    lock = _SESSION_LOCKS.get(session_id)
    if lock is None:
        lock = asyncio.Lock()
        _SESSION_LOCKS[session_id] = lock
    return lock


async def _void_confirmation_in_db(db: AsyncSession, user_id: str, confirmation_id: str) -> None:
    """Immediately expire a voided confirmation row so a stale ID can never be replayed."""
    row = await db.scalar(
        select(Confirmation).where(
            Confirmation.id == confirmation_id,
            Confirmation.user_id == user_id,
        )
    )
    if row is not None and row.used_at is None:
        row.expires_at = utc_now()


def _resolve_self_mcp_url(request: Request) -> str:
    """Resolve the real HTTP /mcp endpoint URL inside this container or test server.

    Behind TLS-terminating proxies (Railway/Render), ``request.base_url`` can report ``http://``
    for the public hostname, causing loopback redirects/errors in ``streamable_http_client``.
    Connecting to ``127.0.0.1:$PORT/mcp`` traverses the exact same HTTP ``/mcp`` stack with zero
    proxy round-trip.
    """
    env_port = os.environ.get("PORT", "").strip()
    if env_port.isdigit():
        return f"http://127.0.0.1:{env_port}/mcp"
    return f"{str(request.base_url).rstrip('/')}/mcp"


def _format_agent_error(exc: BaseException) -> str:
    """Unwrap ExceptionGroup/TaskGroup errors safely without leaking credentials."""
    if isinstance(exc, BaseExceptionGroup) and exc.exceptions:
        inner = ", ".join(type(sub).__name__ for sub in exc.exceptions)
        return f"Agent error ({type(exc).__name__}: {inner})."
    return f"Agent error ({type(exc).__name__})."


def get_llm_router() -> LLMRouter:
    """FastAPI dependency returning the configured LLMRouter (overridable in tests)."""
    return LLMRouter()


def get_chat_rate_limiter() -> SlidingWindowRateLimiter:
    return _rate_limiter


def _sse_frame(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


class ChatStreamRequest(BaseModel):
    message: str = Field(default="", max_length=2000)
    session_id: str | None = Field(default=None, max_length=64)
    active_results: list[dict[str, Any]] | None = None
    selected_context: dict[str, Any] | None = None
    ui_action: dict[str, Any] | None = None
    language: Literal["en", "hi", "kn", "te", "ta"] = "en"


class ChatConfirmRequest(BaseModel):
    session_id: str = Field(..., min_length=1, max_length=64)
    action: Literal["confirm_order", "cancel_preview"] = "confirm_order"
    confirmation_id: str | None = Field(default=None, max_length=64)
    language: Literal["en", "hi", "kn", "te", "ta"] = "en"


class ChatTranslateRequest(BaseModel):
    texts: list[str] = Field(..., min_length=1, max_length=60)
    target_language: Literal["en", "hi", "kn", "te", "ta"]


_TRANSLATE_LANG_META: dict[str, tuple[str, str]] = {
    "en": ("English", "Latin"),
    "hi": ("Hindi", "Devanagari"),
    "ta": ("Tamil", "Tamil script"),
    "kn": ("Kannada", "Kannada script"),
    "te": ("Telugu", "Telugu script"),
}
_TRANSLATION_CACHE: dict[tuple[str, str], str] = {}
_TRANSLATION_CACHE_MAX = 5000


async def _batch_translate_texts(
    texts: list[str],
    target_language: Literal["en", "hi", "kn", "te", "ta"],
    llm_router: LLMRouter,
) -> tuple[list[str], bool]:
    """Cached batch translator (deduplicated, 6s timeout, graceful original-text fallback)."""
    if target_language == "en":
        return list(texts), False

    results: list[str | None] = [None] * len(texts)
    missing_unique: list[str] = []
    missing_set: set[str] = set()

    for idx, raw_text in enumerate(texts):
        cleaned_key = raw_text.strip()
        if not cleaned_key:
            results[idx] = raw_text
            continue
        cached = _TRANSLATION_CACHE.get((target_language, cleaned_key))
        if cached is not None:
            results[idx] = cached
            continue
        if cleaned_key not in missing_set:
            missing_set.add(cleaned_key)
            missing_unique.append(cleaned_key)

    if not missing_unique:
        return [r if r is not None else texts[i] for i, r in enumerate(results)], True

    lang_name, script_name = _TRANSLATE_LANG_META[target_language]
    system_prompt = (
        f"You are a concise Indian food-app translator. Translate every string in the input "
        f"JSON array naturally into {lang_name} ({script_name}). Translate or transliterate "
        f"Indian dish and restaurant names into {script_name} (keep trailing digits and size "
        "hints translated naturally), while keeping ₹ numbers, ord_... IDs, and cnf_... IDs "
        "completely verbatim. Return ONLY a valid JSON array of translated strings in the "
        "exact same order and length — no markdown fences, no commentary."
    )
    user_prompt = json.dumps(missing_unique, ensure_ascii=False)
    translated_ok = False
    try:
        raw = await llm_router.ainvoke_text(
            [SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)],
            timeout_seconds=6.0,
        )
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = cleaned.strip("`")
            if cleaned.lower().startswith("json"):
                cleaned = cleaned[4:].strip()
        parsed = json.loads(cleaned)
        if isinstance(parsed, list) and len(parsed) == len(missing_unique):
            if len(_TRANSLATION_CACHE) + len(missing_unique) > _TRANSLATION_CACHE_MAX:
                _TRANSLATION_CACHE.clear()
            for src, dst in zip(missing_unique, parsed, strict=True):
                _TRANSLATION_CACHE[(target_language, src)] = str(dst)
            translated_ok = True
    except (LLMUnavailableError, json.JSONDecodeError, ValueError, TypeError) as exc:
        logger.warning("Translate fallback (%s): %s", target_language, type(exc).__name__)

    out: list[str] = []
    for idx, raw_text in enumerate(texts):
        if results[idx] is not None:
            out.append(results[idx])  # type: ignore[arg-type]
        else:
            key = raw_text.strip()
            out.append(_TRANSLATION_CACHE.get((target_language, key), raw_text))
    return out, translated_ok


@router.post("/translate")
async def translate_texts_endpoint(
    payload: ChatTranslateRequest,
    _current_user: User = Depends(get_current_user),
    llm_router: LLMRouter = Depends(get_llm_router),
) -> dict[str, Any]:
    """Cached batch translation endpoint for chat bubbles, dishes, restaurants, and checks."""
    translations, translated = await _batch_translate_texts(
        payload.texts, payload.target_language, llm_router
    )
    return {
        "target_language": payload.target_language,
        "translations": translations,
        "translated": translated,
    }


@router.post("/chat/translate")
async def translate_chat_messages(
    payload: ChatTranslateRequest,
    _current_user: User = Depends(get_current_user),
    llm_router: LLMRouter = Depends(get_llm_router),
) -> dict[str, Any]:
    """Backwards-compatible alias delegating to the cached batch translator."""
    translations, translated = await _batch_translate_texts(
        payload.texts, payload.target_language, llm_router
    )
    return {
        "target_language": payload.target_language,
        "translations": translations,
        "translated": translated,
    }


async def _build_order_memory_summary(session: AsyncSession, user_id: str) -> str:
    """Summarize up to 3 recent non-cancelled orders for G2 preference memory."""
    orders = await list_user_orders(session, user_id)
    past = [o for o in orders if o.status != "CANCELLED"][:3]
    if not past:
        return ""
    lines = []
    for order in past:
        dishes = ", ".join(f"{it.quantity}x {it.name}" for it in order.items[:3])
        lines.append(f"- {order.restaurant_name} ({order.restaurant_id}): {dishes} (INR {order.total})")
    return "\n".join(lines)


async def ensure_chat_schema(engine: Any) -> None:
    """Additively add ``chat_messages.metadata_json`` if missing (safe on live Neon/SQLite)."""
    try:
        dialect = engine.dialect.name
        async with engine.begin() as conn:
            if dialect == "postgresql":
                await conn.execute(
                    text(
                        "ALTER TABLE chat_messages "
                        "ADD COLUMN IF NOT EXISTS metadata_json JSONB"
                    )
                )
            elif dialect == "sqlite":
                cols = await conn.execute(text("PRAGMA table_info(chat_messages)"))
                names = {row[1] for row in cols.fetchall()}
                if names and "metadata_json" not in names:
                    await conn.execute(
                        text("ALTER TABLE chat_messages ADD COLUMN metadata_json JSON")
                    )
    except (SQLAlchemyError, OSError) as exc:
        logger.warning("Skipping additive metadata_json migration: %s", type(exc).__name__)


def _serialize_chat_message(m: ChatMessage) -> dict[str, Any]:
    meta = dict(m.metadata_json or {})
    if "tool_calls" not in meta and m.tool_trace:
        meta["tool_calls"] = m.tool_trace
    if "trust_receipt" not in meta and m.trust_receipt:
        meta["trust_receipt"] = m.trust_receipt
    if "security_notices" not in meta and m.security_events:
        meta["security_notices"] = m.security_events
    return {
        "id": m.id,
        "role": m.role,
        "content": m.content,
        "tool_trace": m.tool_trace or [],
        "security_events": m.security_events or [],
        "trust_receipt": m.trust_receipt,
        "metadata_json": meta,
        "created_at": m.created_at.isoformat(),
    }


async def _get_or_create_chat_session(
    db: AsyncSession,
    user_id: str,
    session_id: str | None,
    first_message: str,
) -> ChatSession:
    if session_id:
        stmt = select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.user_id == user_id,
        )
        existing = await db.scalar(stmt)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "ERR_SESSION_NOT_FOUND", "message": "Chat session not found."},
            )
        return existing

    title = first_message.strip()[:50] or "New order chat"
    created = ChatSession(user_id=user_id, title=title)
    db.add(created)
    await db.flush()
    return created


async def _load_history(db: AsyncSession, session_id: str) -> list[dict[str, str]]:
    stmt = (
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.asc())
    )
    rows = list((await db.scalars(stmt)).all())
    return [{"role": row.role, "content": row.content} for row in rows[-12:]]


@router.get("/chat/sessions")
async def list_chat_sessions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = (
        select(ChatSession, func.count(ChatMessage.id).label("msg_count"))
        .outerjoin(ChatMessage, ChatMessage.session_id == ChatSession.id)
        .where(ChatSession.user_id == current_user.id)
        .group_by(ChatSession.id)
        .order_by(ChatSession.updated_at.desc())
        .limit(30)
    )
    rows = (await db.execute(stmt)).all()
    return [
        {
            "id": s.id,
            "title": s.title,
            "message_count": int(msg_count or 0),
            "pending_confirmation_id": s.pending_confirmation_id,
            "pending_high_value_step": s.pending_high_value_step,
            "updated_at": s.updated_at.isoformat(),
        }
        for s, msg_count in rows
    ]


@router.get("/chat/sessions/{session_id}")
async def read_chat_session(
    session_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    chat_session = await db.scalar(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.user_id == current_user.id,
        )
    )
    if chat_session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ERR_SESSION_NOT_FOUND", "message": "Chat session not found."},
        )
    stmt = (
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.asc())
    )
    rows = list((await db.scalars(stmt)).all())
    return {
        "id": chat_session.id,
        "title": chat_session.title,
        "pending_confirmation_id": chat_session.pending_confirmation_id,
        "pending_high_value_step": chat_session.pending_high_value_step,
        "updated_at": chat_session.updated_at.isoformat(),
        "messages": [_serialize_chat_message(m) for m in rows],
    }


@router.delete("/chat/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_chat_session(
    session_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    chat_session = await db.scalar(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.user_id == current_user.id,
        )
    )
    if chat_session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ERR_SESSION_NOT_FOUND", "message": "Chat session not found."},
        )
    _SESSION_ACTIVE_RESULTS.pop(session_id, None)
    _SESSION_CONSTRAINTS.pop(session_id, None)
    _SESSION_LOCKS.pop(session_id, None)
    await db.delete(chat_session)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/chat/sessions/{session_id}/messages")
async def read_chat_messages(
    session_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    chat_session = await db.scalar(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.user_id == current_user.id,
        )
    )
    if chat_session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ERR_SESSION_NOT_FOUND", "message": "Chat session not found."},
        )
    stmt = (
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.asc())
    )
    rows = list((await db.scalars(stmt)).all())
    return [_serialize_chat_message(m) for m in rows]


@router.post("/chat/stream")
async def chat_stream(
    request: Request,
    payload: ChatStreamRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    llm_router: LLMRouter = Depends(get_llm_router),
) -> StreamingResponse:
    """Stream Genie tokens, MCP tool traces, security intercepts, and Trust Receipts via SSE."""
    client_ip = request.client.host if request.client else "unknown"
    if not _rate_limiter.allow(f"{client_ip}:{current_user.id}"):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "ERR_RATE_LIMITED", "message": "Too many messages. Wait a moment."},
        )

    if not payload.message.strip() and not payload.ui_action:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "ERR_EMPTY_REQUEST", "message": "Provide a message or ui_action."},
        )

    assert credentials is not None
    raw_bearer = credentials.credentials
    mcp_url = _resolve_self_mcp_url(request)
    effective_message = payload.message.strip() or (
        f"[{payload.ui_action.get('type')}]" if payload.ui_action else ""
    )
    chat_session = await _get_or_create_chat_session(
        db, current_user.id, payload.session_id, effective_message
    )
    history = await _load_history(db, chat_session.id)
    memory = await _build_order_memory_summary(db, current_user.id)

    db.add(ChatMessage(session_id=chat_session.id, role="user", content=effective_message))
    await db.commit()

    profile_dict = {
        "name": current_user.name,
        "diet": current_user.profile.diet,
        "allergens": list(current_user.profile.allergens),
        "city": current_user.profile.city,
        "address": current_user.profile.address,
        "default_budget": current_user.profile.default_budget,
    }
    session_id = chat_session.id
    user_id = current_user.id
    pending_cnf = chat_session.pending_confirmation_id
    pending_hv_step = chat_session.pending_high_value_step
    active_cards = (
        payload.active_results
        if payload.active_results is not None
        else _SESSION_ACTIVE_RESULTS.get(session_id, [])
    )
    existing_constraints = dict(_SESSION_CONSTRAINTS.get(session_id) or {})

    async def event_generator() -> AsyncIterator[str]:
        queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()

        async def on_event(event: str, data: dict[str, Any]) -> None:
            await queue.put((event, data))

        yield _sse_frame("session", {"session_id": session_id})

        mcp_client = TwiggyMCPClient(mcp_url=mcp_url, bearer_token=raw_bearer)
        lock = _get_session_lock(session_id)

        async def _run_turn() -> None:
            try:
                async with lock:
                    refreshed_pre = await db.get(ChatSession, session_id)
                    live_cnf = (
                        refreshed_pre.pending_confirmation_id
                        if refreshed_pre is not None
                        else pending_cnf
                    )
                    live_hv = (
                        refreshed_pre.pending_high_value_step
                        if refreshed_pre is not None
                        else pending_hv_step
                    )
                    result = await run_genie_turn(
                        user_message=payload.message,
                        action=None,
                        profile_dict=profile_dict,
                        history_messages=history,
                        pending_confirmation_id=live_cnf,
                        pending_high_value_step=live_hv,
                        mcp_client=mcp_client,
                        llm_router=llm_router,
                        order_memory=memory,
                        active_search_results=active_cards,
                        selected_context=payload.selected_context,
                        session_constraints=existing_constraints,
                        ui_action=payload.ui_action,
                        language=payload.language,
                        on_event=on_event,
                    )
                    if result.reset_session_constraints:
                        _SESSION_CONSTRAINTS.pop(session_id, None)
                        _SESSION_ACTIVE_RESULTS.pop(session_id, None)
                    else:
                        _SESSION_CONSTRAINTS[session_id] = result.session_constraints
                        if result.search_results:
                            _SESSION_ACTIVE_RESULTS[session_id] = result.search_results
                    if result.voided_confirmation_id:
                        await _void_confirmation_in_db(db, user_id, result.voided_confirmation_id)
                    refreshed = await db.get(ChatSession, session_id)
                    if refreshed is not None:
                        refreshed.pending_confirmation_id = result.pending_confirmation_id
                        refreshed.pending_high_value_step = result.pending_high_value_step
                        refreshed.updated_at = utc_now()
                    metadata_json: dict[str, Any] = {
                        "tool_calls": result.tool_trace or [],
                        "dish_cards": result.search_results or [],
                        "follow_ups": result.quick_replies or [],
                        "trust_receipt": result.trust_receipt,
                        "security_notices": result.security_events or [],
                        "confirmation_id": result.pending_confirmation_id,
                        "ui_phase": result.ui_phase,
                        "suggested_quantity": result.suggested_quantity,
                    }
                    db.add(
                        ChatMessage(
                            session_id=session_id,
                            role="assistant",
                            content=result.assistant_text,
                            tool_trace=result.tool_trace or None,
                            security_events=result.security_events or None,
                            trust_receipt=result.trust_receipt,
                            metadata_json=metadata_json,
                        )
                    )
                    await db.commit()
                    await queue.put(
                        (
                            "done",
                            {
                                "session_id": session_id,
                                "pending_confirmation_id": result.pending_confirmation_id,
                                "pending_high_value_step": result.pending_high_value_step,
                                "ui_phase": result.ui_phase,
                                "suggested_quantity": result.suggested_quantity,
                                "search_results": result.search_results,
                                "quick_replies": result.quick_replies,
                                "order_placed": result.order_placed,
                                "provider": result.provider,
                                "model": result.model,
                                "used_fallback": result.used_fallback,
                                "input_tokens": result.input_tokens,
                                "output_tokens": result.output_tokens,
                            },
                        )
                    )
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Genie chat turn failed")
                await queue.put(
                    ("error", {"code": "ERR_AGENT_FAILED", "message": _format_agent_error(exc)})
                )
            finally:
                await queue.put(None)

        task = asyncio.create_task(_run_turn())
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=3.0)
                except TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                if item is None:
                    break
                ev_name, ev_data = item
                yield _sse_frame(ev_name, ev_data)
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.post("/chat/confirm")
async def confirm_pending_order(
    request: Request,
    payload: ChatConfirmRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    llm_router: LLMRouter = Depends(get_llm_router),
) -> dict[str, Any]:
    """Deterministic human-only confirmation / cancellation endpoint calling /mcp."""
    assert credentials is not None
    lock = _get_session_lock(payload.session_id)
    async with lock:
        chat_session = await db.scalar(
            select(ChatSession)
            .where(
                ChatSession.id == payload.session_id,
                ChatSession.user_id == current_user.id,
            )
            .execution_options(populate_existing=True)
        )
        if chat_session is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "ERR_SESSION_NOT_FOUND", "message": "Chat session not found."},
            )

        # Card-bound confirmation safety: reject stale Trust Receipt cards explicitly.
        if (
            payload.confirmation_id is not None
            and payload.confirmation_id != chat_session.pending_confirmation_id
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "ERR_STALE_CONFIRMATION",
                    "message": "This Trust Receipt is outdated. Please preview your cart again.",
                },
            )

        mcp_url = _resolve_self_mcp_url(request)
        mcp_client = TwiggyMCPClient(mcp_url=mcp_url, bearer_token=credentials.credentials)
        result = await run_genie_turn(
            user_message="",
            action=payload.action,
            profile_dict={
                "name": current_user.name,
                "diet": current_user.profile.diet,
                "allergens": list(current_user.profile.allergens),
                "city": current_user.profile.city,
                "address": current_user.profile.address,
                "default_budget": current_user.profile.default_budget,
            },
            history_messages=[],
            pending_confirmation_id=chat_session.pending_confirmation_id,
            pending_high_value_step=chat_session.pending_high_value_step,
            mcp_client=mcp_client,
            llm_router=llm_router,
            language=payload.language,
        )

        if result.reset_session_constraints:
            _SESSION_CONSTRAINTS.pop(chat_session.id, None)
            _SESSION_ACTIVE_RESULTS.pop(chat_session.id, None)
        if result.voided_confirmation_id:
            await _void_confirmation_in_db(db, current_user.id, result.voided_confirmation_id)
        chat_session.pending_confirmation_id = result.pending_confirmation_id
        chat_session.pending_high_value_step = result.pending_high_value_step
        chat_session.updated_at = utc_now()
        db.add(
            ChatMessage(
                session_id=chat_session.id,
                role="assistant",
                content=result.assistant_text,
                tool_trace=result.tool_trace or None,
                metadata_json={
                    "tool_calls": result.tool_trace or [],
                    "confirmation_id": result.pending_confirmation_id,
                    "ui_phase": result.ui_phase,
                    "suggested_quantity": result.suggested_quantity,
                },
            )
        )
        await db.commit()

        return {
            "session_id": chat_session.id,
            "assistant_text": result.assistant_text,
            "tool_trace": result.tool_trace,
            "pending_confirmation_id": result.pending_confirmation_id,
            "pending_high_value_step": result.pending_high_value_step,
            "ui_phase": result.ui_phase,
            "suggested_quantity": result.suggested_quantity,
            "order_placed": result.order_placed,
        }


@router.get("/mcp/activity")
async def read_mcp_activity(
    limit: int = 25,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return recent MCP tool calls strictly scoped to the authenticated user."""
    capped = max(1, min(limit, 50))
    stmt = (
        select(ChatMessage, ChatSession.title)
        .join(ChatSession, ChatMessage.session_id == ChatSession.id)
        .where(
            ChatSession.user_id == current_user.id,
            ChatMessage.tool_trace.is_not(None),
        )
        .order_by(ChatMessage.created_at.desc())
        .limit(30)
    )
    rows = (await db.execute(stmt)).all()
    activity: list[dict[str, Any]] = []
    for msg, session_title in rows:
        trace_list = msg.tool_trace or []
        for entry in reversed(trace_list):
            activity.append(
                {
                    "timestamp": msg.created_at.isoformat(),
                    "session_title": session_title,
                    "caller": entry.get("source") or "llm",
                    "tool": entry.get("tool") or "unknown",
                    "status": entry.get("status") or "ok",
                    "error_code": entry.get("error_code"),
                    "latency_ms": int(entry.get("latency_ms") or 0),
                    "summary": entry.get("summary"),
                }
            )
            if len(activity) >= capped:
                return activity
    return activity


@router.post("/mcp/probe")
async def probe_mcp_connection(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    _current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    """Run a live tools/list check against our own /mcp endpoint and return latency + tools."""
    assert credentials is not None
    mcp_url = _resolve_self_mcp_url(request)
    mcp_client = TwiggyMCPClient(mcp_url=mcp_url, bearer_token=credentials.credentials)
    started = time.perf_counter()
    try:
        tools = await mcp_client.list_all_tools()
        latency_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": True,
            "url": mcp_url,
            "latency_ms": latency_ms,
            "tool_count": len(tools),
            "tools": [t.name for t in tools],
        }
    except (OSError, TimeoutError, RuntimeError, ValueError, ExceptionGroup) as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "url": mcp_url,
            "latency_ms": latency_ms,
            "tool_count": 0,
            "tools": [],
            "error": type(exc).__name__,
        }


@router.get("/orders/{order_id}/stream")
async def stream_order_status(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """G3: Push timestamp-computed live order status updates via SSE until terminal state."""
    try:
        initial_order = await get_order_for_user_or_group_member(db, current_user.id, order_id)
    except OrderError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    async def order_events() -> AsyncIterator[str]:
        last_status: str | None = None
        for _ in range(90):  # ~3 min max stream cap covering full 150s lifecycle
            order = await get_order_for_user_or_group_member(db, current_user.id, order_id)
            if order.status != last_status:
                last_status = order.status
                yield _sse_frame("status", order.model_dump(mode="json"))
            if order.status in ("DELIVERED", "CANCELLED"):
                yield _sse_frame("done", {"order_id": order.order_id, "status": order.status})
                return
            await asyncio.sleep(2)

    _ = initial_order
    return StreamingResponse(
        order_events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
