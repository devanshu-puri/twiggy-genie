"""FastAPI application entrypoint for Twiggy Genie."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.database import check_db_health, dispose_engine, get_engine
from app.mcp.server import create_mcp_asgi_handler, create_mcp_server
from app.routers import auth, break_it, chat, commerce, group, voice
from app.routers import eval as eval_router

APP_VERSION = "0.1.0"


def create_app() -> FastAPI:
    """Create and configure the FastAPI application with an isolated FastMCP instance."""
    settings = get_settings()
    mcp_server = create_mcp_server()
    # Must be called before lifespan enters mcp_server.session_manager.run().
    mcp_handler = create_mcp_asgi_handler(mcp_server)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        engine = get_engine()
        if engine is not None:
            await chat.ensure_chat_schema(engine)
            await group.ensure_group_schema(engine)
        async with mcp_server.session_manager.run():
            yield
        await dispose_engine()

    application = FastAPI(
        title="Twiggy Genie API",
        version=APP_VERSION,
        description=(
            "Policy-gated food ordering commerce API, remote MCP server (/mcp), "
            "and LangGraph orchestrator."
        ),
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(auth.router)
    application.include_router(eval_router.router)
    application.include_router(commerce.router)
    application.include_router(chat.router)
    application.include_router(break_it.router)
    application.include_router(group.router)
    application.include_router(voice.router)
    # Direct route registration prevents Starlette's 307 trailing-slash redirect on POST /mcp.
    application.add_route(
        "/mcp",
        mcp_handler,
        methods=["GET", "POST", "DELETE"],
        include_in_schema=False,
    )
    application.add_route(
        "/mcp/",
        mcp_handler,
        methods=["GET", "POST", "DELETE"],
        include_in_schema=False,
    )

    @application.get("/healthz", tags=["system"])
    async def healthz() -> JSONResponse:
        db_health = await check_db_health()
        is_degraded = db_health["status"] == "error"
        payload: dict[str, Any] = {
            "status": "degraded" if is_degraded else "ok",
            "service": "twiggy-genie-backend",
            "version": APP_VERSION,
            "environment": settings.environment,
            "restaurants": db_health["restaurants"],
            "dishes": db_health["dishes"],
            "database": {
                "status": db_health["status"],
                "connected": db_health["connected"],
                "detail": db_health["detail"],
            },
        }
        return JSONResponse(status_code=503 if is_degraded else 200, content=payload)

    @application.get("/", tags=["system"])
    async def root() -> dict[str, str]:
        return {
            "service": "twiggy-genie-backend",
            "version": APP_VERSION,
            "health": "/healthz",
            "mcp": "/mcp",
            "docs": "/docs",
        }

    return application


app = create_app()
