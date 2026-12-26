"""Tests for Indian city alias normalization across eval tokens, profile, signup, and search."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.domain.constants import get_city_centroid, normalize_city
from app.main import create_app
from app.models import Base
from scripts.seed import seed_database


@pytest.mark.parametrize(
    ("raw_city", "expected"),
    [
        ("Bangalore", "Bengaluru"),
        ("  blr  ", "Bengaluru"),
        ("Bombay", "Mumbai"),
        ("BOM", "Mumbai"),
        ("New Delhi", "Delhi"),
        ("delhi ncr", "Delhi"),
        ("NCR", "Delhi"),
        ("Madras", "Chennai"),
        ("hyd", "Hyderabad"),
        ("Poona", "Pune"),
    ],
)
def test_normalize_city_aliases_and_centroids(raw_city: str, expected: str) -> None:
    assert normalize_city(raw_city) == expected
    assert get_city_centroid(raw_city) == get_city_centroid(expected)


def test_normalize_city_rejects_unknown_city() -> None:
    with pytest.raises(ValueError, match="Unknown city"):
        normalize_city("Atlantis")


@pytest_asyncio.fixture()
async def seeded_alias_client(tmp_path: Path):
    db_file = tmp_path / "city_alias_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with factory() as session:
        await seed_database(session)

    app = create_app()

    async def _override_get_db():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client

    await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("alias", "canonical"),
    [
        ("Bangalore", "Bengaluru"),
        ("Bombay", "Mumbai"),
        ("New Delhi", "Delhi"),
        ("Madras", "Chennai"),
    ],
)
async def test_eval_token_accepts_city_aliases_and_returns_real_dishes(
    seeded_alias_client: httpx.AsyncClient,
    alias: str,
    canonical: str,
) -> None:
    tok_resp = await seeded_alias_client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": alias, "budget": 400},
    )
    assert tok_resp.status_code == 200, tok_resp.text
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Profile stores canonical city name & exact centroid
    prof = (await seeded_alias_client.get("/api/profile", headers=headers)).json()["profile"]
    assert prof["city"] == canonical

    # Catalog search works both implicitly (from profile) and explicitly via alias query param
    res_implicit = await seeded_alias_client.get("/api/restaurants", headers=headers)
    assert res_implicit.status_code == 200
    assert len(res_implicit.json()) > 0
    assert all(r["city"] == canonical for r in res_implicit.json())

    res_explicit = await seeded_alias_client.get(
        "/api/restaurants", params={"city": alias}, headers=headers
    )
    assert res_explicit.status_code == 200
    assert len(res_explicit.json()) > 0
    assert all(r["city"] == canonical for r in res_explicit.json())
