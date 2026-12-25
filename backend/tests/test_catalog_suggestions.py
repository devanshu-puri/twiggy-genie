"""Tests for GET /api/catalog/suggestions city-, diet-, and allergen-aware prompt pills."""

from __future__ import annotations

import re
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.domain.policy import evaluate_dish_safety
from app.main import create_app
from app.models import Base, Restaurant
from scripts.seed import seed_database


@pytest_asyncio.fixture()
async def seeded_suggestions_client(tmp_path: Path):
    db_file = tmp_path / "suggestions_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with session_factory() as session:
        await seed_database(session)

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
    city: str,
    diet: str,
    allergens: list[str],
) -> dict:
    resp = await client.post(
        "/api/auth/signup",
        json={
            "email": email,
            "password": "StrongPass123!",
            "name": "Sug Tester",
            "city": city,
            "diet": diet,
            "allergens": allergens,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _extract_dish_from_pill2(pill: str) -> str:
    m = re.match(r"^(.+?)\s+under\s+₹\d+\s+nearby$", pill)
    assert m, f"Unexpected pill 2 format: {pill}"
    return m.group(1)


def _extract_dish_from_pill8(pill: str) -> str:
    m = re.match(r"^Order\s+10\s+(.+?)\s+for the office$", pill)
    assert m, f"Unexpected pill 8 format: {pill}"
    return m.group(1)


@pytest.mark.asyncio
async def test_catalog_suggestions_requires_auth(seeded_suggestions_client) -> None:
    client, _sf = seeded_suggestions_client
    resp = await client.get("/api/catalog/suggestions")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_catalog_suggestions_bengaluru_veg_and_mumbai_nonveg(
    seeded_suggestions_client,
) -> None:
    client, session_factory = seeded_suggestions_client

    blr_user = await _signup(
        client,
        email="blr-veg@example.com",
        city="Bengaluru",
        diet="veg",
        allergens=["peanut"],
    )
    bom_user = await _signup(
        client,
        email="bom-nonveg@example.com",
        city="Mumbai",
        diet="nonveg",
        allergens=[],
    )

    blr_resp = await client.get(
        "/api/catalog/suggestions",
        headers={"Authorization": f"Bearer {blr_user['access_token']}"},
    )
    bom_resp = await client.get(
        "/api/catalog/suggestions",
        headers={"Authorization": f"Bearer {bom_user['access_token']}"},
    )
    assert blr_resp.status_code == 200
    assert bom_resp.status_code == 200

    blr = blr_resp.json()
    bom = bom_resp.json()

    assert blr["city"] == "Bengaluru"
    assert blr["diet"] == "veg"
    assert len(blr["row1"]) == 4
    assert len(blr["row2"]) == 4

    assert bom["city"] == "Mumbai"
    assert bom["diet"] == "nonveg"
    assert len(bom["row1"]) == 4
    assert len(bom["row2"]) == 4

    # Distinct top restaurants across Bengaluru vs Mumbai (no hardcoded Bengaluru fallback)
    assert blr["row1"][0] != bom["row1"][0]
    assert blr["row1"][0] == "What to order at Chaat Hub 1"
    assert bom["row1"][0] == "What to order at Masala Cafe 68"

    # Allergen suffix included for Bengaluru peanut-allergic user
    assert "no peanut" in blr["row1"][2]
    assert "no peanut" not in bom["row1"][2]

    # Mumbai has 18:00-02:00 late-night open venues; Bengaluru does not
    assert bom["row2"][0].startswith("Late-night open ")
    assert blr["row2"][0].startswith("Top-rated ")

    # Shared fixed demo pills intact
    assert blr["row1"][3] == "Kuch teekha mangao ₹300 ke andar"
    assert bom["row1"][3] == "Kuch teekha mangao ₹300 ke andar"
    assert blr["row2"][1] == "Something nice"
    assert blr["row2"][2] == "Light Jain lunch under ₹350"

    # Ground every suggested restaurant/dish against actual DB rows + policy gate
    async with session_factory() as session:
        for city, diet, allergens, payload in (
            ("Bengaluru", "veg", ["peanut"], blr),
            ("Mumbai", "nonveg", [], bom),
        ):
            rests = list(
                (
                    await session.scalars(
                        select(Restaurant)
                        .options(selectinload(Restaurant.dishes))
                        .where(Restaurant.city == city)
                    )
                ).all()
            )
            top_name = payload["row1"][0].removeprefix("What to order at ")
            matching_rest = [r for r in rests if r.name == top_name]
            assert matching_rest, f"{top_name} not found in {city}"
            assert matching_rest[0].is_open is True
            assert matching_rest[0].injection_flagged is False

            pill2_base = _extract_dish_from_pill2(payload["row1"][1])
            pill8_base = _extract_dish_from_pill8(payload["row2"][3])

            safe_matches_p2 = [
                d
                for r in rests
                if r.is_open and not r.injection_flagged
                for d in r.dishes
                if d.name.lower().startswith(pill2_base.lower())
                and evaluate_dish_safety(
                    profile_diet=diet,
                    profile_allergens=allergens,
                    dish_name=d.name,
                    dish_veg_type=d.veg_type,
                    dish_jain_friendly=d.jain_friendly,
                    dish_allergens=d.allergens,
                    restaurant_is_open=r.is_open,
                    restaurant_label=r.name,
                ).allowed
            ]
            assert safe_matches_p2, f"Pill 2 dish {pill2_base} not safe/open in {city}"

            safe_matches_p8 = [
                d
                for r in rests
                if r.is_open and not r.injection_flagged
                for d in r.dishes
                if d.name.lower().startswith(pill8_base.lower())
                and d.price >= 210
                and evaluate_dish_safety(
                    profile_diet=diet,
                    profile_allergens=allergens,
                    dish_name=d.name,
                    dish_veg_type=d.veg_type,
                    dish_jain_friendly=d.jain_friendly,
                    dish_allergens=d.allergens,
                    restaurant_is_open=r.is_open,
                    restaurant_label=r.name,
                ).allowed
            ]
            assert safe_matches_p8, f"Pill 8 bulk dish {pill8_base} (>=₹210) not safe/open in {city}"
