"""Exact eval token endpoint: POST /api/eval/token."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.domain.constants import DEFAULT_BUDGET, DEFAULT_CITY, DietType, normalize_city_name
from app.schemas.auth import _normalize_allergens
from app.services.auth_service import create_isolated_eval_user

router = APIRouter(prefix="/api/eval", tags=["eval"])


class EvalTokenRequest(BaseModel):
    """Contract input creating an isolated fresh evaluation user + profile."""

    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = DEFAULT_CITY
    budget: int = Field(default=DEFAULT_BUDGET, ge=0, le=50000)

    @field_validator("city")
    @classmethod
    def check_city(cls, v: str) -> str:
        return normalize_city_name(v)

    @field_validator("allergens")
    @classmethod
    def check_allergens(cls, v: list[str]) -> list[str]:
        return _normalize_allergens(v)


class EvalTokenResponse(BaseModel):
    """Contract output returning the per-user Bearer token for `/mcp`."""

    token: str


@router.post("/token", response_model=EvalTokenResponse, status_code=status.HTTP_200_OK)
async def issue_eval_token(
    payload: EvalTokenRequest,
    db: AsyncSession = Depends(get_db),
) -> EvalTokenResponse:
    """Create a fresh isolated user anchored to city centroid and return its MCP token."""
    _user, raw_mcp_token = await create_isolated_eval_user(
        db,
        diet=payload.diet,
        allergens=payload.allergens,
        city=payload.city,
        budget=payload.budget,
    )
    return EvalTokenResponse(token=raw_mcp_token)
