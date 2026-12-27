"""Group orders CRUD + live menu + contri split + host checkout + SSE sync, weather, evals."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import REPO_ROOT
from app.database import get_db
from app.domain.constants import DEFAULT_CITY, DietType
from app.models import User
from app.routers.auth import get_current_user
from app.services.auth_service import AuthError, resolve_user_by_bearer
from app.services.group_service import (
    GroupError,
    add_group_item,
    checkout_group_order,
    clear_group_items,
    create_group_session,
    ensure_group_schema,
    get_group_restaurant_menu,
    get_group_snapshot,
    join_group_session,
    list_group_restaurants,
    remove_group_item,
    update_group_item,
)
from app.services.weather_service import build_context_suggestions

router = APIRouter(prefix="/api", tags=["bonus"])
_optional_bearer = HTTPBearer(auto_error=False)

EVAL_RESULTS_DIR = REPO_ROOT / "evals" / "results"

__all__ = ["ensure_group_schema", "router"]


class CreateGroupRequest(BaseModel):
    restaurant_id: str | None = Field(default=None, max_length=16)


class JoinGroupRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=120)
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)


class AddGroupItemRequest(BaseModel):
    member_id: str = Field(..., min_length=1, max_length=64)
    dish_id: str = Field(..., min_length=1, max_length=16)
    quantity: int = Field(default=1, ge=1, le=50)
    shared_member_ids: list[str] | None = None


class UpdateGroupItemRequest(BaseModel):
    quantity: int | None = Field(default=None, ge=0, le=50)
    shared_member_ids: list[str] | None = None


class CheckoutGroupRequest(BaseModel):
    high_value_confirmed: bool = False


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
    credentials: HTTPAuthorizationCredentials | None = Depends(_optional_bearer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    viewer_user_id: str | None = None
    if credentials is not None and credentials.scheme.lower() == "bearer":
        try:
            viewer_user_id = (await resolve_user_by_bearer(db, credentials.credentials)).id
        except AuthError:
            viewer_user_id = None
    try:
        return await get_group_snapshot(db, code, viewer_user_id=viewer_user_id)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.get("/groups/{code}/restaurants")
async def group_restaurants(
    code: str,
    query: str | None = Query(default=None, max_length=120),
    cuisine: str | None = Query(default=None, max_length=64),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    try:
        return await list_group_restaurants(db, code, query=query, cuisine=cuisine)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.get("/groups/{code}/restaurants/{restaurant_id}/menu")
async def group_restaurant_menu(
    code: str,
    restaurant_id: str,
    member_id: str | None = Query(default=None, max_length=64),
    query: str | None = Query(default=None, max_length=120),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await get_group_restaurant_menu(
            db, code, restaurant_id, member_id=member_id, query=query
        )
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
            shared_member_ids=payload.shared_member_ids,
        )
    except GroupError as exc:
        detail: dict[str, Any] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.patch("/groups/{code}/items/{item_id}")
async def patch_item_in_group(
    code: str,
    item_id: str,
    payload: UpdateGroupItemRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await update_group_item(
            db,
            code,
            item_id,
            quantity=payload.quantity,
            shared_member_ids=payload.shared_member_ids,
        )
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.delete("/groups/{code}/items/{item_id}")
async def delete_item_from_group(
    code: str,
    item_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await remove_group_item(db, code, item_id)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.post("/groups/{code}/clear")
async def clear_group_table(
    code: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await clear_group_items(db, code, current_user)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.post("/groups/{code}/checkout")
async def checkout_group(
    code: str,
    payload: CheckoutGroupRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await checkout_group_order(
            db,
            code,
            current_user,
            high_value_confirmed=payload.high_value_confirmed,
        )
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.get("/groups/{code}/stream")
async def stream_group(
    code: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Push live group table updates via SSE when members join, split, or place the order."""
    try:
        await get_group_snapshot(db, code)
    except GroupError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    async def group_events() -> AsyncIterator[str]:
        last_serialized: str | None = None
        for _ in range(180):
            if await request.is_disconnected():
                return
            snapshot = await get_group_snapshot(db, code)
            encoded = json.dumps(snapshot)
            if encoded != last_serialized:
                last_serialized = encoded
                yield f"event: group\ndata: {encoded}\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(
        group_events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )
