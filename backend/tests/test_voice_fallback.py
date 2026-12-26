"""Tests for zero-key Browser Web Speech API fallback on POST /api/voice/tts."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config import get_settings
from app.database import get_db
from app.main import create_app
from app.models import Base


@pytest.mark.asyncio
async def test_voice_tts_returns_200_browser_fallback_when_unconfigured(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ELEVENLABS_API_KEY", "")
    get_settings.cache_clear()
    try:
        db_file = tmp_path / "voice_test.db"
        engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
        factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        app = create_app()

        async def _override_get_db():
            async with factory() as session:
                yield session

        app.dependency_overrides[get_db] = _override_get_db
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            tok = (await client.post("/api/eval/token", json={"diet": "veg"})).json()["token"]
            resp = await client.post(
                "/api/voice/tts",
                headers={"Authorization": f"Bearer {tok}"},
                json={"text": "Order placed for ₹124"},
            )
            assert resp.status_code == 200
            assert resp.json() == {"provider": "browser_web_speech", "fallback": True}

        await engine.dispose()
    finally:
        get_settings.cache_clear()
