"""Batch B backend endpoint tests: guest login, scoped MCP activity, and live MCP probe."""

from __future__ import annotations

import asyncio
import socket
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
import uvicorn
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base, ChatMessage, ChatSession
from scripts.seed import seed_database


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@pytest_asyncio.fixture()
async def batch_b_server(tmp_path: Path):
    db_file = tmp_path / "batch_b.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with factory() as session:
        await seed_database(session)

    app = create_app()

    async def _override_get_db():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    set_mcp_session_factory_override(factory)

    port = _find_free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.05)

    try:
        yield f"http://127.0.0.1:{port}", factory
    finally:
        server.should_exit = True
        await task
        set_mcp_session_factory_override(None)
        await engine.dispose()


@pytest.mark.asyncio
async def test_guest_login_mcp_probe_and_activity_isolation(batch_b_server) -> None:
    base_url, factory = batch_b_server
    async with httpx.AsyncClient(base_url=base_url, timeout=20.0) as client:
        # 1. Guest login provisions isolated Bengaluru veg no-peanut ₹500 account.
        g1 = await client.post("/api/auth/guest")
        assert g1.status_code == 201, g1.text
        data1 = g1.json()
        assert data1["access_token"]
        assert data1["mcp_token"].startswith("twg_")
        prof = data1["user"]["profile"]
        assert prof["city"] == "Bengaluru"
        assert prof["diet"] == "veg"
        assert prof["allergens"] == ["peanut"]
        assert prof["default_budget"] == 500

        g2 = (await client.post("/api/auth/guest")).json()
        assert g2["user"]["id"] != data1["user"]["id"]

        # 2. Live /mcp probe returns exact 8 tool names + latency.
        probe_resp = await client.post(
            "/api/mcp/probe",
            headers={"Authorization": f"Bearer {data1['mcp_token']}"},
        )
        assert probe_resp.status_code == 200
        probe = probe_resp.json()
        assert probe["ok"] is True
        assert probe["tool_count"] == 8
        assert set(probe["tools"]) == {
            "search_restaurants",
            "get_menu",
            "add_to_cart",
            "view_cart",
            "preview_order",
            "place_order",
            "track_order",
            "cancel_order",
        }

        # 3. Scoped MCP activity feed returns User 1's calls only.
        async with factory() as session:
            cs = ChatSession(user_id=data1["user"]["id"], title="Guest test chat")
            session.add(cs)
            await session.flush()
            session.add(
                ChatMessage(
                    session_id=cs.id,
                    role="assistant",
                    content="Found 5 matches.",
                    tool_trace=[
                        {
                            "tool": "search_restaurants",
                            "source": "llm",
                            "status": "ok",
                            "latency_ms": 142,
                        }
                    ],
                )
            )
            await session.commit()

        act1 = await client.get(
            "/api/mcp/activity", headers={"Authorization": f"Bearer {data1['access_token']}"}
        )
        assert act1.status_code == 200
        rows1 = act1.json()
        assert len(rows1) == 1
        assert rows1[0]["tool"] == "search_restaurants"
        assert rows1[0]["latency_ms"] == 142

        # User 2 cannot see User 1's tool activity.
        act2 = await client.get(
            "/api/mcp/activity", headers={"Authorization": f"Bearer {g2['access_token']}"}
        )
        assert act2.status_code == 200
        assert act2.json() == []
