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
