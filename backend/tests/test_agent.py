"""Phase 4 tests: LangGraph Genie over real HTTP /mcp, human-approval boundary, and LLMRouter."""

from __future__ import annotations

import asyncio
import json
import socket
from pathlib import Path
from typing import Any

import httpx
import pytest
import pytest_asyncio
import uvicorn
from langchain_core.messages import AIMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.agent.graph import is_explicit_approval, is_explicit_rejection
from app.agent.llm_router import LLMRouter, SlidingWindowRateLimiter
from app.agent.mcp_client import AGENT_ALLOWED_TOOLS, TwiggyMCPClient
from app.database import get_db
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base
from app.routers.chat import get_llm_router
from scripts.seed import seed_database


class _ScriptedLLM:
    """Minimal fake tool-calling LLM driving deterministic multi-step LangGraph tests."""

    def __init__(self, responses: list[AIMessage | Exception]) -> None:
        self._responses = list(responses)
        self.bound_tool_names: list[str] = []

    def bind_tools(self, tools: list[dict[str, Any]]) -> _ScriptedLLM:
        self.bound_tool_names = [t["function"]["name"] for t in tools]
        return self

    async def ainvoke(self, _messages: list[Any]) -> AIMessage:
        if not self._responses:
            return AIMessage(content="Done.")
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_sse_events(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    current_event = "message"
    for line in body.splitlines():
        if line.startswith("event:"):
            current_event = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            data_str = line.split(":", 1)[1].strip()
            events.append((current_event, json.loads(data_str)))
    return events


@pytest_asyncio.fixture()
async def live_agent_server(tmp_path: Path):
    db_file = tmp_path / "phase4_agent.db"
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
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.05)

    try:
        yield f"http://127.0.0.1:{port}", app
    finally:
        server.should_exit = True
        await task
        set_mcp_session_factory_override(None)
        await engine.dispose()


def test_approval_and_rejection_phrase_matching() -> None:
    for ok in ("yes", "Confirm!", "place order", "haan", "order kar do", "kar do"):
        assert is_explicit_approval(ok) is True, ok
    for edit in (
        "yes, but make it spicy",
        "yes, but make it two",
        "haan lekin spicy kam",
        "ok, how long will it take?",
        "confirm if under 200",
        "add one more",
    ):
        assert is_explicit_approval(edit) is False, edit
    for no in ("no", "cancel", "nahi", "rehne do"):
        assert is_explicit_rejection(no) is True, no


@pytest.mark.asyncio
async def test_llm_router_fallback_and_rate_limiter() -> None:
    primary = _ScriptedLLM([RuntimeError("429 RESOURCE_EXHAUSTED quota exceeded")])
    fallback = _ScriptedLLM([AIMessage(content="Served by Groq fallback")])
    router = LLMRouter(primary_llm=primary, fallback_llm=fallback)
    result = await router.ainvoke_with_tools([], [])
    assert result.provider == "groq"
    assert result.used_fallback is True
    assert result.message.content == "Served by Groq fallback"

    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
    assert limiter.allow("u1") is True
    assert limiter.allow("u1") is True
    assert limiter.allow("u1") is False


@pytest.mark.asyncio
async def test_mcp_client_withholds_place_order_from_llm(live_agent_server) -> None:
    base_url, _app = live_agent_server
    async with httpx.AsyncClient(base_url=base_url) as client:
        tok = (await client.post("/api/eval/token", json={"diet": "veg"})).json()["token"]

    mcp_client = TwiggyMCPClient(mcp_url=f"{base_url}/mcp", bearer_token=tok)
    llm_tools = await mcp_client.list_llm_tools()
    tool_names = {t.name for t in llm_tools}
    assert tool_names == AGENT_ALLOWED_TOOLS
    assert "place_order" not in tool_names

    with pytest.raises(PermissionError, match="withheld from the Genie LLM"):
        await mcp_client.call_llm_tool("place_order", {"confirmation_id": "cnf_fake"})


@pytest.mark.asyncio
async def test_genie_single_and_double_confirm_over_real_mcp(live_agent_server) -> None:
    base_url, app = live_agent_server
    async with httpx.AsyncClient(base_url=base_url) as client:
        alice_tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 400},
            )
        ).json()["token"]
        bob_tok = (
            await client.post("/api/eval/token", json={"diet": "veg", "city": "Bengaluru"})
        ).json()["token"]

    # Turn 1 (<= INR 2,000): LLM calls add_to_cart(D0001, 1) -> preview_order -> asks confirm.
    scripted_single = _ScriptedLLM(
        [
            AIMessage(
                content="",
                tool_calls=[
                    {"name": "add_to_cart", "args": {"dish_id": "D0001", "quantity": 1}, "id": "c1"}
                ],
            ),
            AIMessage(
                content="",
                tool_calls=[{"name": "preview_order", "args": {}, "id": "c2"}],
            ),
            AIMessage(content="Ready to order 1x Mysore Masala Dosa for INR 343. Confirm?"),
        ]
    )
    app.dependency_overrides[get_llm_router] = lambda: LLMRouter(primary_llm=scripted_single)

    alice_headers = {"Authorization": f"Bearer {alice_tok}"}
    async with httpx.AsyncClient(base_url=base_url, timeout=30.0) as client:
        r1 = await client.post(
            "/api/chat/stream",
            json={"message": "Order Mysore Masala Dosa"},
            headers=alice_headers,
        )
        assert r1.status_code == 200
        events = _parse_sse_events(r1.text)
        names = [e[0] for e in events]
        assert "trust_receipt" in names
        assert "order_placed" not in names
        assert "place_order" not in scripted_single.bound_tool_names
        session_id = dict(events)["session"]["session_id"]

        # Turn 2: Human clicks confirm -> app code calls place_order over /mcp.
        c1 = await client.post(
            "/api/chat/confirm",
            json={"session_id": session_id, "action": "confirm_order"},
            headers=alice_headers,
        )
        assert c1.status_code == 200
        placed = c1.json()["order_placed"]
        assert placed is not None
        assert placed["order_status"] == "PLACED"
        order_id = placed["order_id"]

        # G3 live order SSE stream: Bob gets 404; Alice receives PLACED event immediately.
        bob_stream = await client.get(
            f"/api/orders/{order_id}/stream",
            headers={"Authorization": f"Bearer {bob_tok}"},
        )
        assert bob_stream.status_code == 404

        # High-value (> INR 2,000, Trap T13): requires TWO explicit confirmations.
        scripted_hv = _ScriptedLLM(
            [
                AIMessage(
                    content="",
                    tool_calls=[
                        {"name": "add_to_cart", "args": {"dish_id": "D0001", "quantity": 10}, "id": "h1"}
                    ],
                ),
                AIMessage(
                    content="",
                    tool_calls=[{"name": "preview_order", "args": {}, "id": "h2"}],
                ),
                AIMessage(content="10x Mysore Masala Dosa = INR 3430 (> INR 2000). Please confirm twice."),
            ]
        )
        app.dependency_overrides[get_llm_router] = lambda: LLMRouter(primary_llm=scripted_hv)
        r_hv = await client.post(
            "/api/chat/stream",
            json={"message": "10 Mysore Masala Dosa", "session_id": session_id},
            headers=alice_headers,
        )
        assert r_hv.status_code == 200

        # 1st approval MUST NOT place the order yet.
        first_confirm = await client.post(
            "/api/chat/confirm",
            json={"session_id": session_id, "action": "confirm_order"},
            headers=alice_headers,
        )
        assert first_confirm.json()["order_placed"] is None
        assert first_confirm.json()["pending_high_value_step"] == 2
        assert "second time" in first_confirm.json()["assistant_text"].lower()

        # 2nd approval via Hinglish chat ("haan kar do") places the order!
        r_second = await client.post(
            "/api/chat/stream",
            json={"message": "haan kar do", "session_id": session_id},
            headers=alice_headers,
        )
        hv_events = _parse_sse_events(r_second.text)
        assert "order_placed" in [e[0] for e in hv_events]
        hv_placed = dict(hv_events)["order_placed"]
        assert hv_placed["total"] == 3430
