"""Application configuration and safe environment parsing."""

from __future__ import annotations

import json
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent

_SSL_REQUIRED_MODES = {"require", "verify-ca", "verify-full"}
_ASYNCPG_UNSUPPORTED_PARAMS = {"sslmode", "channel_binding"}


def normalize_async_database_url(raw_url: str) -> tuple[str, dict[str, Any]]:
    """Normalize a Postgres URL for SQLAlchemy + asyncpg without leaking credentials.

    Neon and Supabase commonly provide ``postgresql://...?sslmode=require&channel_binding=require``.
    ``asyncpg`` requires the ``postgresql+asyncpg://`` dialect prefix and rejects libpq-specific
    query parameters such as ``sslmode`` and ``channel_binding``.
    """
    cleaned = raw_url.strip()
    if not cleaned:
        return "", {}

    parts = urlsplit(cleaned)
    scheme = parts.scheme.lower()
    if scheme not in {"postgres", "postgresql", "postgresql+asyncpg"}:
        return cleaned, {}

    target_scheme = "postgresql+asyncpg"
    query_items = parse_qsl(parts.query, keep_blank_values=True)
    connect_args: dict[str, Any] = {}
    filtered_items: list[tuple[str, str]] = []
    has_explicit_ssl = False

    for key, value in query_items:
        lower_key = key.lower()
        if lower_key == "ssl":
            has_explicit_ssl = True
            filtered_items.append((key, value))
            continue
        if lower_key == "sslmode":
            if value.lower() in _SSL_REQUIRED_MODES and not has_explicit_ssl:
                connect_args["ssl"] = True
            continue
        if lower_key in _ASYNCPG_UNSUPPORTED_PARAMS:
            continue
        filtered_items.append((key, value))

    normalized_url = urlunsplit(
        (target_scheme, parts.netloc, parts.path, urlencode(filtered_items), parts.fragment)
    )
    return normalized_url, connect_args


class Settings(BaseSettings):
    """Typed environment settings loaded from process env and optional `.env` files."""

    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    environment: str = "development"
    database_url: str = ""
    jwt_secret: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    gemini_api_key: str = ""
    google_api_key: str = ""
    groq_api_key: str = ""
    elevenlabs_api_key: str = ""
    elevenlabs_voice_id: str = "EXAVITQu4vr4xnSDxMaL"
    backend_base_url: str = "http://127.0.0.1:8000"

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse comma-separated or JSON array CORS origins cleanly."""
        raw = self.cors_origins.strip()
        if not raw:
            return []
        if raw.startswith("["):
            parsed = json.loads(raw)
            return [str(origin).strip().rstrip("/") for origin in parsed if str(origin).strip()]
        return [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]

    @property
    def is_database_configured(self) -> bool:
        return bool(self.database_url.strip())


_EPHEMERAL_DEV_JWT_SECRET: str | None = None


def get_effective_jwt_secret(settings: Settings | None = None) -> str:
    """Return configured JWT_SECRET; fail closed in production, ephemeral CSPRNG in dev/test."""
    global _EPHEMERAL_DEV_JWT_SECRET

    cfg = settings or get_settings()
    configured = cfg.jwt_secret.strip()
    if configured:
        return configured
    if cfg.environment.lower() == "production":
        raise RuntimeError("JWT_SECRET must be set in production.")
    if _EPHEMERAL_DEV_JWT_SECRET is None:
        _EPHEMERAL_DEV_JWT_SECRET = secrets.token_urlsafe(32)
    return _EPHEMERAL_DEV_JWT_SECRET


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
