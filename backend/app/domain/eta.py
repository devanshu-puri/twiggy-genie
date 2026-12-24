"""Pure Haversine distance and delivery ETA calculator."""

from __future__ import annotations

import math
from collections.abc import Iterable

EARTH_RADIUS_KM = 6371.0
MINUTES_PER_KM = 2.5  # ~24 km/h urban Indian delivery speed
MIN_TRAVEL_MINUTES = 5


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 coordinates."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)

    sin_half_phi = math.sin(d_phi / 2.0)
    sin_half_lambda = math.sin(d_lambda / 2.0)
    a = sin_half_phi * sin_half_phi + math.cos(phi1) * math.cos(phi2) * sin_half_lambda * sin_half_lambda
    a = min(1.0, max(0.0, a))
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return EARTH_RADIUS_KM * c


def compute_travel_minutes(distance_km: float) -> int:
    """Convert geodesic distance into realistic urban delivery travel minutes."""
    if distance_km < 0:
        raise ValueError("distance_km must be non-negative.")
    return max(MIN_TRAVEL_MINUTES, round(distance_km * MINUTES_PER_KM))


def compute_dish_eta(
    user_lat: float,
    user_lng: float,
    restaurant_lat: float,
    restaurant_lng: float,
    prep_minutes: int,
) -> tuple[float, int]:
    """Return ``(distance_km_rounded, total_eta_minutes)`` for a single dish."""
    distance_km = haversine_km(user_lat, user_lng, restaurant_lat, restaurant_lng)
    travel_minutes = compute_travel_minutes(distance_km)
    return round(distance_km, 2), max(0, prep_minutes) + travel_minutes


def compute_cart_eta(
    user_lat: float,
    user_lng: float,
    restaurant_lat: float,
    restaurant_lng: float,
    prep_minutes_list: Iterable[int],
) -> tuple[float, int]:
    """Return ``(distance_km_rounded, total_eta_minutes)`` for a multi-dish cart."""
    prep_values = list(prep_minutes_list)
    distance_km = haversine_km(user_lat, user_lng, restaurant_lat, restaurant_lng)
    if not prep_values:
        return round(distance_km, 2), 0
    travel_minutes = compute_travel_minutes(distance_km)
    return round(distance_km, 2), max(max(0, p) for p in prep_values) + travel_minutes
