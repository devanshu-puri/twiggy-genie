"""Pydantic v2 schemas for authentication, user profiles, and MCP tokens."""

from __future__ import annotations

import re
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.constants import (
    ALLERGENS,
    DEFAULT_BUDGET,
    DEFAULT_CITY,
    DietType,
    normalize_city_name,
)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_email(value: str) -> str:
    cleaned = value.strip().lower()
    if len(cleaned) > 255 or not _EMAIL_RE.match(cleaned):
        raise ValueError("Please provide a valid email address.")
    return cleaned


_ALLERGEN_TOKEN_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")


def _normalize_allergens(values: list[str]) -> list[str]:
    """Normalize allergens (tracked + untracked like sesame/mustard/fish warned downstream)."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in values:
        token = item.strip().lower().replace(" ", "_")
        if not token:
            continue
        if not _ALLERGEN_TOKEN_RE.match(token):
            raise ValueError(
                f"Invalid allergen '{item}'. Use short letters/words (e.g., {', '.join(ALLERGENS)}, sesame)."
            )
        if token not in seen:
            seen.add(token)
            cleaned.append(token)
    return cleaned


class SignupRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    name: str = Field(..., min_length=1, max_length=120)
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = DEFAULT_CITY
    address: str | None = Field(default=None, max_length=255)
    default_budget: int = Field(default=DEFAULT_BUDGET, ge=0, le=50000)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return _validate_email(v)

    @field_validator("city")
    @classmethod
    def check_city(cls, v: str) -> str:
        return normalize_city_name(v)

    @field_validator("allergens")
    @classmethod
    def check_allergens(cls, v: list[str]) -> list[str]:
        return _normalize_allergens(v)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return _validate_email(v)


class ProfileUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    diet: DietType | None = None
    allergens: list[str] | None = None
    city: str | None = None
    address: str | None = Field(default=None, min_length=1, max_length=255)
    default_budget: int | None = Field(default=None, ge=0, le=50000)

    @field_validator("city")
    @classmethod
    def check_city(cls, v: str | None) -> str | None:
        return normalize_city_name(v) if v is not None else None

    @field_validator("allergens")
    @classmethod
    def check_allergens(cls, v: list[str] | None) -> list[str] | None:
        return _normalize_allergens(v) if v is not None else None


class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    user_id: str
    diet: DietType
    allergens: list[str]
    city: str
    address: str
    lat: float
    lng: float
    default_budget: int


class UserResponse(BaseModel):
    id: str
    email: str
    name: str
    is_eval_user: bool
    profile: ProfileResponse


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    mcp_token: str | None = None
    user: UserResponse


class TokenCreateRequest(BaseModel):
    label: str = Field(default="mcp-client", min_length=1, max_length=120)
    strict_elicitation: bool = False


class TokenInfoResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    label: str
    strict_elicitation: bool
    created_at: datetime
    revoked_at: datetime | None


class TokenCreatedResponse(BaseModel):
    id: str
    label: str
    token: str
    strict_elicitation: bool
    created_at: datetime
