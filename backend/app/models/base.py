"""Shared SQLAlchemy 2.0 declarative base and portable column helpers."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import JSON
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase

# Native JSONB on PostgreSQL, portable JSON on SQLite for fast local unit tests.
PortableJSON = JSON().with_variant(JSONB(), "postgresql")


def new_uuid() -> str:
    """Generate a string UUID4 primary key."""
    return str(uuid4())


def utc_now() -> datetime:
    """Return a timezone-aware UTC timestamp."""
    return datetime.now(UTC)


class Base(DeclarativeBase):
    """Declarative base shared by all Twiggy Genie ORM models."""
