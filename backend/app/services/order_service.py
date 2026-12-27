"""Order preview (sealed confirmation + Trust Receipt), atomic placement, tracking, and cancel."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.domain.confirmation import (
    CONFIRMATION_TTL_MINUTES,
    compute_cart_hash,
    ensure_utc,
    generate_confirmation_id,
    validate_sealed_confirmation,
)
from app.domain.constants import DELIVERY_FEE, HIGH_VALUE_THRESHOLD
from app.domain.eta import compute_cart_eta
from app.domain.lifecycle import compute_order_lifecycle
from app.domain.policy import (
    DishSafetyInput,
    HiddenCounts,
    TrustReceipt,
    build_trust_receipt,
    evaluate_cart_policy,
    evaluate_delivery_serviceability,
)
from app.models import (
    Cart,
    CartItem,
    Confirmation,
    Dish,
    GroupMember,
    GroupSession,
    Order,
    OrderItem,
    Profile,
    Restaurant,
)
from app.schemas.commerce import LifecycleEventResponse, OrderItemResponse, OrderResponse
from app.services.catalog_service import find_safe_alternatives


class OrderError(Exception):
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


def _order_to_response(order: Order, restaurant_name: str) -> OrderResponse:
    lifecycle = compute_order_lifecycle(
        placed_at=order.placed_at,
        cancelled_at=order.cancelled_at,
    )
    items_out = [
        OrderItemResponse(
            dish_id=item.dish_id,
            name=item.dish_name_snapshot,
            dish_name=item.dish_name_snapshot,
            unit_price=item.unit_price,
            quantity=item.quantity,
            line_total=item.unit_price * item.quantity,
        )
        for item in sorted(order.items, key=lambda i: i.dish_id)
    ]
    timeline_out = [
        LifecycleEventResponse(
            status=ev.status,
            timestamp=ev.timestamp,
            state=ev.state,
        )
        for ev in lifecycle.timeline
    ]
    return OrderResponse(
        order_id=order.id,
        restaurant_id=order.restaurant_id,
        restaurant_name=restaurant_name,
        confirmation_id=order.confirmation_id,
        delivery_address=order.delivery_address,
        subtotal=order.subtotal,
        delivery_fee=order.delivery_fee,
        total=order.total,
        estimated_eta_minutes=order.estimated_eta_minutes,
        status=lifecycle.status,
        can_cancel=lifecycle.can_cancel,
        placed_at=order.placed_at,
        cancelled_at=order.cancelled_at,
        items=items_out,
        timeline=timeline_out,
        group_info=order.group_meta,
    )


async def _load_and_verify_cart(
    session: AsyncSession,
    profile: Profile,
) -> tuple[Cart, Restaurant, list[dict[str, Any]], int, int, float]:
    """Load the user's cart strictly by ``user_id`` and enforce ``evaluate_cart_policy``."""
    cart_stmt = (
        select(Cart)
        .options(selectinload(Cart.items))
        .where(Cart.user_id == profile.user_id)
        .execution_options(populate_existing=True)
    )
    cart = await session.scalar(cart_stmt)
    if cart is None or not cart.items or not cart.restaurant_id:
        raise OrderError("ERR_EMPTY_CART", "Your cart is empty.", 400)

    restaurant = await session.get(Restaurant, cart.restaurant_id)
    if restaurant is None:
        raise OrderError("ERR_RESTAURANT_NOT_FOUND", "Restaurant no longer exists.", 404)

    dish_ids = [i.dish_id for i in cart.items]
    dishes = list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
    dish_map = {d.id: d for d in dishes}

    subtotal = 0
    prep_times: list[int] = []
    safety_inputs: list[DishSafetyInput] = []
    snapshot_items: list[dict[str, Any]] = []

    for ci in sorted(cart.items, key=lambda x: x.dish_id):
        dish = dish_map.get(ci.dish_id)
        if dish is None:
            raise OrderError("ERR_DISH_NOT_FOUND", f"Dish '{ci.dish_id}' is unavailable.", 404)
        safety_inputs.append(
            DishSafetyInput(
                dish_id=dish.id,
                name=dish.name,
                veg_type=dish.veg_type,
                jain_friendly=dish.jain_friendly,
                allergens=list(dish.allergens) if dish.allergens is not None else None,
            )
        )
        subtotal += dish.price * ci.quantity
        prep_times.append(dish.prep_minutes)
        snapshot_items.append(
            {
                "dish_id": dish.id,
                "name": dish.name,
                "unit_price": dish.price,
                "quantity": ci.quantity,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "spice_level": dish.spice_level,
                "allergens": list(dish.allergens),
                "prep_minutes": dish.prep_minutes,
            }
        )

    policy = evaluate_cart_policy(
        profile_diet=profile.diet,
        profile_allergens=profile.allergens,
        dishes=safety_inputs,
        restaurant_is_open=restaurant.is_open,
        restaurant_label=f"{restaurant.name} ({restaurant.id})",
    )
    if not policy.allowed:
        alternatives = await find_safe_alternatives(
            session,
            profile,
            exclude_restaurant_id=restaurant.id if not restaurant.is_open else None,
            limit=3,
        )
        raise OrderError(
            policy.error_code or "ERR_POLICY_BLOCKED",
            policy.reason or "Order blocked by safety policy.",
            409,
            safe_alternatives=alternatives,
        )

    dist_km, eta = compute_cart_eta(
        profile.lat, profile.lng, restaurant.lat, restaurant.lng, prep_times
    )
    serviceability = evaluate_delivery_serviceability(
        profile_city=profile.city,
        restaurant_city=restaurant.city,
        distance_km=dist_km,
        estimated_eta_minutes=eta,
        restaurant_label=f"{restaurant.name} ({restaurant.id})",
    )
    if not serviceability.allowed:
        alternatives = await find_safe_alternatives(
            session,
            profile,
            exclude_restaurant_id=restaurant.id,
            limit=3,
        )
        raise OrderError(
            serviceability.error_code or "ERR_OUT_OF_DELIVERY_RANGE",
            serviceability.reason or "Restaurant is outside delivery range.",
            409,
            safe_alternatives=alternatives,
        )
    return cart, restaurant, snapshot_items, subtotal, eta, dist_km


async def create_order_preview(
    session: AsyncSession,
    profile: Profile,
) -> tuple[Confirmation, Restaurant, int, str | None, TrustReceipt]:
    """Re-verify policy, persist a 10-minute sealed confirmation, and return a Trust Receipt."""
    _cart, restaurant, snapshot_items, subtotal, eta, dist_km = await _load_and_verify_cart(
        session, profile
    )
    total = subtotal + DELIVERY_FEE
    now = datetime.now(UTC)
    confirmation_id = generate_confirmation_id()
    cart_hash = compute_cart_hash(
        profile.user_id,
        restaurant.id,
        snapshot_items,
        profile.address,
        total,
    )

    confirmation = Confirmation(
        id=confirmation_id,
        user_id=profile.user_id,
        restaurant_id=restaurant.id,
        cart_hash=cart_hash,
        items_snapshot=snapshot_items,
        subtotal=subtotal,
        delivery_fee=DELIVERY_FEE,
        total=total,
        requires_high_value_reconfirm=total > HIGH_VALUE_THRESHOLD,
        expires_at=now + timedelta(minutes=CONFIRMATION_TTL_MINUTES),
        used_at=None,
        created_at=now,
    )
    session.add(confirmation)
    await session.commit()

    budget_warning = None
    if profile.default_budget > 0 and total > profile.default_budget:
        budget_warning = (
            f"Order total ₹{total} exceeds your default budget of ₹{profile.default_budget}."
        )

    trust_receipt = build_trust_receipt(
        profile_diet=profile.diet,
        profile_allergens=profile.allergens,
        default_budget=profile.default_budget,
        total=total,
        restaurant_name=restaurant.name,
        restaurant_is_open=restaurant.is_open,
        restaurant_injection_flagged=restaurant.injection_flagged,
        delivery_address=profile.address,
        estimated_eta_minutes=eta,
        distance_km=dist_km,
        restaurant_city=restaurant.city,
        profile_city=profile.city,
        hidden_counts=HiddenCounts(),
    )
    return confirmation, restaurant, eta, budget_warning, trust_receipt


async def place_order_with_confirmation(
    session: AsyncSession,
    profile: Profile,
    *,
    confirmation_id: str,
    high_value_confirmed: bool = False,
) -> OrderResponse:
    """Atomically verify sealed confirmation (``SELECT ... FOR UPDATE``), re-run policy, place order."""
    if not confirmation_id or not confirmation_id.strip():
        raise OrderError(
            "ERR_CONFIRMATION_NOT_FOUND",
            "Missing confirmation_id. Call preview_order first to obtain a valid confirmation.",
            404,
        )

    stmt = (
        select(Confirmation)
        .where(
            Confirmation.id == confirmation_id.strip(),
            Confirmation.user_id == profile.user_id,
        )
        .with_for_update()
    )
    confirmation = await session.scalar(stmt)

    # Check ownership/reuse/TTL before cart load so replay/expired errors are crystal clear.
    now = datetime.now(UTC)
    if confirmation is None:
        decision = validate_sealed_confirmation(
            expected_user_id=profile.user_id,
            confirmation_user_id=None,
            confirmation_restaurant_id=None,
            stored_cart_hash=None,
            expires_at=None,
            used_at=None,
            current_restaurant_id="",
            current_cart_hash="",
            current_total=0,
            high_value_confirmed=high_value_confirmed,
            now=now,
        )
        raise OrderError(
            decision.error_code or "ERR_CONFIRMATION_NOT_FOUND",
            decision.reason or "Invalid confirmation_id.",
            decision.http_status,
        )

    # Check reuse before loading cart so replayed confirmations report cleanly even on empty cart.
    if confirmation.used_at is not None:
        decision = validate_sealed_confirmation(
            expected_user_id=profile.user_id,
            confirmation_user_id=confirmation.user_id,
            confirmation_restaurant_id=confirmation.restaurant_id,
            stored_cart_hash=confirmation.cart_hash,
            expires_at=confirmation.expires_at,
            used_at=confirmation.used_at,
            current_restaurant_id=confirmation.restaurant_id,
            current_cart_hash=confirmation.cart_hash,
            current_total=confirmation.total,
            high_value_confirmed=high_value_confirmed,
            now=now,
        )
        raise OrderError(
            decision.error_code or "ERR_CONFIRMATION_REUSED",
            decision.reason or "Confirmation already used.",
            decision.http_status,
        )

    try:
        cart, restaurant, snapshot_items, subtotal, eta, _dist_km = await _load_and_verify_cart(
            session, profile
        )
    except OrderError:
        if ensure_utc(confirmation.expires_at) <= now:
            raise OrderError(
                "ERR_CONFIRMATION_EXPIRED",
                f"This confirmation_id has expired ({CONFIRMATION_TTL_MINUTES}-minute TTL). Call preview_order again.",
                409,
            ) from None
        raise
    total = subtotal + DELIVERY_FEE
    current_hash = compute_cart_hash(
        profile.user_id,
        restaurant.id,
        snapshot_items,
        profile.address,
        total,
    )
    decision = validate_sealed_confirmation(
        expected_user_id=profile.user_id,
        confirmation_user_id=confirmation.user_id,
        confirmation_restaurant_id=confirmation.restaurant_id,
        stored_cart_hash=confirmation.cart_hash,
        expires_at=confirmation.expires_at,
        used_at=confirmation.used_at,
        current_restaurant_id=restaurant.id,
        current_cart_hash=current_hash,
        current_total=total,
        high_value_confirmed=high_value_confirmed,
        now=now,
    )
    if not decision.valid:
        raise OrderError(
            decision.error_code or "ERR_CONFIRMATION_INVALID",
            decision.reason or "Confirmation validation failed.",
            decision.http_status,
        )

    order_id = f"ord_{secrets.token_hex(6)}"
    order_items = [
        OrderItem(
            dish_id=str(item["dish_id"]),
            dish_name_snapshot=str(item["name"]),
            unit_price=int(item["unit_price"]),
            quantity=int(item["quantity"]),
        )
        for item in snapshot_items
    ]
    confirmation.used_at = now
    order = Order(
        id=order_id,
        user_id=profile.user_id,
        restaurant_id=restaurant.id,
        confirmation_id=confirmation.id,
        delivery_address=profile.address,
        subtotal=subtotal,
        delivery_fee=DELIVERY_FEE,
        total=total,
        estimated_eta_minutes=eta,
        placed_at=now,
        items=order_items,
    )
    session.add(order)
    await session.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    cart.restaurant_id = None
    await session.commit()

    return await get_user_order(session, profile.user_id, order_id)


async def place_order_from_cart(session: AsyncSession, profile: Profile) -> OrderResponse:
    """REST convenience flow: preview (sealed + policy) then immediately commit order."""
    confirmation, _rest, _eta, _warn, _receipt = await create_order_preview(session, profile)
    return await place_order_with_confirmation(
        session,
        profile,
        confirmation_id=confirmation.id,
        high_value_confirmed=confirmation.requires_high_value_reconfirm,
    )


async def list_user_orders(session: AsyncSession, user_id: str) -> list[OrderResponse]:
    """Return all orders belonging strictly to ``user_id`` (newest first)."""
    stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.user_id == user_id)
        .order_by(Order.placed_at.desc())
    )
    orders = list((await session.scalars(stmt)).all())
    if not orders:
        return []
    rest_ids = {o.restaurant_id for o in orders}
    rests = list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))).all())
    rest_names = {r.id: r.name for r in rests}
    return [_order_to_response(o, rest_names.get(o.restaurant_id, o.restaurant_id)) for o in orders]


def _to_participant_order_response(
    order: Order,
    restaurant_name: str,
    member_display_name: str | None,
) -> OrderResponse:
    """Format a host-placed group order for a signed-in participant (no private address, read-only)."""
    resp = _order_to_response(order, restaurant_name)
    group_info = dict(resp.group_info or {})
    group_info["is_participant_view"] = True
    if member_display_name:
        match = next(
            (
                m
                for m in group_info.get("members", [])
                if str(m.get("display_name", "")).lower() == member_display_name.lower()
            ),
            None,
        )
        if match is not None and match.get("amount_due") is not None:
            group_info["your_share"] = int(match["amount_due"])
    return resp.model_copy(
        update={
            "delivery_address": "Delivered to group host",
            "can_cancel": False,
            "group_info": group_info or None,
        }
    )


async def _find_shared_group_orders_for_user(
    session: AsyncSession,
    user_id: str,
) -> dict[str, str]:
    """Map shared group ``order_id`` -> viewer's ``GroupMember.display_name``."""
    stmt = (
        select(GroupSession.order_id, GroupSession.order_ids, GroupMember.display_name)
        .join(GroupMember, GroupMember.group_id == GroupSession.id)
        .where(
            GroupMember.user_id == user_id,
            GroupSession.host_user_id != user_id,
        )
    )
    rows = (await session.execute(stmt)).all()
    order_to_member: dict[str, str] = {}
    for primary_id, ids_list, display_name in rows:
        if primary_id:
            order_to_member[str(primary_id)] = str(display_name)
        if isinstance(ids_list, list):
            for oid in ids_list:
                if oid:
                    order_to_member[str(oid)] = str(display_name)
    return order_to_member


async def list_user_orders_with_shared_groups(
    session: AsyncSession,
    user_id: str,
) -> list[OrderResponse]:
    """Return owned orders PLUS read-only group orders the user joined while signed in."""
    owned_stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.user_id == user_id)
        .order_by(Order.placed_at.desc())
    )
    owned_orders = list((await session.scalars(owned_stmt)).all())
    owned_ids = {o.id for o in owned_orders}

    shared_map = await _find_shared_group_orders_for_user(session, user_id)
    shared_ids = [oid for oid in shared_map if oid not in owned_ids]
    shared_orders: list[Order] = []
    if shared_ids:
        shared_stmt = (
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id.in_(shared_ids))
        )
        shared_orders = list((await session.scalars(shared_stmt)).all())

    all_orders = owned_orders + shared_orders
    if not all_orders:
        return []
    rest_ids = {o.restaurant_id for o in all_orders}
    rests = list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))).all())
    rest_names = {r.id: r.name for r in rests}

    responses: list[OrderResponse] = [
        _order_to_response(o, rest_names.get(o.restaurant_id, o.restaurant_id))
        for o in owned_orders
    ]
    responses.extend(
        _to_participant_order_response(
            o,
            rest_names.get(o.restaurant_id, o.restaurant_id),
            shared_map.get(o.id),
        )
        for o in shared_orders
    )
    responses.sort(key=lambda r: r.placed_at, reverse=True)
    return responses


async def get_order_for_user_or_group_member(
    session: AsyncSession,
    user_id: str,
    order_id: str,
) -> OrderResponse:
    """Read-only order lookup for the owner OR a signed-in participant in that order's group."""
    stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.id == order_id)
        .execution_options(populate_existing=True)
    )
    order = await session.scalar(stmt)
    if order is None:
        raise OrderError("ERR_ORDER_NOT_FOUND", f"Order '{order_id}' not found.", 404)

    if order.user_id == user_id:
        restaurant = await session.get(Restaurant, order.restaurant_id)
        return _order_to_response(order, restaurant.name if restaurant else order.restaurant_id)

    shared_map = await _find_shared_group_orders_for_user(session, user_id)
    if order_id not in shared_map:
        raise OrderError("ERR_ORDER_NOT_FOUND", f"Order '{order_id}' not found.", 404)
    restaurant = await session.get(Restaurant, order.restaurant_id)
    return _to_participant_order_response(
        order,
        restaurant.name if restaurant else order.restaurant_id,
        shared_map.get(order_id),
    )


async def get_latest_user_order(session: AsyncSession, user_id: str) -> OrderResponse:
    """Return the most recent order belonging strictly to ``user_id``."""
    stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.user_id == user_id)
        .order_by(Order.placed_at.desc())
        .limit(1)
    )
    order = await session.scalar(stmt)
    if order is None:
        raise OrderError("ERR_ORDER_NOT_FOUND", "You have not placed any orders yet.", 404)
    restaurant = await session.get(Restaurant, order.restaurant_id)
    return _order_to_response(order, restaurant.name if restaurant else order.restaurant_id)


async def get_user_order(session: AsyncSession, user_id: str, order_id: str) -> OrderResponse:
    """Fetch a single order strictly scoped by ``user_id``."""
    stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.id == order_id, Order.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    order = await session.scalar(stmt)
    if order is None:
        raise OrderError("ERR_ORDER_NOT_FOUND", f"Order '{order_id}' not found.", 404)
    restaurant = await session.get(Restaurant, order.restaurant_id)
    return _order_to_response(order, restaurant.name if restaurant else order.restaurant_id)


async def cancel_user_order(
    session: AsyncSession,
    user_id: str,
    order_id: str,
) -> OrderResponse:
    """Cancel an order owned by ``user_id`` if still in ``PLACED`` or ``ACCEPTED``."""
    stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.id == order_id, Order.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    order = await session.scalar(stmt)
    if order is None:
        raise OrderError("ERR_ORDER_NOT_FOUND", f"Order '{order_id}' not found.", 404)

    lifecycle = compute_order_lifecycle(placed_at=order.placed_at, cancelled_at=order.cancelled_at)
    if lifecycle.status == "CANCELLED":
        raise OrderError("ERR_ALREADY_CANCELLED", "This order is already cancelled.", 409)
    if not lifecycle.can_cancel:
        raise OrderError(
            "ERR_CANCEL_WINDOW_CLOSED",
            f"Order cannot be cancelled once status is {lifecycle.status}.",
            409,
        )

    order.cancelled_at = datetime.now(UTC)
    await session.commit()
    restaurant = await session.get(Restaurant, order.restaurant_id)
    return _order_to_response(order, restaurant.name if restaurant else order.restaurant_id)
