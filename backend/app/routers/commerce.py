"""Commerce REST endpoints: catalog search, menus, carts, and orders."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import User
from app.routers.auth import get_current_user
from app.schemas.commerce import (
    AddToCartRequest,
    CancelOrderRequest,
    CartResponse,
    CatalogSuggestionsResponse,
    OrderPreviewResponse,
    OrderResponse,
    PlaceOrderRequest,
    RestaurantDetailResponse,
    RestaurantSummaryResponse,
)
from app.services.cart_service import (
    CartError,
    add_or_update_cart_item,
    build_cart_response,
    clear_user_cart,
)
from app.services.catalog_service import (
    CatalogError,
    build_catalog_suggestions,
    get_restaurant_menu,
    search_restaurants,
)
from app.services.order_service import (
    OrderError,
    cancel_user_order,
    create_order_preview,
    get_order_for_user_or_group_member,
    list_user_orders_with_shared_groups,
    place_order_with_confirmation,
)

router = APIRouter(prefix="/api", tags=["commerce"])


@router.get("/catalog/suggestions", response_model=CatalogSuggestionsResponse)
async def read_catalog_suggestions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CatalogSuggestionsResponse:
    return await build_catalog_suggestions(db, current_user.profile)


@router.get("/restaurants", response_model=list[RestaurantSummaryResponse])
async def list_restaurants(
    query: str | None = Query(default=None, max_length=120),
    cuisine: str | None = Query(default=None, max_length=64),
    city: str | None = Query(default=None, max_length=64),
    max_price: int | None = Query(default=None, ge=0),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta_minutes: int | None = Query(default=None, ge=0),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    max_spice: int | None = Query(default=None, ge=0, le=5),
    only_open: bool = Query(default=True),
    limit: int = Query(default=8, ge=1, le=25),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[RestaurantSummaryResponse]:
    return await search_restaurants(
        db,
        current_user.profile,
        query=query,
        cuisine=cuisine,
        city=city,
        max_price=max_price,
        min_rating=min_rating,
        max_eta_minutes=max_eta_minutes,
        min_spice=min_spice,
        max_spice=max_spice,
        only_open=only_open,
        limit=limit,
    )


@router.get("/restaurants/{restaurant_id}", response_model=RestaurantDetailResponse)
async def read_restaurant_menu(
    restaurant_id: str,
    include_unsafe: bool = Query(default=False),
    max_price: int | None = Query(default=None, ge=0),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    max_spice: int | None = Query(default=None, ge=0, le=5),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> RestaurantDetailResponse:
    try:
        return await get_restaurant_menu(
            db,
            current_user.profile,
            restaurant_id,
            include_unsafe=include_unsafe,
            max_price=max_price,
            min_spice=min_spice,
            max_spice=max_spice,
        )
    except CatalogError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.get("/cart", response_model=CartResponse)
async def read_cart(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CartResponse:
    return await build_cart_response(db, current_user.profile)


@router.post("/cart/items", response_model=CartResponse)
async def mutate_cart_item(
    payload: AddToCartRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CartResponse:
    try:
        return await add_or_update_cart_item(
            db,
            current_user.profile,
            dish_id=payload.dish_id,
            quantity=payload.quantity,
            mode=payload.mode,
            replace_cart=payload.replace_cart,
        )
    except CartError as exc:
        detail: dict[str, object] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.delete("/cart", status_code=status.HTTP_204_NO_CONTENT)
async def empty_cart(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    await clear_user_cart(db, current_user.id)


@router.post("/orders/preview", response_model=OrderPreviewResponse)
async def preview_order(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrderPreviewResponse:
    try:
        confirmation, rest, eta, budget_warning, receipt = await create_order_preview(
            db, current_user.profile
        )
        return OrderPreviewResponse(
            confirmation_id=confirmation.id,
            restaurant_id=rest.id,
            restaurant_name=rest.name,
            delivery_address=current_user.profile.address,
            subtotal=confirmation.subtotal,
            delivery_fee=confirmation.delivery_fee,
            total=confirmation.total,
            estimated_eta_minutes=eta,
            requires_high_value_reconfirm=confirmation.requires_high_value_reconfirm,
            expires_at=confirmation.expires_at,
            budget_warning=budget_warning,
            trust_receipt=receipt.to_dict(),
        )
    except OrderError as exc:
        detail: dict[str, object] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.post("/orders", response_model=OrderResponse, status_code=status.HTTP_201_CREATED)
async def place_order(
    payload: PlaceOrderRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrderResponse:
    try:
        return await place_order_with_confirmation(
            db,
            current_user.profile,
            confirmation_id=payload.confirmation_id,
            high_value_confirmed=payload.high_value_confirmed,
        )
    except OrderError as exc:
        detail: dict[str, object] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.get("/orders", response_model=list[OrderResponse])
async def list_orders(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OrderResponse]:
    return await list_user_orders_with_shared_groups(db, current_user.id)


@router.get("/orders/{order_id}", response_model=OrderResponse)
async def read_order(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrderResponse:
    try:
        return await get_order_for_user_or_group_member(db, current_user.id, order_id)
    except OrderError as exc:
        detail: dict[str, object] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.post("/orders/{order_id}/cancel", response_model=OrderResponse)
async def cancel_order(
    order_id: str,
    _payload: CancelOrderRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrderResponse:
    try:
        return await cancel_user_order(db, current_user.id, order_id)
    except OrderError as exc:
        detail: dict[str, object] = {"code": exc.code, "message": exc.message}
        if exc.safe_alternatives:
            detail["safe_alternatives"] = exc.safe_alternatives
        raise HTTPException(status_code=exc.status_code, detail=detail) from exc
