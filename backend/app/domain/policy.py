"""Single fail-closed Policy Engine, Trust Receipt builder, and injection intercept helpers."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from app.domain.constants import (
    DIETS,
    HIGH_VALUE_THRESHOLD,
    VEG_TYPES,
    scan_description_for_injection,
)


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

    user_allergens = {a.strip().lower() for a in (profile_allergens or ()) if a and a.strip()}
    item_allergens = {a.strip().lower() for a in dish_allergens if a and a.strip()}
    overlaps = tuple(sorted(user_allergens & item_allergens))
    if overlaps:
        joined = ", ".join(overlaps)
        return PolicyDecision(
            allowed=False,
            error_code="ERR_ALLERGEN_VIOLATION",
            reason=f"Blocked '{dish_name}' because it contains your allergen(s): {joined}.",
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
    hidden_counts: HiddenCounts | None = None,
) -> TrustReceipt:
    """Build the human-readable, deterministic Trust Receipt displayed before checkout."""
    allergen_list = sorted({a.strip().lower() for a in profile_allergens if a and a.strip()})
    allergen_label = ", ".join(allergen_list) if allergen_list else "none declared"
    high_value = total > HIGH_VALUE_THRESHOLD
    budget_ok = default_budget <= 0 or total <= default_budget

    checks = [
        TrustReceiptCheck(
            name="Diet check",
            passed=True,
            detail=f"All items match '{profile_diet}' policy.",
        ),
        TrustReceiptCheck(
            name="Allergen check",
            passed=True,
            detail=f"Zero overlap with declared allergens ({allergen_label}).",
        ),
        TrustReceiptCheck(
            name="Restaurant status",
            passed=restaurant_is_open,
            detail=f"{restaurant_name} is open (ETA ~{estimated_eta_minutes} min)."
            if restaurant_is_open
            else f"{restaurant_name} is closed.",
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
        if allergen_list
        else f"Verified {profile_diet} order · ₹{total} · ~{estimated_eta_minutes} min"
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
