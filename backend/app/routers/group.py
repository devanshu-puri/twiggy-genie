"""Group orders CRUD + SSE sync, weather/IST context suggestions, and saved eval results."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import REPO_ROOT
from app.database import get_db
from app.domain.constants import DEFAULT_CITY, DietType
from app.models import User
from app.routers.auth import get_current_user
from app.services.group_service import (
    GroupError,
    add_group_item,
    create_group_session,
    get_group_snapshot,
    join_group_session,
)
from app.services.weather_service import build_context_suggestions

router = APIRouter(prefix="/api", tags=["bonus"])

EVAL_RESULTS_DIR = REPO_ROOT / "evals" / "results"


class CreateGroupRequest(BaseModel):
    restaurant_id: str | None = Field(default=None, max_length=16)


class JoinGroupRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=120)
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)


class AddGroupItemRequest(BaseModel):
    member_id: str = Field(..., min_length=1, max_length=64)
    dish_id: str = Field(..., min_length=1, max_length=16)
    quantity: int = Field(default=1, ge=1, le=20)


@router.get("/context/suggestions")
async def context_suggestions(
    city: str = Query(default=DEFAULT_CITY, max_length=64),
) -> dict[str, Any]:
    """Return IST meal slot + optional keyless Open-Meteo weather suggestions."""
    try:
        return await build_context_suggestions(city)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "ERR_INVALID_CITY", "message": str(exc)},
        ) from exc


@router.get("/evals/results")
async def list_eval_results() -> list[dict[str, Any]]:
    """Return real saved JSON benchmark runs from evals/results/ (empty list if none exist yet)."""
    if not EVAL_RESULTS_DIR.exists():
        return []
    runs: list[dict[str, Any]] = []
    for path in sorted(EVAL_RESULTS_DIR.glob("*.json"), reverse=True):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(payload, dict) and "metrics" in payload and "results" in payload:
            runs.append(payload)
    return runs


@router.post("/groups", status_code=status.HTTP_201_CREATED)
async def create_group(
    payload: CreateGroupRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await create_group_session(db, current_user, restaurant_id=payload.restaurant_id)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.get("/groups/{code}")
async def get_group(
    code: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await get_group_snapshot(db, code)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.post("/groups/{code}/join")
async def join_group(
    code: str,
    payload: JoinGroupRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await join_group_session(
            db,
            code,
            display_name=payload.display_name,
            diet=payload.diet,
            allergens=payload.allergens,
        )
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.post("/groups/{code}/items")
async def add_item_to_group(
    code: str,
    payload: AddGroupItemRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await add_group_item(
            db,
            code,
            member_id=payload.member_id,
            dish_id=payload.dish_id,
            quantity=payload.quantity,
        )
    except GroupError as exc:
        detail: dict[str, Any] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.get("/groups/{code}/stream")
async def stream_group(
    code: str,
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Push live group table updates via SSE when members join or add dishes."""
    try:
        await get_group_snapshot(db, code)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    async def group_events() -> AsyncIterator[str]:
        last_serialized: str | None = None
        for _ in range(60):
            snapshot = await get_group_snapshot(db, code)
            encoded = json.dumps(snapshot)
            if encoded != last_serialized:
                last_serialized = encoded
                yield f"event: group\ndata: {encoded}\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(
        group_events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
