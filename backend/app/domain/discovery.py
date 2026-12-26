"""Pure conversational food-discovery helpers: badges, multi-turn filtering, clarifications.

Zero DB or HTTP imports so every rule is fast, deterministic, and 100% unit-testable.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

# Signals that a user wants to discover/compare rather than immediately order.
_DISCOVERY_ONLY_RE = re.compile(
    r"\b(?:show|find|list|compare|options|best|nearby|suggest|recommend|trending|"
    r"which\s+restaurant|any\s+restaurant|is\s+there\s+any|what\s+to\s+order)\b",
    re.IGNORECASE,
)
_EXPLICIT_ORDER_RE = re.compile(
    r"\b(?:order|buy|place\s+(?:an?\s+|the\s+)?order|add\s+to\s+cart|"
    r"get\s+me\s+\d+|pack\s+\d+|\d+\s*x\s+[a-z]+)\b",
    re.IGNORECASE,
)

# Ambiguous/underspecified query signals.
_VAGUE_QUERY_RE = re.compile(
    r"^\s*(?:something\s+(?:nice|good|tasty|light|quick|spicy)|"
    r"surprise\s+me|kuch\s+(?:acha|badiya|tasty|accha)|"
    r"what\s+should\s+i\s+(?:eat|order)|hungry|food\s+ideas|make\s+it\s+two|add\s+extra|"
    r"suggest\s+something|recommend\s+something)\s*[?.!]*\s*$",
    re.IGNORECASE,
)

# Multi-turn refinement extractors.
_MIN_RATING_RE = re.compile(
    r"(?:only\s+|min(?:imum)?\s+|above\s+|at\s+least\s+)?([1-5](?:\.\d+)?)\s*(?:\+|stars?|rating|and\s+above)",
    re.IGNORECASE,
)
_MAX_PRICE_RE = re.compile(
    r"(?:under|below|max|within|less\s+than|upto|up\s+to|₹|rs\.?|inr)\s*(\d{2,5})",
    re.IGNORECASE,
)
_MAX_DIST_RE = re.compile(
    r"(?:within|under|less\s+than|nearer\s+than)\s*(\d+(?:\.\d+)?)\s*km",
    re.IGNORECASE,
)
_LOWEST_PRICE_RE = re.compile(
    r"\b(?:lowest\s+price|cheapest|budget\s+first|sort\s+by\s+price|low\s+to\s+high|price\s+low)\b",
    re.IGNORECASE,
)
_HIGHEST_RATED_RE = re.compile(
    r"\b(?:highest\s+rated|top\s+rated|best\s+rated|rating\s+first|high\s+to\s+low)\b",
    re.IGNORECASE,
)
_REFINEMENT_HINT_RE = re.compile(
    r"\b(?:only|filter|narrow|cheapest|lowest\s+price|highest\s+rated|top\s+rated|"
    r"above\s+[1-5]|sort\s+by|rating)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class RefinementCriteria:
    """Parsed multi-turn filter/sort intent applied to active search results."""

    is_refinement: bool = False
    min_rating: float | None = None
    max_price: int | None = None
    max_distance_km: float | None = None
    sort_by: str | None = None  # "lowest_price" | "highest_rated" | "nearest" | None


@dataclass(frozen=True)
class RefinementResult:
    """Result of applying ``RefinementCriteria`` to a previous card list."""

    cards: list[dict[str, Any]]
    dropped_count: int
    explanation: str


@dataclass(frozen=True)
class ClarificationPrompt:
    """Follow-up question + clickable quick-reply chips for ambiguous requests."""

    question: str
    quick_replies: list[str] = field(default_factory=list)


def flatten_search_results(
    restaurants: list[dict[str, Any]],
    *,
    max_cards: int = 8,
) -> list[dict[str, Any]]:
    """Flatten ``search_restaurants`` tool output into carousel cards with dynamic badges."""
    cards: list[dict[str, Any]] = []
    for rest in restaurants:
        dishes = rest.get("matching_dishes") or []
        if not dishes:
            continue
        top_dish = dishes[0]
        spice = int(top_dish.get("spice_level") or 0)
        spice_label = "No spice" if spice == 0 else ("Mild" if spice <= 2 else "Spicy")
        veg_type = str(top_dish.get("veg_type") or "veg")
        jain_tag = " · Jain" if top_dish.get("jain_friendly") else ""
        highlight = (
            f"{rest.get('cuisine', '')} · {veg_type.capitalize()}{jain_tag} · "
            f"{spice_label} ({spice}/5) · ~{top_dish.get('eta_minutes') or rest.get('min_eta_minutes') or 25} min"
        )
        cards.append(
            {
                "restaurant_id": rest.get("restaurant_id"),
                "restaurant_name": rest.get("name"),
                "cuisine": rest.get("cuisine"),
                "city": rest.get("city"),
                "rating": float(rest.get("rating") or 0.0),
                "distance_km": float(rest.get("distance_km") or 0.0),
                "open_hours": rest.get("open_hours"),
                "is_open": bool(rest.get("is_open", True)),
                "dish_id": top_dish.get("dish_id"),
                "dish_name": top_dish.get("name"),
                "price": int(top_dish.get("price") or 0),
                "veg_type": veg_type,
                "jain_friendly": bool(top_dish.get("jain_friendly")),
                "spice_level": spice,
                "allergens": list(top_dish.get("allergens") or []),
                "eta_minutes": int(
                    top_dish.get("eta_minutes") or rest.get("min_eta_minutes") or 25
                ),
                "highlight": highlight,
                "badges": [],
            }
        )
        if len(cards) >= max_cards:
            break

    return annotate_result_badges(cards)


def annotate_result_badges(cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Compute ``Highest Rated`` and ``Lowest Price`` badges dynamically (handles ties cleanly)."""
    if not cards:
        return []

    max_rating = max(float(c.get("rating") or 0.0) for c in cards)
    min_price = min(int(c.get("price") or 0) for c in cards)

    annotated: list[dict[str, Any]] = []
    for card in cards:
        badges: list[str] = []
        if float(card.get("rating") or 0.0) == max_rating:
            badges.append("Highest Rated")
        if int(card.get("price") or 0) == min_price:
            badges.append("Lowest Price")
        annotated.append({**card, "badges": badges})
    return annotated


def parse_refinement_request(text: str) -> RefinementCriteria:
    """Parse multi-turn refinement filters/sorting from a user follow-up."""
    cleaned = (text or "").strip()
    if not cleaned:
        return RefinementCriteria()

    min_rating: float | None = None
    max_price: int | None = None
    max_distance_km: float | None = None
    sort_by: str | None = None

    m_rating = _MIN_RATING_RE.search(cleaned)
    if m_rating:
        val = float(m_rating.group(1))
        if 1.0 <= val <= 5.0:
            min_rating = val

    m_price = _MAX_PRICE_RE.search(cleaned)
    if m_price:
        max_price = int(m_price.group(1))

    m_dist = _MAX_DIST_RE.search(cleaned)
    if m_dist:
        max_distance_km = float(m_dist.group(1))

    if _LOWEST_PRICE_RE.search(cleaned):
        sort_by = "lowest_price"
    elif _HIGHEST_RATED_RE.search(cleaned):
        sort_by = "highest_rated"
    elif re.search(r"\b(?:nearest|closest)\b", cleaned, re.IGNORECASE):
        sort_by = "nearest"

    has_constraint = any(x is not None for x in (min_rating, max_price, max_distance_km, sort_by))
    is_refinement = has_constraint and bool(_REFINEMENT_HINT_RE.search(cleaned))
    return RefinementCriteria(
        is_refinement=is_refinement,
        min_rating=min_rating,
        max_price=max_price,
        max_distance_km=max_distance_km,
        sort_by=sort_by,
    )


def refine_search_results(
    previous_cards: list[dict[str, Any]],
    criteria: RefinementCriteria,
) -> RefinementResult:
    """Re-filter and re-rank ``previous_cards`` without resetting the active search state."""
    kept: list[dict[str, Any]] = []
    reasons: list[str] = []

    if criteria.min_rating is not None:
        reasons.append(f"{criteria.min_rating:.1f}+ rating")
    if criteria.max_price is not None:
        reasons.append(f"under ₹{criteria.max_price}")
    if criteria.max_distance_km is not None:
        reasons.append(f"within {criteria.max_distance_km:g} km")

    for card in previous_cards:
        if criteria.min_rating is not None and float(card.get("rating") or 0.0) < criteria.min_rating:
            continue
        if criteria.max_price is not None and int(card.get("price") or 0) > criteria.max_price:
            continue
        if (
            criteria.max_distance_km is not None
            and float(card.get("distance_km") or 0.0) > criteria.max_distance_km
        ):
            continue
        kept.append(card)

    if criteria.sort_by == "lowest_price":
        kept.sort(key=lambda c: (int(c.get("price") or 0), -float(c.get("rating") or 0.0)))
    elif criteria.sort_by == "highest_rated":
        kept.sort(key=lambda c: (-float(c.get("rating") or 0.0), int(c.get("price") or 0)))
    elif criteria.sort_by == "nearest":
        kept.sort(key=lambda c: (float(c.get("distance_km") or 0.0), int(c.get("price") or 0)))

    annotated = annotate_result_badges(kept)
    dropped = max(0, len(previous_cards) - len(annotated))

    filter_desc = ", ".join(reasons) if reasons else "your filter"
    sort_desc = {
        "lowest_price": " sorted lowest price first",
        "highest_rated": " sorted highest rated first",
        "nearest": " sorted nearest first",
    }.get(criteria.sort_by or "", "")

    if not annotated:
        explanation = (
            f"None of the previous {len(previous_cards)} options matched {filter_desc}. "
            "Try loosening the rating or price filter."
        )
    elif dropped > 0:
        explanation = (
            f"Filtered to **{len(annotated)}** matching option(s) ({filter_desc}){sort_desc} — "
            f"dropped **{dropped}** that didn't meet the criteria."
        )
    else:
        explanation = (
            f"All **{len(annotated)}** option(s) match ({filter_desc}){sort_desc}."
        )

    return RefinementResult(
        cards=annotated,
        dropped_count=dropped,
        explanation=explanation,
    )


def detect_clarification_need(
    text: str,
    *,
    cart_empty: bool = True,
) -> ClarificationPrompt | None:
    """Detect underspecified/ambiguous queries and return 1–2 concise questions + chips."""
    cleaned = (text or "").strip()
    if not cleaned:
        return None

    lower = cleaned.lower()
    if re.search(r"\b(?:make\s+it\s+two|add\s+extra|double\s+it)\b", lower) and cart_empty:
        return ClarificationPrompt(
            question="Your cart is empty right now — which dish would you like me to find two of?",
            quick_replies=[
                "Spicy biryani under ₹350",
                "Veg dosa under ₹300",
                "Healthy lunch under ₹350",
            ],
        )

    if _VAGUE_QUERY_RE.match(cleaned):
        return ClarificationPrompt(
            question=(
                "Sure! What kind of meal are you in the mood for, and what budget should I aim for?"
            ),
            quick_replies=[
                "Spicy under ₹300",
                "Light & healthy under ₹350",
                "Biryani under ₹400",
                "Sweet dessert under ₹150",
            ],
        )

    # Conflicting diet/cuisine hints (e.g. "veg chicken biryani"), ignoring "non-veg"/"non veg".
    diet_scan = re.sub(r"\bnon[\s-]?veg(?:etarian)?\b", " ", lower)
    if re.search(r"\bveg\b", diet_scan) and re.search(
        r"\b(?:chicken|mutton|prawn|fish|crab)\b", lower
    ):
        return ClarificationPrompt(
            question="You mentioned both veg and a non-veg dish — which should I search for?",
            quick_replies=["Veg only", "Non-veg is fine"],
        )

    return None


_EXPLICIT_ADD_ORDER_RE = re.compile(
    r"(?:\b(?:order|buy|pack|send\s+me|place\s+(?:an?\s+|the\s+)?order|checkout|preview|"
    r"trust\s+receipt|add\s+(?:to\s+cart|the\s+|it\b|that\b|this\b|[a-z]+)|"
    r"get\s+me\s+(?!options?\b|suggestions?\b|a\s+list\b|ideas?\b))\b|"
    r"^\s*\d{1,2}\s*(?:x\s*)?(?!min\b|mins\b|minutes\b|km\b|rs\b|inr\b|rupees\b)[a-z])",
    re.IGNORECASE,
)


def is_discovery_only_query(text: str) -> bool:
    """Return True when the user wants to browse/compare options without auto-adding to cart."""
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    without_what_to_order = re.sub(r"\bwhat\s+to\s+order\b", "what to eat", cleaned, flags=re.IGNORECASE)
    return bool(_DISCOVERY_ONLY_RE.search(cleaned)) and not bool(
        _EXPLICIT_ORDER_RE.search(without_what_to_order)
    )


def is_explicit_order_command(text: str) -> bool:
    """Return True ONLY when the user explicitly requests adding, ordering, or previewing."""
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    if is_discovery_only_query(cleaned):
        return False
    without_what_to_order = re.sub(
        r"\bwhat\s+to\s+order\b", "what to eat", cleaned, flags=re.IGNORECASE
    )
    return bool(_EXPLICIT_ADD_ORDER_RE.search(without_what_to_order))
