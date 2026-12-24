"""Group ordering rooms with per-member diet/allergen enforcement and split bill."""

from __future__ import annotations

import secrets
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.domain.constants import DIETS, normalize_city_name
from app.domain.policy import evaluate_dish_safety
from app.models import Dish, GroupItem, GroupMember, GroupSession, Profile, Restaurant, User
from app.services.catalog_service import find_safe_alternatives


class GroupError(Exception):
    """Domain error mapped cleanly to HTTP 400/404/409 responses."""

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


def _generate_group_code() -> str:
    return f"TWG-{secrets.randbelow(9000) + 1000}"


async def create_group_session(
    session: AsyncSession,
    host: User,
    *,
    restaurant_id: str | None = None,
) -> dict[str, Any]:
    """Create a new shareable group room and add the authenticated host as first member."""
    if restaurant_id:
        rest = await session.get(Restaurant, restaurant_id)
        if rest is None:
            raise GroupError("ERR_RESTAURANT_NOT_FOUND", f"Restaurant '{restaurant_id}' not found.", 404)
        if not rest.is_open:
            raise GroupError("ERR_RESTAURANT_CLOSED", f"{rest.name} is currently closed.", 409)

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
        status="open",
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
    return await get_group_snapshot(session, code)


async def join_group_session(
    session: AsyncSession,
    code: str,
    *,
    display_name: str,
    diet: str,
    allergens: list[str],
    user_id: str | None = None,
) -> dict[str, Any]:
    """Join an open group room with personal diet and allergen guardrails."""
    if diet not in DIETS:
        raise GroupError("ERR_INVALID_DIET", f"Unsupported diet '{diet}'.", 400)
    group = await session.scalar(
        select(GroupSession).where(GroupSession.code == code.strip().upper())
    )
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", f"Group '{code}' not found.", 404)

    member = GroupMember(
        group_id=group.id,
        user_id=user_id,
        display_name=display_name.strip(),
        diet=diet,
        allergens=[a.strip().lower() for a in allergens if a and a.strip()],
    )
    session.add(member)
    await session.commit()
    return await get_group_snapshot(session, group.code)


async def add_group_item(
    session: AsyncSession,
    code: str,
    *,
    member_id: str,
    dish_id: str,
    quantity: int = 1,
) -> dict[str, Any]:
    """Add a dish checked strictly against the target member's diet and allergens."""
    if quantity <= 0:
        raise GroupError("ERR_INVALID_QUANTITY", "Quantity must be >= 1.", 400)

    group = await session.scalar(
        select(GroupSession).where(GroupSession.code == code.strip().upper())
    )
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", f"Group '{code}' not found.", 404)

    member = await session.scalar(
        select(GroupMember).where(GroupMember.id == member_id, GroupMember.group_id == group.id)
    )
    if member is None:
        raise GroupError("ERR_MEMBER_NOT_FOUND", "Group member not found.", 404)

    dish = await session.get(Dish, dish_id)
    if dish is None:
        raise GroupError("ERR_DISH_NOT_FOUND", f"Dish '{dish_id}' not found.", 404)
    restaurant = await session.get(Restaurant, dish.restaurant_id)
    if restaurant is None:
        raise GroupError("ERR_RESTAURANT_NOT_FOUND", "Restaurant not found.", 404)

    # Single authoritative fail-closed safety gate checked against THIS member's profile.
    decision = evaluate_dish_safety(
        profile_diet=member.diet,
        profile_allergens=member.allergens,
        dish_name=dish.name,
        dish_veg_type=dish.veg_type,
        dish_jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        restaurant_is_open=restaurant.is_open,
        restaurant_label=f"{restaurant.name} ({restaurant.id})",
    )
    if not decision.allowed:
        temp_profile = Profile(
            user_id=member.user_id or member.id,
            diet=member.diet,
            allergens=list(member.allergens),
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
            decision.error_code or "ERR_POLICY_BLOCKED",
            f"Blocked for {member.display_name}: {decision.reason}",
            409,
            safe_alternatives=alternatives,
        )

    if group.restaurant_id and group.restaurant_id != dish.restaurant_id:
        raise GroupError(
            "ERR_DIFFERENT_RESTAURANT",
            f"This group table is locked to restaurant {group.restaurant_id}.",
            409,
        )

    group.restaurant_id = dish.restaurant_id
    session.add(
        GroupItem(
            group_id=group.id,
            member_id=member.id,
            dish_id=dish.id,
            quantity=quantity,
        )
    )
    await session.commit()
    return await get_group_snapshot(session, group.code)


async def get_group_snapshot(session: AsyncSession, code: str) -> dict[str, Any]:
    """Return full group table state with itemized per-member split bill."""
    stmt = (
        select(GroupSession)
        .options(selectinload(GroupSession.members), selectinload(GroupSession.items))
        .where(GroupSession.code == code.strip().upper())
        .execution_options(populate_existing=True)
    )
    group = await session.scalar(stmt)
    if group is None:
        raise GroupError("ERR_GROUP_NOT_FOUND", f"Group '{code}' not found.", 404)

    restaurant = await session.get(Restaurant, group.restaurant_id) if group.restaurant_id else None
    dish_ids = {item.dish_id for item in group.items}
    dishes = (
        list((await session.scalars(select(Dish).where(Dish.id.in_(dish_ids)))).all())
        if dish_ids
        else []
    )
    dish_map = {d.id: d for d in dishes}
    member_map = {m.id: m for m in group.members}

    split_totals: dict[str, int] = {m.id: 0 for m in group.members}
    items_out: list[dict[str, Any]] = []
    grand_total = 0

    for item in group.items:
        dish = dish_map.get(item.dish_id)
        member = member_map.get(item.member_id)
        if dish is None or member is None:
            continue
        line_total = dish.price * item.quantity
        grand_total += line_total
        split_totals[member.id] = split_totals.get(member.id, 0) + line_total
        items_out.append(
            {
                "id": item.id,
                "member_id": member.id,
                "member_name": member.display_name,
                "dish_id": dish.id,
                "dish_name": dish.name,
                "unit_price": dish.price,
                "quantity": item.quantity,
                "line_total": line_total,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
            }
        )

    members_out = [
        {
            "id": m.id,
            "display_name": m.display_name,
            "diet": m.diet,
            "allergens": list(m.allergens),
            "amount_due": split_totals.get(m.id, 0),
        }
        for m in group.members
    ]

    return {
        "id": group.id,
        "code": group.code,
        "status": group.status,
        "restaurant_id": restaurant.id if restaurant else None,
        "restaurant_name": restaurant.name if restaurant else None,
        "members": members_out,
        "items": items_out,
        "grand_total": grand_total,
    }
