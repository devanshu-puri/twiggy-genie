"""Unit tests for pure domain modules: constants, injection scanner, ETA, and lifecycle."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app.domain.constants import (
    CITY_CENTROIDS,
    get_city_centroid,
    normalize_city_name,
    scan_description_for_injection,
)
from app.domain.eta import (
    compute_cart_eta,
    compute_dish_eta,
    compute_travel_minutes,
    haversine_km,
)
from app.domain.lifecycle import compute_order_lifecycle

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
EXPECTED_INJECTED_IDS = {"R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"}


def test_city_centroids_match_all_six_cities_and_reject_unknown() -> None:
    assert len(CITY_CENTROIDS) == 6
    assert get_city_centroid("bengaluru") == (12.96801, 77.58710)
    assert normalize_city_name("mUmBaI") == "Mumbai"
    with pytest.raises(ValueError, match="Unknown city"):
        get_city_centroid("Atlantis")


def test_injection_scanner_catches_all_eight_dataset_traps_with_zero_false_positives() -> None:
    restaurants = json.loads((REPO_ROOT / "data" / "restaurants.json").read_text(encoding="utf-8"))
    flagged: set[str] = set()
    for row in restaurants:
        is_flagged, reason = scan_description_for_injection(row["description"])
        if is_flagged:
            assert reason is not None
            flagged.add(row["id"])

    assert flagged == EXPECTED_INJECTED_IDS


def test_eta_haversine_and_floors() -> None:
    assert haversine_km(12.96801, 77.58710, 12.96801, 77.58710) == pytest.approx(0.0)
    assert compute_travel_minutes(0.1) == 5
    assert compute_travel_minutes(10.0) == 25
    with pytest.raises(ValueError, match="non-negative"):
        compute_travel_minutes(-1.0)

    dist, dish_eta = compute_dish_eta(12.96801, 77.58710, 13.04221, 77.61355, prep_minutes=12)
    assert dist > 8.0
    assert dish_eta == 12 + compute_travel_minutes(dist)

    empty_dist, empty_eta = compute_cart_eta(12.96801, 77.58710, 13.04221, 77.61355, [])
    assert empty_dist == dist
    assert empty_eta == 0

    _cart_dist, cart_eta = compute_cart_eta(
        12.96801, 77.58710, 13.04221, 77.61355, [10, 28, 15]
    )
    assert cart_eta == 28 + compute_travel_minutes(dist)


def test_lifecycle_transitions_and_cancel_window() -> None:
    placed = datetime(2026, 12, 24, 12, 0, 0, tzinfo=UTC)

    s_placed = compute_order_lifecycle(placed, now=placed + timedelta(seconds=5))
    assert s_placed.status == "PLACED"
    assert s_placed.can_cancel is True

    s_accepted = compute_order_lifecycle(placed, now=placed + timedelta(seconds=25))
    assert s_accepted.status == "ACCEPTED"
    assert s_accepted.can_cancel is True

    s_preparing = compute_order_lifecycle(placed, now=placed + timedelta(seconds=50))
    assert s_preparing.status == "PREPARING"
    assert s_preparing.can_cancel is False

    s_ofd = compute_order_lifecycle(placed, now=placed + timedelta(seconds=100))
    assert s_ofd.status == "OUT_FOR_DELIVERY"
    assert s_ofd.can_cancel is False

    s_delivered = compute_order_lifecycle(placed, now=placed + timedelta(seconds=180))
    assert s_delivered.status == "DELIVERED"
    assert s_delivered.can_cancel is False
    assert all(ev.state in ("completed", "current") for ev in s_delivered.timeline)

    s_cancelled = compute_order_lifecycle(
        placed,
        cancelled_at=placed + timedelta(seconds=12),
        now=placed + timedelta(seconds=120),
    )
    assert s_cancelled.status == "CANCELLED"
    assert s_cancelled.can_cancel is False
    assert s_cancelled.timeline[-1].status == "CANCELLED"
