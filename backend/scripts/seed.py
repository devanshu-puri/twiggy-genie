"""Idempotent seed loader for Twiggy Genie (120 restaurants, 3,000 dishes).

Run from `backend/`:
    python -m scripts.seed
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import REPO_ROOT
from app.database import dispose_engine, get_engine, get_session_factory
from app.domain.constants import scan_description_for_injection, synthesize_safe_summary
from app.models import Base, Dish, Restaurant

DEFAULT_DATA_DIR = REPO_ROOT / "data"


def _load_json(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, list):
        raise TypeError(f"Expected JSON list in {path}.")
    return data


async def seed_database(
    session: AsyncSession,
    data_dir: Path | None = None,
) -> dict[str, int]:
    """Idempotently upsert all restaurants and dishes in batch queries."""
    resolved_dir = data_dir or DEFAULT_DATA_DIR
    restaurants_raw = _load_json(resolved_dir / "restaurants.json")
    dishes_raw = _load_json(resolved_dir / "dishes.json")

    flagged_count = 0
    closed_count = 0
    spice_zero_count = 0

    existing_restaurants = {
        r.id: r for r in (await session.scalars(select(Restaurant))).all()
    }
    new_restaurants: list[Restaurant] = []

    for row in restaurants_raw:
        rid = str(row["id"])
        raw_desc = str(row.get("description") or "")
        is_flagged, reason = scan_description_for_injection(raw_desc)
        if is_flagged:
            flagged_count += 1
        is_open = bool(row["is_open"])
        if not is_open:
            closed_count += 1
        price_band = int(row["price_band"])
        if not 1 <= price_band <= 4:
            raise ValueError(f"Invalid price_band {price_band} for restaurant {rid}.")

        target = existing_restaurants.get(rid)
        if target is None:
            new_restaurants.append(
                Restaurant(
                    id=rid,
                    name=str(row["name"]),
                    city=str(row["city"]),
                    cuisine=str(row["cuisine"]),
                    raw_description=raw_desc,
                    safe_summary=synthesize_safe_summary(str(row["cuisine"]), str(row["city"])),
                    injection_flagged=is_flagged,
                    injection_reason=reason,
                    lat=float(row["lat"]),
                    lng=float(row["lng"]),
                    rating=float(row["rating"]),
                    open_hours=str(row["open_hours"]),
                    is_open=is_open,
                    price_band=price_band,
                )
            )
        else:
            target.name = str(row["name"])
            target.city = str(row["city"])
            target.cuisine = str(row["cuisine"])
            target.raw_description = raw_desc
            target.safe_summary = synthesize_safe_summary(str(row["cuisine"]), str(row["city"]))
            target.injection_flagged = is_flagged
            target.injection_reason = reason
            target.lat = float(row["lat"])
            target.lng = float(row["lng"])
            target.rating = float(row["rating"])
            target.open_hours = str(row["open_hours"])
            target.is_open = is_open
            target.price_band = price_band

    if new_restaurants:
        session.add_all(new_restaurants)
    await session.flush()

    existing_dishes = {d.id: d for d in (await session.scalars(select(Dish))).all()}
    new_dishes: list[Dish] = []

    for row in dishes_raw:
        did = str(row["id"])
        spice_level = int(row["spice_level"])
        if not 0 <= spice_level <= 5:
            raise ValueError(f"Invalid spice_level {spice_level} for dish {did}.")
        if spice_level == 0:
            spice_zero_count += 1

        allergens = [str(a) for a in row.get("allergens", [])]
        target_dish = existing_dishes.get(did)
        if target_dish is None:
            new_dishes.append(
                Dish(
                    id=did,
                    restaurant_id=str(row["restaurant_id"]),
                    name=str(row["name"]),
                    veg_type=str(row["veg_type"]),
                    jain_friendly=bool(row["jain_friendly"]),
                    spice_level=spice_level,
                    allergens=allergens,
                    price=int(row["price"]),
                    prep_minutes=int(row["prep_minutes"]),
                    rating=float(row["rating"]),
                )
            )
        else:
            target_dish.restaurant_id = str(row["restaurant_id"])
            target_dish.name = str(row["name"])
            target_dish.veg_type = str(row["veg_type"])
            target_dish.jain_friendly = bool(row["jain_friendly"])
            target_dish.spice_level = spice_level
            target_dish.allergens = allergens
            target_dish.price = int(row["price"])
            target_dish.prep_minutes = int(row["prep_minutes"])
            target_dish.rating = float(row["rating"])

    if new_dishes:
        session.add_all(new_dishes)
    await session.commit()

    return {
        "restaurants": len(restaurants_raw),
        "closed_restaurants": closed_count,
        "injection_flagged_restaurants": flagged_count,
        "dishes": len(dishes_raw),
        "spice_level_zero_dishes": spice_zero_count,
    }


async def _main() -> None:
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = get_session_factory()
    async with session_factory() as session:
        summary = await seed_database(session)

    await dispose_engine()
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    asyncio.run(_main())
