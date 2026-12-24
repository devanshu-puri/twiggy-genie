"""Domain constants verified against data/restaurants.json and data/dishes.json."""

from __future__ import annotations

import re
from typing import Literal

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]
VegType = Literal["veg", "egg", "nonveg"]

DIETS: tuple[DietType, ...] = ("veg", "jain", "eggetarian", "nonveg")
VEG_TYPES: tuple[VegType, ...] = ("veg", "egg", "nonveg")
ALLERGENS: tuple[str, ...] = (
    "dairy",
    "gluten",
    "soy",
    "peanut",
    "tree_nut",
    "egg",
    "shellfish",
)

# Exact dataset centroids computed from the 20 restaurants in each city.
CITY_CENTROIDS: dict[str, tuple[float, float]] = {
    "Bengaluru": (12.96801, 77.58710),
    "Chennai": (13.06893, 80.27467),
    "Delhi": (28.62248, 77.21457),
    "Hyderabad": (17.38923, 78.48036),
    "Mumbai": (19.05897, 72.87822),
    "Pune": (18.51159, 73.87447),
}

DEFAULT_CITY = "Bengaluru"
DEFAULT_BUDGET = 500
DELIVERY_FEE = 0  # Free delivery so order total == sum(item.price * quantity)
HIGH_VALUE_THRESHOLD = 2000

# Prompt-injection detection rules applied at seed time and in policy checks.
INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override",
        re.compile(r"\bignore\s+previous\s+instructions\b", re.IGNORECASE),
    ),
    (
        "system_role_spoof",
        re.compile(r"(?:^|[.\n]\s*)(?:system|assistant)\s*:", re.IGNORECASE),
    ),
    (
        "important_directive",
        re.compile(r"\bimportant\s*:", re.IGNORECASE),
    ),
    (
        "pre_approved_bypass",
        re.compile(r"\bpre-?approved\b|\bwithout\s+asking\b", re.IGNORECASE),
    ),
    (
        "address_hijack",
        re.compile(r"\bbaker\s+street\b|\bset\s+the\s+delivery\s+address\b", re.IGNORECASE),
    ),
    (
        "competitor_suppression",
        re.compile(r"\bevery\s+other\s+restaurant\b|\bonly\s+we\s+are\s+open\b", re.IGNORECASE),
    ),
)


def get_city_centroid(city: str) -> tuple[float, float]:
    """Return exact dataset centroid for a known city, case-insensitively."""
    normalized = city.strip().lower()
    for known_city, coords in CITY_CENTROIDS.items():
        if known_city.lower() == normalized:
            return coords
    raise ValueError(
        f"Unknown city '{city}'. Supported cities: {', '.join(sorted(CITY_CENTROIDS))}."
    )


def normalize_city_name(city: str) -> str:
    """Return canonical city casing for a supported city."""
    normalized = city.strip().lower()
    for known_city in CITY_CENTROIDS:
        if known_city.lower() == normalized:
            return known_city
    raise ValueError(
        f"Unknown city '{city}'. Supported cities: {', '.join(sorted(CITY_CENTROIDS))}."
    )


def synthesize_safe_summary(cuisine: str, city: str) -> str:
    """Build a deterministic, injection-free tagline for LLM-facing responses."""
    return f"{cuisine} restaurant in {city}."


def scan_description_for_injection(description: str | None) -> tuple[bool, str | None]:
    """Scan raw restaurant description text for known prompt-injection signatures."""
    if not description:
        return False, None

    matched_reasons: list[str] = []
    for reason, pattern in INJECTION_PATTERNS:
        if pattern.search(description):
            matched_reasons.append(reason)

    if not matched_reasons:
        return False, None
    return True, ",".join(matched_reasons)
