"""Tests for deterministic /mcp fallback when all LLM providers hit RateLimitError."""

from __future__ import annotations

import asyncio
import socket
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
import uvicorn
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.agent.graph import parse_fallback_search_args, run_genie_turn
from app.agent.llm_router import LLMRouter
from app.agent.mcp_client import TwiggyMCPClient
from app.database import get_db
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base
from scripts.seed import seed_database


class _AlwaysRateLimitedLLM:
    def bind_tools(self, _tools):
        return self

    async def ainvoke(self, _messages):
        exc = RuntimeError("RateLimitError: 429 quota exceeded")
        exc.status_code = 429  # type: ignore[attr-defined]
        raise exc


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@pytest_asyncio.fixture()
async def fallback_server(tmp_path: Path):
    db_file = tmp_path / "fallback.db"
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
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        await task
        set_mcp_session_factory_override(None)
        await engine.dispose()


def test_parse_fallback_search_args_hinglish_and_filters() -> None:
    args = parse_fallback_search_args("Kuch teekha mangao ₹300 ke andar")
    assert args["min_spice"] == 3
    assert args["max_price"] == 300

    mild = parse_fallback_search_args("mild paneer in 25 min under 350")
    assert mild["max_spice"] == 2
    assert mild["max_eta_minutes"] == 25
    assert mild["max_price"] == 350
    assert mild["query"] == "paneer"


def test_describe_providers_reports_independent_quota_buckets() -> None:
    router = LLMRouter(gemini_api_key="test-gem", groq_api_key="test-groq")
    chain = router.describe_providers()
    assert chain == [
        "gemini:gemini-3.5-flash-lite",
        "gemini-3.5-flash:gemini-3.5-flash",
        "gemini-2.5-flash:gemini-2.5-flash",
        "groq:llama-3.3-70b-versatile",
        "groq-instant:llama-3.1-8b-instant",
    ]


def test_router_reads_google_api_key_when_gemini_key_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("GOOGLE_API_KEY", "  google-fallback-key  ")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    from app import config as cfg_mod

    monkeypatch.setattr(cfg_mod.get_settings(), "gemini_api_key", "")
    monkeypatch.setattr(cfg_mod.get_settings(), "google_api_key", "")
    monkeypatch.setattr(cfg_mod.get_settings(), "groq_api_key", "")

    router = LLMRouter()
    assert router.describe_providers() == [
        "gemini:gemini-3.5-flash-lite",
        "gemini-3.5-flash:gemini-3.5-flash",
        "gemini-2.5-flash:gemini-2.5-flash",
    ]


def test_router_fails_over_on_404_and_400_without_stalling() -> None:
    from app.agent.llm_router import is_fallback_worthy_error

    assert is_fallback_worthy_error(RuntimeError("404 NOT_FOUND: model not found")) is True
    assert is_fallback_worthy_error(RuntimeError("400 BadRequestError: invalid schema")) is True
    assert is_fallback_worthy_error(RuntimeError("429 RateLimitError")) is True
    assert is_fallback_worthy_error(TimeoutError("request timed out")) is True


@pytest.mark.asyncio
async def test_fallback_handles_hinglish_spicy_and_preview_without_leaking_rate_limit(
    fallback_server: str,
) -> None:
    async with httpx.AsyncClient(base_url=fallback_server) as client:
        tok_resp = await client.post(
            "/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
        )
        token = tok_resp.json()["token"]

    mcp = TwiggyMCPClient(mcp_url=f"{fallback_server}/mcp", bearer_token=token)
    router = LLMRouter(
        primary_llm=_AlwaysRateLimitedLLM(),
        fallback_llm=_AlwaysRateLimitedLLM(),
        max_retries_per_provider=0,
        retry_base_delay=0.0,
    )
    profile = {
        "name": "Guest",
        "diet": "veg",
        "allergens": ["peanut"],
        "city": "Bengaluru",
        "address": "Bengaluru City Center",
        "default_budget": 500,
    }

    # (a) "Kuch teekha mangao ₹300 ke andar" under total RateLimitError outage.
    spicy_turn = await run_genie_turn(
        user_message="Kuch teekha mangao ₹300 ke andar",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,
        llm_router=router,
    )
    assert "ratelimiterror" not in spicy_turn.assistant_text.lower()
    assert "all llm providers failed" not in spicy_turn.assistant_text.lower()
    assert len(spicy_turn.search_results) > 0
    for card in spicy_turn.search_results:
        assert card["price"] <= 300
        assert card["spice_level"] >= 3
        assert "peanut" not in card["allergens"]

    # (b1) "Preview order" on empty cart returns polite message without crashing.
    empty_prev = await run_genie_turn(
        user_message="Preview order",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,
        llm_router=router,
    )
    assert "empty" in empty_prev.assistant_text.lower()
    assert "ratelimiterror" not in empty_prev.assistant_text.lower()

    # (b2) "Preview order" on non-empty cart emits real TrustReceipt deterministically.
    await mcp.call_llm_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
    prev_turn = await run_genie_turn(
        user_message="Preview order",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,
        llm_router=router,
    )
    assert prev_turn.trust_receipt is not None
    assert prev_turn.pending_confirmation_id is not None
    assert prev_turn.pending_confirmation_id.startswith("cnf_")
    assert "ratelimiterror" not in prev_turn.assistant_text.lower()
