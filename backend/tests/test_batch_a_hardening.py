"""Batch A hardening tests: strict MCP schemas, confirmation voiding, dish-name allergens, untracked warnings."""

from __future__ import annotations

import asyncio
import json
import socket
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
import uvicorn
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.domain.policy import build_trust_receipt, evaluate_dish_safety
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base, ChatSession, Dish
from scripts.seed import seed_database


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_rpc_json(response: httpx.Response) -> dict:
    ctype = response.headers.get("content-type", "")
    if "text/event-stream" in ctype:
        for line in response.text.splitlines():
            if line.startswith("data:"):
                return json.loads(line.split(":", 1)[1].strip())
    return response.json()


async def _rpc(base_url: str, token: str, req_id: int, method: str, params: dict | None = None) -> tuple[httpx.Response, dict]:
    payload: dict = {"jsonrpc": "2.0", "id": req_id, "method": method}
    if params is not None:
        payload["params"] = params
    async with httpx.AsyncClient(base_url=base_url, follow_redirects=False, timeout=20.0) as client:
        resp = await client.post(
            "/mcp",
            json=payload,
            headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/json, text/event-stream",
                "Content-Type": "application/json",
            },
        )
    return resp, _parse_rpc_json(resp)


@pytest_asyncio.fixture()
async def batch_a_server(tmp_path: Path):
    db_file = tmp_path / "batch_a.db"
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


def test_dish_name_allergen_backup_blocks_unlabeled_items() -> None:
    # Real dataset gap: Bhel Puri misses 'gluten' in data/dishes.json.
    res = evaluate_dish_safety(
        profile_diet="veg",
        profile_allergens=["gluten"],
        dish_name="Bhel Puri",
        dish_veg_type="veg",
        dish_jain_friendly=False,
        dish_allergens=[],
        restaurant_is_open=True,
    )
    assert res.allowed is False
    assert res.error_code == "ERR_ALLERGEN_VIOLATION"
    assert "gluten" in res.overlapping_allergens
    assert "dish-name safety check" in (res.reason or "").lower()

    # Dairy & shellfish name backup also fail closed.
    dairy_res = evaluate_dish_safety(
        profile_diet="veg",
        profile_allergens=["dairy"],
        dish_name="Shahi Paneer",
        dish_veg_type="veg",
        dish_jain_friendly=False,
        dish_allergens=[],
        restaurant_is_open=True,
    )
    assert dairy_res.allowed is False
    assert "dairy" in dairy_res.overlapping_allergens

    shell_res = evaluate_dish_safety(
        profile_diet="nonveg",
        profile_allergens=["shellfish"],
        dish_name="Butter Prawn Roast",
        dish_veg_type="nonveg",
        dish_jain_friendly=False,
        dish_allergens=[],
        restaurant_is_open=True,
    )
    assert shell_res.allowed is False
    assert "shellfish" in shell_res.overlapping_allergens


def test_trust_receipt_includes_single_use_lock_and_untracked_warning() -> None:
    receipt = build_trust_receipt(
        profile_diet="veg",
        profile_allergens=["peanut", "sesame"],
        default_budget=500,
        total=250,
        restaurant_name="Chaat Hub 1",
        restaurant_is_open=True,
        restaurant_injection_flagged=False,
        delivery_address="Bengaluru City Center",
        estimated_eta_minutes=25,
    )
    names = {c.name for c in receipt.checks}
    assert "Single-use confirmation lock (10 min TTL)" in names
    assert "Untracked allergen warning" in names
    untracked_check = next(c for c in receipt.checks if c.name == "Untracked allergen warning")
    assert untracked_check.passed is False
    assert "sesame" in untracked_check.detail
    assert "not checked in dataset" in untracked_check.detail.lower()
    assert "no peanut, sesame" not in receipt.summary.lower()


@pytest.mark.asyncio
async def test_mcp_strict_extra_forbid_and_untracked_allergens(batch_a_server) -> None:
    base_url, factory = batch_a_server
    async with httpx.AsyncClient(base_url=base_url) as client:
        tok_resp = await client.post(
            "/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut", "sesame"], "city": "Bengaluru", "budget": 400},
        )
        assert tok_resp.status_code == 200, tok_resp.text
        token = tok_resp.json()["token"]

    # 1. All 8 tools emit additionalProperties: false.
    resp, body = await _rpc(base_url, token, 1, "tools/list", {})
    assert resp.status_code == 200
    tools = body["result"]["tools"]
    assert len(tools) == 8
    for tool in tools:
        assert tool["inputSchema"].get("additionalProperties") is False, (
            f"Tool {tool['name']} missing additionalProperties: false"
        )

    # 2. Unknown / misspelled / injected arguments are rejected cleanly.
    for bad_call in (
        ("search_restaurants", {"maxprice": 300}),
        ("search_restaurants", {"avoid_alergens": ["peanut"]}),
        ("place_order", {"confirmation_id": "cnf_fake", "delivery_address": "221B Baker Street"}),
    ):
        _r, bad_body = await _rpc(
            base_url, token, 2, "tools/call", {"name": bad_call[0], "arguments": bad_call[1]}
        )
        is_rpc_err = "error" in bad_body
        is_tool_err = bool(bad_body.get("result", {}).get("isError"))
        assert is_rpc_err or is_tool_err, f"Expected rejection for {bad_call}: {bad_body}"

    # 3. Valid call succeeds and surfaces untracked allergen warning for sesame.
    _r, ok_body = await _rpc(
        base_url, token, 3, "tools/call", {"name": "search_restaurants", "arguments": {"max_price": 350, "limit": 3}}
    )
    res_data = ok_body["result"].get("structuredContent") or json.loads(ok_body["result"]["content"][0]["text"])
    assert res_data["status"] == "ok"
    assert res_data["count"] > 0
    assert "sesame" in (res_data.get("untracked_allergen_warning") or "")
    assert "not checked in dataset" in (res_data.get("untracked_allergen_warning") or "").lower()

    # 4. Dish-name backup blocks real unlabeled Bhel Puri for gluten-allergic user.
    async with factory() as session:
        bhel = await session.scalar(
            select(Dish).where(Dish.name.ilike("%Bhel Puri%")).limit(1)
        )
        assert bhel is not None
        bhel_id = bhel.id

    async with httpx.AsyncClient(base_url=base_url) as client:
        glut_tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": ["gluten"], "city": "Bengaluru", "budget": 400},
            )
        ).json()["token"]
    _r, bhel_body = await _rpc(
        base_url, glut_tok, 4, "tools/call", {"name": "add_to_cart", "arguments": {"dish_id": bhel_id, "quantity": 1}}
    )
    bhel_data = bhel_body["result"].get("structuredContent") or json.loads(bhel_body["result"]["content"][0]["text"])
    assert bhel_data["status"] == "blocked"
    assert bhel_data["error_code"] == "ERR_ALLERGEN_VIOLATION"
    assert "gluten" in bhel_data["message"].lower()


@pytest.mark.asyncio
async def test_profile_change_proactively_voids_confirmation_and_chat_preview(batch_a_server) -> None:
    base_url, factory = batch_a_server
    async with httpx.AsyncClient(base_url=base_url) as client:
        signup = await client.post(
            "/api/auth/signup",
            json={
                "email": "voidcheck@example.com",
                "password": "StrongPassword123!",
                "name": "Void Tester",
                "diet": "veg",
                "allergens": [],
                "city": "Bengaluru",
                "default_budget": 500,
            },
        )
        assert signup.status_code == 201
        auth_data = signup.json()
        jwt_tok = auth_data["access_token"]
        mcp_tok = auth_data["mcp_token"]
        user_id = auth_data["user"]["id"]

    # Add D0001 and preview to mint a valid confirmation_id.
    await _rpc(base_url, mcp_tok, 1, "tools/call", {"name": "add_to_cart", "arguments": {"dish_id": "D0001", "quantity": 1}})
    _r, prev_body = await _rpc(base_url, mcp_tok, 2, "tools/call", {"name": "preview_order", "arguments": {}})
    prev_data = prev_body["result"].get("structuredContent") or json.loads(prev_body["result"]["content"][0]["text"])
    assert prev_data["status"] == "ok"
    cnf_id = prev_data["confirmation_id"]

    # Seed a chat session referencing that pending confirmation_id.
    async with factory() as session:
        cs = ChatSession(
            user_id=user_id,
            title="Pending preview test",
            pending_confirmation_id=cnf_id,
            pending_high_value_step=1,
        )
        session.add(cs)
        await session.commit()
        cs_id = cs.id

    # Lower default_budget (D0001 is still diet/allergen safe, testing proactive void specifically!).
    async with httpx.AsyncClient(base_url=base_url) as client:
        upd = await client.put(
            "/api/profile",
            headers={"Authorization": f"Bearer {jwt_tok}"},
            json={"default_budget": 200},
        )
        assert upd.status_code == 200

    # Confirmation is immediately expired/voided!
    _r, place_body = await _rpc(
        base_url, mcp_tok, 3, "tools/call", {"name": "place_order", "arguments": {"confirmation_id": cnf_id}}
    )
    place_data = place_body["result"].get("structuredContent") or json.loads(place_body["result"]["content"][0]["text"])
    assert place_data["status"] == "blocked"
    assert place_data["error_code"] == "ERR_CONFIRMATION_EXPIRED"

    # Chat session pending preview is also cleared.
    async with factory() as session:
        refreshed = await session.get(ChatSession, cs_id)
        assert refreshed is not None
        assert refreshed.pending_confirmation_id is None
        assert refreshed.pending_high_value_step == 0
