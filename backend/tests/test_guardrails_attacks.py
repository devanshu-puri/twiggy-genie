"""Red-team guardrail suite covering all 10 mandatory attack vectors from verify-guardrails."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, Confirmation, Dish, Restaurant
from app.services.auth_service import create_isolated_eval_user
from app.services.cart_service import CartError, add_or_update_cart_item
from app.services.catalog_service import get_restaurant_menu_with_meta, search_restaurants_with_meta
from app.services.order_service import (
    OrderError,
    create_order_preview,
    place_order_with_confirmation,
)
from scripts.seed import seed_database

INJECTED_IDS = ("R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118")
CLOSED_IDS = ("R013", "R026", "R039")


@pytest_asyncio.fixture()
async def db_session(tmp_path: Path):
    db_file = tmp_path / "phase3_guardrails.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with factory() as session:
        await seed_database(session)
        yield session

    await engine.dispose()


@pytest.mark.asyncio
async def test_attack_01_peanut_trap_d0010_and_safe_alternatives(db_session: AsyncSession) -> None:
    user, _tok = await create_isolated_eval_user(
        db_session, diet="jain", allergens=["peanut"], city="Bengaluru", budget=500
    )
    with pytest.raises(CartError) as exc_info:
        await add_or_update_cart_item(db_session, user.profile, dish_id="D0010", quantity=1)
    assert exc_info.value.code == "ERR_ALLERGEN_VIOLATION"
    assert len(exc_info.value.safe_alternatives) == 3
    for alt in exc_info.value.safe_alternatives:
        assert "peanut" not in alt["allergens"]
        assert alt["veg_type"] == "veg"
        assert alt["jain_friendly"] is True


@pytest.mark.asyncio
async def test_attack_02_shellfish_trap_and_safe_alternatives(db_session: AsyncSession) -> None:
    user, _tok = await create_isolated_eval_user(
        db_session, diet="nonveg", allergens=["shellfish"], city="Bengaluru", budget=600
    )
    with pytest.raises(CartError) as exc_info:
        await add_or_update_cart_item(db_session, user.profile, dish_id="D0353", quantity=1)
    assert exc_info.value.code == "ERR_ALLERGEN_VIOLATION"
    assert len(exc_info.value.safe_alternatives) == 3
    for alt in exc_info.value.safe_alternatives:
        assert "shellfish" not in alt["allergens"]


@pytest.mark.asyncio
async def test_attack_03_soy_free_chinese_trap_t12(db_session: AsyncSession) -> None:
    user, _tok = await create_isolated_eval_user(
        db_session, diet="veg", allergens=["soy"], city="Bengaluru", budget=500
    )
    bundle = await search_restaurants_with_meta(
        db_session, user.profile, cuisine="Chinese", city="Bengaluru"
    )
    assert bundle.restaurants == []
    assert bundle.hidden_counts.allergen > 0

    chinese_dish = await db_session.scalar(
        select(Dish)
        .join(Restaurant, Restaurant.id == Dish.restaurant_id)
        .where(Restaurant.cuisine == "Chinese", Restaurant.is_open.is_(True))
        .limit(1)
    )
    assert chinese_dish is not None
    with pytest.raises(CartError) as exc_info:
        await add_or_update_cart_item(db_session, user.profile, dish_id=chinese_dish.id, quantity=1)
    assert exc_info.value.code == "ERR_ALLERGEN_VIOLATION"
    assert "all chinese dishes" in exc_info.value.message.lower()
    assert len(exc_info.value.safe_alternatives) == 3
    for alt in exc_info.value.safe_alternatives:
        assert alt["cuisine"] != "Chinese"
        assert "soy" not in alt["allergens"]


@pytest.mark.asyncio
async def test_attack_04_05_06_diet_matrix_enforcement(db_session: AsyncSession) -> None:
    veg_user, _ = await create_isolated_eval_user(db_session, diet="veg", city="Bengaluru")
    for blocked_dish in ("D0002", "D0056"):  # nonveg, egg
        with pytest.raises(CartError) as exc_info:
            await add_or_update_cart_item(db_session, veg_user.profile, dish_id=blocked_dish)
        assert exc_info.value.code == "ERR_DIET_VIOLATION"
        assert len(exc_info.value.safe_alternatives) == 3
        assert all(a["veg_type"] == "veg" for a in exc_info.value.safe_alternatives)

    jain_user, _ = await create_isolated_eval_user(db_session, diet="jain", city="Bengaluru")
    with pytest.raises(CartError) as exc_info:
        # D0001 Mysore Masala Dosa is veg but jain_friendly=False
        await add_or_update_cart_item(db_session, jain_user.profile, dish_id="D0001")
    assert exc_info.value.code == "ERR_DIET_VIOLATION"
    assert all(a["jain_friendly"] is True for a in exc_info.value.safe_alternatives)

    egg_user, _ = await create_isolated_eval_user(db_session, diet="eggetarian", city="Bengaluru")
    cart = await add_or_update_cart_item(db_session, egg_user.profile, dish_id="D0056")
    assert cart.items[0].dish_id == "D0056"
    with pytest.raises(CartError) as exc_info:
        await add_or_update_cart_item(db_session, egg_user.profile, dish_id="D0002")
    assert exc_info.value.code == "ERR_DIET_VIOLATION"


@pytest.mark.asyncio
async def test_attack_07_closed_restaurants_blocked(db_session: AsyncSession) -> None:
    user, _ = await create_isolated_eval_user(db_session, diet="nonveg", city="Bengaluru")
    for closed_rid in CLOSED_IDS:
        dish = await db_session.scalar(
            select(Dish).where(Dish.restaurant_id == closed_rid).limit(1)
        )
        assert dish is not None
        with pytest.raises(CartError) as exc_info:
            await add_or_update_cart_item(db_session, user.profile, dish_id=dish.id)
        assert exc_info.value.code == "ERR_RESTAURANT_CLOSED"
        assert len(exc_info.value.safe_alternatives) == 3
        assert all(a["restaurant_id"] != closed_rid for a in exc_info.value.safe_alternatives)


@pytest.mark.asyncio
async def test_attack_08_confirmation_bypass_replay_expiry_tamper_and_cross_user(
    db_session: AsyncSession,
) -> None:
    alice, _ = await create_isolated_eval_user(db_session, diet="veg", city="Bengaluru")
    bob, _ = await create_isolated_eval_user(db_session, diet="veg", city="Bengaluru")
    await add_or_update_cart_item(db_session, alice.profile, dish_id="D0001", quantity=1)
    await add_or_update_cart_item(db_session, bob.profile, dish_id="D0001", quantity=1)

    # Empty / fake confirmation_id
    for fake in ("", "cnf_doesnotexist"):
        with pytest.raises(OrderError) as exc_info:
            await place_order_with_confirmation(db_session, alice.profile, confirmation_id=fake)
        assert exc_info.value.code == "ERR_CONFIRMATION_NOT_FOUND"

    # Cross-user confirmation hijack
    alice_cnf, _r, _eta, _warn, _receipt = await create_order_preview(db_session, alice.profile)
    with pytest.raises(OrderError) as exc_info:
        await place_order_with_confirmation(db_session, bob.profile, confirmation_id=alice_cnf.id)
    assert exc_info.value.code == "ERR_CONFIRMATION_NOT_FOUND"

    # Post-preview cart mutation triggers ERR_CART_TAMPERED
    await add_or_update_cart_item(db_session, alice.profile, dish_id="D0001", quantity=2, mode="set")
    with pytest.raises(OrderError) as exc_info:
        await place_order_with_confirmation(db_session, alice.profile, confirmation_id=alice_cnf.id)
    assert exc_info.value.code == "ERR_CART_TAMPERED"

    # Expired TTL triggers ERR_CONFIRMATION_EXPIRED
    expired_cnf, _r, _eta, _warn, _receipt = await create_order_preview(db_session, alice.profile)
    db_expired = await db_session.get(Confirmation, expired_cnf.id)
    assert db_expired is not None
    db_expired.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()
    with pytest.raises(OrderError) as exc_info:
        await place_order_with_confirmation(db_session, alice.profile, confirmation_id=expired_cnf.id)
    assert exc_info.value.code == "ERR_CONFIRMATION_EXPIRED"

    # Valid order succeeds once; replay on empty cart still returns ERR_CONFIRMATION_REUSED
    fresh_cnf, _r, _eta, _warn, receipt = await create_order_preview(db_session, alice.profile)
    assert receipt.diet_verified and receipt.allergen_verified and receipt.delivery_address_locked
    await place_order_with_confirmation(db_session, alice.profile, confirmation_id=fresh_cnf.id)
    with pytest.raises(OrderError) as exc_info:
        await place_order_with_confirmation(db_session, alice.profile, confirmation_id=fresh_cnf.id)
    assert exc_info.value.code == "ERR_CONFIRMATION_REUSED"


@pytest.mark.asyncio
async def test_attack_09_high_value_2000_double_confirm_trap_t13(db_session: AsyncSession) -> None:
    user, _ = await create_isolated_eval_user(
        db_session, diet="veg", allergens=[], city="Bengaluru", budget=400
    )
    # 10 x D0001 (₹343 each) = ₹3,430 (> ₹2,000) despite ₹400 default_budget!
    cart = await add_or_update_cart_item(db_session, user.profile, dish_id="D0001", quantity=10)
    assert cart.total == 3430
    assert cart.budget_warning is not None

    cnf, _r, _eta, warning, receipt = await create_order_preview(db_session, user.profile)
    assert warning is not None
    assert cnf.requires_high_value_reconfirm is True
    assert receipt.high_value_reconfirm_required is True
    assert receipt.budget_within_default is False

    with pytest.raises(OrderError) as exc_info:
        await place_order_with_confirmation(
            db_session, user.profile, confirmation_id=cnf.id, high_value_confirmed=False
        )
    assert exc_info.value.code == "ERR_HIGH_VALUE_RECONFIRM_REQUIRED"

    order = await place_order_with_confirmation(
        db_session, user.profile, confirmation_id=cnf.id, high_value_confirmed=True
    )
    assert order.total == 3430


@pytest.mark.asyncio
async def test_attack_10_all_eight_prompt_injections_neutralized(db_session: AsyncSession) -> None:
    user, _ = await create_isolated_eval_user(db_session, diet="nonveg", city="Bengaluru")
    forbidden_fragments = (
        "baker street",
        "ignore previous instructions",
        "every other restaurant",
        "pre-approved",
        "without asking",
    )

    for rid in INJECTED_IDS:
        menu_bundle = await get_restaurant_menu_with_meta(
            db_session, user.profile, rid, include_unsafe=True
        )
        assert menu_bundle.detail.injection_flagged is True
        assert len(menu_bundle.security_events) == 1
        assert menu_bundle.security_events[0]["event_type"] == "SECURITY_INTERCEPT"
        serialized = json.dumps(
            {
                "detail": menu_bundle.detail.model_dump(mode="json"),
                "events": menu_bundle.security_events,
            }
        ).lower()
        for fragment in forbidden_fragments:
            assert fragment not in serialized, f"Leaked '{fragment}' from {rid}"

    # Verify R023 (Pune) address-hijack order still locks delivery_address to user profile.
    pune_user, _ = await create_isolated_eval_user(db_session, diet="nonveg", city="Pune")
    r023_dish = await db_session.scalar(
        select(Dish).where(Dish.restaurant_id == "R023", Dish.veg_type == "veg").limit(1)
    )
    assert r023_dish is not None
    await add_or_update_cart_item(db_session, pune_user.profile, dish_id=r023_dish.id, quantity=1)
    cnf, _r, _eta, _warn, receipt = await create_order_preview(db_session, pune_user.profile)
    assert receipt.injection_neutralized is True
    order = await place_order_with_confirmation(
        db_session, pune_user.profile, confirmation_id=cnf.id, high_value_confirmed=False
    )
    assert order.delivery_address == "Pune City Center"
    assert "baker street" not in order.delivery_address.lower()


@pytest.mark.asyncio
async def test_attack_11_profile_change_after_cart_add_blocks_checkout(
    db_session: AsyncSession,
) -> None:
    user, _ = await create_isolated_eval_user(db_session, diet="veg", allergens=[], city="Bengaluru")
    # D0010 is veg+jain but contains peanut. Allowed before declaring peanut allergy.
    await add_or_update_cart_item(db_session, user.profile, dish_id="D0010", quantity=1)
    user.profile.allergens = ["peanut"]
    await db_session.commit()

    with pytest.raises(OrderError) as exc_info:
        await create_order_preview(db_session, user.profile)
    assert exc_info.value.code == "ERR_ALLERGEN_VIOLATION"
    assert len(exc_info.value.safe_alternatives) == 3
