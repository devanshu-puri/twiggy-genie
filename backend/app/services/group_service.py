"""Group ordering rooms: multi-kitchen, code-only join, contri splits, and live checkout."""

from __future__ import annotations

import logging
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.domain.confirmation import (
    CONFIRMATION_TTL_MINUTES,
    compute_cart_hash,
    generate_confirmation_id,
)
from app.domain.constants import DELIVERY_FEE, DIETS, HIGH_VALUE_THRESHOLD, normalize_city_name
from app.domain.eta import compute_cart_eta
from app.domain.lifecycle import compute_order_lifecycle
from app.domain.policy import evaluate_delivery_serviceability, evaluate_dish_safety
from app.models import (
    Confirmation,
    Dish,
    GroupItem,
    GroupMember,
    GroupSession,
    Order,
    OrderItem,
    Profile,
    Restaurant,
    User,
)
from app.services.catalog_service import find_safe_alternatives

logger = logging.getLogger(__name__)

_INTERNAL_ID_SUFFIX_RE = re.compile(r"\s*\([RD]\d{3,5}\)")


class GroupError(Exception):
    """Domain error mapped cleanly to HTTP 400/403/404/409 responses."""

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


async def ensure_group_schema(engine: Any) -> None:
    """Additively add group & order metadata columns on live Neon/SQLite tables."""
    try:
        dialect = engine.dialect.name
        async with engine.begin() as conn:
            if dialect == "postgresql":
                await conn.execute(
                    text(
                        "ALTER TABLE group_sessions "
                        "ADD COLUMN IF NOT EXISTS city VARCHAR(64) NOT NULL DEFAULT 'Bengaluru'"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE group_sessions "
                        "ADD COLUMN IF NOT EXISTS order_id VARCHAR(64)"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE group_sessions "
                        "ADD COLUMN IF NOT EXISTS order_ids JSONB NOT NULL DEFAULT '[]'::jsonb"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE group_items "
                        "ADD COLUMN IF NOT EXISTS shared_member_ids JSONB NOT NULL DEFAULT '[]'::jsonb"
                    )
                )
                await conn.execute(
                    text("ALTER TABLE orders ADD COLUMN IF NOT EXISTS group_meta JSONB")
                )
            elif dialect == "sqlite":
                gs_cols = {
                    row[1]
                    for row in (await conn.execute(text("PRAGMA table_info(group_sessions)"))).fetchall()
                }
                if gs_cols and "city" not in gs_cols:
                    await conn.execute(
                        text(
                            "ALTER TABLE group_sessions "
                            "ADD COLUMN city VARCHAR(64) NOT NULL DEFAULT 'Bengaluru'"
                        )
                    )
                if gs_cols and "order_id" not in gs_cols:
                    await conn.execute(
                        text("ALTER TABLE group_sessions ADD COLUMN order_id VARCHAR(64)")
                    )
                if gs_cols and "order_ids" not in gs_cols:
                    await conn.execute(
                        text(
                            "ALTER TABLE group_sessions "
                            "ADD COLUMN order_ids JSON NOT NULL DEFAULT '[]'"
                        )
                    )
                gi_cols = {
                    row[1]
                    for row in (await conn.execute(text("PRAGMA table_info(group_items)"))).fetchall()
                }
                if gi_cols and "shared_member_ids" not in gi_cols:
                    await conn.execute(
                        text(
                            "ALTER TABLE group_items "
                            "ADD COLUMN shared_member_ids JSON NOT NULL DEFAULT '[]'"
                        )
                    )
                ord_cols = {
                    row[1]
                    for row in (await conn.execute(text("PRAGMA table_info(orders)"))).fetchall()
                }
                if ord_cols and "group_meta" not in ord_cols:
                    await conn.execute(text("ALTER TABLE orders ADD COLUMN group_meta JSON"))
    except (SQLAlchemyError, OSError) as exc:
        logger.warning("Skipping additive group schema migration: %s", type(exc).__name__)


def _generate_group_code() -> str:
    return f"TWG-{secrets.randbelow(9000) + 1000}"


def _clean_human_reason(reason: str | None) -> str:
    """Strip internal dataset IDs like (R001)/(D0001) so messages stay human-readable."""
    if not reason:
        return "Not allowed for this person's diet or allergy settings."
    cleaned = _INTERNAL_ID_SUFFIX_RE.sub("", reason).strip()
    cleaned = cleaned.replace("veg_type=", "diet ").replace("jain_friendly", "Jain-friendly")
    return cleaned


def _resolve_participants(
    item: GroupItem,
    member_map: dict[str, GroupMember],
    ordered_member_ids: list[str],
) -> list[str]:
    """Return deduplicated contributor member IDs in deterministic split order."""
    raw = [mid for mid in (item.shared_member_ids or []) if mid in member_map]
    if not raw:
        return [item.member_id] if item.member_id in member_map else []
    unique = set(raw)
    ordered: list[str] = []
    if item.member_id in unique:
        ordered.append(item.member_id)
    for mid in ordered_member_ids:
        if mid in unique and mid not in ordered:
            ordered.append(mid)
    return ordered


def _split_amount_exactly(total: int, participant_ids: list[str]) -> dict[str, int]:
    """Split an integer rupee total evenly so individual shares ALWAYS sum to ``total``."""
    if not participant_ids:
        return {}
    base, remainder = divmod(total, len(participant_ids))
    return {
        mid: base + (1 if idx < remainder else 0)
        for idx, mid in enumerate(participant_ids)
    }


def _short_safety_tag(
    *,
    profile_diet: str,
    profile_allergens: list[str],
    dish: Dish,
    restaurant: Restaurant,
) -> tuple[bool, str | None, str | None]:
    decision = evaluate_dish_safety(
        profile_diet=profile_diet,
        profile_allergens=profile_allergens,
        dish_name=dish.name,
        dish_veg_type=dish.veg_type,
        dish_jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        restaurant_is_open=restaurant.is_open,
        restaurant_label=restaurant.name,
    )
    if decision.allowed:
        return True, None, None
    return False, decision.error_code or "ERR_POLICY_BLOCKED", _clean_human_reason(decision.reason)


async def _load_group_with_relations(session: AsyncSession, code: str) -> GroupSession | None:
    stmt = (
        select(GroupSession)
        .options(selectinload(GroupSession.members), selectinload(GroupSession.items))
        .where(GroupSession.code == code.strip().upper())
        .execution_options(populate_existing=True)
    )
    return await session.scalar(stmt)


async def create_group_session(
    session: AsyncSession,
    host: User,
    *,
    restaurant_id: str | None = None,
) -> dict[str, Any]:
    """Create a new shareable group room and add the authenticated host as first member."""
    city = normalize_city_name(host.profile.city)
    if restaurant_id:
        rest = await session.get(Restaurant, restaurant_id)
        if rest is None:
            raise GroupError("ERR_RESTAURANT_NOT_FOUND", "That kitchen was not found.", 404)
        if not rest.is_open:
            raise GroupError("ERR_RESTAURANT_CLOSED", f"{rest.name} is currently closed.", 409)
        city = normalize_city_name(rest.city)

    code = _generate_group_code()
    for _ in range(5):
        exists = await session.scalar(select(GroupSession.id).where(GroupSession.code == code))
        if exists is None:
            break
        code = _generate_group_code()

    group = GroupSession(
        code=code,
        host_user_id=host.id,
        restaurant_id=restaurant_id,
        city=city,
        status="open",
        order_ids=[],
    )
    session.add(group)
    await session.flush()

    host_member = GroupMember(
        group_id=group.id,
        user_id=host.id,
        display_name=host.name,
        diet=host.profile.diet,
        allergens=list(host.profile.allergens),
    )
    session.add(host_member)
    await session.commit()
    return await get_group_snapshot(session, code, viewer_user_id=host.id)


async def join_group_session(
    session: AsyncSession,
    code: str,
    *,
    display_name: str,
    diet: str,
    allergens: list[str],
    user_id: str | None = None,
) -> dict[str, Any]:
    """Join a group room; signed-in users re-entering by code never duplicate themselves."""
    if diet not in DIETS:
        raise GroupError("ERR_INVALID_DIET", f"Unsupported diet '{diet}'.", 400)
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)

    # Signed-in member already in this room (open or ordered): reopen cleanly without duplicating.
    if user_id is not None:
        existing_member = next((m for m in group.members if m.user_id == user_id), None)
        if existing_member is not None:
            return await get_group_snapshot(session, group.code, viewer_user_id=user_id)

    if group.status != "open":
        raise GroupError(
            "ERR_GROUP_CLOSED",
            "This table's order has already been placed.",
            409,
        )

    member = GroupMember(
        group_id=group.id,
        user_id=user_id,
        display_name=display_name.strip(),
        diet=diet,
        allergens=[a.strip().lower() for a in allergens if a and a.strip()],
    )
    session.add(member)
    await session.commit()
    return await get_group_snapshot(session, group.code, viewer_user_id=user_id)


async def list_group_restaurants(
    session: AsyncSession,
    code: str,
    *,
    query: str | None = None,
    cuisine: str | None = None,
) -> list[dict[str, Any]]:
    """List open kitchens in this table's city without exposing raw descriptions."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)

    active_rest_ids: set[str] = set()
    if group.items:
        dish_ids = {it.dish_id for it in group.items}
        d_rows = list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
        active_rest_ids = {d.restaurant_id for d in d_rows}

    stmt = (
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(
            Restaurant.city.ilike(group.city),
            Restaurant.is_open.is_(True),
        )
    )
    if cuisine and cuisine.strip() and cuisine.strip().lower() != "all":
        stmt = stmt.where(Restaurant.cuisine.ilike(cuisine.strip()))
    restaurants = list((await session.scalars(stmt)).all())
    q = (query or "").strip().lower()

    results: list[dict[str, Any]] = []
    for rest in restaurants:
        if q:
            dish_hit = any(q in d.name.lower() for d in rest.dishes)
            if q not in rest.name.lower() and q not in rest.cuisine.lower() and not dish_hit:
                continue
        results.append(
            {
                "restaurant_id": rest.id,
                "name": rest.name,
                "city": rest.city,
                "cuisine": rest.cuisine,
                "rating": rest.rating,
                "open_hours": rest.open_hours,
                "price_band": rest.price_band,
                "dish_count": len(rest.dishes),
                "is_table_restaurant": rest.id in active_rest_ids or group.restaurant_id == rest.id,
            }
        )
    results.sort(key=lambda r: (not r["is_table_restaurant"], -float(r["rating"]), str(r["name"])))
    return results


async def get_group_restaurant_menu(
    session: AsyncSession,
    code: str,
    restaurant_id: str,
    *,
    member_id: str | None = None,
    query: str | None = None,
) -> dict[str, Any]:
    """Return a kitchen's menu annotated with per-member safety checks (human-readable)."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)

    rest = await session.scalar(
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(Restaurant.id == restaurant_id)
    )
    if rest is None:
        raise GroupError("ERR_RESTAURANT_NOT_FOUND", "That kitchen was not found.", 404)

    member_map = {m.id: m for m in group.members}
    target_member = member_map.get(member_id) if member_id else None
    q = (query or "").strip().lower()

    dishes_out: list[dict[str, Any]] = []
    for dish in sorted(rest.dishes, key=lambda d: (d.price, d.name)):
        if q and q not in dish.name.lower():
            continue
        safe_for_member = True
        blocked_reason: str | None = None
        if target_member is not None:
            safe_for_member, _code, blocked_reason = _short_safety_tag(
                profile_diet=target_member.diet,
                profile_allergens=list(target_member.allergens),
                dish=dish,
                restaurant=rest,
            )

        member_checks: dict[str, dict[str, Any]] = {}
        for m in group.members:
            ok, _c, why = _short_safety_tag(
                profile_diet=m.diet,
                profile_allergens=list(m.allergens),
                dish=dish,
                restaurant=rest,
            )
            member_checks[m.id] = {"safe": ok, "reason": why}

        dishes_out.append(
            {
                "dish_id": dish.id,
                "name": dish.name,
                "price": dish.price,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "spice_level": dish.spice_level,
                "allergens": list(dish.allergens),
                "rating": dish.rating,
                "prep_minutes": dish.prep_minutes,
                "safe_for_member": safe_for_member,
                "blocked_reason": blocked_reason,
                "member_checks": member_checks,
            }
        )

    return {
        "restaurant_id": rest.id,
        "name": rest.name,
        "city": rest.city,
        "cuisine": rest.cuisine,
        "rating": rest.rating,
        "is_open": rest.is_open,
        "open_hours": rest.open_hours,
        "dishes": dishes_out,
    }


async def add_group_item(
    session: AsyncSession,
    code: str,
    *,
    member_id: str,
    dish_id: str,
    quantity: int = 1,
    shared_member_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Add a dish from ANY open kitchen in the table's city, safety-checked per contributor."""
    if quantity <= 0:
        raise GroupError("ERR_INVALID_QUANTITY", "Quantity must be at least 1.", 400)

    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)
    if group.status != "open":
        raise GroupError("ERR_GROUP_CLOSED", "This table's order has already been placed.", 409)

    member_map = {m.id: m for m in group.members}
    owner = member_map.get(member_id)
    if owner is None:
        raise GroupError("ERR_MEMBER_NOT_FOUND", "That person isn't at this table yet.", 404)

    dish = await session.get(Dish, dish_id)
    if dish is None:
        raise GroupError("ERR_DISH_NOT_FOUND", "That dish is no longer on the menu.", 404)
    restaurant = await session.get(Restaurant, dish.restaurant_id)
    if restaurant is None:
        raise GroupError("ERR_RESTAURANT_NOT_FOUND", "That kitchen was not found.", 404)

    # Resolve contributors: if shared_member_ids provided, verify every member belongs to group.
    if shared_member_ids:
        dedup_ids: list[str] = []
        for mid in shared_member_ids:
            if mid not in member_map:
                raise GroupError(
                    "ERR_MEMBER_NOT_FOUND", "One of the selected friends isn't at this table.", 404
                )
            if mid not in dedup_ids:
                dedup_ids.append(mid)
        participants = dedup_ids or [owner.id]
    else:
        participants = [owner.id]

    # Single authoritative fail-closed safety gate checked against EVERY contributor.
    for pid in participants:
        person = member_map[pid]
        allowed, error_code, human_reason = _short_safety_tag(
            profile_diet=person.diet,
            profile_allergens=list(person.allergens),
            dish=dish,
            restaurant=restaurant,
        )
        if not allowed:
            temp_profile = Profile(
                user_id=person.user_id or person.id,
                diet=person.diet,
                allergens=list(person.allergens),
                city=normalize_city_name(restaurant.city),
                address=f"{restaurant.city} City Center",
                lat=restaurant.lat,
                lng=restaurant.lng,
                default_budget=500,
            )
            alternatives = await find_safe_alternatives(
                session,
                temp_profile,
                exclude_dish_id=dish.id,
                exclude_restaurant_id=restaurant.id if not restaurant.is_open else None,
                limit=3,
            )
            raise GroupError(
                error_code or "ERR_POLICY_BLOCKED",
                f"Not safe for {person.display_name}: {human_reason}",
                409,
                safe_alternatives=alternatives,
            )

    # Remember first kitchen as primary label while allowing dishes from multiple kitchens.
    if not group.restaurant_id:
        group.restaurant_id = dish.restaurant_id

    target_set = set(participants)
    existing = next(
        (
            it
            for it in group.items
            if it.dish_id == dish.id
            and it.member_id == owner.id
            and set(it.shared_member_ids or [it.member_id]) == target_set
        ),
        None,
    )
    if existing is not None:
        existing.quantity = min(50, existing.quantity + quantity)
        existing.shared_member_ids = participants
    else:
        session.add(
            GroupItem(
                group_id=group.id,
                member_id=owner.id,
                dish_id=dish.id,
                quantity=quantity,
                shared_member_ids=participants,
            )
        )
    await session.commit()
    return await get_group_snapshot(session, group.code)


async def split_all_eligible(
    session: AsyncSession,
    code: str,
) -> dict[str, Any]:
    """Split every dish currently on the table across all members who can safely eat it."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)
    if group.status != "open":
        raise GroupError("ERR_GROUP_CLOSED", "This table's order has already been placed.", 409)
    if not group.items:
        return await get_group_snapshot(session, group.code)

    dish_ids = {it.dish_id for it in group.items}
    dishes = list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
    dish_map = {d.id: d for d in dishes}
    rest_ids = {d.restaurant_id for d in dishes}
    rests = list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))).all())
    rest_map = {r.id: r for r in rests}
    sorted_members = sorted(group.members, key=lambda m: m.joined_at)

    for item in group.items:
        dish = dish_map.get(item.dish_id)
        rest = rest_map.get(dish.restaurant_id) if dish else None
        if dish is None or rest is None:
            continue
        eligible = [
            m.id
            for m in sorted_members
            if _short_safety_tag(
                profile_diet=m.diet,
                profile_allergens=list(m.allergens),
                dish=dish,
                restaurant=rest,
            )[0]
        ]
        if eligible:
            item.shared_member_ids = eligible

    await session.commit()
    return await get_group_snapshot(session, group.code)


async def update_group_item(
    session: AsyncSession,
    code: str,
    item_id: str,
    *,
    quantity: int | None = None,
    shared_member_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Update quantity or split ('contri') contributors on a table dish (safety-checked)."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)
    if group.status != "open":
        raise GroupError("ERR_GROUP_CLOSED", "This table's order has already been placed.", 409)

    item = next((it for it in group.items if it.id == item_id), None)
    if item is None:
        raise GroupError("ERR_ITEM_NOT_FOUND", "That dish is no longer on the table.", 404)

    if quantity is not None and quantity <= 0:
        await session.delete(item)
        await session.flush()
        remaining = [it for it in group.items if it.id != item.id]
        if not remaining:
            group.restaurant_id = None
        else:
            first_dish = await session.get(Dish, remaining[0].dish_id)
            group.restaurant_id = first_dish.restaurant_id if first_dish else None
        await session.commit()
        return await get_group_snapshot(session, group.code)

    if shared_member_ids is not None:
        member_map = {m.id: m for m in group.members}
        dedup_ids: list[str] = []
        for mid in shared_member_ids:
            if mid not in member_map:
                raise GroupError(
                    "ERR_MEMBER_NOT_FOUND", "One of the selected friends isn't at this table.", 404
                )
            if mid not in dedup_ids:
                dedup_ids.append(mid)
        if not dedup_ids:
            raise GroupError(
                "ERR_EMPTY_SPLIT", "At least one person needs to pay for this dish.", 400
            )

        dish = await session.get(Dish, item.dish_id)
        restaurant = await session.get(Restaurant, dish.restaurant_id) if dish else None
        if dish is None or restaurant is None:
            raise GroupError("ERR_DISH_NOT_FOUND", "That dish is no longer available.", 404)

        for pid in dedup_ids:
            person = member_map[pid]
            allowed, error_code, human_reason = _short_safety_tag(
                profile_diet=person.diet,
                profile_allergens=list(person.allergens),
                dish=dish,
                restaurant=restaurant,
            )
            if not allowed:
                raise GroupError(
                    error_code or "ERR_POLICY_BLOCKED",
                    f"Can't split with {person.display_name}: {human_reason}",
                    409,
                )
        item.shared_member_ids = dedup_ids

    if quantity is not None:
        item.quantity = min(50, quantity)

    await session.commit()
    return await get_group_snapshot(session, group.code)


async def remove_group_item(
    session: AsyncSession,
    code: str,
    item_id: str,
) -> dict[str, Any]:
    """Remove a dish from the group table; unlocks kitchen choice if table becomes empty."""
    return await update_group_item(session, code, item_id, quantity=0)


async def clear_group_items(
    session: AsyncSession,
    code: str,
    host: User,
) -> dict[str, Any]:
    """Host-only clear to wipe the table and start fresh."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)
    if group.host_user_id != host.id:
        raise GroupError("ERR_HOST_ONLY", "Only the table host can clear the order.", 403)
    if group.status != "open":
        raise GroupError("ERR_GROUP_CLOSED", "This table's order has already been placed.", 409)

    await session.execute(delete(GroupItem).where(GroupItem.group_id == group.id))
    group.restaurant_id = None
    await session.commit()
    return await get_group_snapshot(session, group.code, viewer_user_id=host.id)


async def checkout_group_order(
    session: AsyncSession,
    code: str,
    host: User,
    *,
    high_value_confirmed: bool = False,
) -> dict[str, Any]:
    """Host places one order per kitchen after re-checking EVERY contributor's safety rules."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)
    if group.host_user_id != host.id:
        raise GroupError("ERR_HOST_ONLY", "Only the table host can place the group order.", 403)
    if group.status != "open":
        raise GroupError("ERR_GROUP_CLOSED", "This table's order has already been placed.", 409)
    if not group.items:
        raise GroupError("ERR_EMPTY_CART", "Add at least one dish before placing the order.", 400)

    member_map = {m.id: m for m in group.members}
    sorted_members = sorted(group.members, key=lambda x: x.joined_at)
    ordered_member_ids = [m.id for m in sorted_members]
    dish_ids = {item.dish_id for item in group.items}
    dishes = list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
    dish_map = {d.id: d for d in dishes}
    rest_ids = {d.restaurant_id for d in dishes}
    rests = list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))).all())
    rest_map = {r.id: r for r in rests}

    # Partition items by kitchen and re-verify safety + calculate exact split summary.
    by_restaurant: dict[str, list[GroupItem]] = {}
    own_totals: dict[str, int] = {m.id: 0 for m in sorted_members}
    shared_totals: dict[str, int] = {m.id: 0 for m in sorted_members}
    item_splits_meta: list[dict[str, Any]] = []
    combined_subtotal = 0

    for item in sorted(group.items, key=lambda i: i.created_at):
        dish = dish_map.get(item.dish_id)
        rest = rest_map.get(dish.restaurant_id) if dish else None
        if dish is None or rest is None:
            raise GroupError("ERR_DISH_NOT_FOUND", "A dish on this table is no longer available.", 404)
        if not rest.is_open:
            raise GroupError("ERR_RESTAURANT_CLOSED", f"{rest.name} is currently closed.", 409)

        participants = _resolve_participants(item, member_map, ordered_member_ids)
        for pid in participants:
            person = member_map[pid]
            ok, err_code, human_reason = _short_safety_tag(
                profile_diet=person.diet,
                profile_allergens=list(person.allergens),
                dish=dish,
                restaurant=rest,
            )
            if not ok:
                raise GroupError(
                    err_code or "ERR_POLICY_BLOCKED",
                    f"Blocked for {person.display_name}: {human_reason}",
                    409,
                )

        line_total = dish.price * item.quantity
        combined_subtotal += line_total
        shares = _split_amount_exactly(line_total, participants)
        is_shared = len(participants) > 1
        for pid, amt in shares.items():
            if is_shared:
                shared_totals[pid] = shared_totals.get(pid, 0) + amt
            else:
                own_totals[pid] = own_totals.get(pid, 0) + amt

        item_splits_meta.append(
            {
                "restaurant_id": rest.id,
                "restaurant_name": rest.name,
                "dish_name": dish.name,
                "quantity": item.quantity,
                "line_total": line_total,
                "is_shared": is_shared,
                "shared_with": [
                    {
                        "display_name": member_map[pid].display_name,
                        "share_amount": shares[pid],
                    }
                    for pid in participants
                ],
            }
        )
        by_restaurant.setdefault(rest.id, []).append(item)

    profile = host.profile
    kitchen_plans: list[tuple[Restaurant, int, int, list[dict[str, Any]]]] = []
    for rid, r_items in by_restaurant.items():
        rest = rest_map[rid]
        agg_qty: dict[str, int] = {}
        prep_times: list[int] = []
        r_subtotal = 0
        for it in r_items:
            dish = dish_map[it.dish_id]
            agg_qty[dish.id] = agg_qty.get(dish.id, 0) + it.quantity
            prep_times.append(dish.prep_minutes)
            r_subtotal += dish.price * it.quantity
        dist_km, eta = compute_cart_eta(
            profile.lat, profile.lng, rest.lat, rest.lng, prep_times
        )
        serviceability = evaluate_delivery_serviceability(
            profile_city=profile.city,
            restaurant_city=rest.city,
            distance_km=dist_km,
            estimated_eta_minutes=eta,
            restaurant_label=rest.name,
        )
        if not serviceability.allowed:
            raise GroupError(
                serviceability.error_code or "ERR_OUT_OF_DELIVERY_RANGE",
                _clean_human_reason(serviceability.reason),
                409,
            )
        snapshot_items = [
            {
                "dish_id": did,
                "name": dish_map[did].name,
                "unit_price": dish_map[did].price,
                "quantity": qty,
            }
            for did, qty in sorted(agg_qty.items())
        ]
        kitchen_plans.append((rest, r_subtotal, eta, snapshot_items))

    combined_delivery = DELIVERY_FEE * len(kitchen_plans)
    combined_total = combined_subtotal + combined_delivery
    if combined_total > HIGH_VALUE_THRESHOLD and not high_value_confirmed:
        raise GroupError(
            "ERR_HIGH_VALUE_CONFIRM_REQUIRED",
            f"This group order is ₹{combined_total} (over ₹{HIGH_VALUE_THRESHOLD}). Please confirm once more to place it.",
            409,
        )

    members_meta = [
        {
            "display_name": m.display_name,
            "is_host": m.user_id == group.host_user_id,
            "own_total": own_totals.get(m.id, 0),
            "shared_total": shared_totals.get(m.id, 0),
            "amount_due": own_totals.get(m.id, 0) + shared_totals.get(m.id, 0),
        }
        for m in sorted_members
    ]

    now = datetime.now(UTC)
    created_order_ids: list[str] = []
    for rest, r_subtotal, eta, snapshot_items in kitchen_plans:
        r_total = r_subtotal + DELIVERY_FEE
        confirmation_id = generate_confirmation_id()
        cart_hash = compute_cart_hash(
            host.id,
            rest.id,
            snapshot_items,
            profile.address,
            r_total,
        )
        confirmation = Confirmation(
            id=confirmation_id,
            user_id=host.id,
            restaurant_id=rest.id,
            cart_hash=cart_hash,
            items_snapshot=snapshot_items,
            subtotal=r_subtotal,
            delivery_fee=DELIVERY_FEE,
            total=r_total,
            requires_high_value_reconfirm=combined_total > HIGH_VALUE_THRESHOLD,
            expires_at=now + timedelta(minutes=CONFIRMATION_TTL_MINUTES),
            used_at=now,
            created_at=now,
        )
        session.add(confirmation)
        await session.flush()

        order_id = f"ord_{secrets.token_hex(6)}"
        r_splits = [s for s in item_splits_meta if s["restaurant_id"] == rest.id]
        group_meta = {
            "is_group": True,
            "code": group.code,
            "kitchen_count": len(kitchen_plans),
            "combined_total": combined_total,
            "members": members_meta,
            "item_splits": r_splits,
        }
        order = Order(
            id=order_id,
            user_id=host.id,
            restaurant_id=rest.id,
            confirmation_id=confirmation_id,
            delivery_address=profile.address,
            subtotal=r_subtotal,
            delivery_fee=DELIVERY_FEE,
            total=r_total,
            estimated_eta_minutes=eta,
            group_meta=group_meta,
            placed_at=now,
            items=[
                OrderItem(
                    dish_id=it["dish_id"],
                    dish_name_snapshot=it["name"],
                    unit_price=it["unit_price"],
                    quantity=it["quantity"],
                )
                for it in snapshot_items
            ],
        )
        session.add(order)
        created_order_ids.append(order_id)

    group.status = "ordered"
    group.order_id = created_order_ids[0]
    group.order_ids = created_order_ids
    group.restaurant_id = kitchen_plans[0][0].id
    await session.commit()

    return await get_group_snapshot(session, group.code, viewer_user_id=host.id)


async def get_group_live_orders(session: AsyncSession, code: str) -> list[dict[str, Any]]:
    """Return privacy-safe live order tracker data for every order placed by this table."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)

    order_ids = list(group.order_ids or [])
    if not order_ids and group.order_id:
        order_ids = [group.order_id]
    if not order_ids:
        return []

    stmt = (
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.id.in_(order_ids))
        .execution_options(populate_existing=True)
    )
    orders = list((await session.scalars(stmt)).all())
    if not orders:
        return []
    rest_ids = {o.restaurant_id for o in orders}
    rests = list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))).all())
    rest_map = {r.id: r.name for r in rests}

    out: list[dict[str, Any]] = []
    for order in sorted(orders, key=lambda o: o.placed_at):
        lifecycle = compute_order_lifecycle(
            placed_at=order.placed_at,
            cancelled_at=order.cancelled_at,
        )
        out.append(
            {
                "order_id": order.id,
                "restaurant_id": order.restaurant_id,
                "restaurant_name": rest_map.get(order.restaurant_id, "Kitchen"),
                "subtotal": order.subtotal,
                "delivery_fee": order.delivery_fee,
                "total": order.total,
                "estimated_eta_minutes": order.estimated_eta_minutes,
                "status": lifecycle.status,
                "placed_at": order.placed_at.isoformat(),
                "items": [
                    {
                        "name": it.dish_name_snapshot,
                        "quantity": it.quantity,
                        "line_total": it.unit_price * it.quantity,
                    }
                    for it in sorted(order.items, key=lambda x: x.dish_id)
                ],
                "timeline": [
                    {
                        "status": ev.status,
                        "timestamp": ev.timestamp.isoformat(),
                        "state": ev.state,
                    }
                    for ev in lifecycle.timeline
                ],
            }
        )
    return out


async def list_user_groups(session: AsyncSession, user_id: str) -> list[dict[str, Any]]:
    """List group tables hosted OR joined by ``user_id`` (most recently updated first)."""
    hosted_ids = select(GroupSession.id).where(GroupSession.host_user_id == user_id)
    joined_ids = select(GroupMember.group_id).where(GroupMember.user_id == user_id)
    stmt = (
        select(GroupSession)
        .options(selectinload(GroupSession.members), selectinload(GroupSession.items))
        .where(GroupSession.id.in_(hosted_ids.union(joined_ids)))
        .order_by(GroupSession.updated_at.desc())
        .limit(40)
    )
    groups = list((await session.scalars(stmt)).all())
    if not groups:
        return []

    all_dish_ids = {it.dish_id for g in groups for it in g.items}
    dishes = (
        list((await session.scalars(select(Dish).where(Dish.id.in_(all_dish_ids)))).all())
        if all_dish_ids
        else []
    )
    dish_map = {d.id: d for d in dishes}
    all_rest_ids = {d.restaurant_id for d in dishes}
    all_rest_ids.update(g.restaurant_id for g in groups if g.restaurant_id)
    rests = (
        list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(all_rest_ids)))).all())
        if all_rest_ids
        else []
    )
    rest_map = {r.id: r.name for r in rests}

    out: list[dict[str, Any]] = []
    for g in groups:
        kitchen_ids: list[str] = []
        subtotal = 0
        item_count = 0
        for it in g.items:
            dish = dish_map.get(it.dish_id)
            if dish is None:
                continue
            subtotal += dish.price * it.quantity
            item_count += it.quantity
            if dish.restaurant_id not in kitchen_ids:
                kitchen_ids.append(dish.restaurant_id)
        if not kitchen_ids and g.restaurant_id:
            kitchen_ids.append(g.restaurant_id)

        if not kitchen_ids:
            kitchen_label: str | None = None
        elif len(kitchen_ids) == 1:
            kitchen_label = rest_map.get(kitchen_ids[0], "Kitchen")
        else:
            first_name = rest_map.get(kitchen_ids[0], "Kitchen")
            kitchen_label = f"{first_name} +{len(kitchen_ids) - 1} more"

        delivery_fee = DELIVERY_FEE * len(kitchen_ids) if subtotal > 0 else 0
        out.append(
            {
                "id": g.id,
                "code": g.code,
                "city": g.city,
                "status": g.status,
                "is_host": g.host_user_id == user_id,
                "member_count": len(g.members),
                "item_count": item_count,
                "restaurant_name": kitchen_label,
                "kitchen_count": len(kitchen_ids),
                "grand_total": subtotal + delivery_fee,
                "order_ids": list(g.order_ids or ([g.order_id] if g.order_id else [])),
                "updated_at": g.updated_at.isoformat(),
            }
        )
    return out


async def get_group_snapshot(
    session: AsyncSession,
    code: str,
    *,
    viewer_user_id: str | None = None,
) -> dict[str, Any]:
    """Return full group table state with multi-kitchen breakdown & own/contri split bill."""
    group = await _load_group_with_relations(session, code)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", "We couldn't find a table with that code.", 404)

    dish_ids = {item.dish_id for item in group.items}
    dishes = (
        list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
        if dish_ids
        else []
    )
    dish_map = {d.id: d for d in dishes}
    rest_ids = {d.restaurant_id for d in dishes}
    if group.restaurant_id:
        rest_ids.add(group.restaurant_id)
    rests = (
        list((await session.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))).all())
        if rest_ids
        else []
    )
    rest_map = {r.id: r for r in rests}

    sorted_members = sorted(group.members, key=lambda m: m.joined_at)
    ordered_member_ids = [m.id for m in sorted_members]
    member_map = {m.id: m for m in sorted_members}

    own_totals: dict[str, int] = {m.id: 0 for m in sorted_members}
    shared_totals: dict[str, int] = {m.id: 0 for m in sorted_members}
    kitchen_agg: dict[str, dict[str, Any]] = {}
    items_out: list[dict[str, Any]] = []
    subtotal = 0

    for item in sorted(group.items, key=lambda i: i.created_at):
        dish = dish_map.get(item.dish_id)
        owner = member_map.get(item.member_id)
        rest = rest_map.get(dish.restaurant_id) if dish else None
        if dish is None or owner is None or rest is None:
            continue

        participants = _resolve_participants(item, member_map, ordered_member_ids)
        if not participants:
            participants = [owner.id]
        line_total = dish.price * item.quantity
        subtotal += line_total
        shares = _split_amount_exactly(line_total, participants)
        is_shared = len(participants) > 1
        for pid, amount in shares.items():
            if is_shared:
                shared_totals[pid] = shared_totals.get(pid, 0) + amount
            else:
                own_totals[pid] = own_totals.get(pid, 0) + amount

        k_entry = kitchen_agg.setdefault(
            rest.id,
            {
                "restaurant_id": rest.id,
                "restaurant_name": rest.name,
                "item_count": 0,
                "subtotal": 0,
            },
        )
        k_entry["item_count"] += item.quantity
        k_entry["subtotal"] += line_total

        member_eligibility: dict[str, dict[str, Any]] = {}
        for m in sorted_members:
            ok, _c, why = _short_safety_tag(
                profile_diet=m.diet,
                profile_allergens=list(m.allergens),
                dish=dish,
                restaurant=rest,
            )
            member_eligibility[m.id] = {"safe": ok, "reason": why}

        items_out.append(
            {
                "id": item.id,
                "member_id": owner.id,
                "member_name": owner.display_name,
                "restaurant_id": rest.id,
                "restaurant_name": rest.name,
                "dish_id": dish.id,
                "dish_name": dish.name,
                "unit_price": dish.price,
                "quantity": item.quantity,
                "line_total": line_total,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "spice_level": dish.spice_level,
                "allergens": list(dish.allergens),
                "is_shared": is_shared,
                "shared_with": [
                    {
                        "member_id": pid,
                        "display_name": member_map[pid].display_name,
                        "share_amount": shares[pid],
                    }
                    for pid in participants
                ],
                "member_eligibility": member_eligibility,
            }
        )

    primary_rest = rest_map.get(group.restaurant_id) if group.restaurant_id else None
    host_member = next((m for m in sorted_members if m.user_id == group.host_user_id), None)
    order_ids = list(group.order_ids or [])
    if not order_ids and group.order_id:
        order_ids = [group.order_id]

    members_out = [
        {
            "id": m.id,
            "display_name": m.display_name,
            "diet": m.diet,
            "allergens": list(m.allergens),
            "is_host": m.user_id == group.host_user_id,
            "own_total": own_totals.get(m.id, 0),
            "shared_total": shared_totals.get(m.id, 0),
            "amount_due": own_totals.get(m.id, 0) + shared_totals.get(m.id, 0),
        }
        for m in sorted_members
    ]

    delivery_fee = DELIVERY_FEE * len(kitchen_agg) if subtotal > 0 else 0
    return {
        "id": group.id,
        "code": group.code,
        "city": group.city,
        "status": group.status,
        "order_id": group.order_id,
        "order_ids": order_ids,
        "restaurant_id": primary_rest.id if primary_rest else None,
        "restaurant_name": primary_rest.name if primary_rest else None,
        "kitchens": list(kitchen_agg.values()),
        "host_member_id": host_member.id if host_member else None,
        "host_name": host_member.display_name if host_member else "Host",
        "viewer_is_host": bool(viewer_user_id and viewer_user_id == group.host_user_id),
        "members": members_out,
        "items": items_out,
        "subtotal": subtotal,
        "delivery_fee": delivery_fee,
        "grand_total": subtotal + delivery_fee,
    }
