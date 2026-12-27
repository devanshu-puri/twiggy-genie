"""Pydantic v2 schemas for catalog search, menus, carts, and orders."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.domain.constants import VegType
from app.domain.lifecycle import OrderStatus


class DishResponse(BaseModel):
    dish_id: str
    restaurant_id: str
    name: str
    veg_type: VegType
    jain_friendly: bool
    spice_level: int = Field(..., ge=0, le=5)
    allergens: list[str]
    price: int
    prep_minutes: int
    rating: float
    eta_minutes: int | None = None


class RestaurantSummaryResponse(BaseModel):
    restaurant_id: str
    name: str
    city: str
    cuisine: str
    safe_summary: str  # Never expose raw_description to clients/LLMs
    injection_flagged: bool
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    distance_km: float
    min_eta_minutes: int | None = None
    matching_dishes: list[DishResponse] = Field(default_factory=list)


class RestaurantDetailResponse(BaseModel):
    restaurant_id: str
    name: str
    city: str
    cuisine: str
    safe_summary: str
    injection_flagged: bool
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    distance_km: float
    dishes: list[DishResponse]
    total_dishes: int


class AddToCartRequest(BaseModel):
    dish_id: str = Field(..., min_length=1, max_length=16)
    quantity: int = Field(default=1, ge=0, le=50)
    mode: Literal["add", "set"] = "add"
    replace_cart: bool = False


class CartItemResponse(BaseModel):
    dish_id: str
    name: str
    unit_price: int
    quantity: int
    line_total: int
    veg_type: VegType
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    prep_minutes: int


class CartResponse(BaseModel):
    restaurant_id: str | None
    restaurant_name: str | None
    items: list[CartItemResponse]
    subtotal: int
    delivery_fee: int
    total: int
    estimated_eta_minutes: int
    budget_warning: str | None = None


class OrderItemResponse(BaseModel):
    dish_id: str
    name: str
    dish_name: str
    unit_price: int
    quantity: int
    line_total: int


class LifecycleEventResponse(BaseModel):
    status: OrderStatus
    timestamp: datetime
    state: Literal["completed", "current", "upcoming"]


class OrderResponse(BaseModel):
    order_id: str
    restaurant_id: str
    restaurant_name: str
    confirmation_id: str
    delivery_address: str
    subtotal: int
    delivery_fee: int
    total: int
    estimated_eta_minutes: int
    status: OrderStatus
    can_cancel: bool
    placed_at: datetime
    cancelled_at: datetime | None
    items: list[OrderItemResponse]
    timeline: list[LifecycleEventResponse]
    group_info: dict[str, Any] | None = None


class CancelOrderRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=255)


class CatalogSuggestionsResponse(BaseModel):
    city: str
    diet: str
    row1: list[str]
    row2: list[str]


class PlaceOrderRequest(BaseModel):
    confirmation_id: str = Field(..., min_length=1, max_length=64)
    high_value_confirmed: bool = False


class OrderPreviewResponse(BaseModel):
    confirmation_id: str
    restaurant_id: str
    restaurant_name: str
    delivery_address: str
    subtotal: int
    delivery_fee: int
    total: int
    estimated_eta_minutes: int
    requires_high_value_reconfirm: bool
    expires_at: datetime
    budget_warning: str | None = None
    trust_receipt: dict[str, Any]
