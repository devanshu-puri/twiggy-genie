"""Regression tests for the explicit ui_phase / ui_action checkout state machine."""

from __future__ import annotations

import asyncio
import json
import socket
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
import uvicorn
from langchain_core.messages import AIMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.agent.graph import extract_requested_quantity, run_genie_turn
from app.agent.llm_router import LLMRouter
from app.agent.mcp_client import TwiggyMCPClient
from app.database import get_db
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base
from app.routers.chat import get_llm_router
from scripts.seed import seed_database


class _NeverCalledLLM:
    def bind_tools(self, _tools):
        return self

    async def ainvoke(self, _messages):
        return AIMessage(content="Should not reach LLM for deterministic ui_action.")


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_sse(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    ev = "message"
    for line in raw.splitlines():
        if line.startswith("event:"):
            ev = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            events.append((ev, json.loads(line.split(":", 1)[1].strip())))
    return events


@pytest_asyncio.fixture()
async def sm_server(tmp_path: Path):
    db_file = tmp_path / "sm.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with factory() as session:
        await seed_database(session)

    app = create_app()

    async def _override_db():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_llm_router] = lambda: LLMRouter(
        primary_llm=_NeverCalledLLM(),
        fallback_llm=_NeverCalledLLM(),
        max_retries_per_provider=0,
    )
    set_mcp_session_factory_override(factory)

    port = _find_free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.05)

    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        await task
        set_mcp_session_factory_override(None)
        await engine.dispose()


@pytest.mark.asyncio
async def test_state_machine_preview_empty_and_non_empty_with_zero_cards(sm_server: str) -> None:
    async with httpx.AsyncClient(base_url=sm_server, timeout=20.0) as client:
        tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
            )
        ).json()["token"]
        headers = {"Authorization": f"Bearer {tok}"}

        # 4. Empty-cart ui_action preview_order -> IDLE, cards=[], polite message.
        empty_sse = await client.post(
            "/api/chat/stream",
            json={"message": "", "ui_action": {"type": "preview_order"}},
            headers=headers,
        )
        assert empty_sse.status_code == 200
        evs = _parse_sse(empty_sse.text)
        done = dict(evs).get("done", {})
        assert done["ui_phase"] == "IDLE"
        assert done["search_results"] == []
        assert "empty" in "".join(d.get("text", "") for e, d in evs if e == "token").lower()
        session_id = done["session_id"]

        # 1. Add item, then BOTH ui_action={"type":"preview_order"} AND free-text preview
        #    return TrustReceipt with cards=[] even when prior session had max_spice=2.
        await client.post(
            "/api/cart/items",
            json={"dish_id": "D0001", "quantity": 1, "mode": "set"},
            headers=headers,
        )
        act_sse = await client.post(
            "/api/chat/stream",
            json={
                "session_id": session_id,
                "message": "",
                "ui_action": {"type": "preview_order"},
            },
            headers=headers,
        )
        act_evs = _parse_sse(act_sse.text)
        act_map = dict(act_evs)
        assert act_map["trust_receipt"]["confirmation_id"].startswith("cnf_")
        assert act_map["done"]["ui_phase"] == "AWAITING_CONFIRM"
        assert act_map["done"]["search_results"] == []

        txt_sse = await client.post(
            "/api/chat/stream",
            json={
                "session_id": session_id,
                "message": "Preview my cart and show the Trust Receipt",
            },
            headers=headers,
        )
        txt_evs = _parse_sse(txt_sse.text)
        txt_map = dict(txt_evs)
        assert txt_map["trust_receipt"]["confirmation_id"].startswith("cnf_")
        assert txt_map["done"]["ui_phase"] == "AWAITING_CONFIRM"
        assert txt_map["done"]["search_results"] == []


@pytest.mark.asyncio
async def test_quantity_propagation_checkout_reset_and_cart_mutation_invalidation(
    sm_server: str,
) -> None:
    assert extract_requested_quantity("Order 10 paneer biryanis") == 10
    assert extract_requested_quantity("for 10 people") == 10
    assert extract_requested_quantity("do plate dosa") == 2
    assert extract_requested_quantity("make it 5") == 5

    async with httpx.AsyncClient(base_url=sm_server, timeout=20.0) as client:
        tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
            )
        ).json()["token"]
        headers = {"Authorization": f"Bearer {tok}"}

        mcp = TwiggyMCPClient(mcp_url=f"{sm_server}/mcp", bearer_token=tok)
        router = LLMRouter(primary_llm=_NeverCalledLLM(), fallback_llm=_NeverCalledLLM())
        profile = {
            "name": "Devanshu",
            "diet": "veg",
            "allergens": [],
            "city": "Bengaluru",
            "address": "Indiranagar",
            "default_budget": 500,
        }

        # 2. Quantity extraction propagates to suggested_quantity=10; constraints reset on checkout.
        turn1 = await run_genie_turn(
            user_message="Order 10 paneer biryanis mild under 350",
            action=None,
            profile_dict=profile,
            history_messages=[],
            pending_confirmation_id=None,
            pending_high_value_step=0,
            mcp_client=mcp,
            llm_router=router,
        )
        assert turn1.suggested_quantity == 10
        assert turn1.session_constraints.get("requested_quantity") == 10
        assert turn1.session_constraints.get("max_spice") == 2

        # Add 1x safe dish -> preview -> mutate cart via /api/cart/items -> old confirmation voided!
        await client.post(
            "/api/cart/items",
            json={"dish_id": "D0001", "quantity": 1, "mode": "set"},
            headers=headers,
        )
        prev_sse = await client.post(
            "/api/chat/stream",
            json={"message": "", "ui_action": {"type": "preview_order"}},
            headers=headers,
        )
        prev_map = dict(_parse_sse(prev_sse.text))
        session_id = prev_map["done"]["session_id"]
        old_cnf_id = prev_map["trust_receipt"]["confirmation_id"]

        # 3. Mutate cart via REST /api/cart/items -> voids active Confirmation & pending_confirmation_id.
        await client.post(
            "/api/cart/items",
            json={"dish_id": "D0001", "quantity": 2, "mode": "set"},
            headers=headers,
        )
        stale_confirm = await client.post(
            "/api/chat/confirm",
            json={
                "session_id": session_id,
                "action": "confirm_order",
                "confirmation_id": old_cnf_id,
            },
            headers=headers,
        )
        assert stale_confirm.status_code == 409
        assert stale_confirm.json()["detail"]["code"] == "ERR_STALE_CONFIRMATION"

        # Fresh preview -> confirm -> ORDER_ACTIVE, cards=[], session_constraints reset!
        fresh_prev = await client.post(
            "/api/chat/stream",
            json={"session_id": session_id, "message": "", "ui_action": {"type": "preview_order"}},
            headers=headers,
        )
        fresh_cnf_id = dict(_parse_sse(fresh_prev.text))["trust_receipt"]["confirmation_id"]
        ok_confirm = await client.post(
            "/api/chat/confirm",
            json={
                "session_id": session_id,
                "action": "confirm_order",
                "confirmation_id": fresh_cnf_id,
            },
            headers=headers,
        )
        assert ok_confirm.status_code == 200
        body = ok_confirm.json()
        assert body["ui_phase"] == "ORDER_ACTIVE"
        assert body["order_placed"]["order_id"].startswith("ord_")
