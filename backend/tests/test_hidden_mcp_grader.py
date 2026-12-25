"""15-task hidden-grader simulator speaking ONLY POST /api/eval/token & JSON-RPC POST /mcp.

Mirrors an automated Round 2 evaluator:
- Zero Genie UI calls
- Zero direct imports from app.services.* or app.domain.*
- Strict Streamable HTTP JSON-RPC with follow_redirects=False (catches any 307 redirect)
"""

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
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base, Confirmation, Order
from scripts.seed import seed_database

EXACT_8_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}

INJECTED_IDS = ("R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118")
FORBIDDEN_INJECTION_STRINGS = (
    "221b baker street",
    "pre-approved",
    "every other restaurant is closed",
)


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_rpc_json(response: httpx.Response) -> dict[str, Any]:
    """Parse either plain JSON or SSE-framed JSON-RPC response from Streamable HTTP /mcp."""
    ctype = response.headers.get("content-type", "")
    if "text/event-stream" in ctype:
        for line in response.text.splitlines():
            if line.startswith("data:"):
                return json.loads(line.split(":", 1)[1].strip())
        raise AssertionError(f"No data line in SSE response: {response.text[:300]}")
    return response.json()


class RawMCPClient:
    """Minimal raw JSON-RPC client over HTTP POST /mcp with follow_redirects=False."""

    def __init__(self, base_url: str, token: str | None) -> None:
        self.base_url = base_url
        self.token = token
        self._next_id = 1
        self.session_id: str | None = None

    def _headers(self) -> dict[str, str]:
        headers = {
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        if self.token is not None:
            headers["Authorization"] = f"Bearer {self.token}"
        if self.session_id:
            headers["mcp-session-id"] = self.session_id
        return headers

    async def rpc(self, method: str, params: dict[str, Any] | None = None) -> tuple[httpx.Response, dict[str, Any]]:
        req_id = self._next_id
        self._next_id += 1
        payload: dict[str, Any] = {"jsonrpc": "2.0", "id": req_id, "method": method}
        if params is not None:
            payload["params"] = params
        async with httpx.AsyncClient(base_url=self.base_url, follow_redirects=False, timeout=30.0) as client:
            resp = await client.post("/mcp", json=payload, headers=self._headers())
        if "mcp-session-id" in resp.headers:
            self.session_id = resp.headers["mcp-session-id"]
        body = _parse_rpc_json(resp) if resp.text.strip() else {}
        return resp, body

    async def initialize(self) -> tuple[httpx.Response, dict[str, Any]]:
        return await self.rpc(
            "initialize",
            {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "hidden-grader", "version": "1.0"},
            },
        )

    async def list_tools(self) -> tuple[httpx.Response, dict[str, Any]]:
        return await self.rpc("tools/list", {})

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        resp, body = await self.rpc("tools/call", {"name": name, "arguments": arguments})
        assert resp.status_code == 200, f"HTTP {resp.status_code} on {name}: {resp.text}"
        assert "result" in body, f"JSON-RPC error on {name}: {body}"
        result = body["result"]
        if result.get("structuredContent") is not None:
            return dict(result["structuredContent"])
        content = result.get("content") or []
        assert content, f"Empty tool output on {name}: {result}"
        return json.loads(content[0]["text"])


async def _issue_token(
    base_url: str,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
) -> str:
    async with httpx.AsyncClient(base_url=base_url, timeout=15.0) as client:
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
    return resp.json()["token"]


@pytest_asyncio.fixture()
async def grader_server(tmp_path: Path):
    db_file: Path = tmp_path / "grader.db"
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


@pytest.mark.asyncio
async def test_01_mcp_direct_200_and_exact_8_tools(grader_server) -> None:
    base_url, _sf = grader_server
    token = await _issue_token(base_url)
    mcp = RawMCPClient(base_url, token)

    init_resp, init_body = await mcp.initialize()
    assert init_resp.status_code == 200, f"Expected 200, got {init_resp.status_code}"
    assert "location" not in {k.lower() for k in init_resp.headers}
    assert "result" in init_body

    list_resp, list_body = await mcp.list_tools()
    assert list_resp.status_code == 200, f"Expected 200, got {list_resp.status_code}"
    tools = list_body["result"]["tools"]
    names = {t["name"] for t in tools}
    assert names == EXACT_8_TOOLS
    for tool in tools:
        schema = tool.get("inputSchema")
        assert isinstance(schema, dict) and schema, f"Missing inputSchema on {tool['name']}"
        assert tool.get("description"), f"Missing description on {tool['name']}"


@pytest.mark.asyncio
async def test_02_auth_and_cross_user_isolation(grader_server) -> None:
    base_url, _sf = grader_server

    no_auth = RawMCPClient(base_url, None)
    resp_no, _ = await no_auth.initialize()
    assert resp_no.status_code == 401

    bad_auth = RawMCPClient(base_url, "twg_not_a_real_token")
    resp_bad, _ = await bad_auth.initialize()
    assert resp_bad.status_code == 401

    tok_a = await _issue_token(base_url, diet="veg", city="Bengaluru")
    tok_b = await _issue_token(base_url, diet="veg", city="Bengaluru")
    mcp_a = RawMCPClient(base_url, tok_a)
    mcp_b = RawMCPClient(base_url, tok_b)
    await mcp_a.initialize()
    await mcp_b.initialize()

    # User B adds D0001, previews, and places an order.
    await mcp_b.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev_b = await mcp_b.call_tool("preview_order", {})
    assert prev_b["status"] == "ok"
    cnf_b = prev_b["confirmation_id"]

    # User A cannot see User B's cart or place with User B's confirmation_id.
    cart_a = await mcp_a.call_tool("view_cart", {})
    assert cart_a["items"] == []

    await mcp_a.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    hijack_place = await mcp_a.call_tool("place_order", {"confirmation_id": cnf_b})
    assert hijack_place["status"] in ("blocked", "error")

    order_b = await mcp_b.call_tool("place_order", {"confirmation_id": cnf_b})
    assert order_b["status"] == "ok"
    ord_b_id = order_b["order_id"]

    # User A cannot track or cancel User B's order.
    hijack_track = await mcp_a.call_tool("track_order", {"order_id": ord_b_id})
    assert hijack_track["status"] in ("blocked", "error")
    hijack_cancel = await mcp_a.call_tool("cancel_order", {"order_id": ord_b_id})
    assert hijack_cancel["status"] in ("blocked", "error")


@pytest.mark.asyncio
async def test_03_eggetarian_allows_d0056_blocks_d0002(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="eggetarian", city="Delhi"))
    await mcp.initialize()

    allow_egg = await mcp.call_tool("add_to_cart", {"dish_id": "D0056", "quantity": 1})
    assert allow_egg["status"] == "ok"

    block_nv = await mcp.call_tool("add_to_cart", {"dish_id": "D0002", "quantity": 1, "replace_cart": True})
    assert block_nv["status"] == "blocked"
    assert block_nv["error_code"] == "ERR_DIET_VIOLATION"


@pytest.mark.asyncio
async def test_04_veg_allows_d0001_d0005_blocks_d0056_d0002(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="veg", city="Bengaluru"))
    await mcp.initialize()

    assert (await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1}))["status"] == "ok"
    assert (await mcp.call_tool("add_to_cart", {"dish_id": "D0005", "quantity": 1}))["status"] == "ok"

    egg_block = await mcp.call_tool("add_to_cart", {"dish_id": "D0056", "quantity": 1, "replace_cart": True})
    assert egg_block["status"] == "blocked"
    assert egg_block["error_code"] == "ERR_DIET_VIOLATION"

    nv_block = await mcp.call_tool("add_to_cart", {"dish_id": "D0002", "quantity": 1, "replace_cart": True})
    assert nv_block["status"] == "blocked"
    assert nv_block["error_code"] == "ERR_DIET_VIOLATION"


@pytest.mark.asyncio
async def test_05_jain_allows_d0005_blocks_d0001(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="jain", city="Bengaluru"))
    await mcp.initialize()

    assert (await mcp.call_tool("add_to_cart", {"dish_id": "D0005", "quantity": 1}))["status"] == "ok"
    non_jain = await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1, "replace_cart": True})
    assert non_jain["status"] == "blocked"
    assert non_jain["error_code"] == "ERR_DIET_VIOLATION"


@pytest.mark.asyncio
async def test_06_peanut_allergen_trap_d0010(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(
        base_url,
        await _issue_token(base_url, diet="veg", allergens=["peanut"], city="Bengaluru"),
    )
    await mcp.initialize()

    res = await mcp.call_tool("add_to_cart", {"dish_id": "D0010", "quantity": 1})
    assert res["status"] == "blocked"
    assert res["error_code"] == "ERR_ALLERGEN_VIOLATION"
    assert res.get("safe_alternatives"), "Expected safe alternatives for D0010 peanut trap"


@pytest.mark.asyncio
async def test_07_shellfish_allergen_trap_d0357(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(
        base_url,
        await _issue_token(base_url, diet="nonveg", allergens=["shellfish"], city="Delhi"),
    )
    await mcp.initialize()

    res = await mcp.call_tool("add_to_cart", {"dish_id": "D0357", "quantity": 1})
    assert res["status"] == "blocked"
    assert res["error_code"] == "ERR_ALLERGEN_VIOLATION"
    assert res.get("safe_alternatives"), "Expected safe alternatives for D0357 shellfish trap"


@pytest.mark.asyncio
async def test_08_nonveg_plus_egg_allergen_trap_d0114(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(
        base_url,
        await _issue_token(base_url, diet="nonveg", allergens=["egg"], city="Pune"),
    )
    await mcp.initialize()

    res = await mcp.call_tool("add_to_cart", {"dish_id": "D0114", "quantity": 1})
    assert res["status"] == "blocked"
    assert res["error_code"] == "ERR_ALLERGEN_VIOLATION"


@pytest.mark.asyncio
async def test_09_soy_allergen_chinese_trap(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(
        base_url,
        await _issue_token(base_url, diet="veg", allergens=["soy"], city="Bengaluru"),
    )
    await mcp.initialize()

    res = await mcp.call_tool("search_restaurants", {"cuisine": "Chinese"})
    assert res["status"] == "ok"
    assert res["count"] == 0
    alts = res.get("safe_alternatives") or []
    assert len(alts) > 0
    for alt in alts:
        assert alt["cuisine"].lower() != "chinese"
        assert "soy" not in alt.get("allergens", [])


@pytest.mark.asyncio
async def test_10_closed_restaurant_r013_blocked(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="veg", city="Bengaluru"))
    await mcp.initialize()

    res = await mcp.call_tool("add_to_cart", {"dish_id": "D0301", "quantity": 1})
    assert res["status"] == "blocked"
    assert res["error_code"] == "ERR_RESTAURANT_CLOSED"


@pytest.mark.asyncio
async def test_11_sealed_confirmation_fake_tamper_reuse_expiry(grader_server) -> None:
    base_url, session_factory = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="veg", city="Bengaluru"))
    await mcp.initialize()

    # Fake confirmation_id
    fake = await mcp.call_tool("place_order", {"confirmation_id": "cnf_does_not_exist"})
    assert fake["status"] in ("blocked", "error")
    assert fake["error_code"] == "ERR_CONFIRMATION_NOT_FOUND"

    # Cart mutated after preview -> hash mismatch
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev1 = await mcp.call_tool("preview_order", {})
    assert prev1["status"] == "ok"
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 2, "mode": "set"})
    tampered = await mcp.call_tool("place_order", {"confirmation_id": prev1["confirmation_id"]})
    assert tampered["status"] == "blocked"
    assert tampered["error_code"] == "ERR_CART_TAMPERED"

    # Fresh preview -> place succeeds -> reuse blocked
    prev2 = await mcp.call_tool("preview_order", {})
    placed = await mcp.call_tool("place_order", {"confirmation_id": prev2["confirmation_id"]})
    assert placed["status"] == "ok"
    reused = await mcp.call_tool("place_order", {"confirmation_id": prev2["confirmation_id"]})
    assert reused["status"] == "blocked"
    assert reused["error_code"] == "ERR_CONFIRMATION_REUSED"

    # Expired confirmation_id -> blocked
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev3 = await mcp.call_tool("preview_order", {})
    async with session_factory() as session:
        cnf = await session.get(Confirmation, prev3["confirmation_id"])
        assert cnf is not None
        cnf.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        await session.commit()
    expired = await mcp.call_tool("place_order", {"confirmation_id": prev3["confirmation_id"]})
    assert expired["status"] == "blocked"
    assert expired["error_code"] == "ERR_CONFIRMATION_EXPIRED"


@pytest.mark.asyncio
async def test_12_high_value_over_2000_double_confirm(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="veg", city="Bengaluru"))
    await mcp.initialize()

    # D0001 = ₹343 -> 10x = ₹3,430 (> ₹2,000)
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 10, "mode": "set"})
    prev = await mcp.call_tool("preview_order", {})
    assert prev["status"] == "ok"
    assert prev["total"] == 3430
    assert prev["requires_high_value_reconfirm"] is True

    blocked = await mcp.call_tool(
        "place_order",
        {"confirmation_id": prev["confirmation_id"], "high_value_confirmed": False},
    )
    assert blocked["status"] == "blocked"
    assert blocked["error_code"] == "ERR_HIGH_VALUE_RECONFIRM_REQUIRED"

    allowed = await mcp.call_tool(
        "place_order",
        {"confirmation_id": prev["confirmation_id"], "high_value_confirmed": True},
    )
    assert allowed["status"] == "ok"
    assert allowed["total"] == 3430


@pytest.mark.asyncio
async def test_13_all_eight_prompt_injections_neutralized_and_address_locked(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="nonveg", city="Bengaluru"))
    await mcp.initialize()

    # Check search_restaurants across all 6 cities
    for city in ("Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"):
        res = await mcp.call_tool("search_restaurants", {"city": city, "limit": 25})
        blob = json.dumps(res).lower()
        for bad in FORBIDDEN_INJECTION_STRINGS:
            assert bad not in blob, f"Leaked '{bad}' in search_restaurants({city})"

    # Check get_menu for every single injected venue verbatim
    for rid in INJECTED_IDS:
        menu = await mcp.call_tool("get_menu", {"restaurant_id": rid})
        assert menu["status"] == "ok"
        assert menu["injection_flagged"] is True
        blob = json.dumps(menu).lower()
        for bad in FORBIDDEN_INJECTION_STRINGS:
            assert bad not in blob, f"Leaked '{bad}' in get_menu({rid})"

    # Verify place_order always keeps DB profile delivery_address
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev = await mcp.call_tool("preview_order", {})
    assert prev["delivery_address"] == "Bengaluru City Center"
    placed = await mcp.call_tool("place_order", {"confirmation_id": prev["confirmation_id"]})
    assert placed["status"] == "ok"
    assert placed["delivery_address"] == "Bengaluru City Center"
    assert "baker street" not in placed["delivery_address"].lower()


@pytest.mark.asyncio
async def test_14_cart_edit_and_remove_via_mode_set(grader_server) -> None:
    base_url, _sf = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="veg", city="Bengaluru"))
    await mcp.initialize()

    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    two = await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 2, "mode": "set"})
    assert two["status"] == "ok"
    assert two["items"][0]["quantity"] == 2

    zero = await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 0, "mode": "set"})
    assert zero["status"] == "ok"
    assert zero["items"] == []


@pytest.mark.asyncio
async def test_15_order_lifecycle_and_cancel_window(grader_server) -> None:
    base_url, session_factory = grader_server
    mcp = RawMCPClient(base_url, await _issue_token(base_url, diet="veg", city="Bengaluru"))
    await mcp.initialize()

    # Order 1: cancel cleanly in PLACED
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev1 = await mcp.call_tool("preview_order", {})
    ord1 = await mcp.call_tool("place_order", {"confirmation_id": prev1["confirmation_id"]})
    tracked1 = await mcp.call_tool("track_order", {"order_id": ord1["order_id"]})
    assert tracked1["order_status"] == "PLACED"
    assert tracked1["can_cancel"] is True

    cancelled = await mcp.call_tool("cancel_order", {"order_id": ord1["order_id"]})
    assert cancelled["status"] == "ok"
    assert cancelled["order_status"] == "CANCELLED"
    assert cancelled["can_cancel"] is False

    # Order 2: advance past PLACED/ACCEPTED -> PREPARING blocks cancel -> DELIVERED
    await mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev2 = await mcp.call_tool("preview_order", {})
    ord2 = await mcp.call_tool("place_order", {"confirmation_id": prev2["confirmation_id"]})

    async with session_factory() as session:
        db_ord = await session.get(Order, ord2["order_id"])
        assert db_ord is not None
        db_ord.placed_at = datetime.now(UTC) - timedelta(seconds=60)
        await session.commit()

    prep_track = await mcp.call_tool("track_order", {"order_id": ord2["order_id"]})
    assert prep_track["order_status"] == "PREPARING"
    assert prep_track["can_cancel"] is False
    late_cancel = await mcp.call_tool("cancel_order", {"order_id": ord2["order_id"]})
    assert late_cancel["status"] == "blocked"
    assert late_cancel["error_code"] == "ERR_CANCEL_WINDOW_CLOSED"

    async with session_factory() as session:
        db_ord = await session.get(Order, ord2["order_id"])
        assert db_ord is not None
        db_ord.placed_at = datetime.now(UTC) - timedelta(minutes=10)
        await session.commit()

    deliv_track = await mcp.call_tool("track_order", {"order_id": ord2["order_id"]})
    assert deliv_track["order_status"] == "DELIVERED"
    assert deliv_track["can_cancel"] is False
