"""Per-request Bearer token authentication ContextVar and ASGI wrapper for /mcp."""

from __future__ import annotations

import json
from contextvars import ContextVar, Token
from typing import Any

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.types import ASGIApp, Receive, Scope, Send

from app.database import get_session_factory
from app.services.auth_service import AuthError, resolve_user_by_bearer

_current_mcp_user_id: ContextVar[str | None] = ContextVar(
    "current_mcp_user_id",
    default=None,
)
_session_factory_override: async_sessionmaker[AsyncSession] | None = None


def set_mcp_session_factory_override(
    factory: async_sessionmaker[AsyncSession] | None,
) -> None:
    """Allow automated tests to inject an isolated async session factory for /mcp."""
    global _session_factory_override
    _session_factory_override = factory


def get_mcp_session_factory() -> async_sessionmaker[AsyncSession]:
    """Return the active async session factory for MCP requests and tools."""
    if _session_factory_override is not None:
        return _session_factory_override
    return get_session_factory()


def set_current_mcp_user_id(user_id: str) -> Token[str | None]:
    """Bind authenticated ``user_id`` to the current async execution context."""
    return _current_mcp_user_id.set(user_id)


def reset_current_mcp_user_id(token: Token[str | None]) -> None:
    """Restore previous context after an MCP HTTP request finishes."""
    _current_mcp_user_id.reset(token)


def get_authenticated_user_id() -> str:
    """Return authenticated ``user_id`` for the active MCP tool invocation."""
    user_id = _current_mcp_user_id.get()
    if not user_id:
        raise PermissionError("Unauthenticated MCP request: missing Bearer token.")
    return user_id


async def _send_json_error(
    send: Send,
    status_code: int,
    code: int,
    message: str,
) -> None:
    body = json.dumps(
        {
            "jsonrpc": "2.0",
            "error": {"code": code, "message": message},
            "id": None,
        }
    ).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status_code,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("ascii")),
                (b"www-authenticate", b"Bearer"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


def _extract_bearer_token(scope: Scope) -> str | None:
    headers: list[tuple[bytes, bytes]] = scope.get("headers", [])
    for raw_key, raw_value in headers:
        if raw_key.lower() == b"authorization":
            value = raw_value.decode("latin-1").strip()
            scheme, _, credentials = value.partition(" ")
            if scheme.lower() == "bearer" and credentials.strip():
                return credentials.strip()
    return None


class BearerAuthMCPASGIApp:
    """ASGI endpoint that enforces Bearer auth and binds ``user_id`` before FastMCP runs."""

    def __init__(self, inner_app: ASGIApp) -> None:
        self._inner_app = inner_app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._inner_app(scope, receive, send)
            return

        raw_token = _extract_bearer_token(scope)
        if not raw_token:
            await _send_json_error(
                send,
                401,
                -32001,
                "Missing Authorization: Bearer <token> header.",
            )
            return

        session_factory = get_mcp_session_factory()
        try:
            async with session_factory() as session:
                user = await resolve_user_by_bearer(session, raw_token)
                user_id = user.id
        except AuthError as exc:
            await _send_json_error(send, 401, -32001, exc.message)
            return
        except (SQLAlchemyError, OSError, TimeoutError, RuntimeError):
            await _send_json_error(send, 503, -32000, "Authentication service unavailable.")
            return

        ctx_token = set_current_mcp_user_id(user_id)
        try:
            await self._inner_app(scope, receive, send)
        finally:
            reset_current_mcp_user_id(ctx_token)


def build_mcp_route_handler(mcp_starlette_app: ASGIApp, path_prefix: str = "/") -> Any:
    """Extract FastMCP's streamable HTTP ASGI handler and wrap it with Bearer auth."""
    # Starlette routes hold the StreamableHTTPASGIApp endpoint directly, avoiding 307 redirects.
    routes = getattr(mcp_starlette_app, "routes", [])
    endpoint: ASGIApp | None = None
    for route in routes:
        if getattr(route, "path", None) == path_prefix:
            endpoint = route.endpoint
            break
    if endpoint is None:
        raise RuntimeError(f"Could not locate FastMCP route endpoint for path '{path_prefix}'.")
    return BearerAuthMCPASGIApp(endpoint)
