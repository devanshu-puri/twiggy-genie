"""AP2-inspired Sealed Confirmation hashing, TTL, and validation (pure logic)."""

from __future__ import annotations

import hashlib
import json
import secrets
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from app.domain.constants import HIGH_VALUE_THRESHOLD

CONFIRMATION_TTL_MINUTES = 10


@dataclass(frozen=True)
class ConfirmationDecision:
    """Result of verifying a sealed confirmation against live cart and user state."""

    valid: bool
    error_code: str | None = None
    reason: str | None = None
    http_status: int = 200


def ensure_utc(dt: datetime) -> datetime:
    """Normalize naive/offset datetimes to timezone-aware UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def generate_confirmation_id() -> str:
    """Create an opaque single-use confirmation ID (``cnf_<16hex>``)."""
    return f"cnf_{secrets.token_hex(8)}"


def compute_cart_hash(
    user_id: str,
    restaurant_id: str,
    items: Iterable[dict[str, Any]],
    delivery_address: str,
    total: int,
) -> str:
    """Compute canonical SHA-256 hash binding user, restaurant, items, address, and total."""
    canonical_items = sorted(
        (
            {
                "dish_id": str(item["dish_id"]),
                "quantity": int(item["quantity"]),
                "unit_price": int(item["unit_price"]),
            }
            for item in items
        ),
        key=lambda row: row["dish_id"],
    )
    payload = {
        "delivery_address": delivery_address,
        "items": canonical_items,
        "restaurant_id": restaurant_id,
        "total": int(total),
        "user_id": user_id,
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def validate_sealed_confirmation(
    *,
    expected_user_id: str,
    confirmation_user_id: str | None,
    confirmation_restaurant_id: str | None,
    stored_cart_hash: str | None,
    expires_at: datetime | None,
    used_at: datetime | None,
    current_restaurant_id: str,
    current_cart_hash: str,
    current_total: int,
    high_value_confirmed: bool,
    now: datetime | None = None,
) -> ConfirmationDecision:
    """Verify ownership, single-use state, TTL, cart integrity, and >₹2,000 re-confirmation."""
    if confirmation_user_id is None or confirmation_user_id != expected_user_id:
        return ConfirmationDecision(
            valid=False,
            error_code="ERR_CONFIRMATION_NOT_FOUND",
            reason="Invalid confirmation_id. Call preview_order first to obtain a valid confirmation.",
            http_status=404,
        )

    if used_at is not None:
        return ConfirmationDecision(
            valid=False,
            error_code="ERR_CONFIRMATION_REUSED",
            reason="This confirmation_id has already been used. Call preview_order for a new order.",
            http_status=409,
        )

    if (
        confirmation_restaurant_id != current_restaurant_id
        or not stored_cart_hash
        or stored_cart_hash != current_cart_hash
    ):
        return ConfirmationDecision(
            valid=False,
            error_code="ERR_CART_TAMPERED",
            reason="Cart or delivery details changed after preview_order. Call preview_order again.",
            http_status=409,
        )

    now_utc = ensure_utc(now) if now is not None else datetime.now(UTC)
    if expires_at is None or ensure_utc(expires_at) <= now_utc:
        return ConfirmationDecision(
            valid=False,
            error_code="ERR_CONFIRMATION_EXPIRED",
            reason=(
                f"This confirmation_id has expired ({CONFIRMATION_TTL_MINUTES}-minute TTL). "
                "Call preview_order again."
            ),
            http_status=409,
        )

    if current_total > HIGH_VALUE_THRESHOLD and not high_value_confirmed:
        return ConfirmationDecision(
            valid=False,
            error_code="ERR_HIGH_VALUE_RECONFIRM_REQUIRED",
            reason=(
                f"Order total ₹{current_total} exceeds ₹{HIGH_VALUE_THRESHOLD}. "
                "Explicit second confirmation is required (set high_value_confirmed=true)."
            ),
            http_status=409,
        )

    return ConfirmationDecision(valid=True)
