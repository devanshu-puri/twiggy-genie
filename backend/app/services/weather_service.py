"""Keyless Open-Meteo weather cache + IST time-of-day smart food suggestions."""

from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from app.domain.constants import get_city_centroid, normalize_city_name

IST_OFFSET = timedelta(hours=5, minutes=30)
CACHE_TTL_SECONDS = 900  # 15 minutes per city
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"

_weather_cache: dict[str, tuple[float, dict[str, Any]]] = {}

# WMO weather codes indicating rain/drizzle/thunderstorm.
_RAIN_CODES = frozenset({51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99})


def get_ist_meal_context(now_utc: datetime | None = None) -> dict[str, Any]:
    """Return IST meal slot, label, late-night flag, and smart query chips."""
    utc_now = now_utc.astimezone(UTC) if now_utc is not None else datetime.now(UTC)
    ist_now = utc_now + IST_OFFSET
    hour = ist_now.hour

    if 6 <= hour < 11:
        return {
            "slot": "breakfast",
            "label": "Morning breakfast",
            "ist_time": ist_now.strftime("%H:%M IST"),
            "late_night": False,
            "suggestions": [
                "Light South Indian breakfast under ₹250",
                "Quick dosa under 25 min",
            ],
        }
    if 11 <= hour < 16:
        return {
            "slot": "lunch",
            "label": "Lunch hours",
            "ist_time": ist_now.strftime("%H:%M IST"),
            "late_night": False,
            "suggestions": [
                "Healthy lunch bowl under ₹350",
                "Quick biryani under 30 min",
            ],
        }
    if 16 <= hour < 19:
        return {
            "slot": "snacks",
            "label": "Evening chai time",
            "ist_time": ist_now.strftime("%H:%M IST"),
            "late_night": False,
            "suggestions": [
                "Street food snacks under ₹200",
                "Sweet dessert under ₹150",
            ],
        }
    if 19 <= hour < 23:
        return {
            "slot": "dinner",
            "label": "Dinner time",
            "ist_time": ist_now.strftime("%H:%M IST"),
            "late_night": False,
            "suggestions": [
                "Spicy North Indian dinner under ₹350",
                "Mild comfort meal under 30 min",
            ],
        }
    return {
        "slot": "late_night",
        "label": "Late-night cravings (18:00-02:00 kitchens)",
        "ist_time": ist_now.strftime("%H:%M IST"),
        "late_night": True,
        "suggestions": [
            "Late-night open biryani under ₹350",
            "Quick spicy bite under 30 min",
        ],
    }


async def fetch_city_weather(city: str, *, allow_network: bool = True) -> dict[str, Any] | None:
    """Fetch current city weather from keyless Open-Meteo with 15-min cache & safe fallback."""
    canonical_city = normalize_city_name(city)
    now_mono = time.monotonic()
    cached = _weather_cache.get(canonical_city)
    if cached and (now_mono - cached[0]) < CACHE_TTL_SECONDS:
        return cached[1]

    if not allow_network:
        return None

    lat, lng = get_city_centroid(canonical_city)
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(
                OPEN_METEO_URL,
                params={
                    "latitude": lat,
                    "longitude": lng,
                    "current": "temperature_2m,weather_code",
                },
            )
            resp.raise_for_status()
            current = resp.json().get("current") or {}
        temp_c = current.get("temperature_2m")
        code = int(current.get("weather_code", 0))
        is_rainy = code in _RAIN_CODES
        payload = {
            "city": canonical_city,
            "temperature_c": temp_c,
            "weather_code": code,
            "condition": "Rainy" if is_rainy else ("Warm" if (temp_c or 0) >= 30 else "Clear"),
            "is_rainy": is_rainy,
        }
        _weather_cache[canonical_city] = (now_mono, payload)
        return payload
    except (httpx.HTTPError, ValueError, TypeError):
        return None


async def build_context_suggestions(
    city: str,
    *,
    now_utc: datetime | None = None,
    allow_network: bool = True,
) -> dict[str, Any]:
    """Combine IST meal slot with optional live Open-Meteo weather tips."""
    meal = get_ist_meal_context(now_utc)
    weather = await fetch_city_weather(city, allow_network=allow_network)
    suggestions = list(meal["suggestions"])
    banner = meal["label"]
    if weather:
        temp = weather.get("temperature_c")
        if weather.get("is_rainy"):
            banner = f"Rainy in {weather['city']} ({temp}°C) · cozy picks"
            suggestions.insert(0, "Hot spicy comfort food under ₹300")
        elif temp is not None and temp >= 30:
            banner = f"Warm in {weather['city']} ({temp}°C) · light picks"
            suggestions.insert(0, "Cool dessert or healthy bowl under ₹250")
        else:
            banner = f"{weather['city']} ({temp}°C, {weather['condition']}) · {meal['label']}"
    return {
        "city": normalize_city_name(city),
        "banner": banner,
        "meal": meal,
        "weather": weather,
        "suggestions": suggestions[:4],
    }
