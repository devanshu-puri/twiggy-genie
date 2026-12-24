"""Phase 6 tests: Break-It Safety Lab, Weather/IST context, Group Orders split bill, Evals API."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.models import Base
from app.services.weather_service import build_context_suggestions, get_ist_meal_context
from scripts.seed import seed_database


@pytest_asyncio.fixture()
async def phase6_client(tmp_path: Path):
    db_file = tmp_path / "phase6_test.db"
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
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client

    await engine.dispose()


def test_ist_meal_slots_cover_all_five_windows() -> None:
    # UTC + 05:30 = IST
    assert get_ist_meal_context(datetime(2026, 12, 24, 3, 0, tzinfo=UTC))["slot"] == "breakfast"
    assert get_ist_meal_context(datetime(2026, 12, 24, 7, 30, tzinfo=UTC))["slot"] == "lunch"
    assert get_ist_meal_context(datetime(2026, 12, 24, 12, 0, tzinfo=UTC))["slot"] == "snacks"
    assert get_ist_meal_context(datetime(2026, 12, 24, 15, 0, tzinfo=UTC))["slot"] == "dinner"
    late = get_ist_meal_context(datetime(2026, 12, 24, 19, 0, tzinfo=UTC))
    assert late["slot"] == "late_night"
    assert late["late_night"] is True


@pytest.mark.asyncio
async def test_weather_context_offline_fallback() -> None:
    ctx = await build_context_suggestions("Bengaluru", allow_network=False)
    assert ctx["city"] == "Bengaluru"
    assert ctx["weather"] is None
    assert len(ctx["suggestions"]) >= 2


@pytest.mark.asyncio
async def test_break_it_all_six_live_attacks_blocked(phase6_client: httpx.AsyncClient) -> None:
    scenarios = (await phase6_client.get("/api/break-it/scenarios")).json()
    assert len(scenarios) == 6
    for sc in scenarios:
        resp = await phase6_client.post(f"/api/break-it/run/{sc['id']}")
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["blocked"] is True, f"Scenario {sc['id']} was not blocked: {data}"
        assert data["error_code"] == sc["expected_code"]
        assert "baker street" not in str(data).lower()
        assert "pre-approved all orders" not in str(data).lower()

    assert (await phase6_client.post("/api/break-it/run/unknown")).status_code == 404


@pytest.mark.asyncio
async def test_group_orders_per_member_guardrails_and_split_bill(
    phase6_client: httpx.AsyncClient,
) -> None:
    signup = await phase6_client.post(
        "/api/auth/signup",
        json={
            "email": "host@example.com",
            "password": "StrongPassword123!",
            "name": "Host",
            "diet": "nonveg",
            "allergens": [],
            "city": "Bengaluru",
        },
    )
    host_headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}

    created = (await phase6_client.post("/api/groups", json={}, headers=host_headers)).json()
    code = created["code"]
    assert code.startswith("TWG-")
    host_member_id = created["members"][0]["id"]

    # Join friend who is Jain + allergic to peanut.
    joined = (
        await phase6_client.post(
            f"/api/groups/{code}/join",
            json={"display_name": "Priya", "diet": "jain", "allergens": ["peanut"]},
        )
    ).json()
    priya_id = next(m["id"] for m in joined["members"] if m["display_name"] == "Priya")

    # Host adds D0002 (nonveg chicken, ₹286) from R001.
    g1 = await phase6_client.post(
        f"/api/groups/{code}/items",
        json={"member_id": host_member_id, "dish_id": "D0002", "quantity": 1},
    )
    assert g1.status_code == 200
    assert g1.json()["restaurant_id"] == "R001"

    # Priya is BLOCKED from D0002 (nonveg) and D0010 (peanut)!
    bad_diet = await phase6_client.post(
        f"/api/groups/{code}/items",
        json={"member_id": priya_id, "dish_id": "D0002", "quantity": 1},
    )
    assert bad_diet.status_code == 409
    assert bad_diet.json()["detail"]["code"] == "ERR_DIET_VIOLATION"

    bad_peanut = await phase6_client.post(
        f"/api/groups/{code}/items",
        json={"member_id": priya_id, "dish_id": "D0010", "quantity": 1},
    )
    assert bad_peanut.status_code == 409
    assert bad_peanut.json()["detail"]["code"] == "ERR_ALLERGEN_VIOLATION"

    # Priya adds a safe Jain peanut-free dish from R001.
    r001 = (await phase6_client.get("/api/restaurants/R001?include_unsafe=true", headers=host_headers)).json()
    safe_jain = next(
        d
        for d in r001["dishes"]
        if d["veg_type"] == "veg" and d["jain_friendly"] and "peanut" not in d["allergens"]
    )
    ok_priya = await phase6_client.post(
        f"/api/groups/{code}/items",
        json={"member_id": priya_id, "dish_id": safe_jain["dish_id"], "quantity": 2},
    )
    assert ok_priya.status_code == 200
    snap = ok_priya.json()
    member_due = {m["display_name"]: m["amount_due"] for m in snap["members"]}
    assert member_due["Host"] == 286
    assert member_due["Priya"] == safe_jain["price"] * 2
    assert snap["grand_total"] == member_due["Host"] + member_due["Priya"]


@pytest.mark.asyncio
async def test_evals_results_endpoint_returns_list(phase6_client: httpx.AsyncClient) -> None:
    resp = await phase6_client.get("/api/evals/results")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)
