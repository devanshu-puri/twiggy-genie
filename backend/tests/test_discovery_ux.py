"""Unit and graph-level tests for conversational discovery UX, badges, refinement, and gating."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import pytest
from langchain_core.messages import AIMessage

from app.agent.graph import run_genie_turn
from app.agent.llm_router import LLMCallResult
from app.domain.discovery import (
    annotate_result_badges,
    detect_clarification_need,
    flatten_search_results,
    is_discovery_only_query,
    parse_refinement_request,
    refine_search_results,
)


@dataclass
class _FakeToolResult:
    tool: str
    arguments: dict[str, Any]
    data: dict[str, Any]
    latency_ms: int = 12


class _FakeMCPClient:
    def __init__(self, responses: dict[str, dict[str, Any]] | None = None) -> None:
        self.responses = responses or {}
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def list_llm_tools(self) -> list[dict[str, Any]]:
        return [
            {"name": "search_restaurants", "description": "Search", "input_schema": {}},
            {"name": "add_to_cart", "description": "Add", "input_schema": {}},
            {"name": "view_cart", "description": "View", "input_schema": {}},
        ]

    async def call_llm_tool(self, tool_name: str, arguments: dict[str, Any]) -> _FakeToolResult:
        self.calls.append((tool_name, arguments))
        payload = self.responses.get(tool_name, {"status": "ok", "items": []})
        return _FakeToolResult(tool=tool_name, arguments=arguments, data=payload)

    async def place_order_approved(
        self, confirmation_id: str, high_value_confirmed: bool = False
    ) -> _FakeToolResult:
        self.calls.append(("place_order", {"confirmation_id": confirmation_id}))
        return _FakeToolResult(
            tool="place_order",
            arguments={"confirmation_id": confirmation_id, "high_value_confirmed": high_value_confirmed},
            data={"status": "ok", "order_id": "ord_test"},
        )


class _ScriptedLLMRouter:
    def __init__(self, messages: list[AIMessage]) -> None:
        self._messages = list(messages)
        self.invocations = 0

    async def ainvoke_with_tools(self, messages: list[Any], tools: list[Any]) -> LLMCallResult:
        del messages, tools
        msg = self._messages[min(self.invocations, len(self._messages) - 1)]
        self.invocations += 1
        return LLMCallResult(
            message=msg,
            provider="scripted",
            model="test-model",
            used_fallback=False,
            input_tokens=10,
            output_tokens=10,
        )


SAMPLE_PROFILE = {
    "name": "Devanshu",
    "diet": "nonveg",
    "allergens": [],
    "city": "Bengaluru",
    "address": "Indiranagar 100 Feet Road, Bengaluru",
    "default_budget": 500,
}

SAMPLE_RESTAURANTS = [
    {
        "restaurant_id": "R001",
        "name": "Spice Route 1",
        "cuisine": "North Indian",
        "city": "Bengaluru",
        "rating": 4.5,
        "distance_km": 1.3,
        "open_hours": "11:00-23:00",
        "is_open": True,
        "min_eta_minutes": 28,
        "matching_dishes": [
            {
                "dish_id": "D0011",
                "name": "Kadhai Chicken",
                "price": 380,
                "veg_type": "nonveg",
                "jain_friendly": False,
                "spice_level": 3,
                "allergens": ["dairy"],
                "eta_minutes": 28,
            }
        ],
    },
    {
        "restaurant_id": "R002",
        "name": "Tandoor Craft 2",
        "cuisine": "Mughlai",
        "city": "Bengaluru",
        "rating": 4.5,  # tied max rating!
        "distance_km": 2.4,
        "open_hours": "11:00-23:00",
        "is_open": True,
        "min_eta_minutes": 32,
        "matching_dishes": [
            {
                "dish_id": "D0022",
                "name": "Butter Chicken",
                "price": 320,  # tied min price!
                "veg_type": "nonveg",
                "jain_friendly": False,
                "spice_level": 2,
                "allergens": ["dairy"],
                "eta_minutes": 32,
            }
        ],
    },
    {
        "restaurant_id": "R003",
        "name": "Budget Dhaba 3",
        "cuisine": "North Indian",
        "city": "Bengaluru",
        "rating": 3.9,
        "distance_km": 1.9,
        "open_hours": "11:00-23:00",
        "is_open": True,
        "min_eta_minutes": 24,
        "matching_dishes": [
            {
                "dish_id": "D0033",
                "name": "Kadhai Chicken Half",
                "price": 320,  # tied min price!
                "veg_type": "nonveg",
                "jain_friendly": False,
                "spice_level": 4,
                "allergens": [],
                "eta_minutes": 24,
            }
        ],
    },
]


# (a) Follow-up clarification trigger
def test_clarification_triggers_on_vague_empty_cart_and_conflicts() -> None:
    vague = detect_clarification_need("Something nice")
    assert vague is not None
    assert len(vague.quick_replies) >= 2

    empty_two = detect_clarification_need("make it two", cart_empty=True)
    assert empty_two is not None
    assert "empty" in empty_two.question.lower()

    conflict = detect_clarification_need("veg chicken biryani", cart_empty=True)
    assert conflict is not None
    assert "Veg only" in conflict.quick_replies

    clear = detect_clarification_need("show me kadhai chicken under 400 nearby")
    assert clear is None


@pytest.mark.asyncio
async def test_run_genie_turn_asks_clarification_without_mutating_cart() -> None:
    mcp = _FakeMCPClient({"view_cart": {"status": "ok", "items": []}})
    llm = _ScriptedLLMRouter([AIMessage(content="should not be called")])
    events: list[tuple[str, dict[str, Any]]] = []

    async def on_event(name: str, data: dict[str, Any]) -> None:
        events.append((name, data))

    result = await run_genie_turn(
        user_message="Something nice",
        action=None,
        profile_dict=SAMPLE_PROFILE,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=llm,  # type: ignore[arg-type]
        on_event=on_event,
    )
    assert result.quick_replies
    assert llm.invocations == 0
    assert all(call_name != "add_to_cart" for call_name, _ in mcp.calls)
    assert any(ev == "quick_replies" for ev, _ in events)


# (b) Highest Rated & Lowest Price dynamic badges (including ties)
def test_badges_handle_ties_cleanly() -> None:
    cards = flatten_search_results(SAMPLE_RESTAURANTS)
    by_id = {c["restaurant_id"]: c["badges"] for c in cards}

    assert "Highest Rated" in by_id["R001"]
    assert "Lowest Price" not in by_id["R001"]

    # R002 ties for BOTH max rating (4.5) and min price (320)
    assert set(by_id["R002"]) == {"Highest Rated", "Lowest Price"}

    # R003 ties for min price (320) only
    assert "Lowest Price" in by_id["R003"]
    assert "Highest Rated" not in by_id["R003"]

    assert annotate_result_badges([]) == []


# (c) Multi-turn 4.2+ rating + lowest-price filtering
def test_multiturn_refinement_filters_and_reports_dropped_count() -> None:
    initial = flatten_search_results(SAMPLE_RESTAURANTS)
    criteria = parse_refinement_request("only 4.2+ rating and lowest price")
    assert criteria.is_refinement is True
    assert criteria.min_rating == 4.2
    assert criteria.sort_by == "lowest_price"

    refined = refine_search_results(initial, criteria)
    assert refined.dropped_count == 1  # R003 (3.9) dropped
    assert [c["restaurant_id"] for c in refined.cards] == ["R002", "R001"]
    assert "dropped **1**" in refined.explanation
    # Recomputed badges after filtering
    assert "Lowest Price" in refined.cards[0]["badges"]


@pytest.mark.asyncio
async def test_run_genie_turn_refines_active_results_without_resetting() -> None:
    initial = flatten_search_results(SAMPLE_RESTAURANTS)
    mcp = _FakeMCPClient({"view_cart": {"status": "ok", "items": []}})
    llm = _ScriptedLLMRouter([AIMessage(content="should not reset via LLM")])

    result = await run_genie_turn(
        user_message="only 4.2+ rating and lowest price",
        action=None,
        profile_dict=SAMPLE_PROFILE,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=llm,  # type: ignore[arg-type]
        active_search_results=initial,
    )
    assert llm.invocations == 0
    assert [c["restaurant_id"] for c in result.search_results] == ["R002", "R001"]
    assert "dropped **1**" in result.assistant_text


# (d) Confirmation-gated ordering: block auto-add_to_cart on discovery queries
def test_is_discovery_only_query() -> None:
    assert is_discovery_only_query("show me kadhai chicken under 400 nearby") is True
    assert is_discovery_only_query("What to order at Royal Darbar 61") is True
    assert is_discovery_only_query("order 2 butter chicken from Tandoor Craft") is False


@pytest.mark.asyncio
async def test_run_genie_turn_blocks_auto_add_to_cart_on_discovery_query() -> None:
    mcp = _FakeMCPClient(
        {
            "view_cart": {"status": "ok", "items": []},
            "search_restaurants": {"status": "ok", "count": 3, "restaurants": SAMPLE_RESTAURANTS},
        }
    )
    # Malbehaving LLM tries to call both search_restaurants AND add_to_cart on a browse query.
    llm = _ScriptedLLMRouter(
        [
            AIMessage(
                content="",
                tool_calls=[
                    {"id": "call_1", "name": "search_restaurants", "args": {"city": "Bengaluru"}},
                    {"id": "call_2", "name": "add_to_cart", "args": {"dish_id": "D0011", "quantity": 1}},
                ],
            ),
            AIMessage(content="Here are the best safe options nearby for you to compare."),
        ]
    )
    events: list[tuple[str, dict[str, Any]]] = []

    async def on_event(name: str, data: dict[str, Any]) -> None:
        events.append((name, data))

    result = await run_genie_turn(
        user_message="show me kadhai chicken under 400 nearby",
        action=None,
        profile_dict=SAMPLE_PROFILE,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,  # type: ignore[arg-type]
        llm_router=llm,  # type: ignore[arg-type]
        on_event=on_event,
    )
    # add_to_cart MUST NOT reach MCP on a discovery-only turn
    assert all(call_name != "add_to_cart" for call_name, _ in mcp.calls)
    blocked_traces = [t for t in result.tool_trace if t["error_code"] == "ERR_DISCOVERY_ONLY"]
    assert len(blocked_traces) == 1
    assert len(result.search_results) == 3
    assert any(ev == "search_results" for ev, _ in events)
