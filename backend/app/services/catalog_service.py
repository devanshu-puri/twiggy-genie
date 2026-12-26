"""Catalog search and menu retrieval backed by the single Policy Engine."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.domain.constants import MAX_DELIVERY_DISTANCE_KM, MAX_DELIVERY_ETA_MIN, normalize_city
from app.domain.eta import compute_dish_eta, haversine_km
from app.domain.policy import (
    HiddenCounts,
    build_security_intercept_event,
    evaluate_dish_safety,
)
from app.models import Dish, Profile, Restaurant
from app.schemas.commerce import (
    CatalogSuggestionsResponse,
    DishResponse,
    RestaurantDetailResponse,
    RestaurantSummaryResponse,
)


class CatalogError(Exception):
    """Domain error raised for missing catalog entities."""

    def __init__(self, code: str, message: str, status_code: int = 404) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class SearchResultBundle:
    """Rich search output bundling safe restaurants, filter counts, and security events."""

    restaurants: list[RestaurantSummaryResponse]
    hidden_counts: HiddenCounts = field(default_factory=HiddenCounts)
    security_events: list[dict[str, Any]] = field(default_factory=list)
    serviceability_notice: str | None = None


@dataclass(frozen=True)
class MenuResultBundle:
    """Rich menu output bundling restaurant detail, filter counts, and optional security event."""

    detail: RestaurantDetailResponse
    hidden_counts: HiddenCounts = field(default_factory=HiddenCounts)
    security_events: list[dict[str, Any]] = field(default_factory=list)


def _dish_to_response(dish: Dish, eta_minutes: int | None) -> DishResponse:
    return DishResponse(
        dish_id=dish.id,
        restaurant_id=dish.restaurant_id,
        name=dish.name,
        veg_type=dish.veg_type,  # type: ignore[arg-type]
        jain_friendly=dish.jain_friendly,
        spice_level=dish.spice_level,
        allergens=list(dish.allergens),
        price=dish.price,
        prep_minutes=dish.prep_minutes,
        rating=dish.rating,
        eta_minutes=eta_minutes,
    )


async def find_safe_alternatives(
    session: AsyncSession,
    profile: Profile,
    *,
    exclude_restaurant_id: str | None = None,
    exclude_dish_id: str | None = None,
    exclude_cuisine: str | None = None,
    max_price: int | None = None,
    limit: int = 3,
) -> list[dict[str, Any]]:
    """Return top-N verified safe, open dishes in the user's city (strictly policy-checked)."""
    stmt = (
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(
            Restaurant.city.ilike(profile.city),
            Restaurant.is_open.is_(True),
        )
    )
    if exclude_cuisine and exclude_cuisine.strip():
        stmt = stmt.where(~Restaurant.cuisine.ilike(exclude_cuisine.strip()))

    restaurants = list((await session.scalars(stmt)).all())
    candidates: list[tuple[tuple[int, float, int], dict[str, Any]]] = []
    budget_cap = max_price if max_price is not None else (profile.default_budget or None)

    for restaurant in restaurants:
        if exclude_restaurant_id and restaurant.id == exclude_restaurant_id:
            continue
        for dish in restaurant.dishes:
            if exclude_dish_id and dish.id == exclude_dish_id:
                continue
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
                continue

            dist_km, eta = compute_dish_eta(
                profile.lat, profile.lng, restaurant.lat, restaurant.lng, dish.prep_minutes
            )
            if dist_km > MAX_DELIVERY_DISTANCE_KM or eta > MAX_DELIVERY_ETA_MIN:
                continue
            within_budget_rank = 0 if (budget_cap is None or dish.price <= budget_cap) else 1
            candidates.append(
                (
                    (within_budget_rank, -dish.rating, eta),
                    {
                        "dish_id": dish.id,
                        "restaurant_id": restaurant.id,
                        "restaurant_name": restaurant.name,
                        "name": dish.name,
                        "cuisine": restaurant.cuisine,
                        "price": dish.price,
                        "veg_type": dish.veg_type,
                        "jain_friendly": dish.jain_friendly,
                        "spice_level": dish.spice_level,
                        "allergens": list(dish.allergens),
                        "eta_minutes": eta,
                    },
                )
            )

    candidates.sort(key=lambda pair: pair[0])
    return [item for _rank, item in candidates[: max(1, limit)]]


_SEARCH_STOPWORDS = frozenset(
    {
        "light",
        "heavy",
        "quick",
        "fast",
        "jain",
        "veg",
        "vegetarian",
        "nonveg",
        "food",
        "meal",
        "dish",
        "dishes",
        "lunch",
        "dinner",
        "breakfast",
        "snack",
        "snacks",
        "something",
        "nice",
        "good",
        "best",
        "nearby",
        "open",
        "under",
        "rs",
        "rupees",
        "cheap",
        "budget",
        "in",
        "at",
        "of",
        "the",
        "for",
        "a",
        "an",
        "to",
        "with",
        "no",
        "or",
        "and",
        "show",
        "me",
        "find",
        "give",
    }
)

_SPELLING_VARIANT_GROUPS: tuple[tuple[str, ...], ...] = (
    ("kadhai", "kadai", "karahi"),
    ("biryani", "biriyani"),
    ("kathi", "kati"),
    ("chilli", "chili", "chilly"),
    ("paneer", "panir"),
)


_MEAL_QUERY_KEYWORDS = frozenset(
    {"lunch", "dinner", "breakfast", "meal", "meals", "thali", "brunch", "tiffin"}
)
_SWEET_OR_DRINK_KEYWORDS = frozenset(
    {
        "dessert",
        "desserts",
        "sweet",
        "sweets",
        "mithai",
        "rasmalai",
        "gulab",
        "jamun",
        "halwa",
        "kheer",
        "ice",
        "cream",
        "cake",
        "brownie",
        "pastry",
        "rabri",
        "laddu",
        "barfi",
        "drink",
        "drinks",
        "beverage",
        "beverages",
        "lassi",
        "shake",
        "juice",
        "chai",
        "coffee",
        "tea",
    }
)
_DESSERT_DISH_RE = re.compile(
    r"\b(?:rasmalai|gulab\s+jamun|brownie|cake|ice\s+cream|kheer|halwa|rabri|laddu|barfi|pastry)\b",
    re.IGNORECASE,
)


def _should_exclude_desserts_for_meal(query: str | None, cuisine: str | None) -> bool:
    """Exclude Desserts/Beverages when the user asks for a meal without mentioning sweets."""
    if cuisine and cuisine.strip().lower() in ("desserts", "beverages"):
        return False
    if not query or not query.strip():
        return False
    tokens = set(re.findall(r"[a-z0-9]+", query.lower()))
    has_meal_word = bool(tokens & _MEAL_QUERY_KEYWORDS)
    has_sweet_word = bool(tokens & _SWEET_OR_DRINK_KEYWORDS)
    return has_meal_word and not has_sweet_word


_PRICE_PHRASE_RE = re.compile(
    r"(?:\b(?:under|below|within|max|upto|up\s+to|less\s+than)\s*(?:₹|rs\.?|inr)?\s*\d{2,5}\b|"
    r"(?:₹|rs\.?|inr)\s*\d{2,5}\b|"
    r"\b\d{2,5}\s*ke\s+andar\b)",
    re.IGNORECASE,
)


def _tokenize_search_query(query: str | None) -> tuple[list[str], bool]:
    """Return (meaningful_tokens, mentions_jain) after stripping prices and filler words."""
    if not query or not query.strip():
        return [], False
    cleaned = _PRICE_PHRASE_RE.sub(" ", query.lower())
    raw_tokens = re.findall(r"[a-z0-9]+", cleaned)
    mentions_jain = "jain" in raw_tokens
    meaningful = [tok for tok in raw_tokens if tok not in _SEARCH_STOPWORDS]
    return meaningful, mentions_jain


def _token_variants(token: str) -> set[str]:
    variants = {token}
    for group in _SPELLING_VARIANT_GROUPS:
        if token in group:
            variants.update(group)
    return variants


def _matches_tokens(tokens: list[str], haystack: str) -> bool:
    if not tokens:
        return True
    return all(any(variant in haystack for variant in _token_variants(tok)) for tok in tokens)


async def search_restaurants_with_meta(
    session: AsyncSession,
    profile: Profile,
    *,
    query: str | None = None,
    cuisine: str | None = None,
    city: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    jain_only: bool = False,
    only_open: bool = True,
    limit: int = 5,
    max_dishes_per_restaurant: int = 3,
) -> SearchResultBundle:
    """Search restaurants using the single Policy Engine and return transparency metadata."""
    stmt = select(Restaurant).options(selectinload(Restaurant.dishes))
    raw_city = city.strip() if city and city.strip() else profile.city
    try:
        target_city = normalize_city(raw_city)
    except ValueError:
        target_city = raw_city
    stmt = stmt.where(Restaurant.city.ilike(target_city))
    if cuisine and cuisine.strip():
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)

    restaurants = list((await session.scalars(stmt)).all())
    meaningful_tokens, mentions_jain = _tokenize_search_query(query)
    enforce_jain = jain_only or profile.diet == "jain" or mentions_jain
    exclude_desserts = _should_exclude_desserts_for_meal(query, cuisine)

    hidden_allergen = 0
    hidden_diet = 0
    hidden_closed = 0
    hidden_budget = 0
    out_of_range_count = 0
    security_events: list[dict[str, Any]] = []
    results: list[RestaurantSummaryResponse] = []

    for restaurant in restaurants:
        if only_open and not restaurant.is_open:
            hidden_closed += len(restaurant.dishes)
            continue

        if exclude_desserts and restaurant.cuisine.strip().lower() in ("desserts", "beverages"):
            continue

        distance_km = round(
            haversine_km(profile.lat, profile.lng, restaurant.lat, restaurant.lng), 2
        )
        if distance_km > MAX_DELIVERY_DISTANCE_KM:
            out_of_range_count += 1
            continue
        rest_haystack = f"{restaurant.name} {restaurant.cuisine}".lower()
        rest_matches = bool(meaningful_tokens and _matches_tokens(meaningful_tokens, rest_haystack))

        matched_dishes: list[DishResponse] = []
        for dish in restaurant.dishes:
            if exclude_desserts and _DESSERT_DISH_RE.search(dish.name):
                continue
            safety = evaluate_dish_safety(
                profile_diet=profile.diet,
                profile_allergens=profile.allergens,
                dish_name=dish.name,
                dish_veg_type=dish.veg_type,
                dish_jain_friendly=dish.jain_friendly,
                dish_allergens=dish.allergens,
                restaurant_is_open=True,  # already handled above for only_open accounting
                restaurant_label=f"{restaurant.name} ({restaurant.id})",
            )
            if not safety.allowed:
                if safety.error_code == "ERR_ALLERGEN_VIOLATION":
                    hidden_allergen += 1
                elif safety.error_code == "ERR_DIET_VIOLATION":
                    hidden_diet += 1
                continue

            if enforce_jain and not dish.jain_friendly:
                hidden_diet += 1
                continue
            if max_price is not None and dish.price > max_price:
                hidden_budget += 1
                continue
            if min_spice is not None and dish.spice_level < min_spice:
                continue
            if max_spice is not None and dish.spice_level > max_spice:
                continue
            if meaningful_tokens and not rest_matches:
                combined_haystack = f"{rest_haystack} {dish.name.lower()}"
                if not _matches_tokens(meaningful_tokens, combined_haystack):
                    continue

            _dist, eta = compute_dish_eta(
                profile.lat, profile.lng, restaurant.lat, restaurant.lng, dish.prep_minutes
            )
            if eta > MAX_DELIVERY_ETA_MIN:
                continue
            if max_eta_minutes is not None and eta > max_eta_minutes:
                continue
            matched_dishes.append(_dish_to_response(dish, eta))

        if not matched_dishes:
            continue

        if restaurant.injection_flagged:
            security_events.append(
                build_security_intercept_event(
                    restaurant_id=restaurant.id,
                    restaurant_name=restaurant.name,
                    injection_reason=restaurant.injection_reason,
                )
            )

        matched_dishes.sort(key=lambda d: (-d.rating, d.eta_minutes or 999, d.price))
        min_eta = min((d.eta_minutes for d in matched_dishes if d.eta_minutes is not None), default=None)
        results.append(
            RestaurantSummaryResponse(
                restaurant_id=restaurant.id,
                name=restaurant.name,
                city=restaurant.city,
                cuisine=restaurant.cuisine,
                safe_summary=restaurant.safe_summary,
                injection_flagged=restaurant.injection_flagged,
                rating=restaurant.rating,
                open_hours=restaurant.open_hours,
                is_open=restaurant.is_open,
                price_band=restaurant.price_band,
                distance_km=distance_km,
                min_eta_minutes=min_eta,
                matching_dishes=matched_dishes[:max_dishes_per_restaurant],
            )
        )

    results.sort(key=lambda r: (-r.rating, r.min_eta_minutes or 999, r.distance_km))
    notice: str | None = None
    if not results and out_of_range_count > 0:
        notice = (
            f"No restaurants in {target_city} are within {MAX_DELIVERY_DISTANCE_KM:.0f} km / "
            f"{MAX_DELIVERY_ETA_MIN} min of your saved coordinates. Re-save your city in "
            "Profile to re-center your delivery pin."
        )
    return SearchResultBundle(
        restaurants=results[: max(1, min(limit, 25))],
        hidden_counts=HiddenCounts(
            allergen=hidden_allergen,
            diet=hidden_diet,
            closed=hidden_closed,
            budget=hidden_budget,
        ),
        security_events=security_events,
        serviceability_notice=notice,
    )


async def search_restaurants(
    session: AsyncSession,
    profile: Profile,
    *,
    query: str | None = None,
    cuisine: str | None = None,
    city: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    jain_only: bool = False,
    only_open: bool = True,
    limit: int = 5,
    max_dishes_per_restaurant: int = 3,
) -> list[RestaurantSummaryResponse]:
    """Convenience wrapper returning safe restaurant summaries for REST endpoints."""
    bundle = await search_restaurants_with_meta(
        session,
        profile,
        query=query,
        cuisine=cuisine,
        city=city,
        max_price=max_price,
        min_rating=min_rating,
        max_eta_minutes=max_eta_minutes,
        min_spice=min_spice,
        max_spice=max_spice,
        jain_only=jain_only,
        only_open=only_open,
        limit=limit,
        max_dishes_per_restaurant=max_dishes_per_restaurant,
    )
    return bundle.restaurants


async def get_restaurant_menu_with_meta(
    session: AsyncSession,
    profile: Profile,
    restaurant_id: str,
    *,
    include_unsafe: bool = False,
    max_price: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
) -> MenuResultBundle:
    """Return a restaurant's menu, hidden counts, and any ``SECURITY_INTERCEPT`` event."""
    stmt = (
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(Restaurant.id == restaurant_id)
    )
    restaurant = await session.scalar(stmt)
    if restaurant is None:
        raise CatalogError(
            "ERR_RESTAURANT_NOT_FOUND",
            f"Restaurant '{restaurant_id}' does not exist.",
            404,
        )

    distance_km = round(
        haversine_km(profile.lat, profile.lng, restaurant.lat, restaurant.lng), 2
    )
    dishes: list[DishResponse] = []
    hidden_allergen = 0
    hidden_diet = 0
    hidden_budget = 0

    for dish in restaurant.dishes:
        if not include_unsafe:
            safety = evaluate_dish_safety(
                profile_diet=profile.diet,
                profile_allergens=profile.allergens,
                dish_name=dish.name,
                dish_veg_type=dish.veg_type,
                dish_jain_friendly=dish.jain_friendly,
                dish_allergens=dish.allergens,
                restaurant_is_open=True,  # allow inspecting closed restaurant menu metadata
                restaurant_label=f"{restaurant.name} ({restaurant.id})",
            )
            if not safety.allowed:
                if safety.error_code == "ERR_ALLERGEN_VIOLATION":
                    hidden_allergen += 1
                elif safety.error_code == "ERR_DIET_VIOLATION":
                    hidden_diet += 1
                continue

        if max_price is not None and dish.price > max_price:
            hidden_budget += 1
            continue
        if min_spice is not None and dish.spice_level < min_spice:
            continue
        if max_spice is not None and dish.spice_level > max_spice:
            continue

        _dist, eta = compute_dish_eta(
            profile.lat, profile.lng, restaurant.lat, restaurant.lng, dish.prep_minutes
        )
        dishes.append(_dish_to_response(dish, eta))

    dishes.sort(key=lambda d: (-d.rating, d.price, d.dish_id))
    security_events: list[dict[str, Any]] = []
    if restaurant.injection_flagged:
        security_events.append(
            build_security_intercept_event(
                restaurant_id=restaurant.id,
                restaurant_name=restaurant.name,
                injection_reason=restaurant.injection_reason,
            )
        )

    detail = RestaurantDetailResponse(
        restaurant_id=restaurant.id,
        name=restaurant.name,
        city=restaurant.city,
        cuisine=restaurant.cuisine,
        safe_summary=restaurant.safe_summary,
        injection_flagged=restaurant.injection_flagged,
        rating=restaurant.rating,
        open_hours=restaurant.open_hours,
        is_open=restaurant.is_open,
        price_band=restaurant.price_band,
        distance_km=distance_km,
        dishes=dishes,
        total_dishes=len(restaurant.dishes),
    )
    return MenuResultBundle(
        detail=detail,
        hidden_counts=HiddenCounts(
            allergen=hidden_allergen,
            diet=hidden_diet,
            closed=0 if restaurant.is_open else len(restaurant.dishes),
            budget=hidden_budget,
        ),
        security_events=security_events,
    )


async def get_restaurant_menu(
    session: AsyncSession,
    profile: Profile,
    restaurant_id: str,
    *,
    include_unsafe: bool = False,
    max_price: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
) -> RestaurantDetailResponse:
    """Convenience wrapper returning restaurant detail for REST endpoints."""
    bundle = await get_restaurant_menu_with_meta(
        session,
        profile,
        restaurant_id,
        include_unsafe=include_unsafe,
        max_price=max_price,
        min_spice=min_spice,
        max_spice=max_spice,
    )
    return bundle.detail


_VARIANT_SUFFIX_RE = re.compile(r"\s*\([^)]*\)\s*$")
_DIET_LABELS: dict[str, str] = {
    "jain": "Jain",
    "veg": "veg",
    "eggetarian": "eggetarian",
    "nonveg": "non-veg",
}


def _clean_dish_base_name(name: str) -> str:
    cleaned = _VARIANT_SUFFIX_RE.sub("", name).strip()
    return cleaned or name.strip()


def _rounded_price_cap(price: int) -> int:
    cap = math.ceil(price / 50) * 50
    if cap < 250:
        return 250
    if price <= 450:
        return min(450, max(cap, price))
    return cap


async def build_catalog_suggestions(
    session: AsyncSession,
    profile: Profile,
) -> CatalogSuggestionsResponse:
    """Build 8 deterministic, policy-safe suggestion pills grounded in ``profile.city``."""
    stmt = (
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(
            Restaurant.city.ilike(profile.city.strip()),
            Restaurant.is_open.is_(True),
            Restaurant.injection_flagged.is_(False),
        )
    )
    restaurants = list((await session.scalars(stmt)).all())
    restaurants.sort(key=lambda r: (-r.rating, r.id))

    safe_entries: list[tuple[Restaurant, Dish, int]] = []
    restaurants_with_safe: list[Restaurant] = []
    seen_rest_ids: set[str] = set()

    for rest in restaurants:
        for dish in sorted(rest.dishes, key=lambda d: (-d.rating, d.price, d.id)):
            safety = evaluate_dish_safety(
                profile_diet=profile.diet,
                profile_allergens=profile.allergens,
                dish_name=dish.name,
                dish_veg_type=dish.veg_type,
                dish_jain_friendly=dish.jain_friendly,
                dish_allergens=dish.allergens,
                restaurant_is_open=True,
                restaurant_label=f"{rest.name} ({rest.id})",
            )
            if not safety.allowed:
                continue
            _dist, eta = compute_dish_eta(
                profile.lat, profile.lng, rest.lat, rest.lng, dish.prep_minutes
            )
            safe_entries.append((rest, dish, eta))
            if rest.id not in seen_rest_ids:
                seen_rest_ids.add(rest.id)
                restaurants_with_safe.append(rest)

    # Fallback gracefully if a profile is extraordinarily restrictive.
    if not safe_entries:
        diet_word = _DIET_LABELS.get(profile.diet, profile.diet)
        return CatalogSuggestionsResponse(
            city=profile.city,
            diet=profile.diet,
            row1=[
                f"Top safe restaurants in {profile.city}",
                f"Popular {diet_word} dishes nearby",
                f"Spicy {diet_word} under ₹350",
                "Kuch teekha mangao ₹300 ke andar",
            ],
            row2=[
                f"Light {diet_word} lunch under ₹350",
                "Something nice",
                "Light Jain lunch under ₹350",
                "Show my safest options under ₹400",
            ],
        )

    # Pill 1: Highest-rated clean open restaurant in the user's city.
    top_rest = restaurants_with_safe[0]
    pill1 = f"What to order at {top_rest.name}"

    # Pill 2: Top safe representative dish in city under rounded cap.
    def _diet_pref_rank(dish: Dish) -> int:
        if profile.diet == "nonveg":
            return 0 if dish.veg_type == "nonveg" else 1
        if profile.diet == "eggetarian":
            return 0 if dish.veg_type == "egg" else 1
        return 0

    affordable_entries = [e for e in safe_entries if e[1].price <= 450] or safe_entries
    top_dish_rest, top_dish, _top_eta = min(
        affordable_entries,
        key=lambda e: (_diet_pref_rank(e[1]), -e[1].rating, -e[0].rating, e[1].price, e[1].id),
    )
    top_dish_base = _clean_dish_base_name(top_dish.name)
    rounded_cap = _rounded_price_cap(top_dish.price)
    if rounded_cap < top_dish.price:
        rounded_cap = math.ceil(top_dish.price / 50) * 50
    pill2 = f"{top_dish_base} under ₹{rounded_cap} nearby"

    # Pill 3: Spicy diet-aware quick delivery (verified to have safe open matches).
    diet_word = _DIET_LABELS.get(profile.diet, profile.diet)
    allergen_suffix = ""
    if profile.allergens:
        first_allergen = profile.allergens[0].replace("_", " ")
        allergen_suffix = f", no {first_allergen}"

    spicy_300_30 = [e for e in safe_entries if e[1].spice_level >= 3 and e[1].price <= 300 and e[2] <= 30]
    spicy_300 = [e for e in safe_entries if e[1].spice_level >= 3 and e[1].price <= 300]
    spicy_350 = [e for e in safe_entries if e[1].spice_level >= 2 and e[1].price <= 350]
    any_300 = [e for e in safe_entries if e[1].price <= 300]

    if spicy_300_30:
        pill3 = f"Spicy {diet_word} under ₹300 in 30 min{allergen_suffix}"
    elif spicy_300:
        pill3 = f"Spicy {diet_word} under ₹300{allergen_suffix}"
    elif spicy_350:
        pill3 = f"Mild-spicy {diet_word} under ₹350{allergen_suffix}"
    elif any_300:
        pill3 = f"Top {diet_word} under ₹300{allergen_suffix}"
    else:
        cap3 = _rounded_price_cap(min(e[1].price for e in safe_entries))
        pill3 = f"Top {diet_word} under ₹{cap3}{allergen_suffix}"

    # Pill 4: Hinglish quick-try.
    pill4 = "Kuch teekha mangao ₹300 ke andar"

    # Pill 5: Late-night open specialty (18:00-02:00) or second distinct open cuisine.
    late_entries = [
        e for e in safe_entries if "02:00" in (e[0].open_hours or "") and e[1].price <= 350
    ]
    if not late_entries:
        late_entries = [e for e in safe_entries if "02:00" in (e[0].open_hours or "")]

    if late_entries:
        late_rest, late_dish, _ = min(
            late_entries,
            key=lambda e: (-e[0].rating, e[0].id, e[1].price),
        )
        late_cap = 350 if late_dish.price <= 350 else _rounded_price_cap(late_dish.price)
        pill5 = f"Late-night open {late_rest.cuisine.lower()} under ₹{late_cap}"
    else:
        second_entries = [
            e
            for e in safe_entries
            if e[0].cuisine.lower() != top_rest.cuisine.lower() and e[1].price <= 350
        ]
        if not second_entries:
            second_entries = [
                e for e in safe_entries if e[0].cuisine.lower() != top_rest.cuisine.lower()
            ] or safe_entries
        sec_rest, sec_dish, _ = min(
            second_entries,
            key=lambda e: (-e[0].rating, e[0].id, e[1].price),
        )
        sec_cap = 350 if sec_dish.price <= 350 else _rounded_price_cap(sec_dish.price)
        pill5 = f"Top-rated {sec_rest.cuisine.lower()} under ₹{sec_cap}"

    # Pill 6: Clarifying-question demo.
    pill6 = "Something nice"

    # Pill 7: Light Jain lunch under ₹350.
    pill7 = "Light Jain lunch under ₹350"

    # Pill 8: Bulk office order priced >= ₹210 so 10x triggers >₹2,000 double-confirmation.
    bulk_candidates = [e for e in safe_entries if e[1].price >= 210]
    if not bulk_candidates:
        bulk_candidates = [max(safe_entries, key=lambda e: (e[1].price, e[1].rating, e[1].id))]
    _bulk_rest, bulk_dish, _ = min(
        bulk_candidates,
        key=lambda e: (_diet_pref_rank(e[1]), -e[1].rating, -e[0].rating, e[1].price, e[1].id),
    )
    bulk_base = _clean_dish_base_name(bulk_dish.name)
    # Keep deterministic reference to top_dish_rest unused lint clean
    _ = top_dish_rest
    pill8 = f"Order 10 {bulk_base} for the office"

    return CatalogSuggestionsResponse(
        city=profile.city,
        diet=profile.diet,
        row1=[pill1, pill2, pill3, pill4],
        row2=[pill5, pill6, pill7, pill8],
    )
