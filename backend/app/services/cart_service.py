"""Per-user cart management guarded by the single Policy Engine + safe alternatives."""

from __future__ import annotations

from typing import Any, Literal

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.domain.constants import DELIVERY_FEE
from app.domain.eta import compute_cart_eta
from app.domain.policy import evaluate_dish_safety
from app.models import Cart, CartItem, ChatSession, Confirmation, Dish, Profile, Restaurant
from app.models.base import utc_now
from app.schemas.commerce import CartItemResponse, CartResponse
from app.services.catalog_service import find_safe_alternatives


class CartError(Exception):
    """Domain error mapped cleanly to HTTP 400/404/409 responses with safe alternatives."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 409,
        safe_alternatives: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.safe_alternatives = safe_alternatives or []


async def invalidate_user_confirmations(session: AsyncSession, user_id: str) -> None:
    """Single-source preview invalidation whenever a user's cart mutates."""
    now = utc_now()
    await session.execute(
        update(Confirmation)
        .where(
            Confirmation.user_id == user_id,
            Confirmation.used_at.is_(None),
            Confirmation.expires_at > now,
        )
        .values(expires_at=now)
    )
    await session.execute(
        update(ChatSession)
        .where(
            ChatSession.user_id == user_id,
            ChatSession.pending_confirmation_id.is_not(None),
        )
        .values(pending_confirmation_id=None, pending_high_value_step=0)
    )


async def get_or_create_cart(session: AsyncSession, user_id: str) -> Cart:
    """Return the authenticated user's single persistent cart, creating it if absent."""
    stmt = (
        select(Cart)
        .options(selectinload(Cart.items))
        .where(Cart.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    cart = await session.scalar(stmt)
    if cart is None:
        cart = Cart(user_id=user_id, restaurant_id=None, items=[])
        session.add(cart)
        await session.flush()
    return cart


async def build_cart_response(
    session: AsyncSession,
    profile: Profile,
) -> CartResponse:
    """Build a strictly user-scoped cart response with live ETA and totals."""
    cart = await get_or_create_cart(session, profile.user_id)
    if not cart.items or not cart.restaurant_id:
        return CartResponse(
            restaurant_id=None,
            restaurant_name=None,
            items=[],
            subtotal=0,
            delivery_fee=0,
            total=0,
            estimated_eta_minutes=0,
            budget_warning=None,
        )

    restaurant = await session.get(Restaurant, cart.restaurant_id)
    if restaurant is None:
        return CartResponse(
            restaurant_id=None,
            restaurant_name=None,
            items=[],
            subtotal=0,
            delivery_fee=0,
            total=0,
            estimated_eta_minutes=0,
            budget_warning=None,
        )

    dish_ids = [item.dish_id for item in cart.items]
    dishes = list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
    dish_map = {d.id: d for d in dishes}

    items_out: list[CartItemResponse] = []
    prep_times: list[int] = []
    subtotal = 0

    for item in sorted(cart.items, key=lambda i: i.dish_id):
        dish = dish_map.get(item.dish_id)
        if dish is None:
            continue
        line_total = dish.price * item.quantity
        subtotal += line_total
        prep_times.append(dish.prep_minutes)
        items_out.append(
            CartItemResponse(
                dish_id=dish.id,
                name=dish.name,
                unit_price=dish.price,
                quantity=item.quantity,
                line_total=line_total,
                veg_type=dish.veg_type,  # type: ignore[arg-type]
                jain_friendly=dish.jain_friendly,
                spice_level=dish.spice_level,
                allergens=list(dish.allergens),
                prep_minutes=dish.prep_minutes,
            )
        )

    _dist, eta = compute_cart_eta(
        profile.lat, profile.lng, restaurant.lat, restaurant.lng, prep_times
    )
    total = subtotal + DELIVERY_FEE
    budget_warning = None
    if profile.default_budget > 0 and total > profile.default_budget:
        budget_warning = (
            f"Cart total ₹{total} exceeds your default budget of ₹{profile.default_budget}."
        )

    return CartResponse(
        restaurant_id=restaurant.id,
        restaurant_name=restaurant.name,
        items=items_out,
        subtotal=subtotal,
        delivery_fee=DELIVERY_FEE,
        total=total,
        estimated_eta_minutes=eta,
        budget_warning=budget_warning,
    )


async def add_or_update_cart_item(
    session: AsyncSession,
    profile: Profile,
    *,
    dish_id: str,
    quantity: int = 1,
    mode: Literal["add", "set"] = "add",
    replace_cart: bool = False,
) -> CartResponse:
    """Add, increment, set, or remove (``mode='set', quantity=0``) a dish with policy enforcement."""
    dish = await session.get(Dish, dish_id)
    if dish is None:
        raise CartError("ERR_DISH_NOT_FOUND", f"Dish '{dish_id}' does not exist.", 404)

    restaurant = await session.get(Restaurant, dish.restaurant_id)
    if restaurant is None:
        raise CartError("ERR_RESTAURANT_NOT_FOUND", "Restaurant for dish not found.", 404)

    cart = await get_or_create_cart(session, profile.user_id)
    existing_item = next((i for i in cart.items if i.dish_id == dish_id), None)

    # Always permit removing an item even if the restaurant closed or profile changed.
    if mode == "set" and quantity == 0:
        if existing_item is not None:
            await session.delete(existing_item)
            await session.flush()
            remaining = [i for i in cart.items if i.dish_id != dish_id]
            if not remaining:
                cart.restaurant_id = None
            await invalidate_user_confirmations(session, profile.user_id)
            await session.commit()
        return await build_cart_response(session, profile)

    if quantity <= 0:
        raise CartError(
            "ERR_INVALID_QUANTITY",
            "Quantity must be >= 1 when adding items (use mode='set', quantity=0 to remove).",
            400,
        )

    # Single authoritative fail-closed safety gate.
    decision = evaluate_dish_safety(
        profile_diet=profile.diet,
        profile_allergens=profile.allergens,
        dish_name=dish.name,
        dish_veg_type=dish.veg_type,
        dish_jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        restaurant_is_open=restaurant.is_open,
        restaurant_label=f"{restaurant.name} ({restaurant.id})",
    )
    if not decision.allowed:
        exclude_cuisine = (
            restaurant.cuisine
            if decision.error_code == "ERR_ALLERGEN_VIOLATION"
            and restaurant.cuisine.lower() == "chinese"
            and "soy" in decision.overlapping_allergens
            else None
        )
        alternatives = await find_safe_alternatives(
            session,
            profile,
            exclude_dish_id=dish.id,
            exclude_restaurant_id=restaurant.id if not restaurant.is_open else None,
            exclude_cuisine=exclude_cuisine,
            limit=3,
        )
        extra_note = ""
        if exclude_cuisine:
            extra_note = (
                " Note: all Chinese dishes in this catalog contain soy. "
                "See safe_alternatives for soy-free options from other cuisines."
            )
        raise CartError(
            decision.error_code or "ERR_POLICY_BLOCKED",
            f"{decision.reason}{extra_note}",
            409,
            safe_alternatives=alternatives,
        )

    if cart.restaurant_id and cart.restaurant_id != dish.restaurant_id and cart.items:
        if not replace_cart:
            raise CartError(
                "ERR_DIFFERENT_RESTAURANT",
                (
                    f"Cart already contains items from {cart.restaurant_id}. "
                    "Pass replace_cart=true to switch restaurants."
                ),
                409,
            )
        await session.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
        cart.items.clear()
        existing_item = None
        cart.restaurant_id = dish.restaurant_id

    if existing_item is None:
        cart.restaurant_id = dish.restaurant_id
        session.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity))
    else:
        existing_item.quantity = (existing_item.quantity + quantity) if mode == "add" else quantity

    await invalidate_user_confirmations(session, profile.user_id)
    await session.commit()
    return await build_cart_response(session, profile)


async def clear_user_cart(session: AsyncSession, user_id: str) -> None:
    """Empty the authenticated user's cart and void any active preview confirmation."""
    cart = await get_or_create_cart(session, user_id)
    await session.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    cart.restaurant_id = None
    await invalidate_user_confirmations(session, user_id)
    await session.commit()
