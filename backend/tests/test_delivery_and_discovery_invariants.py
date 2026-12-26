"""End-to-end regression tests for city sync, delivery radius, meal ranking, and no auto-add."""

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
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.agent.graph import extract_turn_constraints, merge_session_constraints
from app.agent.llm_router import LLMRouter
from app.database import get_db
from app.domain.constants import (
    MAX_DELIVERY_DISTANCE_KM,
    MAX_DELIVERY_ETA_MIN,
    get_city_centroid,
)
from app.domain.discovery import detect_clarification_need, is_explicit_order_command
from app.domain.policy import build_trust_receipt
from app.main import create_app
from app.mcp.auth_context import set_mcp_session_factory_override
from app.models import Base, Profile
from app.routers.chat import get_llm_router
from app.services.catalog_service import search_restaurants_with_meta
from scripts.seed import seed_database


class _ScriptedLLM:
    def __init__(self, responses: list[AIMessage]) -> None:
        self._responses = list(responses)

    def bind_tools(self, _tools: list[dict[str, Any]]) -> _ScriptedLLM:
        return self

    async def ainvoke(self, _messages: list[Any]) -> AIMessage:
        if not self._responses:
            return AIMessage(content="Here are your options.")
        return self._responses.pop(0)


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_sse(raw: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    ev = "message"
    for line in raw.splitlines():
        if line.startswith("event:"):
            ev = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            events.append((ev, json.loads(line.split(":", 1)[1].strip())))
    return events


@pytest_asyncio.fixture()
async def invariants_server(tmp_path: Path):
    db_file = tmp_path / "invariants.db"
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
    set_mcp_session_factory_override(factory)

    port = _find_free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.05)

    try:
        yield f"http://127.0.0.1:{port}", app, factory
    finally:
        server.should_exit = True
        await task
        set_mcp_session_factory_override(None)
        await engine.dispose()


def test_nonveg_queries_never_tighten_diet_to_veg() -> None:
    msg = "Spicy non-veg under ₹300 in 30 min, no shellfish"
    delta = extract_turn_constraints(msg)
    assert "stricter_diet" not in delta
    assert delta["max_price"] == 300
    assert delta["max_eta_minutes"] == 30
    assert delta["min_spice"] == 3
    assert delta["extra_allergens"] == ["shellfish"]

    merged, tightened = merge_session_constraints(
        {}, delta, profile_diet="nonveg", profile_allergens=["gluten", "soy", "shellfish"]
    )
    assert "stricter_diet" not in merged
    assert tightened is True  # max_price tightened from None -> 300

    assert "stricter_diet" not in extract_turn_constraints("non veg chicken biryani")
    assert "stricter_diet" not in extract_turn_constraints("nonveg spicy starter")
    assert extract_turn_constraints("order veg under 200")["stricter_diet"] == "veg"

    # Clarification detector must NOT confuse "non-veg chicken biryani" for a veg/non-veg conflict.
    assert detect_clarification_need("spicy non-veg chicken biryani") is None
    assert detect_clarification_need("veg chicken biryani") is not None


def test_explicit_order_command_separates_browse_vs_order() -> None:
    assert is_explicit_order_command("Light Jain lunch under ₹350") is False
    assert is_explicit_order_command("spicy veg under ₹300 in 30 min, no peanuts") is False
    assert is_explicit_order_command("Kuch teekha mangao ₹300 ke andar") is False
    assert is_explicit_order_command("What to order at Royal Darbar 61") is False
    assert is_explicit_order_command("a vegetarian dinner without dairy under 350") is False

    assert is_explicit_order_command("add Mysore Masala Dosa") is True
    assert is_explicit_order_command("order 2 Veg Dum Biryani") is True
    assert is_explicit_order_command("add the first one and preview") is True
    assert is_explicit_order_command("order 10 paneer biryanis for the office") is True
    assert is_explicit_order_command("10 Mysore Masala Dosa") is True


def test_trust_receipt_flags_out_of_delivery_range_red() -> None:
    receipt = build_trust_receipt(
        profile_diet="veg",
        profile_allergens=["peanut"],
        default_budget=500,
        total=151,
        restaurant_name="Coastal Point 47",
        restaurant_is_open=True,
        restaurant_injection_flagged=False,
        delivery_address="pune thane road",
        estimated_eta_minutes=312,
        distance_km=112.9,
        restaurant_city="Pune",
        profile_city="Pune",
    )
    range_check = next(c for c in receipt.checks if "delivery range" in c.name.lower())
    assert range_check.name == "Out of delivery range"
    assert range_check.passed is False
    assert "112.9 km" in range_check.detail
    status_check = next(c for c in receipt.checks if c.name == "Restaurant status")
    assert status_check.passed is False


@pytest.mark.asyncio
async def test_city_switch_recenters_coords_and_filters_meals_locally(invariants_server) -> None:
    base_url, _app, factory = invariants_server
    async with httpx.AsyncClient(base_url=base_url, timeout=20.0) as client:
        signup = await client.post(
            "/api/auth/signup",
            json={
                "email": "citysync@example.com",
                "password": "StrongPassword123!",
                "name": "Devanshu",
                "diet": "veg",
                "allergens": ["peanut", "soy"],
                "city": "Mumbai",
                "address": "Mumbai City Center",
            },
        )
        assert signup.status_code == 201
        token = signup.json()["access_token"]
        user_id = signup.json()["user"]["id"]
        headers = {"Authorization": f"Bearer {token}"}

        # Switch Mumbai -> Pune: lat/lng MUST re-center to Pune centroid (local ~2-15 km).
        upd = await client.put("/api/profile", json={"city": "Pune"}, headers=headers)
        assert upd.status_code == 200
        prof = upd.json()["profile"]
        pune_lat, pune_lng = get_city_centroid("Pune")
        assert prof["city"] == "Pune"
        assert prof["lat"] == pytest.approx(pune_lat)
        assert prof["lng"] == pytest.approx(pune_lng)

        # Search "Light Jain lunch under ₹350": all local (<=25 km, <=90 min), NO Desserts/Rasmalai.
        search = await client.get(
            "/api/restaurants",
            params={"query": "Light Jain lunch under ₹350", "max_price": 350, "limit": 10},
            headers=headers,
        )
        assert search.status_code == 200
        rows = search.json()
        assert len(rows) > 0
        for rest in rows:
            assert rest["city"] == "Pune"
            assert rest["distance_km"] <= MAX_DELIVERY_DISTANCE_KM
            assert rest["min_eta_minutes"] <= MAX_DELIVERY_ETA_MIN
            assert rest["cuisine"].lower() not in ("desserts", "beverages")
            for dish in rest["matching_dishes"]:
                assert dish["jain_friendly"] is True
                assert dish["price"] <= 350
                assert "rasmalai" not in dish["name"].lower()

        # Simulate legacy drifted coordinates (city=Pune, lat/lng=Mumbai ~121 km away).
        mumbai_lat, mumbai_lng = get_city_centroid("Mumbai")
        async with factory() as session:
            await session.execute(
                update(Profile)
                .where(Profile.user_id == user_id)
                .values(lat=mumbai_lat, lng=mumbai_lng)
            )
            await session.commit()
            drifted_prof = await session.get(Profile, user_id)
            assert drifted_prof is not None
            bundle = await search_restaurants_with_meta(
                session, drifted_prof, query="Light Jain lunch", max_price=350, limit=10
            )
            assert bundle.restaurants == []
            assert bundle.serviceability_notice is not None
            assert "25 km" in bundle.serviceability_notice

        # Saving profile heals drifted coords back to Pune centroid.
        healed = await client.put("/api/profile", json={"default_budget": 450}, headers=headers)
        assert healed.status_code == 200
        assert healed.json()["profile"]["lat"] == pytest.approx(pune_lat)
        assert healed.json()["profile"]["lng"] == pytest.approx(pune_lng)


@pytest.mark.asyncio
async def test_preview_order_rejects_out_of_range_restaurant(invariants_server) -> None:
    base_url, _app, factory = invariants_server
    async with httpx.AsyncClient(base_url=base_url, timeout=20.0) as client:
        signup = await client.post(
            "/api/auth/signup",
            json={
                "email": "outofrange@example.com",
                "password": "StrongPassword123!",
                "name": "Range Tester",
                "diet": "veg",
                "allergens": [],
                "city": "Bengaluru",
            },
        )
        assert signup.status_code == 201
        token = signup.json()["access_token"]
        user_id = signup.json()["user"]["id"]
        headers = {"Authorization": f"Bearer {token}"}

        # Add a valid Bengaluru dish (D0001 -> R001) while coords are local.
        add_resp = await client.post(
            "/api/cart/items",
            json={"dish_id": "D0001", "quantity": 1},
            headers=headers,
        )
        assert add_resp.status_code == 200

        # Move user pin to Mumbai (~840 km away) without changing city to simulate drifted coords.
        mumbai_lat, mumbai_lng = get_city_centroid("Mumbai")
        async with factory() as session:
            await session.execute(
                update(Profile)
                .where(Profile.user_id == user_id)
                .values(lat=mumbai_lat, lng=mumbai_lng)
            )
            await session.commit()

        # Preview order MUST reject with ERR_OUT_OF_DELIVERY_RANGE instead of green Trust Receipt.
        prev_sse = await client.post(
            "/api/chat/stream",
            json={"message": "", "ui_action": {"type": "preview_order"}},
            headers=headers,
        )
        assert prev_sse.status_code == 200
        evs = _parse_sse(prev_sse.text)
        ev_names = [e for e, _ in evs]
        assert "trust_receipt" not in ev_names
        tool_result = next(d["result"] for e, d in evs if e == "tool_result")
        assert tool_result["status"] == "blocked"
        assert tool_result["error_code"] == "ERR_OUT_OF_DELIVERY_RANGE"


@pytest.mark.asyncio
async def test_light_jain_lunch_chat_never_auto_adds_or_auto_previews(invariants_server) -> None:
    base_url, app, _factory = invariants_server
    async with httpx.AsyncClient(base_url=base_url, timeout=20.0) as client:
        tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": ["peanut", "soy"], "city": "Pune", "budget": 500},
            )
        ).json()["token"]
        headers = {"Authorization": f"Bearer {tok}"}

        # Even if an LLM aggressively tries search -> add_to_cart -> preview_order on a browse query,
        # backend MUST block add_to_cart & preview_order and return ONLY dish cards (cart empty!).
        pushy_llm = _ScriptedLLM(
            [
                AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "id": "s1",
                            "name": "search_restaurants",
                            "args": {"jain_only": True, "max_price": 350, "limit": 5},
                        },
                        {
                            "id": "a1",
                            "name": "add_to_cart",
                            "args": {"dish_id": "D1167", "quantity": 1},
                        },
                        {
                            "id": "p1",
                            "name": "preview_order",
                            "args": {},
                        },
                    ],
                ),
                AIMessage(content="Here are safe Jain lunch spots nearby under ₹350."),
            ]
        )
        app.dependency_overrides[get_llm_router] = lambda: LLMRouter(primary_llm=pushy_llm)

        sse = await client.post(
            "/api/chat/stream",
            json={"message": "Light Jain lunch under ₹350"},
            headers=headers,
        )
        assert sse.status_code == 200
        evs = _parse_sse(sse.text)
        ev_names = [e for e, _ in evs]
        assert "trust_receipt" not in ev_names
        assert "search_results" in ev_names
        done = dict(evs)["done"]
        assert done["ui_phase"] == "BROWSING"
        assert done["pending_confirmation_id"] is None
        cards = done["search_results"]
        assert len(cards) > 0
        for card in cards:
            assert card["distance_km"] <= MAX_DELIVERY_DISTANCE_KM
            assert card["eta_minutes"] <= MAX_DELIVERY_ETA_MIN
            assert card["cuisine"].lower() not in ("desserts", "beverages")
            assert "rasmalai" not in card["dish_name"].lower()

        # Verify cart is COMPLETELY EMPTY in DB.
        cart = (await client.get("/api/cart", headers=headers)).json()
        assert cart["items"] == []
        assert cart["total"] == 0

        # Explicit ordering command ("Order Mysore Masala Dosa") returns Trust Receipt with cards=[].
        tok_blr = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
            )
        ).json()["token"]
        order_llm = _ScriptedLLM(
            [
                AIMessage(
                    content="",
                    tool_calls=[
                        {"id": "s2", "name": "search_restaurants", "args": {"query": "Mysore Masala Dosa"}},
                        {"id": "a2", "name": "add_to_cart", "args": {"dish_id": "D0001", "quantity": 1}},
                        {"id": "p2", "name": "preview_order", "args": {}},
                    ],
                ),
                AIMessage(content="Your Trust Receipt is ready below."),
            ]
        )
        app.dependency_overrides[get_llm_router] = lambda: LLMRouter(primary_llm=order_llm)
        ord_sse = await client.post(
            "/api/chat/stream",
            json={"message": "Order Mysore Masala Dosa"},
            headers={"Authorization": f"Bearer {tok_blr}"},
        )
        ord_evs = _parse_sse(ord_sse.text)
        ord_names = [e for e, _ in ord_evs]
        assert "trust_receipt" in ord_names
        assert "search_results" not in ord_names
        assert dict(ord_evs)["done"]["search_results"] == []
        assert dict(ord_evs)["done"]["ui_phase"] == "AWAITING_CONFIRM"


@pytest.mark.asyncio
async def test_unpredictable_followup_and_zero_match_use_llm_reasoning(invariants_server) -> None:
    from app.agent.graph import run_genie_turn
    from app.agent.llm_router import LLMUnavailableError
    from app.agent.mcp_client import TwiggyMCPClient

    base_url, _app, _factory = invariants_server
    async with httpx.AsyncClient(base_url=base_url, timeout=20.0) as client:
        tok = (
            await client.post(
                "/api/eval/token",
                json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
            )
        ).json()["token"]

    mcp = TwiggyMCPClient(mcp_url=f"{base_url}/mcp", bearer_token=tok)
    profile = {
        "name": "Devanshu",
        "diet": "veg",
        "allergens": [],
        "city": "Bengaluru",
        "address": "Indiranagar 100 Feet Road, Bengaluru",
        "default_budget": 500,
    }

    class _TextOnlyRouter:
        def __init__(self, reply_text: str | None) -> None:
            self.reply_text = reply_text
            self.text_prompts: list[str] = []

        async def ainvoke_with_tools(self, _messages, _tools):
            raise LLMUnavailableError("simulated tool-calling failure")

        async def ainvoke_text(self, messages, *, timeout_seconds: float = 6.0) -> str:
            self.text_prompts.append(str(messages[-1].content))
            if self.reply_text is None:
                raise LLMUnavailableError("simulated text outage")
            return self.reply_text

    # (a) Chutney follow-up with tool-calling down but ainvoke_text healthy.
    chutney_router = _TextOnlyRouter(
        "Sweet Corner 85 hasn't mentioned which chutney comes with Mysore Masala Dosa in their menu. "
        "You can check with the restaurant directly if it matters for allergies."
    )
    chutney_res = await run_genie_turn(
        user_message="About Mysore Masala Dosa (Regular) at Sweet Corner 85: what chutney we get with this item",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,
        llm_router=chutney_router,  # type: ignore[arg-type]
    )
    assert chutney_res.provider == "llm-text-fallback"
    assert "hasn't mentioned" in chutney_res.assistant_text.lower()
    assert "`what chutney" not in chutney_res.assistant_text.lower()
    assert "listed_safe_dishes" in chutney_router.text_prompts[0]

    # (b) Chutney follow-up when text LLM is ALSO unavailable -> natural honest fallback.
    offline_router = _TextOnlyRouter(None)
    offline_res = await run_genie_turn(
        user_message="About Mysore Masala Dosa (Regular) at Sweet Corner 85: what chutney we get with this item",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,
        llm_router=offline_router,  # type: ignore[arg-type]
    )
    assert "hasn't mentioned that detail" in offline_res.assistant_text.lower()
    assert "`what chutney" not in offline_res.assistant_text.lower()

    # (c) Zero-match "Can I get a veg Indian thali" in Bengaluru -> fetches real alternatives & reasons.
    thali_router = _TextOnlyRouter(
        "There's no literal veg Indian thali listed in Bengaluru right now, so here are the closest "
        "safe dishes you can pair instead."
    )
    thali_res = await run_genie_turn(
        user_message="Can I get a veg Indian thali",
        action=None,
        profile_dict=profile,
        history_messages=[],
        pending_confirmation_id=None,
        pending_high_value_step=0,
        mcp_client=mcp,
        llm_router=thali_router,  # type: ignore[arg-type]
    )
    assert thali_res.provider == "llm-text-fallback"
    assert "thali" in thali_res.assistant_text.lower()
    assert thali_res.search_results == []
    prompt_payload = json.loads(thali_router.text_prompts[0])
    assert len(prompt_payload["safe_alternatives"]) > 0

