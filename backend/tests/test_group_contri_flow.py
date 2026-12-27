"""Tests for upgraded Group Orders: visual menu safety, contri split math, and host checkout."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.models import Base
from app.services.group_service import _split_amount_exactly
from scripts.seed import seed_database


@pytest_asyncio.fixture()
async def group_client(tmp_path: Path):
    db_file = tmp_path / "group_contri_test.db"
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


def test_split_amount_exact_sum_with_remainder() -> None:
    shares = _split_amount_exactly(100, ["a", "b", "c"])
    assert sum(shares.values()) == 100
    assert list(shares.values()) == [34, 33, 33]


@pytest.mark.asyncio
async def test_group_menu_contri_safety_and_checkout(group_client: httpx.AsyncClient) -> None:
    host_signup = await group_client.post(
        "/api/auth/signup",
        json={
            "email": "grouphost@example.com",
            "password": "StrongPassword123!",
            "name": "Devanshu",
            "diet": "nonveg",
            "allergens": [],
            "city": "Bengaluru",
        },
    )
    host_headers = {"Authorization": f"Bearer {host_signup.json()['access_token']}"}
    other_signup = await group_client.post(
        "/api/auth/signup",
        json={
            "email": "outsider@example.com",
            "password": "StrongPassword123!",
            "name": "Outsider",
            "diet": "veg",
            "allergens": [],
            "city": "Bengaluru",
        },
    )
    other_headers = {"Authorization": f"Bearer {other_signup.json()['access_token']}"}

    created = (await group_client.post("/api/groups", json={}, headers=host_headers)).json()
    code = created["code"]
    assert created["viewer_is_host"] is True
    host_id = created["members"][0]["id"]

    # Join Rohan (nonveg) and Priya (jain + no peanut).
    joined = (
        await group_client.post(
            f"/api/groups/{code}/join",
            json={"display_name": "Rohan", "diet": "nonveg", "allergens": []},
        )
    ).json()
    rohan_id = next(m["id"] for m in joined["members"] if m["display_name"] == "Rohan")

    joined = (
        await group_client.post(
            f"/api/groups/{code}/join",
            json={"display_name": "Priya", "diet": "jain", "allergens": ["peanut"]},
        )
    ).json()
    priya_id = next(m["id"] for m in joined["members"] if m["display_name"] == "Priya")

    # Browse open kitchens and menu (no raw description exposed, per-member flags present).
    kitchens = (await group_client.get(f"/api/groups/{code}/restaurants")).json()
    assert len(kitchens) > 0
    menu_resp = await group_client.get(
        f"/api/groups/{code}/restaurants/R001/menu?member_id={priya_id}"
    )
    assert menu_resp.status_code == 200
    menu = menu_resp.json()
    d0002 = next(d for d in menu["dishes"] if d["dish_id"] == "D0002")
    assert d0002["safe_for_member"] is False
    assert "D0002" not in (d0002["blocked_reason"] or "")

    # Adding a dish split between Devanshu and Rohan works (exact split math).
    split_add = await group_client.post(
        f"/api/groups/{code}/items",
        json={
            "member_id": host_id,
            "dish_id": "D0002",
            "quantity": 1,
            "shared_member_ids": [host_id, rohan_id],
        },
    )
    assert split_add.status_code == 200
    item = split_add.json()["items"][0]
    assert item["is_shared"] is True
    assert sum(s["share_amount"] for s in item["shared_with"]) == item["line_total"]

    # Priya CANNOT join the chicken split!
    blocked_patch = await group_client.patch(
        f"/api/groups/{code}/items/{item['id']}",
        json={"shared_member_ids": [host_id, rohan_id, priya_id]},
    )
    assert blocked_patch.status_code == 409
    assert blocked_patch.json()["detail"]["code"] == "ERR_DIET_VIOLATION"

    # Priya adds her own safe Jain dish from R001.
    safe_jain = next(d for d in menu["dishes"] if d["safe_for_member"])
    priya_add = await group_client.post(
        f"/api/groups/{code}/items",
        json={"member_id": priya_id, "dish_id": safe_jain["dish_id"], "quantity": 1},
    )
    assert priya_add.status_code == 200
    snap = priya_add.json()
    assert sum(m["amount_due"] for m in snap["members"]) == snap["subtotal"]

    # Non-host cannot clear or checkout.
    assert (await group_client.post(f"/api/groups/{code}/clear", headers=other_headers)).status_code == 403
    assert (
        await group_client.post(f"/api/groups/{code}/checkout", json={}, headers=other_headers)
    ).status_code == 403

    # High-value > ₹2,000 requires second explicit confirmation.
    huge_qty = await group_client.patch(
        f"/api/groups/{code}/items/{item['id']}",
        json={"quantity": 10},
    )
    assert huge_qty.status_code == 200
    assert huge_qty.json()["grand_total"] > 2000

    first_try = await group_client.post(
        f"/api/groups/{code}/checkout",
        json={"high_value_confirmed": False},
        headers=host_headers,
    )
    assert first_try.status_code == 409
    assert first_try.json()["detail"]["code"] == "ERR_HIGH_VALUE_CONFIRM_REQUIRED"

    final_try = await group_client.post(
        f"/api/groups/{code}/checkout",
        json={"high_value_confirmed": True},
        headers=host_headers,
    )
    assert final_try.status_code == 200
    ordered_snap = final_try.json()
    assert ordered_snap["status"] == "ordered"
    assert ordered_snap["order_id"].startswith("ord_")

    # Table is now locked after ordering.
    post_order_add = await group_client.post(
        f"/api/groups/{code}/items",
        json={"member_id": priya_id, "dish_id": safe_jain["dish_id"], "quantity": 1},
    )
    assert post_order_add.status_code == 409

    # Order actually exists in host's real Orders history!
    host_orders = (await group_client.get("/api/orders", headers=host_headers)).json()
    assert any(o["order_id"] == ordered_snap["order_id"] for o in host_orders)


@pytest.mark.asyncio
async def test_group_removing_last_item_unlocks_kitchen(group_client: httpx.AsyncClient) -> None:
    signup = await group_client.post(
        "/api/auth/signup",
        json={
            "email": "unlock@example.com",
            "password": "StrongPassword123!",
            "name": "Aarav",
            "diet": "veg",
            "allergens": [],
            "city": "Bengaluru",
        },
    )
    headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}
    created = (await group_client.post("/api/groups", json={}, headers=headers)).json()
    code = created["code"]
    member_id = created["members"][0]["id"]

    added = (
        await group_client.post(
            f"/api/groups/{code}/items",
            json={"member_id": member_id, "dish_id": "D0001", "quantity": 1},
        )
    ).json()
    assert added["restaurant_id"] == "R001"
    item_id = added["items"][0]["id"]

    removed = (await group_client.delete(f"/api/groups/{code}/items/{item_id}")).json()
    assert removed["items"] == []
    assert removed["restaurant_id"] is None
