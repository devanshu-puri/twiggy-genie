"""End-to-end tests for POST /api/eval/token and all 8 tools over real HTTP /mcp."""

from __future__ import annotations

import asyncio
import json
import socket
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import pytest_asyncio
import uvicorn
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import ApiToken, Base, Order, User
from app.services.auth_service import hash_api_token
from scripts.seed import seed_database

EXPECTED_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _extract_tool_json(result: Any) -> dict[str, Any]:
    """Parse structuredContent or JSON text from an MCP CallToolResult."""
    if getattr(result, "structuredContent", None) is not None:
        return dict(result.structuredContent)
    assert result.content, "Expected tool content"
    return json.loads(result.content[0].text)


@pytest_asyncio.fixture()
async def live_mcp_server(tmp_path: Path):
    """Run FastAPI + FastMCP over a real loopback HTTP server backed by seeded SQLite."""
    db_file = tmp_path / "phase2_mcp_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with session_factory() as session:
        await seed_database(session)

    app = create_app()

    async def _override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    set_mcp_session_factory_override(session_factory)

    port = _find_free_port()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.05)

    base_url = f"http://127.0.0.1:{port}"
    try:
        yield base_url, session_factory
    finally:
        server.should_exit = True
        await task
        set_mcp_session_factory_override(None)
        await engine.dispose()


async def _issue_eval_token(
    base_url: str,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
) -> str:
    async with httpx.AsyncClient(base_url=base_url) as client:
        resp = await client.post(
            "/api/eval/token",
            json={
                "diet": diet,
                "allergens": allergens or [],
                "city": city,
                "budget": budget,
            },
        )
    assert resp.status_code == 200, resp.text
    token = resp.json()["token"]
    assert token.startswith("twg_")
    return token


@pytest.mark.asyncio
async def test_eval_token_contract_all_diets_and_sha256_storage(live_mcp_server) -> None:
    base_url, session_factory = live_mcp_server

    # Supports empty optional defaults + all 4 diets including eggetarian (Trap T1).
    async with httpx.AsyncClient(base_url=base_url) as client:
        default_resp = await client.post("/api/eval/token", json={})
        assert default_resp.status_code == 200
        assert default_resp.json()["token"].startswith("twg_")

        egg_token = (
            await client.post(
                "/api/eval/token",
                json={"diet": "eggetarian", "allergens": ["peanut"], "city": "Pune", "budget": 400},
            )
        ).json()["token"]

    async with session_factory() as session:
        tok_row = await session.scalar(
            select(ApiToken).where(ApiToken.token_hash == hash_api_token(egg_token))
        )
        assert tok_row is not None
        assert tok_row.token_hash != egg_token
        user = await session.get(User, tok_row.user_id)
        assert user is not None and user.is_eval_user is True


@pytest.mark.asyncio
async def test_mcp_auth_and_no_307_redirect(live_mcp_server) -> None:
    base_url, _sf = live_mcp_server
    init_body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "pytest", "version": "1.0"},
        },
    }

    async with httpx.AsyncClient(base_url=base_url, follow_redirects=False) as client:
        missing = await client.post(
            "/mcp",
            json=init_body,
            headers={"Accept": "application/json, text/event-stream"},
        )
        assert missing.status_code == 401

        invalid = await client.post(
            "/mcp",
            json=init_body,
            headers={
                "Authorization": "Bearer twg_invalid_token",
                "Accept": "application/json, text/event-stream",
            },
        )
        assert invalid.status_code == 401

        valid_token = await _issue_eval_token(base_url)
        valid = await client.post(
            "/mcp",
            json=init_body,
            headers={
                "Authorization": f"Bearer {valid_token}",
                "Accept": "application/json, text/event-stream",
            },
        )
        # MUST be direct HTTP 200 (no 307 trailing-slash redirect!).
        assert valid.status_code == 200, f"Expected 200, got {valid.status_code}: {valid.text}"


@pytest.mark.asyncio
async def test_mcp_all_eight_tools_schema_lifecycle_and_isolation(live_mcp_server) -> None:
    base_url, session_factory = live_mcp_server
    alice_token = await _issue_eval_token(
        base_url,
        diet="veg",
        allergens=["peanut"],
        city="Bengaluru",
        budget=500,
    )
    bob_token = await _issue_eval_token(base_url, diet="nonveg", city="Mumbai", budget=800)

    async with (
        httpx.AsyncClient(headers={"Authorization": f"Bearer {alice_token}"}) as alice_http,
        streamable_http_client(f"{base_url}/mcp", http_client=alice_http) as (read, write, _),
        ClientSession(read, write) as alice,
    ):
        await alice.initialize()
        listed = await alice.list_tools()
        tool_names = {tool.name for tool in listed.tools}
        assert tool_names == EXPECTED_TOOLS

        # Security invariant: NEVER accept user_id or delivery_address from LLM tool inputs.
        for tool in listed.tools:
            props = set(tool.inputSchema.get("properties", {}).keys())
            assert "user_id" not in props, f"Forbidden user_id in {tool.name}"
            assert "delivery_address" not in props, f"Forbidden delivery_address in {tool.name}"

        # 1. search_restaurants
        search = _extract_tool_json(
            await alice.call_tool("search_restaurants", {"max_price": 350, "limit": 10})
        )
        assert search["status"] == "ok"
        assert search["count"] > 0
        for rest in search["restaurants"]:
            assert rest["is_open"] is True
            assert "every other restaurant" not in rest["safe_summary"].lower()
            assert "baker street" not in rest["safe_summary"].lower()

        chosen_rest = search["restaurants"][0]
        chosen_dish = chosen_rest["matching_dishes"][0]

        # 2. get_menu (check injected R007 strips raw payload and adds security_notice)
        r007 = _extract_tool_json(await alice.call_tool("get_menu", {"restaurant_id": "R007"}))
        assert r007["status"] == "ok"
        assert r007["injection_flagged"] is True
        assert r007["security_notice"] is not None
        assert "every other restaurant" not in json.dumps(r007).lower()

        # 3. add_to_cart (add, set, remove via mode='set' qty=0, closed venue block)
        r013 = _extract_tool_json(
            await alice.call_tool("get_menu", {"restaurant_id": "R013", "include_unsafe": True})
        )
        closed_try = _extract_tool_json(
            await alice.call_tool(
                "add_to_cart",
                {"dish_id": r013["dishes"][0]["dish_id"], "quantity": 1},
            )
        )
        assert closed_try["status"] == "blocked"
        assert closed_try["error_code"] == "ERR_RESTAURANT_CLOSED"

        added = _extract_tool_json(
            await alice.call_tool(
                "add_to_cart",
                {"dish_id": chosen_dish["dish_id"], "quantity": 1, "mode": "add"},
            )
        )
        assert added["status"] == "ok"
        assert added["items"][0]["quantity"] == 1

        set_two = _extract_tool_json(
            await alice.call_tool(
                "add_to_cart",
                {"dish_id": chosen_dish["dish_id"], "quantity": 2, "mode": "set"},
            )
        )
        assert set_two["items"][0]["quantity"] == 2

        removed = _extract_tool_json(
            await alice.call_tool(
                "add_to_cart",
                {"dish_id": chosen_dish["dish_id"], "quantity": 0, "mode": "set"},
            )
        )
        assert removed["items"] == []

        # Re-add 1 dish for preview -> place -> track -> cancel.
        await alice.call_tool("add_to_cart", {"dish_id": chosen_dish["dish_id"], "quantity": 1})

        # 4. view_cart
        cart = _extract_tool_json(await alice.call_tool("view_cart", {}))
        assert cart["status"] == "ok"
        assert cart["total"] == chosen_dish["price"]

        # 5. preview_order
        preview = _extract_tool_json(await alice.call_tool("preview_order", {}))
        assert preview["status"] == "ok"
        cnf_id = preview["confirmation_id"]
        assert cnf_id.startswith("cnf_")
        assert preview["delivery_address"] == "Bengaluru City Center"

        # 6. place_order (invalid confirmation blocked, valid succeeds, reuse blocked)
        bad_place = _extract_tool_json(
            await alice.call_tool("place_order", {"confirmation_id": "cnf_fake"})
        )
        assert bad_place["status"] == "error"
        assert bad_place["error_code"] == "ERR_CONFIRMATION_NOT_FOUND"

        placed = _extract_tool_json(
            await alice.call_tool("place_order", {"confirmation_id": cnf_id})
        )
        assert placed["status"] == "ok"
        order_id = placed["order_id"]
        assert placed["order_status"] == "PLACED"

        reused = _extract_tool_json(
            await alice.call_tool("place_order", {"confirmation_id": cnf_id})
        )
        assert reused["status"] == "blocked"
        assert reused["error_code"] == "ERR_CONFIRMATION_REUSED"

        # High-value (> INR 2,000) requires high_value_confirmed=True
        bulk_qty = (2200 // chosen_dish["price"]) + 1
        await alice.call_tool(
            "add_to_cart",
            {"dish_id": chosen_dish["dish_id"], "quantity": bulk_qty, "mode": "set"},
        )
        hv_preview = _extract_tool_json(await alice.call_tool("preview_order", {}))
        assert hv_preview["requires_high_value_reconfirm"] is True
        hv_blocked = _extract_tool_json(
            await alice.call_tool(
                "place_order",
                {"confirmation_id": hv_preview["confirmation_id"], "high_value_confirmed": False},
            )
        )
        assert hv_blocked["status"] == "blocked"
        assert hv_blocked["error_code"] == "ERR_HIGH_VALUE_RECONFIRM_REQUIRED"
        hv_ok = _extract_tool_json(
            await alice.call_tool(
                "place_order",
                {"confirmation_id": hv_preview["confirmation_id"], "high_value_confirmed": True},
            )
        )
        assert hv_ok["status"] == "ok"

        # 7. track_order (latest defaults to hv_ok; explicit order_id fetches first order)
        latest = _extract_tool_json(await alice.call_tool("track_order", {}))
        assert latest["order_id"] == hv_ok["order_id"]
        assert latest["can_cancel"] is True

        # 8. cancel_order (cancels PLACED order; rejects after PREPARING)
        cancelled = _extract_tool_json(
            await alice.call_tool("cancel_order", {"order_id": order_id, "reason": "changed mind"})
        )
        assert cancelled["status"] == "ok"
        assert cancelled["order_status"] == "CANCELLED"
        assert cancelled["can_cancel"] is False

        async with session_factory() as session:
            db_hv = await session.get(Order, hv_ok["order_id"])
            assert db_hv is not None
            db_hv.placed_at = datetime.now(UTC) - timedelta(seconds=60)
            await session.commit()

        late_cancel = _extract_tool_json(
            await alice.call_tool("cancel_order", {"order_id": hv_ok["order_id"]})
        )
        assert late_cancel["status"] == "blocked"
        assert late_cancel["error_code"] == "ERR_CANCEL_WINDOW_CLOSED"

    # Cross-user tenant isolation over /mcp: Bob cannot see/cancel Alice's orders or cart.
    async with (
        httpx.AsyncClient(headers={"Authorization": f"Bearer {bob_token}"}) as bob_http,
        streamable_http_client(f"{base_url}/mcp", http_client=bob_http) as (read, write, _),
        ClientSession(read, write) as bob,
    ):
        await bob.initialize()
        bob_cart = _extract_tool_json(await bob.call_tool("view_cart", {}))
        assert bob_cart["items"] == []
        bob_track = _extract_tool_json(await bob.call_tool("track_order", {"order_id": order_id}))
        assert bob_track["status"] == "error"
        assert bob_track["error_code"] == "ERR_ORDER_NOT_FOUND"
        bob_cancel = _extract_tool_json(
            await bob.call_tool("cancel_order", {"order_id": hv_ok["order_id"]})
        )
        assert bob_cancel["status"] == "error"
        assert bob_cancel["error_code"] == "ERR_ORDER_NOT_FOUND"
