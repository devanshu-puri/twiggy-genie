"""Async SQLAlchemy 2.0 engine management and safe health checks."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from sqlalchemy import inspect as sa_inspect
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import get_settings, normalize_async_database_url

_engine: AsyncEngine | None = None
_engine_url: str | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine:
    """Create or return the singleton async SQLAlchemy engine."""
    global _engine, _engine_url, _session_factory

    settings = get_settings()
    async_url, connect_args = normalize_async_database_url(settings.database_url)
    if not async_url:
        raise RuntimeError("DATABASE_URL is not configured.")

    if _engine is None or _engine_url != async_url:
        _engine = create_async_engine(
            async_url,
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=10,
            connect_args=connect_args,
        )
        _engine_url = async_url
        _session_factory = async_sessionmaker(
            bind=_engine,
            class_=AsyncSession,
            expire_on_commit=False,
        )

    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Return the async session factory bound to the active engine."""
    get_engine()
    assert _session_factory is not None
    return _session_factory


async def get_db() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency yielding a scoped async database session."""
    session_factory = get_session_factory()
    async with session_factory() as session:
        yield session


async def dispose_engine() -> None:
    """Dispose the active engine cleanly during app shutdown."""
    global _engine, _engine_url, _session_factory

    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _engine_url = None
    _session_factory = None


def _existing_catalog_tables(sync_conn: Any) -> tuple[bool, bool]:
    inspector = sa_inspect(sync_conn)
    return inspector.has_table("restaurants"), inspector.has_table("dishes")


async def check_db_health() -> dict[str, Any]:
    """Check DB connectivity and optional catalog row counts without leaking credentials."""
    settings = get_settings()
    if not settings.is_database_configured:
        return {
            "status": "unconfigured",
            "connected": False,
            "restaurants": None,
            "dishes": None,
            "detail": "DATABASE_URL is not set yet (Phase 0 skeleton mode).",
        }

    try:
        engine = get_engine()
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
            has_restaurants, has_dishes = await conn.run_sync(_existing_catalog_tables)
            restaurants_count: int | None = None
            dishes_count: int | None = None
            if has_restaurants:
                restaurants_count = await conn.scalar(text("SELECT COUNT(*) FROM restaurants"))
            if has_dishes:
                dishes_count = await conn.scalar(text("SELECT COUNT(*) FROM dishes"))
        return {
            "status": "connected",
            "connected": True,
            "restaurants": restaurants_count,
            "dishes": dishes_count,
            "detail": None,
        }
    except (SQLAlchemyError, OSError, TimeoutError, RuntimeError) as exc:
        # Never echo raw exception strings that could contain DSN or credential fragments.
        return {
            "status": "error",
            "connected": False,
            "restaurants": None,
            "dishes": None,
            "detail": f"Database check failed ({type(exc).__name__}).",
        }
