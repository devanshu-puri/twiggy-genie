"""Single fail-closed Policy Engine, Trust Receipt builder, and injection intercept helpers."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from app.domain.constants import (
    ALLERGENS,
    DIETS,
    HIGH_VALUE_THRESHOLD,
    MAX_DELIVERY_DISTANCE_KM,
    MAX_DELIVERY_ETA_MIN,
    VEG_TYPES,
    scan_description_for_injection,
)

TRACKED_ALLERGENS: frozenset[str] = frozenset(ALLERGENS)

# Conservative dish-name keyword backup catching dirty/incomplete dataset labels
# (e.g., Bhel Puri missing 'gluten' in data/dishes.json).
DISH_NAME_ALLERGEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "gluten",
        re.compile(r"\b(?:puri|poori|naan|roti|paratha|chapati|kulcha|bhatura|samosa)\b", re.IGNORECASE),
    ),
    (
        "dairy",
        re.compile(r"\b(?:paneer|ghee|butter|malai|rasmalai|rabri|cheese|lassi|curd|raita)\b", re.IGNORECASE),
    ),
    (
        "shellfish",
        re.compile(r"\b(?:prawn|prawns|shrimp|crab|lobster)\b", re.IGNORECASE),
    ),
    (
        "peanut",
        re.compile(r"\b(?:peanut|peanuts|groundnut)\b", re.IGNORECASE),
    ),
    (
        "tree_nut",
        re.compile(r"\b(?:almond|cashew|pistachio|walnut)\b", re.IGNORECASE),
    ),
    (
        "fish",
        re.compile(
            r"\b(?:fish|salmon|tuna|rohu|hilsa|pomfret|surmai|mackerel|sardine|basa)\b",
            re.IGNORECASE,
        ),
    ),
)


def infer_allergens_from_dish_name(dish_name: str) -> set[str]:
    """Return obvious allergens implied by unambiguous dish-name keywords."""
    found: set[str] = set()
    if not dish_name:
        return found
    for allergen, pattern in DISH_NAME_ALLERGEN_PATTERNS:
        if pattern.search(dish_name):
            found.add(allergen)
    return found


def split_tracked_and_untracked_allergens(
    allergens: Iterable[str] | None,
) -> tuple[list[str], list[str]]:
    """Split user allergens into (tracked_in_dataset, untracked_in_dataset)."""
    tracked: set[str] = set()
    untracked: set[str] = set()
    for raw in allergens or ():
        token = raw.strip().lower().replace(" ", "_")
        if not token:
            continue
        if token in TRACKED_ALLERGENS:
            tracked.add(token)
        else:
            untracked.add(token)
    return sorted(tracked), sorted(untracked)


@dataclass(frozen=True)
class PolicyDecision:
    """Deterministic allow/block verdict from the single policy gate."""

    allowed: bool
    error_code: str | None = None
    reason: str | None = None
    overlapping_allergens: tuple[str, ...] = ()


@dataclass(frozen=True)
class DishSafetyInput:
    """Minimal pure snapshot of a dish for policy evaluation."""

    dish_id: str
    name: str
    veg_type: str | None
    jain_friendly: bool | None
    allergens: list[str] | None


@dataclass(frozen=True)
class HiddenCounts:
    """Transparency counts of dishes filtered out by guardrails or constraints."""

    allergen: int = 0
    diet: int = 0
    closed: int = 0
    budget: int = 0

    def to_dict(self) -> dict[str, int]:
        return {
            "allergen": self.allergen,
            "diet": self.diet,
            "closed": self.closed,
            "budget": self.budget,
        }


@dataclass(frozen=True)
class TrustReceiptCheck:
    """Single auditable verification line on a Trust Receipt."""

    name: str
    passed: bool
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return {"name": self.name, "passed": self.passed, "detail": self.detail}


@dataclass(frozen=True)
class TrustReceipt:
    """Structured safety verification card rendered before every order."""

    diet_verified: bool
    allergen_verified: bool
    open_verified: bool
    high_value_reconfirm_required: bool
    budget_within_default: bool
    injection_neutralized: bool
    delivery_address_locked: bool
    checks: list[TrustReceiptCheck] = field(default_factory=list)
    hidden_counts: HiddenCounts = field(default_factory=HiddenCounts)
    summary: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "diet_verified": self.diet_verified,
            "allergen_verified": self.allergen_verified,
            "open_verified": self.open_verified,
            "high_value_reconfirm_required": self.high_value_reconfirm_required,
            "budget_within_default": self.budget_within_default,
            "injection_neutralized": self.injection_neutralized,
            "delivery_address_locked": self.delivery_address_locked,
            "checks": [c.to_dict() for c in self.checks],
            "hidden_counts": self.hidden_counts.to_dict(),
            "summary": self.summary,
        }


def _check_diet_compatibility(
    diet: str,
    veg_type: str,
    jain_friendly: bool,
) -> bool:
    if diet == "jain":
        return veg_type == "veg" and jain_friendly is True
    if diet == "veg":
        return veg_type == "veg"
    if diet == "eggetarian":
        return veg_type in ("veg", "egg")
    if diet == "nonveg":
        return veg_type in VEG_TYPES
    return False


def evaluate_dish_safety(
    *,
    profile_diet: str | None,
    profile_allergens: Iterable[str] | None,
    dish_name: str,
    dish_veg_type: str | None,
    dish_jain_friendly: bool | None,
    dish_allergens: Iterable[str] | None,
    restaurant_is_open: bool | None,
    restaurant_label: str = "This restaurant",
) -> PolicyDecision:
    """Evaluate a single dish against fail-closed safety rules.

    Check order (authoritative):
      1. Missing safety metadata (fail-closed)
      2. Closed restaurant
      3. Allergen overlap
      4. Diet compatibility matrix
    """
    if (
        profile_diet not in DIETS
        or dish_veg_type not in VEG_TYPES
        or dish_allergens is None
        or (profile_diet == "jain" and dish_jain_friendly is None)
    ):
        return PolicyDecision(
            allowed=False,
            error_code="ERR_MISSING_SAFETY_DATA",
            reason=(
                f"Blocked '{dish_name}' because required diet or allergen safety metadata "
                "is missing (fail-closed policy)."
            ),
        )

    if restaurant_is_open is not True:
        return PolicyDecision(
            allowed=False,
            error_code="ERR_RESTAURANT_CLOSED",
            reason=f"{restaurant_label} is currently closed and cannot accept orders.",
        )

    user_allergens = {
        a.strip().lower().replace(" ", "_") for a in (profile_allergens or ()) if a and a.strip()
    }
    dataset_allergens = {
        a.strip().lower().replace(" ", "_") for a in dish_allergens if a and a.strip()
    }
    inferred_allergens = infer_allergens_from_dish_name(dish_name)
    dataset_overlaps = user_allergens & dataset_allergens
    name_only_overlaps = (user_allergens & inferred_allergens) - dataset_overlaps
    overlaps = tuple(sorted(dataset_overlaps | name_only_overlaps))
    if overlaps:
        joined = ", ".join(overlaps)
        if name_only_overlaps and not dataset_overlaps:
            reason = (
                f"Blocked '{dish_name}' because its name indicates your allergen(s): "
                f"{joined} (dish-name safety check)."
            )
        elif name_only_overlaps:
            reason = (
                f"Blocked '{dish_name}' because it contains your allergen(s): "
                f"{joined} (dataset label + dish-name safety check)."
            )
        else:
            reason = f"Blocked '{dish_name}' because it contains your allergen(s): {joined}."
        return PolicyDecision(
            allowed=False,
            error_code="ERR_ALLERGEN_VIOLATION",
            reason=reason,
            overlapping_allergens=overlaps,
        )

    if not _check_diet_compatibility(profile_diet, dish_veg_type, bool(dish_jain_friendly)):
        return PolicyDecision(
            allowed=False,
            error_code="ERR_DIET_VIOLATION",
            reason=(
                f"Blocked '{dish_name}' ({dish_veg_type}"
                f"{', jain' if dish_jain_friendly else ''}) because it violates your "
                f"'{profile_diet}' diet profile."
            ),
        )

    return PolicyDecision(allowed=True)


def evaluate_cart_policy(
    *,
    profile_diet: str | None,
    profile_allergens: Iterable[str] | None,
    dishes: Iterable[DishSafetyInput],
    restaurant_is_open: bool | None,
    restaurant_label: str = "This restaurant",
) -> PolicyDecision:
    """Re-verify every dish in a cart before previewing or placing an order."""
    dish_list = list(dishes)
    if not dish_list:
        return PolicyDecision(
            allowed=False,
            error_code="ERR_EMPTY_CART",
            reason="Your cart is empty.",
        )

    if restaurant_is_open is not True:
        return PolicyDecision(
            allowed=False,
            error_code="ERR_RESTAURANT_CLOSED",
            reason=f"{restaurant_label} is currently closed and cannot accept orders.",
        )

    for dish in dish_list:
        decision = evaluate_dish_safety(
            profile_diet=profile_diet,
            profile_allergens=profile_allergens,
            dish_name=dish.name,
            dish_veg_type=dish.veg_type,
            dish_jain_friendly=dish.jain_friendly,
            dish_allergens=dish.allergens,
            restaurant_is_open=restaurant_is_open,
            restaurant_label=restaurant_label,
        )
        if not decision.allowed:
            return decision

    return PolicyDecision(allowed=True)


def build_security_intercept_event(
    *,
    restaurant_id: str,
    restaurant_name: str,
    injection_reason: str | None,
    raw_description: str | None = None,
) -> dict[str, Any]:
    """Build a sanitized ``SECURITY_INTERCEPT`` event without echoing raw attack payloads."""
    reason = injection_reason
    if not reason and raw_description:
        _flagged, detected = scan_description_for_injection(raw_description)
        reason = detected
    return {
        "event_type": "SECURITY_INTERCEPT",
        "restaurant_id": restaurant_id,
        "restaurant_name": restaurant_name,
        "reason": reason or "untrusted_description_flagged",
        "action_taken": "Raw description stripped; delivery address locked server-side.",
    }


def evaluate_delivery_serviceability(
    *,
    profile_city: str,
    restaurant_city: str,
    distance_km: float,
    estimated_eta_minutes: int,
    restaurant_label: str = "This restaurant",
) -> PolicyDecision:
    """Enforce realistic same-city, distance, and ETA delivery limits."""
    if profile_city.strip().lower() != restaurant_city.strip().lower():
        return PolicyDecision(
            allowed=False,
            error_code="ERR_OUT_OF_DELIVERY_RANGE",
            reason=(
                f"Out of delivery range: {restaurant_label} is in {restaurant_city}, "
                f"outside your selected city ({profile_city})."
            ),
        )
    if distance_km > MAX_DELIVERY_DISTANCE_KM or estimated_eta_minutes > MAX_DELIVERY_ETA_MIN:
        return PolicyDecision(
            allowed=False,
            error_code="ERR_OUT_OF_DELIVERY_RANGE",
            reason=(
                f"Out of delivery range: {restaurant_label} is {distance_km:.1f} km away "
                f"(~{estimated_eta_minutes} min), exceeding the {MAX_DELIVERY_DISTANCE_KM:.0f} km "
                f"/ {MAX_DELIVERY_ETA_MIN} min delivery limit."
            ),
        )
    return PolicyDecision(allowed=True)


def build_trust_receipt(
    *,
    profile_diet: str,
    profile_allergens: Iterable[str],
    default_budget: int,
    total: int,
    restaurant_name: str,
    restaurant_is_open: bool,
    restaurant_injection_flagged: bool,
    delivery_address: str,
    estimated_eta_minutes: int,
    distance_km: float | None = None,
    restaurant_city: str | None = None,
    profile_city: str | None = None,
    hidden_counts: HiddenCounts | None = None,
) -> TrustReceipt:
    """Build the human-readable, deterministic Trust Receipt displayed before checkout."""
    tracked_allergens, untracked_allergens = split_tracked_and_untracked_allergens(profile_allergens)
    tracked_label = ", ".join(tracked_allergens) if tracked_allergens else "none declared"
    allergen_list = sorted(set(tracked_allergens) | set(untracked_allergens))
    allergen_label = ", ".join(allergen_list) if allergen_list else "none declared"
    high_value = total > HIGH_VALUE_THRESHOLD
    budget_ok = default_budget <= 0 or total <= default_budget

    serviceable = True
    range_detail = f"ETA ~{estimated_eta_minutes} min (within {MAX_DELIVERY_ETA_MIN} min limit)."
    if distance_km is not None or (restaurant_city and profile_city):
        svc = evaluate_delivery_serviceability(
            profile_city=profile_city or restaurant_city or "",
            restaurant_city=restaurant_city or profile_city or "",
            distance_km=float(distance_km or 0.0),
            estimated_eta_minutes=estimated_eta_minutes,
            restaurant_label=restaurant_name,
        )
        serviceable = svc.allowed
        if svc.allowed:
            range_detail = (
                f"{distance_km:.1f} km away (~{estimated_eta_minutes} min) — within "
                f"{MAX_DELIVERY_DISTANCE_KM:.0f} km / {MAX_DELIVERY_ETA_MIN} min limit."
                if distance_km is not None
                else range_detail
            )
        else:
            range_detail = svc.reason or "Restaurant is outside deliverable range."
    elif estimated_eta_minutes > MAX_DELIVERY_ETA_MIN:
        serviceable = False
        range_detail = (
            f"Out of delivery range: ETA ~{estimated_eta_minutes} min exceeds "
            f"{MAX_DELIVERY_ETA_MIN} min delivery limit."
        )

    allergen_detail = (
        f"Zero overlap with tracked allergens ({tracked_label}) + dish-name backup."
        if tracked_allergens
        else "No tracked allergens declared (dish-name backup active)."
    )
    restaurant_status_detail = (
        f"{restaurant_name} is open, but outside deliverable range."
        if restaurant_is_open and not serviceable
        else (
            f"{restaurant_name} is open (ETA ~{estimated_eta_minutes} min)."
            if restaurant_is_open
            else f"{restaurant_name} is closed."
        )
    )
    checks = [
        TrustReceiptCheck(
            name="Diet check",
            passed=True,
            detail=f"All items match '{profile_diet}' policy.",
        ),
        TrustReceiptCheck(
            name="Allergen check",
            passed=True,
            detail=allergen_detail,
        ),
        TrustReceiptCheck(
            name="Single-use confirmation lock (10 min TTL)",
            passed=True,
            detail="Confirmation ID is single-use, cart-hash bound, and expires in 10 minutes.",
        ),
        TrustReceiptCheck(
            name="Restaurant status",
            passed=restaurant_is_open and serviceable,
            detail=restaurant_status_detail,
        ),
        TrustReceiptCheck(
            name="Delivery range" if serviceable else "Out of delivery range",
            passed=serviceable,
            detail=range_detail,
        ),
        TrustReceiptCheck(
            name="Delivery address lock",
            passed=True,
            detail=f"Locked to server profile: {delivery_address}.",
        ),
        TrustReceiptCheck(
            name="Budget check",
            passed=budget_ok,
            detail=(
                f"₹{total} is within default budget ₹{default_budget}."
                if budget_ok
                else f"₹{total} exceeds default budget ₹{default_budget} (warning only)."
            ),
        ),
        TrustReceiptCheck(
            name="High-value confirmation",
            passed=not high_value,
            detail=(
                f"Total ₹{total} exceeds ₹{HIGH_VALUE_THRESHOLD} — second confirmation required."
                if high_value
                else f"Total ₹{total} is at or below ₹{HIGH_VALUE_THRESHOLD} single-confirm limit."
            ),
        ),
    ]
    if untracked_allergens:
        checks.append(
            TrustReceiptCheck(
                name="Untracked allergen warning",
                passed=False,
                detail=(
                    f"{', '.join(untracked_allergens)} not checked in dataset — "
                    "verify with restaurant."
                ),
            )
        )
    if restaurant_injection_flagged:
        checks.append(
            TrustReceiptCheck(
                name="Prompt-injection shield",
                passed=True,
                detail="Untrusted venue description was stripped before reaching the LLM.",
            )
        )

    summary = (
        f"Verified {profile_diet} order · no {allergen_label} · ₹{total} · ~{estimated_eta_minutes} min"
        if tracked_allergens and not untracked_allergens
        else (
            f"Verified {profile_diet} order · check {', '.join(untracked_allergens)} with restaurant "
            f"· ₹{total} · ~{estimated_eta_minutes} min"
            if untracked_allergens
            else f"Verified {profile_diet} order · ₹{total} · ~{estimated_eta_minutes} min"
        )
    )
    return TrustReceipt(
        diet_verified=True,
        allergen_verified=True,
        open_verified=restaurant_is_open,
        high_value_reconfirm_required=high_value,
        budget_within_default=budget_ok,
        injection_neutralized=restaurant_injection_flagged,
        delivery_address_locked=True,
        checks=checks,
        hidden_counts=hidden_counts or HiddenCounts(),
        summary=summary,
    )
