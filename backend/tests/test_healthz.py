"""Phase 0 smoke tests for config normalization, DB health safety, and /healthz."""

from __future__ import annotations

from unittest.mock import MagicMock

import httpx
import pytest

from app import database
from app.config import Settings, get_settings, normalize_async_database_url
from app.main import create_app


def test_normalize_neon_postgres_url_strips_libpq_ssl_params() -> None:
    raw = "postgresql://user:pass@ep-demo.neon.tech/neondb?sslmode=require&channel_binding=require"
    normalized, connect_args = normalize_async_database_url(raw)

    assert normalized == "postgresql+asyncpg://user:pass@ep-demo.neon.tech/neondb"
    assert connect_args == {"ssl": True}


def test_normalize_postgres_alias_and_preserves_custom_query_param() -> None:
    raw = "postgres://user:pass@host:5432/db?application_name=twiggy&sslmode=verify-full"
    normalized, connect_args = normalize_async_database_url(raw)

    assert normalized == "postgresql+asyncpg://user:pass@host:5432/db?application_name=twiggy"
    assert connect_args == {"ssl": True}


def test_normalize_empty_and_non_postgres_urls() -> None:
    assert normalize_async_database_url("   ") == ("", {})
    assert normalize_async_database_url("sqlite+aiosqlite:///:memory:") == (
        "sqlite+aiosqlite:///:memory:",
        {},
    )


def test_cors_origins_list_parses_csv_and_json() -> None:
    csv_settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        cors_origins="https://twiggy.vercel.app/, http://localhost:5173 ",
    )
    assert csv_settings.cors_origins_list == [
        "https://twiggy.vercel.app",
        "http://localhost:5173",
    ]

    json_settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        cors_origins='["https://twiggy.vercel.app/", "http://127.0.0.1:5173"]',
    )
    assert json_settings.cors_origins_list == [
        "https://twiggy.vercel.app",
        "http://127.0.0.1:5173",
    ]


@pytest.mark.asyncio
async def test_healthz_unconfigured_db_returns_200(monkeypatch: pytest.MonkeyPatch) -> None:
    unconfigured = Settings(_env_file=None, database_url="", environment="test")  # type: ignore[call-arg]
    monkeypatch.setattr("app.main.get_settings", lambda: unconfigured)
    monkeypatch.setattr("app.database.get_settings", lambda: unconfigured)
    get_settings.cache_clear()

    app = create_app()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/healthz")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "twiggy-genie-backend"
    assert body["environment"] == "test"
    assert body["database"]["status"] == "unconfigured"
    assert body["database"]["connected"] is False
    assert body["restaurants"] is None
    assert body["dishes"] is None


@pytest.mark.asyncio
async def test_healthz_db_error_returns_503_without_leaking_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret_dsn = "postgresql://admin:SUPER_SECRET_PASSWORD@db.example.com/twiggy"
    configured = Settings(_env_file=None, database_url=secret_dsn, environment="test")  # type: ignore[call-arg]
    monkeypatch.setattr("app.main.get_settings", lambda: configured)
    monkeypatch.setattr("app.database.get_settings", lambda: configured)

    failing_engine = MagicMock()
    failing_engine.connect.side_effect = ConnectionRefusedError(secret_dsn)
    monkeypatch.setattr(database, "get_engine", lambda: failing_engine)

    app = create_app()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/healthz")

    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "degraded"
    assert body["database"]["status"] == "error"
    assert body["database"]["connected"] is False
    assert "ConnectionRefusedError" in body["database"]["detail"]
    assert "SUPER_SECRET_PASSWORD" not in response.text
    assert "db.example.com" not in response.text
