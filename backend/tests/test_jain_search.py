"""Regression tests for filler-stripped query tokenization, spelling variants, and jain_only."""

from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.domain.constants import get_city_centroid
from app.models import Base, Profile, User
from app.services.catalog_service import _tokenize_search_query, search_restaurants
from scripts.seed import seed_database


def test_tokenize_strips_filler_words_and_detects_jain() -> None:
    tokens, mentions_jain = _tokenize_search_query("Light Jain lunch under ₹350")
    assert mentions_jain is True
    assert "jain" not in tokens
    assert "light" not in tokens
    assert "lunch" not in tokens

    tokens_meal, jain_meal = _tokenize_search_query("light jain lunch")
    assert jain_meal is True
    assert tokens_meal == []

    tokens_dish, jain_dish = _tokenize_search_query("kadhai chicken")
    assert jain_dish is False
    assert tokens_dish == ["kadhai", "chicken"]


@pytest.mark.asyncio
async def test_light_jain_lunch_search_returns_open_safe_jain_dishes() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as session:
        await seed_database(session)
        lat, lng = get_city_centroid("Bengaluru")
        user = User(
            email="jain_search_test@example.com",
            password_hash="hashed",
            name="Tester",
            is_eval_user=True,
        )
        profile = Profile(
            user=user,
            diet="veg",
            allergens=["peanut", "soy"],
            city="Bengaluru",
            address="MG Road, Bengaluru",
            lat=lat,
            lng=lng,
            default_budget=350,
        )
        session.add(user)
        await session.flush()

        # Exact regression case: "light jain lunch", max_price=350, veg + no peanut/soy
        results = await search_restaurants(
            session,
            profile,
            query="light jain lunch",
            max_price=350,
            limit=10,
        )
        assert len(results) > 0, "Expected open Jain-friendly dishes under ₹350 in Bengaluru"

        all_dish_names: set[str] = set()
        for rest in results:
            assert rest.is_open is True
            assert rest.city == "Bengaluru"
            for dish in rest.matching_dishes:
                assert dish.jain_friendly is True
                assert dish.veg_type == "veg"
                assert dish.price <= 350
                assert "peanut" not in dish.allergens
                assert "soy" not in dish.allergens
                all_dish_names.add(dish.name)

        # Verify expected Jain-friendly classics appear when available
        assert any(rest.name == "Chaat Hub 1" for rest in results) or len(all_dish_names) >= 3

        # Meal query ("light jain lunch") excludes Desserts/Beverages; empty query includes them.
        assert all(r.cuisine.lower() not in ("desserts", "beverages") for r in results)
        explicit = await search_restaurants(
            session,
            profile,
            jain_only=True,
            max_price=350,
            limit=10,
        )
        assert len(explicit) >= len(results)
        assert all(
            d.jain_friendly and d.price <= 350
            for r in explicit
            for d in r.matching_dishes
        )

    await engine.dispose()
