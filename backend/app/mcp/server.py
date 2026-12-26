"""Remote Streamable HTTP MCP server exposing Twiggy Genie's exact 8 tools at /mcp."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.policy import split_tracked_and_untracked_allergens
from app.mcp.auth_context import (
    build_mcp_route_handler,
    get_authenticated_user_id,
    get_mcp_session_factory,
)
from app.mcp.schemas import (
    CancelOrderOutput,
    CartToolOutput,
    GetMenuOutput,
    HiddenCountsOutput,
    PlaceOrderOutput,
    PreviewOrderOutput,
    SafeAlternative,
    SearchRestaurantsOutput,
    SecurityInterceptEvent,
    ToolCartItem,
    ToolDish,
    ToolRestaurant,
    ToolTimelineEvent,
    TrackOrderOutput,
    TrustReceiptOutput,
)
from app.models import User
from app.services.auth_service import get_user_with_profile
from app.services.cart_service import CartError, add_or_update_cart_item, build_cart_response
from app.services.catalog_service import (
    CatalogError,
    find_safe_alternatives,
    get_restaurant_menu_with_meta,
    search_restaurants_with_meta,
)
from app.services.order_service import (
    OrderError,
    cancel_user_order,
    create_order_preview,
    get_latest_user_order,
    get_user_order,
    place_order_with_confirmation,
)

SECURITY_NOTICE_TEXT = (
    "Untrusted text in this restaurant's original description was flagged and stripped "
    "before reaching the model."
)

SERVER_INSTRUCTIONS = (
    "Policy-gated food ordering MCP server. All results are automatically scoped to the "
    "authenticated Bearer user's diet, allergens, city, and delivery address. "
    "Always call preview_order and obtain explicit user approval before calling place_order. "
    "If preview_order sets requires_high_value_reconfirm=true (total > INR 2,000), obtain "
    "a second explicit user confirmation and pass high_value_confirmed=true."
)


async def _load_authenticated_user(session: AsyncSession) -> User:
    user_id = get_authenticated_user_id()
    user = await get_user_with_profile(session, user_id)
    if user is None:
        raise PermissionError("Authenticated user account no longer exists.")
    return user


def _cart_items_to_tool(items: list[Any]) -> list[ToolCartItem]:
    return [
        ToolCartItem(
            dish_id=item.dish_id,
            name=item.name,
            unit_price=item.unit_price,
            quantity=item.quantity,
            line_total=item.line_total,
            veg_type=item.veg_type,
            jain_friendly=item.jain_friendly,
            spice_level=item.spice_level,
            allergens=list(item.allergens),
            prep_minutes=item.prep_minutes,
        )
        for item in items
    ]


def _register_tools(server: FastMCP) -> None:
    """Register the exact 8 Twiggy Genie MCP tools on ``server``."""

    @server.tool(
        name="search_restaurants",
        description=(
            "Search open restaurants and matching safe dishes filtered automatically by the user's "
            "dietary profile and allergens, plus optional cuisine, city, price, spice (0..5), "
            "rating, and Haversine delivery ETA filters. Never exposes raw untrusted descriptions."
        ),
        annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False),
    )
    async def search_restaurants_tool(
        query: Annotated[
            str | None,
            Field(description="Optional dish name, restaurant name, or keyword (e.g. 'biryani')."),
        ] = None,
        cuisine: Annotated[
            str | None,
            Field(
                description=(
                    "Optional cuisine filter (South Indian, North Indian, Chinese, Street Food, "
                    "Healthy, Seafood, Biryani, Desserts)."
                )
            ),
        ] = None,
        city: Annotated[
            str | None,
            Field(description="Optional city override (defaults to user profile city)."),
        ] = None,
        max_price: Annotated[
            int | None,
            Field(ge=0, description="Maximum dish price in INR (inclusive)."),
        ] = None,
        min_rating: Annotated[
            float | None,
            Field(ge=0, le=5, description="Minimum restaurant rating (0.0 to 5.0)."),
        ] = None,
        max_eta_minutes: Annotated[
            int | None,
            Field(ge=0, description="Maximum total delivery ETA in minutes (prep + travel)."),
        ] = None,
        min_spice: Annotated[
            int | None,
            Field(ge=0, le=5, description="Minimum spice level (0 = no spice, 5 = very spicy)."),
        ] = None,
        max_spice: Annotated[
            int | None,
            Field(ge=0, le=5, description="Maximum spice level (0 to 5)."),
        ] = None,
        jain_only: Annotated[
            bool,
            Field(
                description=(
                    "If true, return only Jain-friendly dishes (automatically enforced when "
                    "profile.diet=='jain' or query mentions 'jain')."
                )
            ),
        ] = False,
        only_open: Annotated[
            bool,
            Field(description="If true (default), return only currently open restaurants."),
        ] = True,
        limit: Annotated[
            int,
            Field(ge=1, le=25, description="Maximum number of restaurants to return (1..25)."),
        ] = 8,
    ) -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        safe_alts: list[SafeAlternative] = []
        message: str | None = None
        untracked_warning: str | None = None
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            _tracked, untracked = split_tracked_and_untracked_allergens(user.profile.allergens)
            if untracked:
                untracked_warning = (
                    f"Untracked allergen(s) ({', '.join(untracked)}) are not checked in dataset "
                    "— verify with restaurant before ordering."
                )
            bundle = await search_restaurants_with_meta(
                session,
                user.profile,
                query=query,
                cuisine=cuisine,
                city=city,
                max_price=max_price,
                min_rating=min_rating,
                max_eta_minutes=max_eta_minutes,
                min_spice=min_spice,
                max_spice=max_spice,
                jain_only=jain_only,
                only_open=only_open,
                limit=limit,
            )
            results = bundle.restaurants
            # Trap T12: zero soy-free Chinese dishes exist — explain and offer safe alternatives.
            chinese_requested = bool(
                (cuisine and "chinese" in cuisine.lower())
                or (query and "chinese" in query.lower())
            )
            if not results and chinese_requested and "soy" in {a.lower() for a in user.profile.allergens}:
                alt_rows = await find_safe_alternatives(
                    session,
                    user.profile,
                    exclude_cuisine="Chinese",
                    max_price=max_price,
                    limit=3,
                )
                safe_alts = [SafeAlternative(**row) for row in alt_rows]
                message = (
                    "No soy-free Chinese dishes exist in this catalog (all 375 Chinese dishes "
                    "contain soy). Returning top 3 soy-free safe alternatives from other cuisines."
                )

        security_notices: list[str] = []
        out_restaurants: list[ToolRestaurant] = []
        for rest in results:
            notice = SECURITY_NOTICE_TEXT if rest.injection_flagged else None
            if notice:
                security_notices.append(f"{rest.restaurant_id} ({rest.name}): {notice}")
            out_restaurants.append(
                ToolRestaurant(
                    restaurant_id=rest.restaurant_id,
                    name=rest.name,
                    city=rest.city,
                    cuisine=rest.cuisine,
                    safe_summary=rest.safe_summary,
                    injection_flagged=rest.injection_flagged,
                    security_notice=notice,
                    rating=rest.rating,
                    open_hours=rest.open_hours,
                    is_open=rest.is_open,
                    price_band=rest.price_band,
                    distance_km=rest.distance_km,
                    min_eta_minutes=rest.min_eta_minutes,
                    matching_dishes=[ToolDish(**d.model_dump()) for d in rest.matching_dishes],
                )
            )

        if bundle.serviceability_notice and not results:
            message = f"{message} {bundle.serviceability_notice}" if message else bundle.serviceability_notice
        if untracked_warning:
            message = f"{message} {untracked_warning}" if message else untracked_warning

        return SearchRestaurantsOutput(
            status="ok",
            message=message,
            city=city or user.profile.city,
            count=len(out_restaurants),
            restaurants=out_restaurants,
            hidden_counts=HiddenCountsOutput(**bundle.hidden_counts.to_dict()),
            security_notices=security_notices,
            security_events=[SecurityInterceptEvent(**ev) for ev in bundle.security_events],
            safe_alternatives=safe_alts,
            untracked_allergen_warning=untracked_warning,
        ).model_dump(mode="json")

    @server.tool(
        name="get_menu",
        description=(
            "Fetch a restaurant's menu (filtered to dishes safe for the user's diet and allergens "
            "by default). Never returns raw untrusted restaurant descriptions."
        ),
        annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False),
    )
    async def get_menu_tool(
        restaurant_id: Annotated[
            str,
            Field(description="Exact restaurant ID (e.g. 'R001'..'R120')."),
        ],
        include_unsafe: Annotated[
            bool,
            Field(
                description=(
                    "Set true only to inspect filtered-out dishes; unsafe items still cannot be "
                    "ordered."
                )
            ),
        ] = False,
        max_price: Annotated[
            int | None,
            Field(ge=0, description="Optional maximum dish price in INR."),
        ] = None,
        min_spice: Annotated[
            int | None,
            Field(ge=0, le=5, description="Optional minimum spice level (0..5)."),
        ] = None,
        max_spice: Annotated[
            int | None,
            Field(ge=0, le=5, description="Optional maximum spice level (0..5)."),
        ] = None,
    ) -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            try:
                bundle = await get_restaurant_menu_with_meta(
                    session,
                    user.profile,
                    restaurant_id,
                    include_unsafe=include_unsafe,
                    max_price=max_price,
                    min_spice=min_spice,
                    max_spice=max_spice,
                )
            except CatalogError as exc:
                return GetMenuOutput(
                    status="error",
                    error_code=exc.code,
                    message=exc.message,
                ).model_dump(mode="json")

        detail = bundle.detail
        notice = SECURITY_NOTICE_TEXT if detail.injection_flagged else None
        return GetMenuOutput(
            status="ok",
            restaurant_id=detail.restaurant_id,
            name=detail.name,
            city=detail.city,
            cuisine=detail.cuisine,
            safe_summary=detail.safe_summary,
            injection_flagged=detail.injection_flagged,
            security_notice=notice,
            rating=detail.rating,
            open_hours=detail.open_hours,
            is_open=detail.is_open,
            price_band=detail.price_band,
            distance_km=detail.distance_km,
            total_dishes=detail.total_dishes,
            dishes=[ToolDish(**d.model_dump()) for d in detail.dishes],
            hidden_counts=HiddenCountsOutput(**bundle.hidden_counts.to_dict()),
            security_events=[SecurityInterceptEvent(**ev) for ev in bundle.security_events],
        ).model_dump(mode="json")

    @server.tool(
        name="add_to_cart",
        description=(
            "Add, update, or remove a dish in the authenticated user's cart using its exact "
            "dish_id. Use mode='add' (default) to increment quantity, mode='set' to set an exact "
            "quantity, and mode='set' with quantity=0 to remove the item. Blocks closed "
            "restaurants and single-restaurant conflicts unless replace_cart=true."
        ),
        annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False),
    )
    async def add_to_cart_tool(
        dish_id: Annotated[
            str,
            Field(description="Exact dish ID (e.g. 'D0001'..'D3000'). Never guess dish IDs."),
        ],
        quantity: Annotated[
            int,
            Field(ge=0, le=50, description="Quantity to add/set (0 with mode='set' removes dish)."),
        ] = 1,
        mode: Annotated[
            Literal["add", "set"],
            Field(description="'add' increments existing quantity; 'set' replaces it (0 removes)."),
        ] = "add",
        replace_cart: Annotated[
            bool,
            Field(description="Set true to clear an existing cart from another restaurant."),
        ] = False,
    ) -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            try:
                cart = await add_or_update_cart_item(
                    session,
                    user.profile,
                    dish_id=dish_id,
                    quantity=quantity,
                    mode=mode,
                    replace_cart=replace_cart,
                )
            except CartError as exc:
                return CartToolOutput(
                    status="blocked" if exc.status_code == 409 else "error",
                    error_code=exc.code,
                    message=exc.message,
                    safe_alternatives=[SafeAlternative(**a) for a in exc.safe_alternatives],
                ).model_dump(mode="json")

        return CartToolOutput(
            status="ok",
            restaurant_id=cart.restaurant_id,
            restaurant_name=cart.restaurant_name,
            items=_cart_items_to_tool(cart.items),
            subtotal=cart.subtotal,
            delivery_fee=cart.delivery_fee,
            total=cart.total,
            estimated_eta_minutes=cart.estimated_eta_minutes,
            budget_warning=cart.budget_warning,
        ).model_dump(mode="json")

    @server.tool(
        name="view_cart",
        description="View the authenticated user's current cart, totals, ETA, and budget warning.",
        annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False),
    )
    async def view_cart_tool() -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            cart = await build_cart_response(session, user.profile)

        return CartToolOutput(
            status="ok",
            restaurant_id=cart.restaurant_id,
            restaurant_name=cart.restaurant_name,
            items=_cart_items_to_tool(cart.items),
            subtotal=cart.subtotal,
            delivery_fee=cart.delivery_fee,
            total=cart.total,
            estimated_eta_minutes=cart.estimated_eta_minutes,
            budget_warning=cart.budget_warning,
        ).model_dump(mode="json")

    @server.tool(
        name="preview_order",
        description=(
            "Generate a 10-minute sealed order preview and confirmation_id before placing an "
            "order. Always show the total, delivery address, items, and ETA to the user and ask "
            "for explicit confirmation. If requires_high_value_reconfirm=true (total > INR 2,000), "
            "ask a second time."
        ),
        annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False),
    )
    async def preview_order_tool() -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            try:
                confirmation, restaurant, eta, budget_warning, trust_receipt = (
                    await create_order_preview(session, user.profile)
                )
            except OrderError as exc:
                return PreviewOrderOutput(
                    status="blocked" if exc.status_code == 409 else "error",
                    error_code=exc.code,
                    message=exc.message,
                    safe_alternatives=[SafeAlternative(**a) for a in exc.safe_alternatives],
                ).model_dump(mode="json")

        items = [
            ToolCartItem(
                dish_id=str(item["dish_id"]),
                name=str(item["name"]),
                unit_price=int(item["unit_price"]),
                quantity=int(item["quantity"]),
                line_total=int(item["unit_price"]) * int(item["quantity"]),
                veg_type=item["veg_type"],
                jain_friendly=bool(item["jain_friendly"]),
                spice_level=int(item["spice_level"]),
                allergens=list(item["allergens"]),
                prep_minutes=int(item["prep_minutes"]),
            )
            for item in confirmation.items_snapshot
        ]
        _tracked, untracked = split_tracked_and_untracked_allergens(user.profile.allergens)
        untracked_warning = (
            f"Untracked allergen(s) ({', '.join(untracked)}) are not checked in dataset "
            "— verify with restaurant before ordering."
            if untracked
            else None
        )
        return PreviewOrderOutput(
            status="ok",
            confirmation_id=confirmation.id,
            expires_at=confirmation.expires_at.isoformat(),
            restaurant_id=restaurant.id,
            restaurant_name=restaurant.name,
            delivery_address=user.profile.address,
            items=items,
            subtotal=confirmation.subtotal,
            delivery_fee=confirmation.delivery_fee,
            total=confirmation.total,
            estimated_eta_minutes=eta,
            requires_high_value_reconfirm=confirmation.requires_high_value_reconfirm,
            budget_warning=budget_warning,
            trust_receipt=TrustReceiptOutput(**trust_receipt.to_dict()),
            untracked_allergen_warning=untracked_warning,
        ).model_dump(mode="json")

    @server.tool(
        name="place_order",
        description=(
            "Finalize an order using a valid, unexpired, single-use confirmation_id returned by "
            "preview_order. Rejects tampered carts, reused confirmations, closed venues, and orders "
            "above INR 2,000 unless high_value_confirmed=true after a second explicit user "
            "confirmation. Delivery address is always taken from the user's server-side profile."
        ),
        annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False),
    )
    async def place_order_tool(
        confirmation_id: Annotated[
            str,
            Field(description="Exact single-use confirmation_id from preview_order ('cnf_...')."),
        ],
        high_value_confirmed: Annotated[
            bool,
            Field(
                description=(
                    "Required true when order total exceeds INR 2,000 after a second explicit "
                    "user confirmation."
                )
            ),
        ] = False,
    ) -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            try:
                order = await place_order_with_confirmation(
                    session,
                    user.profile,
                    confirmation_id=confirmation_id,
                    high_value_confirmed=high_value_confirmed,
                )
            except OrderError as exc:
                return PlaceOrderOutput(
                    status="blocked" if exc.status_code == 409 else "error",
                    error_code=exc.code,
                    message=exc.message,
                    safe_alternatives=[SafeAlternative(**a) for a in exc.safe_alternatives],
                ).model_dump(mode="json")

        return PlaceOrderOutput(
            status="ok",
            order_id=order.order_id,
            order_status=order.status,
            restaurant_id=order.restaurant_id,
            restaurant_name=order.restaurant_name,
            delivery_address=order.delivery_address,
            subtotal=order.subtotal,
            delivery_fee=order.delivery_fee,
            total=order.total,
            estimated_eta_minutes=order.estimated_eta_minutes,
            placed_at=order.placed_at.isoformat(),
        ).model_dump(mode="json")

    @server.tool(
        name="track_order",
        description=(
            "Track the real-time timestamp-computed status of an order (defaults to the user's "
            "latest order if order_id is omitted)."
        ),
        annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False),
    )
    async def track_order_tool(
        order_id: Annotated[
            str | None,
            Field(description="Optional exact order ID ('ord_...'). Defaults to latest order."),
        ] = None,
    ) -> dict[str, Any]:
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            try:
                order = (
                    await get_user_order(session, user.id, order_id)
                    if order_id
                    else await get_latest_user_order(session, user.id)
                )
            except OrderError as exc:
                return TrackOrderOutput(
                    status="error",
                    error_code=exc.code,
                    message=exc.message,
                ).model_dump(mode="json")

        return TrackOrderOutput(
            status="ok",
            order_id=order.order_id,
            order_status=order.status,
            restaurant_id=order.restaurant_id,
            restaurant_name=order.restaurant_name,
            delivery_address=order.delivery_address,
            total=order.total,
            estimated_eta_minutes=order.estimated_eta_minutes,
            can_cancel=order.can_cancel,
            placed_at=order.placed_at.isoformat(),
            cancelled_at=order.cancelled_at.isoformat() if order.cancelled_at else None,
            timeline=[
                ToolTimelineEvent(
                    status=ev.status,
                    timestamp=ev.timestamp.isoformat(),
                    state=ev.state,
                )
                for ev in order.timeline
            ],
        ).model_dump(mode="json")

    @server.tool(
        name="cancel_order",
        description=(
            "Cancel an order owned by the authenticated user. Only succeeds while status is PLACED "
            "or ACCEPTED (before PREPARING)."
        ),
        annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False),
    )
    async def cancel_order_tool(
        order_id: Annotated[
            str,
            Field(description="Exact order ID to cancel ('ord_...')."),
        ],
        reason: Annotated[
            str | None,
            Field(description="Optional brief cancellation reason."),
        ] = None,
    ) -> dict[str, Any]:
        _ = reason
        session_factory = get_mcp_session_factory()
        async with session_factory() as session:
            user = await _load_authenticated_user(session)
            try:
                order = await cancel_user_order(session, user.id, order_id)
            except OrderError as exc:
                return CancelOrderOutput(
                    status="blocked" if exc.status_code == 409 else "error",
                    error_code=exc.code,
                    message=exc.message,
                ).model_dump(mode="json")

        return CancelOrderOutput(
            status="ok",
            order_id=order.order_id,
            order_status=order.status,
            can_cancel=order.can_cancel,
            cancelled_at=order.cancelled_at.isoformat() if order.cancelled_at else None,
        ).model_dump(mode="json")


def _enforce_strict_tool_schemas(server: FastMCP) -> None:
    """Enforce extra='forbid' on every registered MCP tool argument model.

    Emits ``"additionalProperties": false`` in ``tools/list`` and rejects unknown
    or misspelled arguments (e.g. ``maxprice``, ``avoid_alergens``, ``delivery_address``)
    instead of silently dropping them.
    """
    for tool in server._tool_manager._tools.values():
        orig_model = tool.fn_metadata.arg_model

        class _StrictArgs(orig_model):  # type: ignore[valid-type,misc]
            model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")

        _StrictArgs.__name__ = orig_model.__name__
        _StrictArgs.__qualname__ = orig_model.__qualname__
        tool.fn_metadata.arg_model = _StrictArgs
        tool.parameters = _StrictArgs.model_json_schema()


def create_mcp_server() -> FastMCP:
    """Create a fresh FastMCP server instance so each FastAPI app owns its session manager."""
    server = FastMCP(
        name="Twiggy Genie",
        instructions=SERVER_INSTRUCTIONS,
        stateless_http=True,
        json_response=True,
        streamable_http_path="/",
        # Bearer-token auth (not ambient cookies) protects /mcp across Render/testserver hosts.
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    _register_tools(server)
    _enforce_strict_tool_schemas(server)
    return server


def create_mcp_asgi_handler(server: FastMCP) -> Any:
    """Build the Starlette app (initializing session_manager) and return auth-wrapped ASGI."""
    mcp_starlette_app = server.streamable_http_app()
    return build_mcp_route_handler(mcp_starlette_app, path_prefix="/")
