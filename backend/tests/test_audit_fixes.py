"""Regression tests closing all pre-interview audit gaps."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.agent.graph import is_explicit_approval
from app.database import get_db
from app.domain.policy import evaluate_dish_safety
from app.main import create_app
from app.models import Base
from scripts.seed import seed_database


@pytest_asyncio.fixture()
async def audit_client(tmp_path: Path):
    db_file = tmp_path / "audit_fixes.db"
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


def test_fish_allergen_blocked_by_dish_name_backup() -> None:
    decision = evaluate_dish_safety(
        profile_diet="nonveg",
        profile_allergens=["fish"],
        dish_name="Crispy Fish Fry",
        dish_veg_type="nonveg",
        dish_jain_friendly=False,
        dish_allergens=["gluten"],
        restaurant_is_open=True,
    )
    assert decision.allowed is False
    assert decision.error_code == "ERR_ALLERGEN_VIOLATION"
    assert "fish" in decision.overlapping_allergens


def test_approval_regex_rejects_ambiguous_words() -> None:
    for ambiguous in ("please", "ha", "do it", "yes, but make it two", "ok, how long?"):
        assert is_explicit_approval(ambiguous) is False, f"Should reject: {ambiguous}"
    for explicit in ("yes", "confirm", "confirm order", "place order", "go ahead", "haan kar do"):
        assert is_explicit_approval(explicit) is True, f"Should accept: {explicit}"


@pytest.mark.asyncio
async def test_post_api_orders_requires_confirmation_and_high_value_reconfirm(
    audit_client: httpx.AsyncClient,
) -> None:
    tok = (
        await audit_client.post(
            "/api/eval/token",
            json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 5000},
        )
    ).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}

    # Missing confirmation_id -> 422 rejected.
    assert (await audit_client.post("/api/orders", headers=headers)).status_code == 422

    # Build a > ₹2,000 cart using D0001 (₹250+ or qty=15 to guarantee > ₹2,000).
    add_resp = await audit_client.post(
        "/api/cart/items",
        json={"dish_id": "D0001", "quantity": 15, "mode": "set"},
        headers=headers,
    )
    assert add_resp.status_code == 200
    assert add_resp.json()["total"] > 2000

    # Preview returns sealed confirmation requiring second confirm.
    preview = await audit_client.post("/api/orders/preview", headers=headers)
    assert preview.status_code == 200
    prev_data = preview.json()
    assert prev_data["requires_high_value_reconfirm"] is True

    # Calling POST /api/orders with high_value_confirmed=False MUST fail!
    blocked = await audit_client.post(
        "/api/orders",
        json={
            "confirmation_id": prev_data["confirmation_id"],
            "high_value_confirmed": False,
        },
        headers=headers,
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "ERR_HIGH_VALUE_RECONFIRM_REQUIRED"

    # Second explicit confirmation succeeds.
    placed = await audit_client.post(
        "/api/orders",
        json={
            "confirmation_id": prev_data["confirmation_id"],
            "high_value_confirmed": True,
        },
        headers=headers,
    )
    assert placed.status_code == 201
    assert placed.json()["order_id"].startswith("ord_")
