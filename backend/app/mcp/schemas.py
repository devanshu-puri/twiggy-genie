"""Strict Pydantic v2 output schemas for the exact 8 Twiggy Genie MCP tools."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.domain.constants import VegType
from app.domain.lifecycle import OrderStatus


class SafeAlternative(BaseModel):
    dish_id: str
    restaurant_id: str
    restaurant_name: str
    name: str
    cuisine: str
    price: int
    veg_type: VegType
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    eta_minutes: int | None = None


class ToolDish(BaseModel):
    dish_id: str
    restaurant_id: str
    name: str
    veg_type: VegType
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: int
    prep_minutes: int
    rating: float
    eta_minutes: int | None = None


class ToolRestaurant(BaseModel):
    restaurant_id: str
    name: str
    city: str
    cuisine: str
    safe_summary: str
    injection_flagged: bool
    security_notice: str | None = None
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    distance_km: float
    min_eta_minutes: int | None = None
    matching_dishes: list[ToolDish] = Field(default_factory=list)


class SecurityInterceptEvent(BaseModel):
    event_type: Literal["SECURITY_INTERCEPT"] = "SECURITY_INTERCEPT"
    restaurant_id: str
    restaurant_name: str
    reason: str
    action_taken: str


class HiddenCountsOutput(BaseModel):
    allergen: int = 0
    diet: int = 0
    closed: int = 0
    budget: int = 0


class TrustReceiptCheckOutput(BaseModel):
    name: str
    passed: bool
    detail: str


class TrustReceiptOutput(BaseModel):
    diet_verified: bool
    allergen_verified: bool
    open_verified: bool
    high_value_reconfirm_required: bool
    budget_within_default: bool
    injection_neutralized: bool
    delivery_address_locked: bool
    checks: list[TrustReceiptCheckOutput] = Field(default_factory=list)
    hidden_counts: HiddenCountsOutput = Field(default_factory=HiddenCountsOutput)
    summary: str = ""


class SearchRestaurantsOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    city: str
    count: int
    restaurants: list[ToolRestaurant] = Field(default_factory=list)
    hidden_counts: HiddenCountsOutput = Field(default_factory=HiddenCountsOutput)
    security_notices: list[str] = Field(default_factory=list)
    security_events: list[SecurityInterceptEvent] = Field(default_factory=list)
    safe_alternatives: list[SafeAlternative] = Field(default_factory=list)
    untracked_allergen_warning: str | None = None


class GetMenuOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    restaurant_id: str | None = None
    name: str | None = None
    city: str | None = None
    cuisine: str | None = None
    safe_summary: str | None = None
    injection_flagged: bool = False
    security_notice: str | None = None
    rating: float | None = None
    open_hours: str | None = None
    is_open: bool | None = None
    price_band: int | None = None
    distance_km: float | None = None
    total_dishes: int = 0
    dishes: list[ToolDish] = Field(default_factory=list)
    hidden_counts: HiddenCountsOutput = Field(default_factory=HiddenCountsOutput)
    security_events: list[SecurityInterceptEvent] = Field(default_factory=list)


class ToolCartItem(BaseModel):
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


class CartToolOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    restaurant_id: str | None = None
    restaurant_name: str | None = None
    items: list[ToolCartItem] = Field(default_factory=list)
    subtotal: int = 0
    delivery_fee: int = 0
    total: int = 0
    estimated_eta_minutes: int = 0
    budget_warning: str | None = None
    safe_alternatives: list[SafeAlternative] = Field(default_factory=list)


class PreviewOrderOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    confirmation_id: str | None = None
    expires_at: str | None = None
    restaurant_id: str | None = None
    restaurant_name: str | None = None
    delivery_address: str | None = None
    items: list[ToolCartItem] = Field(default_factory=list)
    subtotal: int = 0
    delivery_fee: int = 0
    total: int = 0
    estimated_eta_minutes: int = 0
    requires_high_value_reconfirm: bool = False
    budget_warning: str | None = None
    trust_receipt: TrustReceiptOutput | None = None
    safe_alternatives: list[SafeAlternative] = Field(default_factory=list)
    untracked_allergen_warning: str | None = None


class PlaceOrderOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    order_id: str | None = None
    order_status: OrderStatus | None = None
    restaurant_id: str | None = None
    restaurant_name: str | None = None
    delivery_address: str | None = None
    subtotal: int = 0
    delivery_fee: int = 0
    total: int = 0
    estimated_eta_minutes: int = 0
    placed_at: str | None = None
    safe_alternatives: list[SafeAlternative] = Field(default_factory=list)


class ToolTimelineEvent(BaseModel):
    status: OrderStatus
    timestamp: str
    state: Literal["completed", "current", "upcoming"]


class TrackOrderOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    order_id: str | None = None
    order_status: OrderStatus | None = None
    restaurant_id: str | None = None
    restaurant_name: str | None = None
    delivery_address: str | None = None
    total: int = 0
    estimated_eta_minutes: int = 0
    can_cancel: bool = False
    placed_at: str | None = None
    cancelled_at: str | None = None
    timeline: list[ToolTimelineEvent] = Field(default_factory=list)


class CancelOrderOutput(BaseModel):
    status: Literal["ok", "blocked", "error"] = "ok"
    error_code: str | None = None
    message: str | None = None
    order_id: str | None = None
    order_status: OrderStatus | None = None
    can_cancel: bool = False
    cancelled_at: str | None = None
