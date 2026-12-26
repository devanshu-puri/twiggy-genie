"""LangGraph Genie orchestrator with real /mcp tool calls and deterministic human approval."""

from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, TypedDict

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import END, START, StateGraph

from app.agent.llm_router import LLMRouter, LLMUnavailableError
from app.agent.mcp_client import TwiggyMCPClient
from app.agent.prompts import build_system_prompt
from app.domain.constants import HIGH_VALUE_THRESHOLD
from app.domain.discovery import (
    detect_clarification_need,
    flatten_search_results,
    is_discovery_only_query,
    parse_refinement_request,
    refine_search_results,
)

MAX_TOOL_ITERATIONS = 6

EventCallback = Callable[[str, dict[str, Any]], Awaitable[None]]

# Whole-utterance approval/rejection patterns (English + Hinglish) preventing false positives
# like "yes, but make it spicy" or "confirm if under 200".
_APPROVAL_RE = re.compile(
    r"^\s*(?:(?:yes|yeah|yup|ok|okay|haan|han|ha|haan\s+ji)[\s,]+)?(?:"
    r"yes|yep|yeah|yup|confirm|confirmed|confirm\s+order|place\s+it|place\s+order|"
    r"place\s+the\s+order|go\s+ahead|approve|approved|proceed|do\s+it|please|"
    r"haan|han|ha|haan\s+ji|confirm\s+kar\s*do|order\s+kar\s*do|kar\s*do|kardo|"
    r"theek\s+hai\s+kar\s*do"
    r")[\s!.।]*$",
    re.IGNORECASE,
)
_REJECTION_RE = re.compile(
    r"^\s*(?:"
    r"no|nope|cancel|cancel\s+it|don'?t|stop|abort|never\s*mind|skip|"
    r"nahi|nah|mat\s+karo|rehne\s+do|cancel\s+kar\s*do"
    r")[\s!.।]*$",
    re.IGNORECASE,
)


def is_explicit_approval(text: str) -> bool:
    """Return True only for unambiguous standalone approval messages."""
    return bool(_APPROVAL_RE.match(text or ""))


def is_explicit_rejection(text: str) -> bool:
    """Return True only for unambiguous standalone rejection messages."""
    return bool(_REJECTION_RE.match(text or ""))


_ACTIONABLE_BUDGET_RE = re.compile(
    r"\b(?:under|below|within|max|upto|up\s+to|less\s+than)\s*(?:₹|rs\.?|inr)?\s*\d{2,5}\b",
    re.IGNORECASE,
)
_ACTIONABLE_ORDER_RE = re.compile(
    r"\b(?:order|get\s+me|pack|buy|send\s+me|for\s+two|for\s+\d+)\b",
    re.IGNORECASE,
)
_FOR_QTY_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5}


def _extract_requested_qty(text: str) -> int:
    """Infer explicit quantity for auto-staging (e.g., 'for two' -> 2, '10 paneer' -> 10)."""
    m_for_word = re.search(r"\bfor\s+(one|two|three|four|five)\b", text or "", re.IGNORECASE)
    if m_for_word:
        return _FOR_QTY_WORDS[m_for_word.group(1).lower()]
    m_for_num = re.search(r"\bfor\s+(\d{1,2})\b", text or "", re.IGNORECASE)
    if m_for_num:
        return max(1, min(20, int(m_for_num.group(1))))
    m_lead_qty = re.search(r"\b(?:order|get\s+me|pack|buy)\s+(\d{1,2})\b", text or "", re.IGNORECASE)
    if m_lead_qty:
        return max(1, min(20, int(m_lead_qty.group(1))))
    return 1


def _is_actionable_order_intent(text: str) -> bool:
    """Return True when the prompt carries clear budget/quantity/order constraints."""
    cleaned = text or ""
    return bool(_ACTIONABLE_BUDGET_RE.search(cleaned) or _ACTIONABLE_ORDER_RE.search(cleaned))


_PREVIEW_CART_RE = re.compile(
    r"^\s*(?:please\s+)?(?:preview(?:\s+my)?\s+(?:order|cart)|show(?:\s+the)?\s+trust\s+receipt|"
    r"view(?:\s+my)?\s+cart|check(?:\s+my)?\s+cart|checkout|show\s+cart)\s*[?.!]*\s*$",
    re.IGNORECASE,
)
_VIEW_CART_ONLY_RE = re.compile(r"\b(?:view|check|show)\s+(?:my\s+)?cart\b", re.IGNORECASE)
_CUISINE_KEYWORDS: tuple[tuple[str, str], ...] = (
    ("south indian", "South Indian"),
    ("north indian", "North Indian"),
    ("street food", "Street Food"),
    ("chinese", "Chinese"),
    ("healthy", "Healthy"),
    ("seafood", "Seafood"),
    ("biryani", "Biryani"),
    ("dessert", "Desserts"),
)
_DISH_KEYWORDS: tuple[str, ...] = (
    "paneer biryani",
    "chicken biryani",
    "butter chicken",
    "kadhai chicken",
    "kadai chicken",
    "kadhai paneer",
    "kadai paneer",
    "masala dosa",
    "idli",
    "dosa",
    "vada",
    "paneer",
    "chicken",
    "biryani",
    "prawn",
    "fish",
    "rasmalai",
    "gulab jamun",
    "brownie",
    "dessert",
    "kathi roll",
    "fried rice",
    "noodles",
    "khichdi",
    "samosa",
    "bhel",
    "puri",
    "naan",
    "paratha",
)


def parse_fallback_search_args(text: str) -> dict[str, Any]:
    """Deterministically parse search filters when all LLM providers are rate-limited."""
    lower = (text or "").lower()
    args: dict[str, Any] = {"limit": 5}

    # Price caps ("under ₹300", "300 ke andar", "below 250", "upto 400").
    m_under = re.search(
        r"(?:under|below|within|max|upto|up\s+to|less\s+than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})",
        lower,
    )
    m_andar = re.search(r"(?:₹|rs\.?|inr)?\s*(\d{2,5})\s*ke\s+andar", lower)
    if m_under:
        args["max_price"] = int(m_under.group(1))
    elif m_andar:
        args["max_price"] = int(m_andar.group(1))

    # ETA ("in 30 min", "within 25 minutes").
    m_eta = re.search(r"(?:in|within|under)\s+(\d{1,3})\s*(?:min|mins|minutes)\b", lower)
    if m_eta:
        args["max_eta_minutes"] = int(m_eta.group(1))

    # Spice keywords (English + Hinglish).
    if re.search(r"\b(?:spicy|teekha|tikha|hot|mirchi|masala)\b", lower):
        args["min_spice"] = 3
    elif re.search(r"\b(?:mild|less\s+spicy|not\s+spicy|low\s+spice|light)\b", lower):
        args["max_spice"] = 2

    if re.search(r"\bjain\b", lower):
        args["jain_only"] = True

    for needle, canonical in _CUISINE_KEYWORDS:
        if needle in lower:
            args["cuisine"] = canonical
            break

    for kw in _DISH_KEYWORDS:
        if kw in lower and kw != "dessert" and kw != "biryani":
            args["query"] = kw
            break
    if "query" not in args and "biryani" in lower and "cuisine" not in args:
        args["query"] = "biryani"

    return args


@dataclass
class AgentTurnResult:
    """Structured result persisted to ``chat_sessions``/``chat_messages`` and streamed via SSE."""

    assistant_text: str
    tool_trace: list[dict[str, Any]] = field(default_factory=list)
    security_events: list[dict[str, Any]] = field(default_factory=list)
    trust_receipt: dict[str, Any] | None = None
    pending_confirmation_id: str | None = None
    pending_high_value_step: int = 0
    order_placed: dict[str, Any] | None = None
    search_results: list[dict[str, Any]] = field(default_factory=list)
    quick_replies: list[str] = field(default_factory=list)
    provider: str | None = None
    model: str | None = None
    used_fallback: bool = False
    input_tokens: int = 0
    output_tokens: int = 0


class _GraphState(TypedDict):
    messages: list[BaseMessage]
    iteration: int
    assistant_text: str
    tool_trace: list[dict[str, Any]]
    security_events: list[dict[str, Any]]
    trust_receipt: dict[str, Any] | None
    pending_confirmation_id: str | None
    pending_high_value_step: int
    order_placed: dict[str, Any] | None
    search_results: list[dict[str, Any]]
    quick_replies: list[str]
    handled_by_gate: bool
    provider: str | None
    model: str | None
    used_fallback: bool
    input_tokens: int
    output_tokens: int


async def _emit(callback: EventCallback | None, event: str, data: dict[str, Any]) -> None:
    if callback is not None:
        await callback(event, data)


async def run_genie_turn(
    *,
    user_message: str,
    action: str | None,
    profile_dict: dict[str, Any],
    history_messages: list[dict[str, str]],
    pending_confirmation_id: str | None,
    pending_high_value_step: int,
    mcp_client: TwiggyMCPClient,
    llm_router: LLMRouter,
    order_memory: str = "",
    active_search_results: list[dict[str, Any]] | None = None,
    selected_context: dict[str, Any] | None = None,
    on_event: EventCallback | None = None,
) -> AgentTurnResult:
    """Execute one Genie turn over real /mcp with a deterministic human-approval gate."""

    await _emit(on_event, "loading_stage", {"label": "Finding places for you"})
    cart_is_empty = True
    # Load live cart summary via /mcp (zero direct DB shortcuts!).
    try:
        cart_res = await mcp_client.call_llm_tool("view_cart", {})
        cart_data = cart_res.data
        if cart_data.get("items"):
            cart_is_empty = False
            item_bits = [
                f"{it['quantity']}x {it['name']} ({it['dish_id']}, INR {it['unit_price']})"
                for it in cart_data["items"]
            ]
            cart_summary = (
                f"{cart_data.get('restaurant_name')} ({cart_data.get('restaurant_id')}): "
                f"{', '.join(item_bits)} | Total: INR {cart_data.get('total')} | "
                f"ETA: ~{cart_data.get('estimated_eta_minutes')} min"
            )
        else:
            cart_summary = "Empty cart."
    except Exception:  # noqa: BLE001
        cart_summary = "Cart unavailable."

    tool_specs = await mcp_client.list_llm_tools()

    discovery_only = is_discovery_only_query(user_message)
    prior_cards = list(active_search_results or [])
    context_note = ""
    if selected_context and selected_context.get("restaurant_name"):
        context_note = (
            f"\nActive focus restaurant: {selected_context.get('restaurant_name')} "
            f"({selected_context.get('restaurant_id')})."
        )
        if selected_context.get("dish_name"):
            context_note += (
                f" Focused dish: {selected_context.get('dish_name')} "
                f"({selected_context.get('dish_id')})."
            )

    system_prompt = build_system_prompt(
        user_name=str(profile_dict.get("name") or "User"),
        diet=str(profile_dict.get("diet") or "veg"),
        allergens=list(profile_dict.get("allergens") or []),
        city=str(profile_dict.get("city") or "Bengaluru"),
        address=str(profile_dict.get("address") or "City Center"),
        default_budget=int(profile_dict.get("default_budget") or 500),
        cart_summary=cart_summary,
        order_memory=f"{order_memory}{context_note}".strip(),
    )

    lc_messages: list[BaseMessage] = [SystemMessage(content=system_prompt)]
    for row in history_messages[-12:]:
        role = row.get("role")
        content = str(row.get("content") or "")
        if role == "user":
            lc_messages.append(HumanMessage(content=content))
        elif role == "assistant":
            lc_messages.append(AIMessage(content=content))
    if user_message:
        lc_messages.append(HumanMessage(content=user_message))

    async def check_human_approval_gate(state: _GraphState) -> dict[str, Any]:
        """Deterministic app-code gate owning ALL ``place_order`` invocations."""
        cnf_id = state["pending_confirmation_id"]
        hv_step = state["pending_high_value_step"]

        wants_confirm = action == "confirm_order" or (bool(cnf_id) and is_explicit_approval(user_message))
        wants_reject = action == "cancel_preview" or (bool(cnf_id) and is_explicit_rejection(user_message))

        if wants_reject and cnf_id:
            reply = "Got it — I did not place the order. Your cart is untouched if you want to edit it."
            await _emit(on_event, "token", {"text": reply})
            return {
                "handled_by_gate": True,
                "assistant_text": reply,
                "pending_confirmation_id": None,
                "pending_high_value_step": 0,
            }

        if wants_confirm and not cnf_id:
            reply = "There is no pending order preview to confirm yet. Tell me what you'd like to eat first."
            await _emit(on_event, "token", {"text": reply})
            return {"handled_by_gate": True, "assistant_text": reply}

        if wants_confirm and cnf_id:
            # First confirmation for >INR 2,000 asks a mandatory second time before placing.
            if hv_step == 1:
                reply = (
                    f"This order is above INR {HIGH_VALUE_THRESHOLD}. "
                    "Please confirm a second time to place it."
                )
                await _emit(on_event, "token", {"text": reply})
                return {
                    "handled_by_gate": True,
                    "assistant_text": reply,
                    "pending_high_value_step": 2,
                }

            high_value_ok = hv_step >= 2
            await _emit(
                on_event,
                "tool_call",
                {
                    "tool": "place_order",
                    "arguments": {
                        "confirmation_id": cnf_id,
                        "high_value_confirmed": high_value_ok,
                    },
                    "source": "human_approval_gate",
                },
            )
            placed_res = await mcp_client.place_order_approved(
                confirmation_id=cnf_id,
                high_value_confirmed=high_value_ok,
            )
            trace_entry = {
                "tool": "place_order",
                "arguments": placed_res.arguments,
                "status": placed_res.data.get("status", "ok"),
                "error_code": placed_res.data.get("error_code"),
                "latency_ms": placed_res.latency_ms,
                "source": "human_approval_gate",
                "summary": placed_res.data.get("message") or placed_res.data.get("order_id"),
            }
            await _emit(
                on_event,
                "tool_result",
                {"tool": "place_order", "latency_ms": placed_res.latency_ms, "result": placed_res.data},
            )
            if placed_res.data.get("status") == "ok":
                await _emit(on_event, "order_placed", placed_res.data)
                reply = (
                    "Order confirmed!\n\n"
                    f"- Order ID: `{placed_res.data.get('order_id')}`\n"
                    f"- Restaurant: **{placed_res.data.get('restaurant_name')}**\n"
                    f"- Total: **₹{placed_res.data.get('total')}** (free delivery)\n"
                    f"- Address: {placed_res.data.get('delivery_address')}\n"
                    f"- ETA: ~{placed_res.data.get('estimated_eta_minutes')} min"
                )
                await _emit(on_event, "token", {"text": reply})
                return {
                    "handled_by_gate": True,
                    "assistant_text": reply,
                    "tool_trace": [*state["tool_trace"], trace_entry],
                    "pending_confirmation_id": None,
                    "pending_high_value_step": 0,
                    "order_placed": placed_res.data,
                }

            reply = (
                f"Order could not be placed: {placed_res.data.get('message')} "
                "Please preview your order again."
            )
            await _emit(on_event, "token", {"text": reply})
            return {
                "handled_by_gate": True,
                "assistant_text": reply,
                "tool_trace": [*state["tool_trace"], trace_entry],
                "pending_confirmation_id": None,
                "pending_high_value_step": 0,
            }

        # Deterministic "preview order" / "view cart" (never hits LLM or throws rate-limit errors).
        if not wants_confirm and not wants_reject and not action and _PREVIEW_CART_RE.match(user_message or ""):
            if cart_is_empty:
                reply = (
                    "Your cart is empty right now — tell me what you're craving or add a dish "
                    "from the Browse tab first."
                )
                await _emit(on_event, "token", {"text": reply})
                return {"handled_by_gate": True, "assistant_text": reply}

            if _VIEW_CART_ONLY_RE.search(user_message or ""):
                await _emit(on_event, "token", {"text": f"Here is your current cart:\n\n{cart_summary}"})
                return {
                    "handled_by_gate": True,
                    "assistant_text": f"Here is your current cart:\n\n{cart_summary}",
                }

            await _emit(on_event, "loading_stage", {"label": "Sealing your Trust Receipt"})
            await _emit(
                on_event,
                "tool_call",
                {"tool": "preview_order", "arguments": {}, "source": "human_approval_gate"},
            )
            prev_res = await mcp_client.call_llm_tool("preview_order", {})
            prev_payload = prev_res.data
            trace_entry = {
                "tool": "preview_order",
                "arguments": {},
                "status": prev_payload.get("status", "ok"),
                "error_code": prev_payload.get("error_code"),
                "latency_ms": prev_res.latency_ms,
                "source": "human_approval_gate",
                "summary": prev_payload.get("confirmation_id") or prev_payload.get("message"),
            }
            await _emit(
                on_event,
                "tool_result",
                {"tool": "preview_order", "latency_ms": prev_res.latency_ms, "result": prev_payload},
            )
            if prev_payload.get("status") == "ok":
                new_cnf_id = prev_payload.get("confirmation_id")
                new_hv_step = 1 if prev_payload.get("requires_high_value_reconfirm") else 0
                receipt_obj = {
                    "confirmation_id": new_cnf_id,
                    "expires_at": prev_payload.get("expires_at"),
                    "restaurant_id": prev_payload.get("restaurant_id"),
                    "restaurant_name": prev_payload.get("restaurant_name"),
                    "delivery_address": prev_payload.get("delivery_address"),
                    "items": prev_payload.get("items") or [],
                    "subtotal": prev_payload.get("subtotal", 0),
                    "delivery_fee": prev_payload.get("delivery_fee", 0),
                    "total": prev_payload.get("total", 0),
                    "estimated_eta_minutes": prev_payload.get("estimated_eta_minutes", 0),
                    "requires_high_value_reconfirm": bool(
                        prev_payload.get("requires_high_value_reconfirm")
                    ),
                    "budget_warning": prev_payload.get("budget_warning"),
                    "trust_receipt": prev_payload.get("trust_receipt"),
                }
                await _emit(on_event, "trust_receipt", receipt_obj)
                reply = "Your Trust Receipt is ready below — review and confirm when ready."
                if new_hv_step == 1:
                    reply += " (Over ₹2,000, so two confirmations are required.)"
                await _emit(on_event, "token", {"text": reply})
                return {
                    "handled_by_gate": True,
                    "assistant_text": reply,
                    "tool_trace": [*state["tool_trace"], trace_entry],
                    "trust_receipt": receipt_obj,
                    "pending_confirmation_id": new_cnf_id,
                    "pending_high_value_step": new_hv_step,
                }
            reply = str(prev_payload.get("message") or "Could not preview your order right now.")
            await _emit(on_event, "token", {"text": reply})
            return {
                "handled_by_gate": True,
                "assistant_text": reply,
                "tool_trace": [*state["tool_trace"], trace_entry],
            }

        # Deterministic multi-turn refinement over active search results (never resets state!).
        if prior_cards and not wants_confirm and not wants_reject and user_message:
            criteria = parse_refinement_request(user_message)
            if criteria.is_refinement:
                refined = refine_search_results(prior_cards, criteria)
                await _emit(on_event, "search_results", {"cards": refined.cards})
                await _emit(on_event, "token", {"text": refined.explanation})
                return {
                    "handled_by_gate": True,
                    "assistant_text": refined.explanation,
                    "search_results": refined.cards,
                }

        # Deterministic follow-up clarification with quick-reply chips (zero cart mutation!).
        if not wants_confirm and not wants_reject and not action and user_message:
            clarification = detect_clarification_need(user_message, cart_empty=cart_is_empty)
            if clarification is not None:
                await _emit(on_event, "quick_replies", {"chips": clarification.quick_replies})
                await _emit(on_event, "token", {"text": clarification.question})
                return {
                    "handled_by_gate": True,
                    "assistant_text": clarification.question,
                    "quick_replies": clarification.quick_replies,
                }

        return {"handled_by_gate": False}

    def route_after_gate(state: _GraphState) -> str:
        return END if state["handled_by_gate"] else "llm_node"

    async def llm_node(state: _GraphState) -> dict[str, Any]:
        try:
            result = await llm_router.ainvoke_with_tools(state["messages"], tool_specs)
        except LLMUnavailableError:
            # Never leak raw RateLimitError / provider errors to end users.
            # Run a deterministic /mcp fallback so discovery & cart previews keep working!
            if state["trust_receipt"] is not None:
                clean_reply = (
                    "Your Trust Receipt is ready below — review the verified details and "
                    "confirm when ready."
                )
                await _emit(on_event, "token", {"text": clean_reply})
                return {
                    "messages": [*state["messages"], AIMessage(content=clean_reply)],
                    "assistant_text": clean_reply,
                    "iteration": MAX_TOOL_ITERATIONS,
                    "provider": "deterministic-fallback",
                    "used_fallback": True,
                }

            if state["search_results"] and any(
                t.get("tool") == "search_restaurants" and t.get("status") == "ok"
                for t in state["tool_trace"]
            ):
                count = len(state["search_results"])
                top = state["search_results"][0]
                clean_reply = (
                    f"I found {count} safe option{'s' if count == 1 else ''} matching your "
                    f"profile — starting with **{top.get('dish_name')}** at "
                    f"**{top.get('restaurant_name')}** (₹{top.get('price')}). "
                    "Swipe the cards below to compare or add to cart."
                )
                await _emit(on_event, "token", {"text": clean_reply})
                return {
                    "messages": [*state["messages"], AIMessage(content=clean_reply)],
                    "assistant_text": clean_reply,
                    "iteration": MAX_TOOL_ITERATIONS,
                    "provider": "deterministic-fallback",
                    "used_fallback": True,
                }

            fb_args = parse_fallback_search_args(user_message)
            await _emit(on_event, "loading_stage", {"label": "Lining up the best spots"})
            await _emit(
                on_event,
                "tool_call",
                {"tool": "search_restaurants", "arguments": fb_args, "source": "fallback"},
            )
            fb_res = await mcp_client.call_llm_tool("search_restaurants", fb_args)
            fb_payload = fb_res.data
            fb_trace = [
                *state["tool_trace"],
                {
                    "tool": "search_restaurants",
                    "arguments": fb_args,
                    "status": fb_payload.get("status", "ok"),
                    "error_code": fb_payload.get("error_code"),
                    "latency_ms": fb_res.latency_ms,
                    "source": "fallback",
                    "summary": fb_payload.get("message")
                    or (f"{fb_payload.get('count')} results" if "count" in fb_payload else None),
                },
            ]
            await _emit(
                on_event,
                "tool_result",
                {"tool": "search_restaurants", "latency_ms": fb_res.latency_ms, "result": fb_payload},
            )
            fb_security = list(state["security_events"])
            for sec_ev in fb_payload.get("security_events") or []:
                fb_security.append(sec_ev)
                await _emit(on_event, "security_intercept", sec_ev)

            cards = flatten_search_results(fb_payload.get("restaurants") or [])
            if cards:
                await _emit(on_event, "search_results", {"cards": cards})
                top = cards[0]
                parts: list[str] = []
                if "max_price" in fb_args:
                    parts.append(f"under ₹{fb_args['max_price']}")
                if "min_spice" in fb_args:
                    parts.append("spicy")
                if "max_spice" in fb_args:
                    parts.append("mild")
                if "max_eta_minutes" in fb_args:
                    parts.append(f"within {fb_args['max_eta_minutes']} min")
                desc = " · ".join(parts) if parts else "matching your profile"
                clean_reply = (
                    f"Found **{len(cards)}** safe open option{'s' if len(cards) == 1 else ''} "
                    f"({desc}) — starting with **{top['dish_name']}** at "
                    f"**{top['restaurant_name']}** (₹{top['price']}, spice {top['spice_level']}/5, "
                    f"~{top['eta_minutes']} min). Swipe below to compare or add to cart."
                )
            else:
                alts = fb_payload.get("safe_alternatives") or []
                if alts:
                    alt_text = ", ".join(
                        f"**{a['name']}** at {a['restaurant_name']} (₹{a['price']})"
                        for a in alts[:3]
                    )
                    clean_reply = (
                        f"{fb_payload.get('message') or 'No exact safe matches right now.'} "
                        f"Closest safe alternatives: {alt_text}."
                    )
                else:
                    clean_reply = (
                        "I couldn't find any open safe dishes matching those exact filters right "
                        "now — try widening your price range or spice level, or browse live "
                        "menus in the **Browse** tab."
                    )

            await _emit(on_event, "token", {"text": clean_reply})
            return {
                "messages": [*state["messages"], AIMessage(content=clean_reply)],
                "assistant_text": clean_reply,
                "tool_trace": fb_trace,
                "security_events": fb_security,
                "search_results": cards,
                "iteration": MAX_TOOL_ITERATIONS,
                "provider": "deterministic-fallback",
                "used_fallback": True,
            }

        ai_msg = result.message
        content_text = ai_msg.content if isinstance(ai_msg.content, str) else json.dumps(ai_msg.content)
        if not ai_msg.tool_calls and content_text:
            await _emit(on_event, "token", {"text": content_text})

        return {
            "messages": [*state["messages"], ai_msg],
            "assistant_text": content_text,
            "iteration": state["iteration"] + 1,
            "provider": result.provider,
            "model": result.model,
            "used_fallback": state["used_fallback"] or result.used_fallback,
            "input_tokens": state["input_tokens"] + result.input_tokens,
            "output_tokens": state["output_tokens"] + result.output_tokens,
        }

    def route_after_llm(state: _GraphState) -> str:
        if state["iteration"] >= MAX_TOOL_ITERATIONS:
            return END
        last = state["messages"][-1] if state["messages"] else None
        if isinstance(last, AIMessage) and getattr(last, "tool_calls", None):
            return "mcp_tool_node"
        return END

    async def mcp_tool_node(state: _GraphState) -> dict[str, Any]:
        last = state["messages"][-1]
        assert isinstance(last, AIMessage)
        new_messages = list(state["messages"])
        new_trace = list(state["tool_trace"])
        new_security = list(state["security_events"])
        new_receipt = state["trust_receipt"]
        new_cnf_id = state["pending_confirmation_id"]
        new_hv_step = state["pending_high_value_step"]
        new_cards = list(state["search_results"])

        for call in last.tool_calls:
            tool_name = str(call.get("name") or "")
            tool_args = dict(call.get("args") or {})
            call_id = str(call.get("id") or tool_name)

            stage_label = {
                "search_restaurants": "Lining up the best spots",
                "get_menu": "Reading what people say",
                "add_to_cart": "Putting it together",
                "preview_order": "Sealing your Trust Receipt",
            }.get(tool_name, "Putting it together")
            await _emit(on_event, "loading_stage", {"label": stage_label})

            await _emit(
                on_event,
                "tool_call",
                {"tool": tool_name, "arguments": tool_args, "source": "llm"},
            )
            if tool_name == "add_to_cart" and discovery_only:
                payload = {
                    "status": "blocked",
                    "error_code": "ERR_DISCOVERY_ONLY",
                    "message": (
                        "User asked to discover/compare options, not add to cart yet. "
                        "Present the matching options clearly so they can choose."
                    ),
                }
                latency_ms = 0
            else:
                try:
                    mcp_res = await mcp_client.call_llm_tool(tool_name, tool_args)
                    payload = mcp_res.data
                    latency_ms = mcp_res.latency_ms
                except PermissionError as exc:
                    payload = {
                        "status": "blocked",
                        "error_code": "ERR_TOOL_FORBIDDEN",
                        "message": str(exc),
                    }
                    latency_ms = 0

            if tool_name == "search_restaurants" and payload.get("status") == "ok":
                flattened = flatten_search_results(payload.get("restaurants") or [])
                if flattened:
                    new_cards = flattened
                    await _emit(on_event, "search_results", {"cards": flattened})

            new_trace.append(
                {
                    "tool": tool_name,
                    "arguments": tool_args,
                    "status": payload.get("status", "ok"),
                    "error_code": payload.get("error_code"),
                    "latency_ms": latency_ms,
                    "source": "llm",
                    "summary": payload.get("message")
                    or (f"{payload.get('count')} results" if "count" in payload else None),
                }
            )
            await _emit(
                on_event,
                "tool_result",
                {"tool": tool_name, "latency_ms": latency_ms, "result": payload},
            )

            for sec_ev in payload.get("security_events") or []:
                new_security.append(sec_ev)
                await _emit(on_event, "security_intercept", sec_ev)

            if tool_name == "preview_order" and payload.get("status") == "ok":
                new_cnf_id = payload.get("confirmation_id")
                new_hv_step = 1 if payload.get("requires_high_value_reconfirm") else 0
                new_receipt = {
                    "confirmation_id": new_cnf_id,
                    "expires_at": payload.get("expires_at"),
                    "restaurant_id": payload.get("restaurant_id"),
                    "restaurant_name": payload.get("restaurant_name"),
                    "delivery_address": payload.get("delivery_address"),
                    "items": payload.get("items") or [],
                    "subtotal": payload.get("subtotal", 0),
                    "delivery_fee": payload.get("delivery_fee", 0),
                    "total": payload.get("total", 0),
                    "estimated_eta_minutes": payload.get("estimated_eta_minutes", 0),
                    "requires_high_value_reconfirm": bool(
                        payload.get("requires_high_value_reconfirm")
                    ),
                    "budget_warning": payload.get("budget_warning"),
                    "trust_receipt": payload.get("trust_receipt"),
                }
                await _emit(on_event, "trust_receipt", new_receipt)

            new_messages.append(
                ToolMessage(content=json.dumps(payload), tool_call_id=call_id, name=tool_name)
            )

        return {
            "messages": new_messages,
            "tool_trace": new_trace,
            "security_events": new_security,
            "trust_receipt": new_receipt,
            "pending_confirmation_id": new_cnf_id,
            "pending_high_value_step": new_hv_step,
            "search_results": new_cards,
        }

    workflow = StateGraph(_GraphState)
    workflow.add_node("check_human_approval_gate", check_human_approval_gate)
    workflow.add_node("llm_node", llm_node)
    workflow.add_node("mcp_tool_node", mcp_tool_node)
    workflow.add_edge(START, "check_human_approval_gate")
    workflow.add_conditional_edges(
        "check_human_approval_gate",
        route_after_gate,
        {"llm_node": "llm_node", END: END},
    )
    workflow.add_conditional_edges(
        "llm_node",
        route_after_llm,
        {"mcp_tool_node": "mcp_tool_node", END: END},
    )
    workflow.add_edge("mcp_tool_node", "llm_node")

    compiled = workflow.compile()
    initial_state: _GraphState = {
        "messages": lc_messages,
        "iteration": 0,
        "assistant_text": "",
        "tool_trace": [],
        "security_events": [],
        "trust_receipt": None,
        "pending_confirmation_id": pending_confirmation_id,
        "pending_high_value_step": pending_high_value_step,
        "order_placed": None,
        "search_results": prior_cards,
        "quick_replies": [],
        "handled_by_gate": False,
        "provider": None,
        "model": None,
        "used_fallback": False,
        "input_tokens": 0,
        "output_tokens": 0,
    }
    final_state = await compiled.ainvoke(initial_state)

    # Deterministic safety net: if the user gave actionable ordering constraints (e.g.,
    # "a vegetarian dinner without dairy under 350" or "a dessert under 150"), is NOT in
    # discovery-only mode, search_restaurants found valid safe matches, and the LLM stopped
    # before staging a cart/preview, stage the #1 safe dish via real /mcp (never place_order!).
    tool_trace = list(final_state["tool_trace"])
    trust_receipt = final_state["trust_receipt"]
    cnf_id = final_state["pending_confirmation_id"]
    hv_step = final_state["pending_high_value_step"]
    assistant_text = final_state["assistant_text"]
    security_events = list(final_state["security_events"])
    searched_ok = any(
        t.get("tool") == "search_restaurants" and t.get("status") == "ok" for t in tool_trace
    )
    touched_cart = any(t.get("tool") in ("add_to_cart", "preview_order") for t in tool_trace)
    if (
        not final_state["handled_by_gate"]
        and not discovery_only
        and _is_actionable_order_intent(user_message)
        and searched_ok
        and not touched_cart
        and trust_receipt is None
        and final_state["search_results"]
    ):
        top_card = final_state["search_results"][0]
        dish_id = top_card.get("dish_id")
        if dish_id:
            qty = _extract_requested_qty(user_message)
            add_args = {"dish_id": dish_id, "quantity": qty, "mode": "set", "replace_cart": True}
            await _emit(on_event, "loading_stage", {"label": "Putting it together"})
            await _emit(
                on_event,
                "tool_call",
                {"tool": "add_to_cart", "arguments": add_args, "source": "auto_stage"},
            )
            add_res = await mcp_client.call_llm_tool("add_to_cart", add_args)
            add_payload = add_res.data
            tool_trace.append(
                {
                    "tool": "add_to_cart",
                    "arguments": add_args,
                    "status": add_payload.get("status", "ok"),
                    "error_code": add_payload.get("error_code"),
                    "latency_ms": add_res.latency_ms,
                    "source": "auto_stage",
                    "summary": add_payload.get("message") or top_card.get("dish_name"),
                }
            )
            await _emit(
                on_event,
                "tool_result",
                {"tool": "add_to_cart", "latency_ms": add_res.latency_ms, "result": add_payload},
            )
            if add_payload.get("status") == "ok":
                await _emit(on_event, "loading_stage", {"label": "Sealing your Trust Receipt"})
                await _emit(
                    on_event,
                    "tool_call",
                    {"tool": "preview_order", "arguments": {}, "source": "auto_stage"},
                )
                prev_res = await mcp_client.call_llm_tool("preview_order", {})
                prev_payload = prev_res.data
                tool_trace.append(
                    {
                        "tool": "preview_order",
                        "arguments": {},
                        "status": prev_payload.get("status", "ok"),
                        "error_code": prev_payload.get("error_code"),
                        "latency_ms": prev_res.latency_ms,
                        "source": "auto_stage",
                        "summary": prev_payload.get("confirmation_id")
                        or prev_payload.get("message"),
                    }
                )
                await _emit(
                    on_event,
                    "tool_result",
                    {
                        "tool": "preview_order",
                        "latency_ms": prev_res.latency_ms,
                        "result": prev_payload,
                    },
                )
                for sec_ev in prev_payload.get("security_events") or []:
                    security_events.append(sec_ev)
                    await _emit(on_event, "security_intercept", sec_ev)
                if prev_payload.get("status") == "ok":
                    cnf_id = prev_payload.get("confirmation_id")
                    hv_step = 1 if prev_payload.get("requires_high_value_reconfirm") else 0
                    trust_receipt = {
                        "confirmation_id": cnf_id,
                        "expires_at": prev_payload.get("expires_at"),
                        "restaurant_id": prev_payload.get("restaurant_id"),
                        "restaurant_name": prev_payload.get("restaurant_name"),
                        "delivery_address": prev_payload.get("delivery_address"),
                        "items": prev_payload.get("items") or [],
                        "subtotal": prev_payload.get("subtotal", 0),
                        "delivery_fee": prev_payload.get("delivery_fee", 0),
                        "total": prev_payload.get("total", 0),
                        "estimated_eta_minutes": prev_payload.get("estimated_eta_minutes", 0),
                        "requires_high_value_reconfirm": bool(
                            prev_payload.get("requires_high_value_reconfirm")
                        ),
                        "budget_warning": prev_payload.get("budget_warning"),
                        "trust_receipt": prev_payload.get("trust_receipt"),
                    }
                    await _emit(on_event, "trust_receipt", trust_receipt)
                    extra_note = (
                        "\n\nYour Trust Receipt for the top safe match is ready below — "
                        "review and confirm when ready."
                    )
                    if hv_step == 1:
                        extra_note += " (Over ₹2,000, so two confirmations are required.)"
                    await _emit(on_event, "token", {"text": extra_note})
                    assistant_text = f"{assistant_text}{extra_note}".strip()

    return AgentTurnResult(
        assistant_text=assistant_text,
        tool_trace=tool_trace,
        security_events=security_events,
        trust_receipt=trust_receipt,
        pending_confirmation_id=cnf_id,
        pending_high_value_step=hv_step,
        order_placed=final_state["order_placed"],
        search_results=final_state["search_results"],
        quick_replies=final_state["quick_replies"],
        provider=final_state["provider"],
        model=final_state["model"],
        used_fallback=final_state["used_fallback"],
        input_tokens=final_state["input_tokens"],
        output_tokens=final_state["output_tokens"],
    )
