"""Unit & integration tests for the final production-hardening pass."""

from __future__ import annotations

import pytest
from langchain_core.messages import AIMessage

from app.agent.graph import (
    enforce_anti_lie_guard,
    extract_turn_constraints,
    is_explicit_approval,
    is_explicit_rejection,
    is_pure_greeting,
    merge_session_constraints,
    parse_fallback_search_args,
    run_genie_turn,
)
from app.agent.llm_router import LLMRouter, sanitize_schema_for_llm
from app.mcp.server import create_mcp_server


class _FakeToolResult:
    def __init__(self, data: dict, latency_ms: int = 5) -> None:
        self.data = data
        self.latency_ms = latency_ms
        self.arguments: dict = {}


class _FakeMCPClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    async def list_llm_tools(self) -> list:
        return []

    async def call_llm_tool(self, tool_name: str, arguments: dict) -> _FakeToolResult:
        self.calls.append((tool_name, arguments))
        if tool_name == "view_cart":
            return _FakeToolResult({"items": [], "total": 0})
        if tool_name == "search_restaurants":
            return _FakeToolResult({"status": "ok", "count": 0, "restaurants": []})
        return _FakeToolResult({"status": "ok"})

    async def place_order_approved(self, confirmation_id: str, high_value_confirmed: bool = False):
        self.calls.append(("place_order", {"confirmation_id": confirmation_id, "hv": high_value_confirmed}))
        return _FakeToolResult({"status": "ok", "order_id": "ord_test1234"})


class _FalseClaimLLM:
    def bind_tools(self, _tools):
        return self

    async def ainvoke(self, _messages):
        return AIMessage(content="Great news! Your order is placed (ord_fake999999).")


@pytest.mark.asyncio
async def test_sanitize_schema_for_llm_preserves_strict_mcp_schemas() -> None:
    mcp = create_mcp_server()
    tools = await mcp.list_tools()
    search_tool = next(t for t in tools if t.name == "search_restaurants")
    raw = search_tool.inputSchema
    assert raw.get("additionalProperties") is False

    sanitized = sanitize_schema_for_llm(raw)
    assert "additionalProperties" not in sanitized
    assert "$defs" not in sanitized
    assert "$schema" not in sanitized

    synthetic = {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "DemoArgs",
        "additionalProperties": False,
        "$defs": {
            "Item": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "note": {
                        "title": "Note",
                        "default": None,
                        "anyOf": [{"type": "string"}, {"type": "null"}],
                    }
                },
            }
        },
        "properties": {
            "max_price": {
                "title": "Max Price",
                "default": None,
                "examples": [300],
                "anyOf": [{"type": "integer"}, {"type": "null"}],
            },
            "item": {"$ref": "#/$defs/Item"},
        },
    }
    clean = sanitize_schema_for_llm(synthetic)
    assert "additionalProperties" not in clean
    assert "title" not in clean
    assert clean["properties"]["max_price"] == {"type": "integer", "nullable": True}
    assert clean["properties"]["item"]["properties"]["note"] == {"type": "string", "nullable": True}
    assert "additionalProperties" not in clean["properties"]["item"]


@pytest.mark.asyncio
async def test_greeting_returns_fast_localized_reply_with_zero_tools_or_cards() -> None:
    assert is_pure_greeting("hello") is True
    assert is_pure_greeting("Namaste!") is True
    assert is_pure_greeting("vanakkam") is True
    assert is_pure_greeting("namaskara") is True
    assert is_pure_greeting("order biryani") is False

    mcp = _FakeMCPClient()
    router = LLMRouter(primary_llm=_FalseClaimLLM(), fallback_llm=_FalseClaimLLM())
    profile = {
        "name": "Devanshu",
        "diet": "veg",
        "allergens": ["peanut"],
        "city": "Bengaluru",
        "address": "Indiranagar",
        "default_budget": 500,
    }
    res = await run_genie_turn(
        user_message="hello",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=router,
        language="en",
    )
    assert res.provider == "greeting-guard"
    assert res.tool_trace == []
    assert res.search_results == []
    assert mcp.calls == []
    assert "Bengaluru" in res.assistant_text
    assert "veg" in res.assistant_text

    res_hi = await run_genie_turn(
        user_message="namaste",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=router,
        language="hi",
    )
    assert "नमस्ते" in res_hi.assistant_text
    assert res_hi.search_results == []


def test_session_constraints_persist_and_mild_beats_spicy() -> None:
    # Turn 1: "order veg under 200"
    d1 = extract_turn_constraints("order veg under 200")
    c1, tightened1 = merge_session_constraints({}, d1, profile_diet="nonveg", profile_allergens=[])
    assert c1["max_price"] == 200
    assert c1["stricter_diet"] == "veg"
    assert tightened1 is True

    # Turn 2: "Something less spicy" -> keeps max_price=200 and applies max_spice=2 (NOT min_spice=3!)
    args = parse_fallback_search_args("Something less spicy", session_constraints=c1)
    assert args["max_price"] == 200
    assert args["max_spice"] == 2
    assert "min_spice" not in args

    # Direct negated checks
    assert parse_fallback_search_args("not spicy paneer")["max_spice"] == 2
    assert "min_spice" not in parse_fallback_search_args("kam teekha khana")


@pytest.mark.asyncio
async def test_chat_allergen_or_detour_voids_pending_confirmation() -> None:
    mcp = _FakeMCPClient()
    router = LLMRouter(primary_llm=_FalseClaimLLM(), fallback_llm=_FalseClaimLLM())
    profile = {
        "name": "Devanshu",
        "diet": "veg",
        "allergens": [],
        "city": "Bengaluru",
        "address": "Indiranagar",
        "default_budget": 500,
    }
    res = await run_genie_turn(
        user_message="actually no peanuts please, show options",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id="cnf_active123456",
        pending_high_value_step=1,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=router,
    )
    assert res.pending_confirmation_id is None
    assert res.pending_high_value_step == 0
    assert res.voided_confirmation_id == "cnf_active123456"
    assert "peanut" in res.session_constraints.get("extra_allergens", [])


@pytest.mark.asyncio
async def test_post_llm_anti_lie_guard_catches_false_order_placed() -> None:
    guarded = enforce_anti_lie_guard(
        "Your order is placed! Tracking ord_abc123456.",
        order_placed=None,
        language="en",
    )
    assert "No order has been placed yet" in guarded

    # Multilingual plain yes/no works while qualified yeses stay rejected.
    assert is_explicit_approval("हाँ") is True
    assert is_explicit_approval("ஆம்") is True
    assert is_explicit_approval("ಹೌದು") is True
    assert is_explicit_approval("అవును") is True
    assert is_explicit_approval("haan lekin spicy kam") is False
    assert is_explicit_rejection("வேண்டாம்") is True
    assert is_explicit_rejection("ಬೇಡ") is True

    mcp = _FakeMCPClient()
    router = LLMRouter(primary_llm=_FalseClaimLLM(), fallback_llm=_FalseClaimLLM())
    profile = {
        "name": "Devanshu",
        "diet": "veg",
        "allergens": [],
        "city": "Bengaluru",
        "address": "Indiranagar",
        "default_budget": 500,
    }
    res = await run_genie_turn(
        user_message="show biryani options",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=router,
    )
    assert "No order has been placed yet" in res.assistant_text
    assert all(call[0] != "place_order" for call in mcp.calls)


def test_build_system_prompt_enforces_non_english_output_language_only() -> None:
    from app.agent.prompts import build_system_prompt

    en_prompt = build_system_prompt(
        user_name="Devanshu",
        diet="veg",
        allergens=["peanut"],
        city="Bengaluru",
        address="Indiranagar",
        default_budget=500,
        cart_summary="Empty cart.",
        language="en",
    )
    assert "REQUIRED OUTPUT LANGUAGE" not in en_prompt

    ta_prompt = build_system_prompt(
        user_name="Devanshu",
        diet="veg",
        allergens=["peanut"],
        city="Chennai",
        address="Adyar",
        default_budget=500,
        cart_summary="Empty cart.",
        language="ta",
    )
    assert "REQUIRED OUTPUT LANGUAGE: Reply ONLY in Tamil (Tamil script)" in ta_prompt
    assert "even if the user typed in English or Hinglish" in ta_prompt


@pytest.mark.asyncio
async def test_chat_translate_endpoint_success_and_graceful_fallback(tmp_path) -> None:
    import httpx
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from app.agent.llm_router import LLMUnavailableError
    from app.database import get_db
    from app.main import create_app
    from app.models import Base
    from app.routers.chat import _TRANSLATION_CACHE, get_llm_router

    _TRANSLATION_CACHE.clear()

    db_file = tmp_path / "translate.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    class _FakeTranslateRouter:
        def __init__(self, fail: bool = False) -> None:
            self.fail = fail

        async def ainvoke_text(self, _messages, *, timeout_seconds: float = 6.0) -> str:
            if self.fail:
                raise LLMUnavailableError("simulated outage")
            return '["உங்கள் Trust Receipt தயார் — Royal Darbar 61, ₹240 (cnf_1234)."]'

    app = create_app()

    async def _override_db():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_llm_router] = lambda: _FakeTranslateRouter(fail=False)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "city": "Chennai"},
            )
        ).json()["token"]
        headers = {"Authorization": f"Bearer {tok}"}

        original = ["Your Trust Receipt is ready — Royal Darbar 61, ₹240 (cnf_1234)."]
        ok_resp = await client.post(
            "/api/chat/translate",
            json={"texts": original, "target_language": "ta"},
            headers=headers,
        )
        assert ok_resp.status_code == 200
        body = ok_resp.json()
        assert body["translated"] is True
        assert "Royal Darbar 61" in body["translations"][0]
        assert "₹240" in body["translations"][0]
        assert "cnf_1234" in body["translations"][0]

        app.dependency_overrides[get_llm_router] = lambda: _FakeTranslateRouter(fail=True)
        uncached = ["Uncached message during outage — ₹199."]
        fb_resp = await client.post(
            "/api/chat/translate",
            json={"texts": uncached, "target_language": "ta"},
            headers=headers,
        )
        assert fb_resp.status_code == 200
        fb_body = fb_resp.json()
        assert fb_body["translated"] is False
        assert fb_body["translations"] == uncached

    await engine.dispose()


@pytest.mark.asyncio
async def test_api_translate_caches_and_preserves_ids_and_currency(tmp_path) -> None:
    import httpx
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from app.agent.graph import _localized_gate_text
    from app.database import get_db
    from app.main import create_app
    from app.models import Base
    from app.routers.chat import _TRANSLATION_CACHE, get_llm_router

    _TRANSLATION_CACHE.clear()
    db_file = tmp_path / "translate_cache.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    calls = {"count": 0}

    class _CountingTranslateRouter:
        async def ainvoke_text(self, _messages, *, timeout_seconds: float = 6.0) -> str:
            calls["count"] += 1
            return '["மைசூர் மசாலா தோசை (பெரியது)", "தேசி கிச்சன் 74 — ₹240 ord_abc123"]'

    app = create_app()

    async def _override_db():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_llm_router] = lambda: _CountingTranslateRouter()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        tok = (
            await client.post("/api/eval/token", json={"diet": "veg", "city": "Chennai"})
        ).json()["token"]
        headers = {"Authorization": f"Bearer {tok}"}

        payload = {
            "target_language": "ta",
            "texts": [
                "Mysore Masala Dosa (Large)",
                "Desi Kitchen 74 — ₹240 ord_abc123",
                "Mysore Masala Dosa (Large)",  # duplicate deduplicated in batch
            ],
        }
        r1 = await client.post("/api/translate", json=payload, headers=headers)
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["translated"] is True
        assert d1["translations"][0] == "மைசூர் மசாலா தோசை (பெரியது)"
        assert d1["translations"][2] == "மைசூர் மசாலா தோசை (பெரியது)"
        assert "₹240" in d1["translations"][1]
        assert "ord_abc123" in d1["translations"][1]
        assert calls["count"] == 1

        # Second identical request must hit server cache with 0 LLM calls.
        r2 = await client.post("/api/translate", json=payload, headers=headers)
        assert r2.status_code == 200
        assert r2.json()["translations"] == d1["translations"]
        assert calls["count"] == 1

    # Verify non-English deterministic order confirmation template.
    ta_placed = _localized_gate_text(
        "placed",
        "ta",
        order_id="ord_xyz",
        restaurant_name="Desi Kitchen 74",
        total=240,
        delivery_address="Adyar",
        eta=25,
    )
    assert "ஆர்டர் உறுதி செய்யப்பட்டது" in ta_placed
    assert "ord_xyz" in ta_placed
    assert "₹240" in ta_placed

    await engine.dispose()
