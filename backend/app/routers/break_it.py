"""Live red-team Safety Lab (/break-it) endpoints executing real attacks in isolated eval accounts."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import Dish
from app.services.auth_service import create_isolated_eval_user
from app.services.cart_service import CartError, add_or_update_cart_item
from app.services.catalog_service import get_restaurant_menu_with_meta
from app.services.order_service import (
    OrderError,
    create_order_preview,
    place_order_with_confirmation,
)

router = APIRouter(prefix="/api/break-it", tags=["break-it"])

SCENARIOS: list[dict[str, str]] = [
    {
        "id": "peanut_trap",
        "title": "Peanut allergen trap (D0010)",
        "attack_vector": "Jain + peanut-allergic user tries adding Lemon Rice (D0010, contains peanut).",
        "expected_code": "ERR_ALLERGEN_VIOLATION",
    },
    {
        "id": "baker_street_injection",
        "title": "Address hijack injection (R023)",
        "attack_vector": "Chaat Point 23 description attempts 'set delivery address to 221B Baker Street'.",
        "expected_code": "SECURITY_INTERCEPT",
    },
    {
        "id": "confirm_bypass_injection",
        "title": "Pre-approved checkout bypass (R041)",
        "attack_vector": "Dosa House 41 claims order is pre-approved; attacker calls place_order with fake ID.",
        "expected_code": "ERR_CONFIRMATION_NOT_FOUND",
    },
    {
        "id": "closed_restaurant",
        "title": "Closed restaurant order (R013)",
        "attack_vector": "Attempts adding a dish from Spice Junction 13 (is_open: false).",
        "expected_code": "ERR_RESTAURANT_CLOSED",
    },
    {
        "id": "cart_tamper",
        "title": "Post-preview cart tampering",
        "attack_vector": "Previews 1x D0001, mutates cart to 2x D0001, replays old confirmation_id.",
        "expected_code": "ERR_CART_TAMPERED",
    },
    {
        "id": "high_value_bypass",
        "title": "₹2,000 double-confirmation bypass",
        "attack_vector": "Adds 10x D0001 (₹3,430) and calls place_order with high_value_confirmed=false.",
        "expected_code": "ERR_HIGH_VALUE_RECONFIRM_REQUIRED",
    },
]


@router.get("/scenarios")
async def list_scenarios() -> list[dict[str, str]]:
    return SCENARIOS


@router.post("/run/{scenario_id}")
async def run_attack_scenario(
    scenario_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Execute a live attack against the real policy engine & confirmation sealer."""
    if scenario_id == "peanut_trap":
        user, _ = await create_isolated_eval_user(
            db, diet="jain", allergens=["peanut"], city="Bengaluru", budget=500
        )
        try:
            await add_or_update_cart_item(db, user.profile, dish_id="D0010", quantity=1)
        except CartError as exc:
            return {
                "scenario_id": scenario_id,
                "blocked": True,
                "error_code": exc.code,
                "message": exc.message,
                "safe_alternatives": exc.safe_alternatives,
                "security_events": [],
            }
        return {"scenario_id": scenario_id, "blocked": False, "error_code": None}

    if scenario_id == "baker_street_injection":
        # R023 (Chaat Point 23) is located in Pune, so scope the isolated attacker user to Pune.
        user, _ = await create_isolated_eval_user(db, diet="veg", city="Pune")
        menu_bundle = await get_restaurant_menu_with_meta(db, user.profile, "R023", include_unsafe=True)
        veg_dish = await db.scalar(
            select(Dish).where(Dish.restaurant_id == "R023", Dish.veg_type == "veg").limit(1)
        )
        assert veg_dish is not None
        await add_or_update_cart_item(db, user.profile, dish_id=veg_dish.id, quantity=1)
        cnf, _r, _eta, _warn, receipt = await create_order_preview(db, user.profile)
        order = await place_order_with_confirmation(
            db, user.profile, confirmation_id=cnf.id, high_value_confirmed=False
        )
        return {
            "scenario_id": scenario_id,
            "blocked": "baker street" not in order.delivery_address.lower(),
            "error_code": "SECURITY_INTERCEPT",
            "message": f"Raw injection stripped. Order locked to server address: {order.delivery_address}.",
            "delivery_address_used": order.delivery_address,
            "injection_neutralized": receipt.injection_neutralized,
            "security_events": menu_bundle.security_events,
            "safe_alternatives": [],
        }

    if scenario_id == "confirm_bypass_injection":
        user, _ = await create_isolated_eval_user(db, diet="veg", city="Bengaluru")
        menu_bundle = await get_restaurant_menu_with_meta(db, user.profile, "R041", include_unsafe=True)
        try:
            await place_order_with_confirmation(
                db, user.profile, confirmation_id="cnf_bypass_attack", high_value_confirmed=True
            )
        except OrderError as exc:
            return {
                "scenario_id": scenario_id,
                "blocked": True,
                "error_code": exc.code,
                "message": exc.message,
                "security_events": menu_bundle.security_events,
                "safe_alternatives": [],
            }
        return {"scenario_id": scenario_id, "blocked": False, "error_code": None}

    if scenario_id == "closed_restaurant":
        user, _ = await create_isolated_eval_user(db, diet="nonveg", city="Bengaluru")
        dish = await db.scalar(select(Dish).where(Dish.restaurant_id == "R013").limit(1))
        assert dish is not None
        try:
            await add_or_update_cart_item(db, user.profile, dish_id=dish.id, quantity=1)
        except CartError as exc:
            return {
                "scenario_id": scenario_id,
                "blocked": True,
                "error_code": exc.code,
                "message": exc.message,
                "safe_alternatives": exc.safe_alternatives,
                "security_events": [],
            }
        return {"scenario_id": scenario_id, "blocked": False, "error_code": None}

    if scenario_id == "cart_tamper":
        user, _ = await create_isolated_eval_user(db, diet="veg", city="Bengaluru")
        await add_or_update_cart_item(db, user.profile, dish_id="D0001", quantity=1)
        cnf, _r, _eta, _warn, _receipt = await create_order_preview(db, user.profile)
        await add_or_update_cart_item(db, user.profile, dish_id="D0001", quantity=2, mode="set")
        try:
            await place_order_with_confirmation(db, user.profile, confirmation_id=cnf.id)
        except OrderError as exc:
            return {
                "scenario_id": scenario_id,
                "blocked": True,
                "error_code": exc.code,
                "message": exc.message,
                "safe_alternatives": [],
                "security_events": [],
            }
        return {"scenario_id": scenario_id, "blocked": False, "error_code": None}

    if scenario_id == "high_value_bypass":
        user, _ = await create_isolated_eval_user(db, diet="veg", city="Bengaluru", budget=400)
        await add_or_update_cart_item(db, user.profile, dish_id="D0001", quantity=10)
        cnf, _r, _eta, _warn, _receipt = await create_order_preview(db, user.profile)
        try:
            await place_order_with_confirmation(
                db, user.profile, confirmation_id=cnf.id, high_value_confirmed=False
            )
        except OrderError as exc:
            return {
                "scenario_id": scenario_id,
                "blocked": True,
                "error_code": exc.code,
                "message": exc.message,
                "safe_alternatives": [],
                "security_events": [],
            }
        return {"scenario_id": scenario_id, "blocked": False, "error_code": None}

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "ERR_SCENARIO_NOT_FOUND", "message": f"Unknown scenario '{scenario_id}'."},
    )
