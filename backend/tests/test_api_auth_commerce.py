"""Integration tests for idempotent seeding, auth, SHA-256 tokens, commerce API, and isolation."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.models import ApiToken, Base, Dish, Order, Restaurant, User
from app.services.auth_service import hash_api_token
from scripts.seed import seed_database


@pytest_asyncio.fixture()
async def seeded_client(tmp_path: Path):
    """Provision an isolated async SQLite DB seeded with all 120 restaurants + 3,000 dishes."""
    db_file = tmp_path / "phase1_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with session_factory() as session:
        summary_first = await seed_database(session)
        summary_second = await seed_database(session)
        assert summary_first == summary_second
        assert summary_first["restaurants"] == 120
        assert summary_first["closed_restaurants"] == 9
        assert summary_first["injection_flagged_restaurants"] == 8
        assert summary_first["dishes"] == 3000
        assert summary_first["spice_level_zero_dishes"] == 430

    app = create_app()

    async def _override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client, session_factory

    await engine.dispose()


async def _signup(
    client: httpx.AsyncClient,
    *,
    email: str,
    password: str = "StrongPass123!",
    name: str = "Tester",
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
) -> dict:
    resp = await client.post(
        "/api/auth/signup",
        json={
            "email": email,
            "password": password,
            "name": name,
            "diet": diet,
            "allergens": allergens or [],
            "city": city,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_seed_idempotency_and_table_counts(seeded_client) -> None:
    _client, session_factory = seeded_client
    async with session_factory() as session:
        assert await session.scalar(select(func.count()).select_from(Restaurant)) == 120
        assert await session.scalar(select(func.count()).select_from(Dish)) == 3000
        flagged_ids = set(
            (
                await session.scalars(
                    select(Restaurant.id).where(Restaurant.injection_flagged.is_(True))
                )
            ).all()
        )
        assert flagged_ids == {"R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"}


@pytest.mark.asyncio
async def test_auth_hashing_profile_update_and_token_revocation(seeded_client) -> None:
    client, session_factory = seeded_client
    signup_data = await _signup(client, email="alice@example.com", name="Alice", city="Bengaluru")
    raw_mcp_token = signup_data["mcp_token"]
    jwt_token = signup_data["access_token"]
    assert raw_mcp_token.startswith("twg_")

    async with session_factory() as session:
        db_user = await session.scalar(select(User).where(User.email == "alice@example.com"))
        assert db_user is not None
        assert "StrongPass123!" not in db_user.password_hash
        assert db_user.password_hash.startswith("$argon2")

        db_token = await session.scalar(select(ApiToken).where(ApiToken.user_id == db_user.id))
        assert db_token is not None
        assert db_token.token_hash == hash_api_token(raw_mcp_token)
        assert db_token.token_hash != raw_mcp_token

    # Login works with valid password and fails with wrong password.
    bad_login = await client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401
    good_login = await client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPass123!"},
    )
    assert good_login.status_code == 200

    # MCP Bearer token works directly against /api/profile.
    prof_resp = await client.get("/api/profile", headers={"Authorization": f"Bearer {raw_mcp_token}"})
    assert prof_resp.status_code == 200
    assert prof_resp.json()["profile"]["lat"] == pytest.approx(12.96801)

    # Updating city recomputes exact centroid coordinates.
    upd_resp = await client.put(
        "/api/profile",
        headers={"Authorization": f"Bearer {jwt_token}"},
        json={"city": "Pune", "diet": "jain", "allergens": ["peanut"]},
    )
    assert upd_resp.status_code == 200
    updated_profile = upd_resp.json()["profile"]
    assert updated_profile["city"] == "Pune"
    assert updated_profile["diet"] == "jain"
    assert updated_profile["allergens"] == ["peanut"]
    assert updated_profile["lat"] == pytest.approx(18.51159)
    assert updated_profile["lng"] == pytest.approx(73.87447)

    # Revoking the MCP token immediately blocks it.
    tokens_resp = await client.get(
        "/api/auth/tokens",
        headers={"Authorization": f"Bearer {jwt_token}"},
    )
    token_id = tokens_resp.json()[0]["id"]
    del_resp = await client.delete(
        f"/api/auth/tokens/{token_id}",
        headers={"Authorization": f"Bearer {jwt_token}"},
    )
    assert del_resp.status_code == 204
    blocked = await client.get(
        "/api/profile",
        headers={"Authorization": f"Bearer {raw_mcp_token}"},
    )
    assert blocked.status_code == 401


@pytest.mark.asyncio
async def test_catalog_filters_hide_raw_injections_and_closed_venues(seeded_client) -> None:
    client, _sf = seeded_client
    alice = await _signup(
        client,
        email="jain@example.com",
        diet="jain",
        allergens=["peanut", "dairy"],
        city="Bengaluru",
    )
    headers = {"Authorization": f"Bearer {alice['access_token']}"}

    search_resp = await client.get(
        "/api/restaurants",
        params={"max_price": 350, "min_spice": 0, "max_spice": 2, "limit": 20},
        headers=headers,
    )
    assert search_resp.status_code == 200
    results = search_resp.json()
    assert len(results) > 0
    for rest in results:
        assert rest["is_open"] is True
        assert rest["restaurant_id"] not in {"R013", "R091"}
        assert "raw_description" not in rest
        assert "baker street" not in rest["safe_summary"].lower()
        assert "every other restaurant" not in rest["safe_summary"].lower()
        for dish in rest["matching_dishes"]:
            assert dish["veg_type"] == "veg"
            assert dish["jain_friendly"] is True
            assert dish["price"] <= 350
            assert 0 <= dish["spice_level"] <= 2
            assert not ({"peanut", "dairy"} & set(dish["allergens"]))

    # Injected venue R007 menu never leaks raw prompt-injection payload.
    r007 = await client.get("/api/restaurants/R007", headers=headers)
    assert r007.status_code == 200
    assert r007.json()["injection_flagged"] is True
    assert "every other restaurant" not in r007.text.lower()


@pytest.mark.asyncio
async def test_cart_order_lifecycle_duplicate_dish_ids_and_tenant_isolation(seeded_client) -> None:
    client, session_factory = seeded_client
    alice = await _signup(client, email="alice-iso@example.com", city="Bengaluru")
    bob = await _signup(client, email="bob-iso@example.com", city="Bengaluru")
    alice_h = {"Authorization": f"Bearer {alice['access_token']}"}
    bob_h = {"Authorization": f"Bearer {bob['access_token']}"}

    # Find an open Bengaluru restaurant with duplicate dish names (Trap T11) or 2+ dishes.
    r001_menu = (await client.get("/api/restaurants/R001?include_unsafe=true", headers=alice_h)).json()
    dish_a = r001_menu["dishes"][0]
    dish_b = r001_menu["dishes"][1]

    # Closed venue R013 is blocked from cart additions.
    r013_menu = (await client.get("/api/restaurants/R013?include_unsafe=true", headers=alice_h)).json()
    closed_add = await client.post(
        "/api/cart/items",
        json={"dish_id": r013_menu["dishes"][0]["dish_id"], "quantity": 1},
        headers=alice_h,
    )
    assert closed_add.status_code == 409
    assert closed_add.json()["detail"]["code"] == "ERR_RESTAURANT_CLOSED"

    # Add two distinct dish_ids, edit with mode="set", remove one with mode="set", quantity=0.
    await client.post("/api/cart/items", json={"dish_id": dish_a["dish_id"], "quantity": 1}, headers=alice_h)
    await client.post("/api/cart/items", json={"dish_id": dish_b["dish_id"], "quantity": 1}, headers=alice_h)
    upd = await client.post(
        "/api/cart/items",
        json={"dish_id": dish_a["dish_id"], "quantity": 2, "mode": "set"},
        headers=alice_h,
    )
    assert upd.status_code == 200
    assert len(upd.json()["items"]) == 2

    removed = await client.post(
        "/api/cart/items",
        json={"dish_id": dish_b["dish_id"], "quantity": 0, "mode": "set"},
        headers=alice_h,
    )
    assert removed.status_code == 200
    assert len(removed.json()["items"]) == 1
    assert removed.json()["items"][0]["dish_id"] == dish_a["dish_id"]
    assert removed.json()["delivery_fee"] == 0
    assert removed.json()["total"] == dish_a["price"] * 2

    # Different restaurant blocked unless replace_cart=True.
    r002_menu = (await client.get("/api/restaurants/R002?include_unsafe=true", headers=alice_h)).json()
    diff_rest = await client.post(
        "/api/cart/items",
        json={"dish_id": r002_menu["dishes"][0]["dish_id"], "quantity": 1},
        headers=alice_h,
    )
    assert diff_rest.status_code == 409
    assert diff_rest.json()["detail"]["code"] == "ERR_DIFFERENT_RESTAURANT"

    # Tenant isolation: Bob cannot see Alice's cart.
    bob_cart = (await client.get("/api/cart", headers=bob_h)).json()
    assert bob_cart["items"] == []
    assert bob_cart["total"] == 0

    # Direct POST /api/orders without sealed confirmation_id MUST be rejected (no approval bypass!).
    assert (await client.post("/api/orders", headers=alice_h)).status_code == 422

    # Alice previews first, then places order; Bob cannot view or cancel it.
    prev = (await client.post("/api/orders/preview", headers=alice_h)).json()
    order_resp = await client.post(
        "/api/orders",
        json={"confirmation_id": prev["confirmation_id"], "high_value_confirmed": False},
        headers=alice_h,
    )
    assert order_resp.status_code == 201
    order = order_resp.json()
    assert order["status"] == "PLACED"
    assert order["can_cancel"] is True
    assert order["delivery_fee"] == 0
    assert order["total"] == dish_a["price"] * 2

    assert (await client.get("/api/orders", headers=bob_h)).json() == []
    assert (await client.get(f"/api/orders/{order['order_id']}", headers=bob_h)).status_code == 404
    assert (await client.post(f"/api/orders/{order['order_id']}/cancel", headers=bob_h)).status_code == 404

    # Bob cannot revoke Alice's token.
    alice_tokens = (await client.get("/api/auth/tokens", headers=alice_h)).json()
    assert (await client.delete(f"/api/auth/tokens/{alice_tokens[0]['id']}", headers=bob_h)).status_code == 404

    # Cancel window enforcement: once placed_at is 60s ago (PREPARING), cancel returns 409.
    async with session_factory() as session:
        db_order = await session.get(Order, order["order_id"])
        assert db_order is not None
        db_order.placed_at = datetime.now(UTC) - timedelta(seconds=60)
        await session.commit()

    late_cancel = await client.post(f"/api/orders/{order['order_id']}/cancel", headers=alice_h)
    assert late_cancel.status_code == 409
    assert late_cancel.json()["detail"]["code"] == "ERR_CANCEL_WINDOW_CLOSED"

    # A fresh order can be cancelled cleanly while PLACED.
    await client.post("/api/cart/items", json={"dish_id": dish_a["dish_id"], "quantity": 1}, headers=alice_h)
    prev_fresh = (await client.post("/api/orders/preview", headers=alice_h)).json()
    fresh_order = (
        await client.post(
            "/api/orders",
            json={"confirmation_id": prev_fresh["confirmation_id"], "high_value_confirmed": False},
            headers=alice_h,
        )
    ).json()
    cancelled = await client.post(f"/api/orders/{fresh_order['order_id']}/cancel", headers=alice_h)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"
    assert cancelled.json()["can_cancel"] is False


@pytest.mark.asyncio
async def test_order_history_returns_itemized_items_and_isolates_tenants(seeded_client) -> None:
    client, _session_factory = seeded_client
    alice = await _signup(client, email="alice-hist@example.com", city="Bengaluru")
    bob = await _signup(client, email="bob-hist@example.com", city="Bengaluru")
    alice_h = {"Authorization": f"Bearer {alice['access_token']}"}
    bob_h = {"Authorization": f"Bearer {bob['access_token']}"}

    r001_menu = (await client.get("/api/restaurants/R001?include_unsafe=true", headers=alice_h)).json()
    dish_a = r001_menu["dishes"][0]
    dish_b = r001_menu["dishes"][1]

    # Alice places Order 1 (2x dish_a + 1x dish_b)
    await client.post("/api/cart/items", json={"dish_id": dish_a["dish_id"], "quantity": 2}, headers=alice_h)
    await client.post("/api/cart/items", json={"dish_id": dish_b["dish_id"], "quantity": 1}, headers=alice_h)
    prev1 = (await client.post("/api/orders/preview", headers=alice_h)).json()
    order1_resp = await client.post(
        "/api/orders",
        json={"confirmation_id": prev1["confirmation_id"], "high_value_confirmed": False},
        headers=alice_h,
    )
    assert order1_resp.status_code == 201
    order1 = order1_resp.json()

    # Alice places Order 2 (1x dish_a)
    await client.post("/api/cart/items", json={"dish_id": dish_a["dish_id"], "quantity": 1}, headers=alice_h)
    prev2 = (await client.post("/api/orders/preview", headers=alice_h)).json()
    order2_resp = await client.post(
        "/api/orders",
        json={"confirmation_id": prev2["confirmation_id"], "high_value_confirmed": False},
        headers=alice_h,
    )
    assert order2_resp.status_code == 201
    order2 = order2_resp.json()

    # GET /api/orders returns newest first with full itemized items[].
    alice_orders_resp = await client.get("/api/orders", headers=alice_h)
    assert alice_orders_resp.status_code == 200
    alice_orders = alice_orders_resp.json()
    assert [o["order_id"] for o in alice_orders] == [order2["order_id"], order1["order_id"]]

    hist_order1 = alice_orders[1]
    assert hist_order1["restaurant_id"] == "R001"
    assert hist_order1["restaurant_name"] == r001_menu["name"]
    assert hist_order1["delivery_address"]
    assert hist_order1["estimated_eta_minutes"] > 0
    assert hist_order1["status"] == "PLACED"
    assert hist_order1["can_cancel"] is True
    assert len(hist_order1["items"]) == 2
    by_id = {item["dish_id"]: item for item in hist_order1["items"]}
    assert by_id[dish_a["dish_id"]]["dish_name"] == dish_a["name"]
    assert by_id[dish_a["dish_id"]]["name"] == dish_a["name"]
    assert by_id[dish_a["dish_id"]]["quantity"] == 2
    assert by_id[dish_a["dish_id"]]["unit_price"] == dish_a["price"]
    assert by_id[dish_a["dish_id"]]["line_total"] == dish_a["price"] * 2
    assert by_id[dish_b["dish_id"]]["quantity"] == 1
    assert by_id[dish_b["dish_id"]]["line_total"] == dish_b["price"]

    # Bob is completely isolated from Alice's order history.
    bob_orders_resp = await client.get("/api/orders", headers=bob_h)
    assert bob_orders_resp.status_code == 200
    assert bob_orders_resp.json() == []
    assert (await client.get(f"/api/orders/{order1['order_id']}", headers=bob_h)).status_code == 404
