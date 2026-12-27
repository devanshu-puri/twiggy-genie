"""LangGraph Genie orchestrator with real /mcp tools, session constraints, and safety gates."""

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
    is_explicit_order_command,
    parse_refinement_request,
    refine_search_results,
)
from app.domain.policy import infer_allergens_from_dish_name

MAX_TOOL_ITERATIONS = 6

EventCallback = Callable[[str, dict[str, Any]], Awaitable[None]]

# Whole-utterance approval/rejection patterns (EN, HI/Hinglish, TA, KN, TE).
# Qualified approvals ("yes, but make it two", "haan lekin spicy kam") MUST NOT match.
_APPROVAL_RE = re.compile(
    r"^\s*(?:(?:yes|yeah|yup|ok|okay|haan|han|haan\s+ji)[\s,]+)?(?:"
    r"yes|yep|yeah|yup|confirm|confirmed|confirm\s+order|place\s+it|place\s+order|"
    r"place\s+the\s+order|go\s+ahead|approve|approved|proceed|"
    r"haan|han|haan\s+ji|confirm\s+kar\s*do|order\s+kar\s*do|kar\s*do|kardo|"
    r"theek\s+hai\s+kar\s*do|"
    r"हाँ|हां|हाँ\s+जी|ऑर्डर\s+कर\s+दो|कन्फर्म\s+करो|कर\s+दो|"
    r"ஆம்|ஆமாம்|உறுதி\s+செய்|ஆர்டர்\s+செய்|"
    r"ಹೌದು|ಸರಿ|ಖಚಿತಪಡಿಸಿ|ಆರ್ಡರ್\s+ಮಾಡಿ|"
    r"అవును|సరే|నిర్ధారించు|ఆర్డర్\s+చేయి"
    r")[\s!.।]*$",
    re.IGNORECASE,
)
_REJECTION_RE = re.compile(
    r"^\s*(?:"
    r"no|nope|cancel|cancel\s+it|don'?t|stop|abort|never\s*mind|skip|"
    r"nahi|nah|mat\s+karo|rehne\s+do|cancel\s+kar\s*do|"
    r"नहीं|रद्द\s+करो|मत\s+करो|"
    r"வேண்டாம்|இல்லை|ரத்து\s+செய்|"
    r"ಬೇಡ|ಇಲ್ಲ|ರದ್ದು\s+ಮಾಡಿ|"
    r"వద్దు|కాదు|రద్దు\s+చేయి"
    r")[\s!.।]*$",
    re.IGNORECASE,
)

# Instant pure-greeting / thanks / help detection (<100ms, 0 tools, 0 dish cards).
_GREETING_RE = re.compile(
    r"^\s*(?:"
    r"hi+|hello+|hey+|hlo+|yo|hola|good\s+(?:morning|afternoon|evening)|"
    r"namaste|namaskar|namaskara|namaskaram|vanakkam|salaam|"
    r"thanks|thank\s+you|thx|dhanyavaad|shukriya|help|"
    r"नमस्ते|नमस्कार|धन्यवाद|வணக்கம்|நன்றி|ನಮಸ್ಕಾರ|ಧನ್ಯವಾದ|నమస్కారం|ధన్యవాదాలు"
    r")[\s!.।?]*$",
    re.IGNORECASE,
)

_DIET_RANK = {"nonveg": 0, "eggetarian": 1, "veg": 2, "jain": 3}

_ALLERGEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("peanut", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?peanuts?\b|\bpeanut[\s-]?free\b|\bbina\s+mungfali\b", re.IGNORECASE)),
    ("dairy", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?(?:dairy|milk|lactose)\b|\bdairy[\s-]?free\b", re.IGNORECASE)),
    ("gluten", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?(?:gluten|wheat)\b|\bgluten[\s-]?free\b", re.IGNORECASE)),
    ("soy", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?soy(?:a)?\b|\bsoy[\s-]?free\b", re.IGNORECASE)),
    ("tree_nut", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?(?:tree[\s_]?nuts?|nuts|cashew|almond)\b|\bnut[\s-]?free\b", re.IGNORECASE)),
    ("egg", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?eggs?\b|\begg[\s-]?free\b", re.IGNORECASE)),
    ("shellfish", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?(?:shellfish|prawns?|shrimp|crab)\b", re.IGNORECASE)),
    ("sesame", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?sesame\b", re.IGNORECASE)),
    ("mustard", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?mustard\b", re.IGNORECASE)),
    ("fish", re.compile(r"\b(?:no|without|avoid|free\s+of|allergic\s+to)\s+(?:any\s+)?fish\b", re.IGNORECASE)),
)

# Mild/negated spice phrases MUST always be evaluated BEFORE spicy/teekha!
_MILD_SPICE_RE = re.compile(
    r"\b(?:less\s+spicy|not\s+spicy|non[\s-]?spicy|no\s+spice|low\s+spice|mild|"
    r"kam\s+teekha|kam\s+tikha|teekha\s+nahi|tikha\s+nahi|halka|light)\b",
    re.IGNORECASE,
)
_HOT_SPICE_RE = re.compile(
    r"\b(?:spicy|teekha|tikha|extra\s+spicy|hot|mirchi|masala)\b",
    re.IGNORECASE,
)

# Post-LLM anti-lie detection for false order placement claims.
_FALSE_PLACEMENT_RE = re.compile(
    r"(?:\border\s+(?:is\s+|has\s+been\s+)?(?:placed|confirmed)\b|"
    r"\byour\s+order\s+was\s+placed\b|"
    r"\bord_[a-z0-9]{6,}\b|"
    r"ऑर्डर\s*(?:हो\s+गया|कन्फर्म\s+हो\s+गया|पक्का\s+हो\s+गया)|"
    r"ஆர்டர்\s*(?:செய்யப்பட்டது|உறுதி\s+செய்யப்பட்டது)|"
    r"ಆರ್ಡರ್\s*(?:ಆಗಿದೆ|ಖಚಿತವಾಗಿದೆ)|"
    r"ఆర్డర్\s*(?:అయింది|నిర్ధారించబడింది))",
    re.IGNORECASE,
)

_CARD_FOLLOWUP_RE = re.compile(
    r"^\s*about\s+(?P<dish>.+?)\s+at\s+(?P<restaurant>.+?)\s*:\s*(?P<question>.+?)\s*$",
    re.IGNORECASE,
)


def is_explicit_approval(text: str) -> bool:
    """Return True only for unambiguous standalone approval messages."""
    return bool(_APPROVAL_RE.match(text or ""))


def is_explicit_rejection(text: str) -> bool:
    """Return True only for unambiguous standalone rejection messages."""
    return bool(_REJECTION_RE.match(text or ""))


def is_pure_greeting(text: str) -> bool:
    """Return True for pure greetings, thanks, or help messages (0 tools, 0 dish cards)."""
    return bool(_GREETING_RE.match(text or ""))


def _greeting_reply(text: str, language: str, city: str, diet: str) -> str:
    lower = (text or "").lower()
    is_thanks = any(
        w in lower for w in ("thank", "thx", "dhanyavaad", "shukriya", "धन्यवाद", "நன்றி", "ಧನ್ಯವಾದ", "ధన్యవాదాలు")
    )
    is_help = "help" in lower
    if language == "hi":
        if is_thanks:
            return f"कोई बात नहीं! {city} ({diet}) में कुछ और चाहिए हो तो बताइए।"
        if is_help:
            return (
                f"मैं Twiggy Genie हूँ — {city} ({diet}) के लिए सुरक्षित खाना खोजने, कार्ट बनाने और "
                "Trust Receipt दिखाने में मदद करता हूँ। कोई डिश, बजट या मसाला स्तर लिखें।"
            )
        return (
            f"नमस्ते! मैं Twiggy Genie हूँ। आपकी प्रोफाइल ({city} · {diet}) लॉक है — "
            "बताइए आज क्या खाएं?"
        )
    if language == "ta":
        if is_thanks:
            return f"நன்றி! {city} ({diet}) இல் வேறு ஏதாவது வேண்டுமா?"
        return f"வணக்கம்! நான் Twiggy Genie ({city} · {diet}). இன்று என்ன சாப்பிட விரும்புகிறீர்கள்?"
    if language == "kn":
        if is_thanks:
            return f"ಧನ್ಯವಾದ! {city} ({diet}) ನಲ್ಲಿ ಇನ್ನೇನಾದರೂ ಬೇಕೇ?"
        return f"ನಮಸ್ಕಾರ! ನಾನು Twiggy Genie ({city} · {diet}). ಇಂದು ಏನು ತಿನ್ನಲು ಬಯಸುತ್ತೀರಿ?"
    if language == "te":
        if is_thanks:
            return f"ధన్యవాదాలు! {city} ({diet}) లో ఇంకేమైనా కావాలా?"
        return f"నమస్కారం! నేను Twiggy Genie ({city} · {diet}). ఈరోజు ఏమి తినాలనుకుంటున్నారు?"
    if is_thanks:
        return f"You're welcome! Let me know anytime you want something safe in {city} ({diet})."
    if is_help:
        return (
            f"I'm Twiggy Genie — I search safe open kitchens in {city} ({diet}), guard your "
            "allergens in code, and show a Trust Receipt before anything is placed. Try asking "
            "for a dish, spice level, or budget."
        )
    return (
        f"Hey! I'm Twiggy Genie. Your safety profile ({city} · {diet}) is locked in code — "
        "tell me what you're craving, a budget, or a spice level."
    )


def _anti_lie_notice(language: str) -> str:
    if language == "hi":
        return (
            "⚠️ सत्यापित सूचना: अभी कोई ऑर्डर प्लेस नहीं हुआ है। कृपया ऑर्डर करने के लिए नीचे "
            "Trust Receipt पर Confirm बटन दबाएँ।"
        )
    if language == "ta":
        return (
            "⚠️ சரிபார்ப்பு குறிப்பு: இன்னும் எந்த ஆர்டரும் செய்யப்படவில்லை. Trust Receipt இல் "
            "Confirm பொத்தானை அழுத்தவும்."
        )
    if language == "kn":
        return (
            "⚠️ ಪರಿಶೀಲನೆ ಸೂಚನೆ: ಇನ್ನೂ ಯಾವುದೇ ಆರ್ಡರ್ ಆಗಿಲ್ಲ. ದಯವಿಟ್ಟು Trust Receipt ನಲ್ಲಿ "
            "Confirm ಒತ್ತಿ."
        )
    if language == "te":
        return (
            "⚠️ ధృవీకరణ గమనిక: ఇంకా ఏ ఆర్డర్ కూడా ప్లేస్ కాలేదు. దయచేసి Trust Receipt పై "
            "Confirm నొక్కండి."
        )
    return (
        "Safety notice: No order has been placed yet. Only tapping Confirm on the Trust Receipt "
        "(or an explicit standalone confirmation) can place an order."
    )


def _localized_gate_text(key: str, language: str, **kwargs: Any) -> str:
    """Return localized deterministic gate/order templates; `en` matches legacy text verbatim."""
    if language == "hi":
        if key == "rejected":
            return "ठीक है — मैंने ऑर्डर प्लेस नहीं किया। आपका कार्ट सुरक्षित है, चाहें तो बदल सकते हैं।"
        if key == "no_pending":
            return "अभी कन्फर्म करने के लिए कोई पेंडिंग प्रीव्यू नहीं है। पहले बताइए क्या खाना है।"
        if key == "hv_second":
            return f"यह ऑर्डर ₹{kwargs['threshold']} से अधिक का है। कृपया प्लेस करने के लिए दूसरी बार कन्फर्म करें।"
        if key == "empty_cart":
            return "आपका कार्ट अभी खाली है — अपनी पसंद बताइए या Browse टैब से कोई डिश जोड़ें।"
        if key == "receipt_ready":
            base = "आपकी Trust Receipt नीचे तैयार है — जांचकर कन्फर्म करें।"
            return f"{base} (₹2,000 से अधिक होने पर दो बार कन्फर्म करना ज़रूरी है।)" if kwargs.get("hv") else base
        if key == "placed":
            return (
                "ऑर्डर कन्फर्म हो गया!\n\n"
                f"- ऑर्डर ID: `{kwargs['order_id']}`\n"
                f"- रेस्टोरेंट: **{kwargs['restaurant_name']}**\n"
                f"- कुल: **₹{kwargs['total']}** (मुफ़्त डिलीवरी)\n"
                f"- पता: {kwargs['delivery_address']}\n"
                f"- ETA: ~{kwargs['eta']} मिनट"
            )
    if language == "ta":
        if key == "rejected":
            return "சரி — ஆர்டர் செய்யப்படவில்லை. உங்கள் கார்ட் மாற்றப்படாமல் உள்ளது."
        if key == "no_pending":
            return "உறுதி செய்ய நிலுவையில் உள்ள முன்னோட்டம் இல்லை. முதலில் என்ன சாப்பிட விரும்புகிறீர்கள் எனச் சொல்லுங்கள்."
        if key == "hv_second":
            return f"இந்த ஆர்டர் ₹{kwargs['threshold']}க்கு மேல் உள்ளது. இரண்டாவது முறை உறுதி செய்யவும்."
        if key == "empty_cart":
            return "உங்கள் கார்ட் காலியாக உள்ளது — முதலில் ஒரு உணவைத் தேர்ந்தெடுக்கவும்."
        if key == "receipt_ready":
            base = "உங்கள் Trust Receipt கீழே தயாராக உள்ளது — சரிபார்த்து உறுதி செய்யவும்."
            return f"{base} (₹2,000க்கு மேல் இருப்பதால் இரண்டு உறுதிப்படுத்தல்கள் தேவை.)" if kwargs.get("hv") else base
        if key == "placed":
            return (
                "ஆர்டர் உறுதி செய்யப்பட்டது!\n\n"
                f"- ஆர்டர் ID: `{kwargs['order_id']}`\n"
                f"- உணவகம்: **{kwargs['restaurant_name']}**\n"
                f"- மொத்தம்: **₹{kwargs['total']}** (இலவச டெலிவரி)\n"
                f"- முகவரி: {kwargs['delivery_address']}\n"
                f"- ETA: ~{kwargs['eta']} நிமி"
            )
    if language == "kn":
        if key == "rejected":
            return "ಸರಿ — ಆರ್ಡರ್ ಮಾಡಲಿಲ್ಲ. ನಿಮ್ಮ ಕಾರ್ಟ್ ಹಾಗೆಯೇ ಇದೆ."
        if key == "no_pending":
            return "ದೃಢಪಡಿಸಲು ಬಾಕಿ ಪ್ರಿವ್ಯೂ ಇಲ್ಲ. ಮೊದಲು ಏನು ತಿನ್ನಬೇಕು ಎಂದು ಹೇಳಿ."
        if key == "hv_second":
            return f"ಈ ಆರ್ಡರ್ ₹{kwargs['threshold']} ಕ್ಕಿಂತ ಹೆಚ್ಚು ಇದೆ. ದಯವಿಟ್ಟು ಎರಡನೇ ಬಾರಿ ದೃಢಪಡಿಸಿ."
        if key == "empty_cart":
            return "ನಿಮ್ಮ ಕಾರ್ಟ್ ಖಾಲಿಯಾಗಿದೆ — ಮೊದಲು ಭಕ್ಷ್ಯವನ್ನು ಸೇರಿಸಿ."
        if key == "receipt_ready":
            base = "ನಿಮ್ಮ Trust Receipt ಕೆಳಗೆ ಸಿದ್ಧವಾಗಿದೆ — ಪರಿಶೀಲಿಸಿ ದೃಢಪಡಿಸಿ."
            return f"{base} (₹2,000 ಕ್ಕಿಂತ ಹೆಚ್ಚು ಇರುವುದರಿಂದ ಎರಡು ದೃಢೀಕರಣಗಳು ಅಗತ್ಯ.)" if kwargs.get("hv") else base
        if key == "placed":
            return (
                "ಆರ್ಡರ್ ದೃಢಪಟ್ಟಿದೆ!\n\n"
                f"- ಆರ್ಡರ್ ID: `{kwargs['order_id']}`\n"
                f"- ರೆಸ್ಟೋರೆಂಟ್: **{kwargs['restaurant_name']}**\n"
                f"- ಒಟ್ಟು: **₹{kwargs['total']}** (ಉಚಿತ ಡೆಲಿವರಿ)\n"
                f"- ವಿಳಾಸ: {kwargs['delivery_address']}\n"
                f"- ETA: ~{kwargs['eta']} ನಿಮಿ"
            )
    if language == "te":
        if key == "rejected":
            return "సరే — ఆర్డర్ చేయలేదు. మీ కార్ట్ అలాగే ఉంది."
        if key == "no_pending":
            return "నిర్ధారించడానికి పెండింగ్ ప్రివ్యూ లేదు. ముందుగా ఏమి తినాలనుకుంటున్నారో చెప్పండి."
        if key == "hv_second":
            return f"ఈ ఆర్డర్ ₹{kwargs['threshold']} కంటే ఎక్కువగా ఉంది. దయచేసి రెండోసారి నిర్ధారించండి."
        if key == "empty_cart":
            return "మీ కార్ట్ ఖాళీగా ఉంది — ముందుగా ఒక వంటకాన్ని జోడించండి."
        if key == "receipt_ready":
            base = "మీ Trust Receipt కింద సిద్ధంగా ఉంది — చూసి నిర్ధారించండి."
            return f"{base} (₹2,000 కంటే ఎక్కువ ఉన్నందున రెండు నిర్ధారణలు అవసరం.)" if kwargs.get("hv") else base
        if key == "placed":
            return (
                "ఆర్డర్ నిర్ధారించబడింది!\n\n"
                f"- ఆర్డర్ ID: `{kwargs['order_id']}`\n"
                f"- రెస్టారెంట్: **{kwargs['restaurant_name']}**\n"
                f"- మొత్తం: **₹{kwargs['total']}** (ఉచిత డెలివరీ)\n"
                f"- చిరునామా: {kwargs['delivery_address']}\n"
                f"- ETA: ~{kwargs['eta']} నిమి"
            )
    if key == "rejected":
        return "Got it — I did not place the order. Your cart is untouched if you want to edit it."
    if key == "no_pending":
        return "There is no pending order preview to confirm yet. Tell me what you'd like to eat first."
    if key == "hv_second":
        return f"This order is above INR {kwargs['threshold']}. Please confirm a second time to place it."
    if key == "empty_cart":
        return "Your cart is empty right now — tell me what you're craving or add a dish from the Browse tab first."
    if key == "receipt_ready":
        base = "Your Trust Receipt is ready below — review and confirm when ready."
        return f"{base} (Over ₹2,000, so two confirmations are required.)" if kwargs.get("hv") else base
    return (
        "Order confirmed!\n\n"
        f"- Order ID: `{kwargs['order_id']}`\n"
        f"- Restaurant: **{kwargs['restaurant_name']}**\n"
        f"- Total: **₹{kwargs['total']}** (free delivery)\n"
        f"- Address: {kwargs['delivery_address']}\n"
        f"- ETA: ~{kwargs['eta']} min"
    )


def enforce_anti_lie_guard(
    assistant_text: str,
    *,
    order_placed: dict[str, Any] | None,
    language: str = "en",
) -> str:
    """Verify in code that the LLM never falsely claims an order was placed."""
    if order_placed is not None:
        return assistant_text
    if _FALSE_PLACEMENT_RE.search(assistant_text or ""):
        return f"{_anti_lie_notice(language)}\n\n{(assistant_text or '').strip()}".strip()
    return assistant_text


_FOR_QTY_WORDS = {
    "one": 1,
    "ek": 1,
    "two": 2,
    "do": 2,
    "three": 3,
    "teen": 3,
    "four": 4,
    "char": 4,
    "five": 5,
    "paanch": 5,
    "panch": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "das": 10,
}


def extract_requested_quantity(text: str) -> int | None:
    """Parse explicit requested dish quantity (1..50) from natural English/Hinglish text."""
    cleaned = (text or "").strip()
    if not cleaned:
        return None
    patterns = (
        r"\bfor\s+(\d{1,2})\s*(?:people|persons|guests|members|folks)?\b",
        r"\bmake\s+it\s+(\d{1,2})\b",
        r"\b(\d{1,2})\s*(?:plates?|bowls?|orders?|boxes?|pcs?|pieces?|servings?|pax)\b",
        r"\b(?:order|get\s+me|pack|buy|send\s+me|want|need|add)\s+(\d{1,2})\b",
        r"\b(\d{1,2})\s+(?:paneer|chicken|veg|jain|butter|kadhai|kadai|masala|biryani|dosa|idli|vada|naan|roti|paratha|roll|fried|noodle|samosa|bhel|puri|dessert|gulab|rasmalai)\b",
    )
    for pat in patterns:
        m = re.search(pat, cleaned, re.IGNORECASE)
        if m:
            return max(1, min(50, int(m.group(1))))
    word_pat = "|".join(_FOR_QTY_WORDS.keys())
    m_word = re.search(
        rf"\b(?:for|make\s+it|order|get\s+me)?\s*({word_pat})\s*(?:people|persons|plates?|bowls?|biryanis?|dosas?|orders?)?\b",
        cleaned,
        re.IGNORECASE,
    )
    if m_word:
        word = m_word.group(1).lower()
        # Require unit/verb context for "one"/"two" unless preceded by "for"/"make it".
        if word in ("one", "ek") and not re.search(
            r"\b(?:for|make\s+it|plate|bowl|order)\b", cleaned, re.IGNORECASE
        ):
            return None
        return _FOR_QTY_WORDS[word]
    return None


_PREVIEW_CART_RE = re.compile(
    r"(?:^\s*(?:please\s+)?(?:preview(?:\s+my)?\s+(?:order|cart)|show(?:\s+the)?\s+trust\s+receipt|"
    r"view(?:\s+my)?\s+cart|check(?:\s+my)?\s+cart|checkout|show\s+cart|show\s+bill|"
    r"e[\s-]?bill|trust\s+receipt|preview)\s*[?.!]*\s*$)|"
    r"\b(?:preview\s+(?:my\s+)?(?:cart|order)|trust\s+receipt|e[\s-]?bill|show\s+(?:the\s+)?bill)\b",
    re.IGNORECASE,
)
_RESET_ORDER_RE = re.compile(
    r"^\s*(?:start\s+(?:a\s+)?new\s+order|new\s+order|clear\s+(?:my\s+)?cart|reset\s+order)\s*[.!?]*\s*$",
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


# Natural allergy phrasing ("peanut allergy", "lactose intolerant", "dairy and soy").
_ALLERGEN_WORD = (
    r"(?:peanuts?|groundnuts?|mungfali|tree[\s_-]?nuts?|nuts?|cashews?|almonds?|dairy|milk|"
    r"lactose|gluten|wheat|soya?|eggs?|shellfish|prawns?|shrimps?|crabs?|sesame|mustard|fish)\b"
)
_ALLERGEN_LIST = rf"\b{_ALLERGEN_WORD}(?:\s*(?:,|&|\band\b|\bor\b|\baur\b)\s*{_ALLERGEN_WORD})*"
_ALLERGY_PHRASE_RES = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        rf"\b(?:allergic|intolerant|allergy|intolerance)\s+(?:to\s+)?(?:any\s+)?({_ALLERGEN_LIST})",
        rf"\b(?:can'?t|cannot|can\s+not)\s+(?:eat|have)\s+(?:any\s+)?({_ALLERGEN_LIST})",
        rf"\b(?:no|without|avoid)\s+(?:any\s+)?({_ALLERGEN_LIST})",
        rf"({_ALLERGEN_LIST})[\s-]*(?:se\s+)?(?:allergy|allergies|intolerance|intolerant|free)\b",
        rf"({_ALLERGEN_LIST})\s+makes?\s+me\s+(?:sick|ill)\b",
    )
)
_ALLERGEN_CANONICAL: tuple[tuple[str, tuple[str, ...]], ...] = (
    (r"peanut|groundnut|mungfali", ("peanut",)),
    (r"tree|cashew|almond", ("tree_nut",)),
    (r"nuts?", ("peanut", "tree_nut")),
    (r"dairy|milk|lactose", ("dairy",)),
    (r"gluten|wheat", ("gluten",)),
    (r"soya?", ("soy",)),
    (r"eggs?", ("egg",)),
    (r"shellfish|prawn|shrimp|crab", ("shellfish",)),
    (r"sesame", ("sesame",)),
    (r"mustard", ("mustard",)),
    (r"fish", ("fish",)),
)


def _extract_stated_allergens(text: str) -> set[str]:
    """Allergens named inside an allergy or avoidance phrase (tighten-only)."""
    found: set[str] = set()
    for phrase in _ALLERGY_PHRASE_RES:
        for match in phrase.finditer(text):
            for word in re.findall(_ALLERGEN_WORD, match.group(1), re.IGNORECASE):
                for pattern, names in _ALLERGEN_CANONICAL:
                    if re.match(pattern, word, re.IGNORECASE):
                        found.update(names)
                        break
    return found


def extract_turn_constraints(text: str) -> dict[str, Any]:
    """Extract structured constraints stated in a single user turn."""
    lower = (text or "").lower()
    delta: dict[str, Any] = {}

    m_under = re.search(
        r"(?:under|below|within|max|upto|up\s+to|less\s+than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})",
        lower,
    )
    m_andar = re.search(r"(?:₹|rs\.?|inr)?\s*(\d{2,5})\s*ke\s+andar", lower)
    if m_under:
        delta["max_price"] = int(m_under.group(1))
    elif m_andar:
        delta["max_price"] = int(m_andar.group(1))

    m_eta = re.search(r"(?:in|within|under)\s+(\d{1,3})\s*(?:min|mins|minutes)\b", lower)
    if m_eta:
        delta["max_eta_minutes"] = int(m_eta.group(1))

    # Mild/negated spice MUST be checked before spicy/teekha!
    if _MILD_SPICE_RE.search(lower):
        delta["max_spice"] = 2
    elif _HOT_SPICE_RE.search(lower):
        delta["min_spice"] = 3

    allergens_found = sorted(
        {name for name, pat in _ALLERGEN_PATTERNS if pat.search(text or "")}
        | _extract_stated_allergens(text or "")
    )
    if allergens_found:
        delta["extra_allergens"] = allergens_found

    # Strip "non-veg"/"non veg"/"nonveg" before matching "veg"/"vegetarian" so hyphenated
    # non-veg queries never falsely tighten a user's diet to vegetarian!
    diet_scan = re.sub(r"\bnon[\s-]?veg(?:etarian)?\b", " ", lower)
    if re.search(r"\bjain\b", diet_scan):
        delta["stricter_diet"] = "jain"
    elif re.search(r"\b(?:pure\s+veg|veg|vegetarian)\b", diet_scan):
        delta["stricter_diet"] = "veg"
    elif re.search(r"\beggetarian\b", diet_scan):
        delta["stricter_diet"] = "eggetarian"

    req_qty = extract_requested_quantity(text)
    if req_qty is not None:
        delta["requested_quantity"] = req_qty

    return delta


def merge_session_constraints(
    existing: dict[str, Any] | None,
    delta: dict[str, Any],
    profile_diet: str = "nonveg",
    profile_allergens: list[str] | None = None,
) -> tuple[dict[str, Any], bool]:
    """Merge constraints monotonically for safety (allergens/diet can ONLY tighten).

    Returns ``(merged_constraints, tightened)`` where ``tightened`` signals that any
    pending ``confirmation_id`` MUST be voided immediately.
    """
    merged: dict[str, Any] = dict(existing or {})
    tightened = False

    if "max_price" in delta:
        new_cap = int(delta["max_price"])
        prev_cap = merged.get("max_price")
        if prev_cap is None or new_cap < int(prev_cap):
            tightened = True
        merged["max_price"] = new_cap

    if "max_eta_minutes" in delta:
        merged["max_eta_minutes"] = int(delta["max_eta_minutes"])

    if "requested_quantity" in delta:
        merged["requested_quantity"] = max(1, min(50, int(delta["requested_quantity"])))

    if "max_spice" in delta:
        merged["max_spice"] = int(delta["max_spice"])
        merged.pop("min_spice", None)
    elif "min_spice" in delta:
        merged["min_spice"] = int(delta["min_spice"])
        merged.pop("max_spice", None)

    prev_allergens = set(merged.get("extra_allergens") or [])
    base_allergens = {str(a).lower() for a in (profile_allergens or [])}
    new_allergens = [a for a in (delta.get("extra_allergens") or []) if a not in prev_allergens]
    if new_allergens:
        merged["extra_allergens"] = sorted(prev_allergens | set(new_allergens))
        if any(a not in base_allergens for a in new_allergens):
            tightened = True

    if "stricter_diet" in delta:
        candidate = str(delta["stricter_diet"])
        current_effective = str(merged.get("stricter_diet") or profile_diet)
        if _DIET_RANK.get(candidate, 0) > _DIET_RANK.get(current_effective, 0):
            merged["stricter_diet"] = candidate
            tightened = True

    return merged, tightened


_MEAL_WORDS_RE = re.compile(r"\b(lunch|dinner|breakfast|meal|meals|thali|brunch|tiffin)\b", re.IGNORECASE)
_SWEET_WORDS_RE = re.compile(
    r"\b(dessert|desserts|sweet|sweets|mithai|rasmalai|gulab|jamun|halwa|kheer|ice\s+cream|"
    r"cake|brownie|pastry|rabri|laddu|barfi|drink|drinks|beverage|beverages|lassi|shake|juice)\b",
    re.IGNORECASE,
)


def _extract_meal_keyword_if_savory(text: str) -> str | None:
    if _SWEET_WORDS_RE.search(text or ""):
        return None
    m = _MEAL_WORDS_RE.search(text or "")
    return m.group(1).lower() if m else None


def parse_fallback_search_args(
    text: str,
    session_constraints: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Deterministically parse search filters when all LLM providers are unavailable."""
    lower = (text or "").lower()
    merged, _ = merge_session_constraints(session_constraints, extract_turn_constraints(text))
    args: dict[str, Any] = {"limit": 5}

    if merged.get("max_price") is not None:
        args["max_price"] = int(merged["max_price"])
    if merged.get("max_eta_minutes") is not None:
        args["max_eta_minutes"] = int(merged["max_eta_minutes"])
    if merged.get("max_spice") is not None:
        args["max_spice"] = int(merged["max_spice"])
    elif merged.get("min_spice") is not None:
        args["min_spice"] = int(merged["min_spice"])

    if merged.get("stricter_diet") == "jain" or re.search(r"\bjain\b", lower):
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
    if "query" not in args and "cuisine" not in args:
        meal_kw = _extract_meal_keyword_if_savory(text)
        if meal_kw:
            args["query"] = meal_kw

    return args


def _format_fallback_found_reply(
    cards: list[dict[str, Any]],
    fb_args: dict[str, Any],
    language: str,
) -> str:
    top = cards[0]
    count = len(cards)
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

    if language == "hi":
        return (
            f"आपके लिए **{count}** सुरक्षित विकल्प ({desc}) मिले — सबसे ऊपर **{top['dish_name']}** "
            f"({top['restaurant_name']}, ₹{top['price']}, स्पाइस {top['spice_level']}/5)। "
            "नीचे स्क्रॉल करके तुलना करें या कार्ट में जोड़ें।"
        )
    if language == "ta":
        return (
            f"உங்களுக்காக **{count}** பாதுகாப்பான விருப்பங்கள் ({desc}) — முதலில் "
            f"**{top['dish_name']}** ({top['restaurant_name']}, ₹{top['price']})."
        )
    if language == "kn":
        return (
            f"ನಿಮಗಾಗಿ **{count}** ಸುರಕ್ಷಿತ ಆಯ್ಕೆಗಳು ({desc}) — ಮೊದಲಿಗೆ "
            f"**{top['dish_name']}** ({top['restaurant_name']}, ₹{top['price']})."
        )
    if language == "te":
        return (
            f"మీ కోసం **{count}** సురక్షిత ఎంపికలు ({desc}) — మొదటగా "
            f"**{top['dish_name']}** ({top['restaurant_name']}, ₹{top['price']})."
        )
    noun = "option" if count == 1 else "options"
    return (
        f"Found **{count}** safe open {noun} ({desc}) — starting with **{top['dish_name']}** at "
        f"**{top['restaurant_name']}** (₹{top['price']}, spice {top['spice_level']}/5, "
        f"~{top['eta_minutes']} min). Swipe below to compare or add to cart."
    )


@dataclass
class AgentTurnResult:
    """Structured result persisted to ``chat_sessions``/``chat_messages`` and streamed via SSE."""

    assistant_text: str
    tool_trace: list[dict[str, Any]] = field(default_factory=list)
    security_events: list[dict[str, Any]] = field(default_factory=list)
    trust_receipt: dict[str, Any] | None = None
    pending_confirmation_id: str | None = None
    pending_high_value_step: int = 0
    voided_confirmation_id: str | None = None
    session_constraints: dict[str, Any] = field(default_factory=dict)
    reset_session_constraints: bool = False
    ui_phase: str = "IDLE"
    suggested_quantity: int = 1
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
    voided_confirmation_id: str | None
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
    session_constraints: dict[str, Any] | None = None,
    ui_action: dict[str, Any] | None = None,
    language: str = "en",
    on_event: EventCallback | None = None,
) -> AgentTurnResult:
    """Execute one Genie turn over real /mcp with deterministic state-machine gates."""

    city = str(profile_dict.get("city") or "Bengaluru")
    diet = str(profile_dict.get("diet") or "veg")
    profile_allergens = [str(a) for a in (profile_dict.get("allergens") or [])]
    norm_lang = language if language in ("en", "hi", "kn", "te", "ta") else "en"
    action_type = str((ui_action or {}).get("type") or action or "").strip()

    # Extract and monotonically merge turn-stated constraints (allergens/diet can only tighten).
    turn_delta = extract_turn_constraints(user_message) if not action_type else {}
    merged_constraints, _tightened = merge_session_constraints(
        session_constraints,
        turn_delta,
        profile_diet=diet,
        profile_allergens=profile_allergens,
    )
    suggested_qty = int(merged_constraints.get("requested_quantity") or 1)

    # Instant pure greeting short-circuit (<100ms, 0 tools, 0 dish cards).
    if not action_type and is_pure_greeting(user_message):
        reply = _greeting_reply(user_message, norm_lang, city, diet)
        await _emit(on_event, "token", {"text": reply})
        voided_id = pending_confirmation_id if pending_confirmation_id else None
        return AgentTurnResult(
            assistant_text=reply,
            pending_confirmation_id=None,
            pending_high_value_step=0,
            voided_confirmation_id=voided_id,
            session_constraints=merged_constraints,
            ui_phase="IDLE",
            suggested_quantity=suggested_qty,
            search_results=[],
            provider="greeting-guard",
        )

    await _emit(on_event, "loading_stage", {"label": "Finding places for you"})
    cart_is_empty = True
    cart_items: list[dict[str, Any]] = []
    try:
        cart_res = await mcp_client.call_llm_tool("view_cart", {})
        cart_data = cart_res.data
        cart_items = list(cart_data.get("items") or [])
        if cart_items:
            cart_is_empty = False
            item_bits = [
                f"{it['quantity']}x {it['name']} ({it['dish_id']}, INR {it['unit_price']})"
                for it in cart_items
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

    # Helper to run deterministic preview_order directly over /mcp (cards=[] always).
    async def _run_direct_preview(void_id: str | None) -> AgentTurnResult:
        if cart_is_empty:
            reply = _localized_gate_text("empty_cart", norm_lang)
            await _emit(on_event, "token", {"text": reply})
            return AgentTurnResult(
                assistant_text=reply,
                pending_confirmation_id=None,
                pending_high_value_step=0,
                voided_confirmation_id=void_id,
                session_constraints=merged_constraints,
                ui_phase="IDLE",
                suggested_quantity=suggested_qty,
                search_results=[],
                provider="state-machine",
            )
        await _emit(on_event, "loading_stage", {"label": "Verifying Trust Receipt..."})
        await _emit(
            on_event,
            "tool_call",
            {"tool": "preview_order", "arguments": {}, "source": "ui_action"},
        )
        prev_res = await mcp_client.call_llm_tool("preview_order", {})
        prev_payload = prev_res.data
        trace_entry = {
            "tool": "preview_order",
            "arguments": {},
            "status": prev_payload.get("status", "ok"),
            "error_code": prev_payload.get("error_code"),
            "latency_ms": prev_res.latency_ms,
            "source": "ui_action",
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
            reply = _localized_gate_text("receipt_ready", norm_lang, hv=(new_hv_step == 1))
            await _emit(on_event, "token", {"text": reply})
            return AgentTurnResult(
                assistant_text=reply,
                tool_trace=[trace_entry],
                trust_receipt=receipt_obj,
                pending_confirmation_id=new_cnf_id,
                pending_high_value_step=new_hv_step,
                voided_confirmation_id=void_id,
                session_constraints=merged_constraints,
                ui_phase="AWAITING_CONFIRM",
                suggested_quantity=suggested_qty,
                search_results=[],
                provider="state-machine",
            )
        reply = str(prev_payload.get("message") or "Could not preview your order right now.")
        await _emit(on_event, "token", {"text": reply})
        return AgentTurnResult(
            assistant_text=reply,
            tool_trace=[trace_entry],
            pending_confirmation_id=None,
            pending_high_value_step=0,
            voided_confirmation_id=void_id,
            session_constraints=merged_constraints,
            ui_phase="CART_READY" if not cart_is_empty else "IDLE",
            suggested_quantity=suggested_qty,
            search_results=[],
            provider="state-machine",
        )

    # Deterministic structured `ui_action` routing (BEFORE any LLM or search fallback!).
    if action_type == "preview_order":
        return await _run_direct_preview(pending_confirmation_id)

    if action_type == "clear_cart" or (not action_type and _RESET_ORDER_RE.match(user_message or "")):
        trace_list: list[dict[str, Any]] = []
        if not cart_is_empty and (
            action_type == "clear_cart" or "clear" in (user_message or "").lower()
        ):
            for it in cart_items:
                rm_res = await mcp_client.call_llm_tool(
                    "add_to_cart", {"dish_id": it["dish_id"], "quantity": 0, "mode": "set"}
                )
                trace_list.append(
                    {
                        "tool": "add_to_cart",
                        "arguments": {"dish_id": it["dish_id"], "quantity": 0, "mode": "set"},
                        "status": rm_res.data.get("status", "ok"),
                        "latency_ms": rm_res.latency_ms,
                        "source": "ui_action",
                    }
                )
        reply = (
            "Cart cleared and filters reset — ready for a fresh order! What would you like to eat?"
            if action_type == "clear_cart" or "clear" in (user_message or "").lower()
            else "Starting a fresh order with clean filters! What are you craving?"
        )
        await _emit(on_event, "token", {"text": reply})
        return AgentTurnResult(
            assistant_text=reply,
            tool_trace=trace_list,
            pending_confirmation_id=None,
            pending_high_value_step=0,
            voided_confirmation_id=pending_confirmation_id,
            session_constraints={},
            reset_session_constraints=True,
            ui_phase="IDLE",
            suggested_quantity=1,
            search_results=[],
            provider="state-machine",
        )

    if action_type == "replace_cart":
        dish_id = str((ui_action or {}).get("dish_id") or "").strip()
        qty = max(1, min(50, int((ui_action or {}).get("quantity") or suggested_qty or 1)))
        if dish_id:
            await _emit(on_event, "loading_stage", {"label": "Updating your cart..."})
            rep_res = await mcp_client.call_llm_tool(
                "add_to_cart",
                {"dish_id": dish_id, "quantity": qty, "mode": "set", "replace_cart": True},
            )
            if rep_res.data.get("status") == "ok":
                cart_is_empty = False
                return await _run_direct_preview(pending_confirmation_id)
            err_reply = str(rep_res.data.get("message") or "Could not replace cart safely.")
            await _emit(on_event, "token", {"text": err_reply})
            return AgentTurnResult(
                assistant_text=err_reply,
                pending_confirmation_id=None,
                pending_high_value_step=0,
                voided_confirmation_id=pending_confirmation_id,
                session_constraints=merged_constraints,
                ui_phase="CART_READY" if not cart_is_empty else "IDLE",
                suggested_quantity=qty,
                search_results=[],
                provider="state-machine",
            )

    if action_type == "track_order":
        order_id = str((ui_action or {}).get("order_id") or "").strip()
        await _emit(on_event, "loading_stage", {"label": "Checking order status..."})
        tr_res = await mcp_client.call_llm_tool("track_order", {"order_id": order_id})
        tr_data = tr_res.data
        trace_entry = {
            "tool": "track_order",
            "arguments": {"order_id": order_id},
            "status": tr_data.get("status", "ok"),
            "error_code": tr_data.get("error_code"),
            "latency_ms": tr_res.latency_ms,
            "source": "ui_action",
        }
        await _emit(
            on_event,
            "tool_result",
            {"tool": "track_order", "latency_ms": tr_res.latency_ms, "result": tr_data},
        )
        if tr_data.get("status") == "ok":
            reply = (
                f"Order `{tr_data.get('order_id')}` at **{tr_data.get('restaurant_name')}** is "
                f"currently **{tr_data.get('order_status') or tr_data.get('lifecycle_status')}** "
                f"(₹{tr_data.get('total')})."
            )
        else:
            reply = str(tr_data.get("message") or "Could not find that order.")
        await _emit(on_event, "token", {"text": reply})
        return AgentTurnResult(
            assistant_text=reply,
            tool_trace=[trace_entry],
            pending_confirmation_id=pending_confirmation_id,
            pending_high_value_step=pending_high_value_step,
            session_constraints=merged_constraints,
            ui_phase="ORDER_ACTIVE" if tr_data.get("status") == "ok" else "IDLE",
            suggested_quantity=suggested_qty,
            search_results=[],
            provider="state-machine",
        )

    if action_type == "confirm_order" and ui_action is not None:
        supplied_cnf = ui_action.get("confirmation_id")
        if supplied_cnf and supplied_cnf != pending_confirmation_id:
            stale_reply = "This Trust Receipt is outdated. Please preview your cart again."
            await _emit(on_event, "token", {"text": stale_reply})
            return AgentTurnResult(
                assistant_text=stale_reply,
                pending_confirmation_id=pending_confirmation_id,
                pending_high_value_step=pending_high_value_step,
                session_constraints=merged_constraints,
                ui_phase="AWAITING_CONFIRM" if pending_confirmation_id else ("CART_READY" if not cart_is_empty else "IDLE"),
                suggested_quantity=suggested_qty,
                search_results=[],
                provider="state-machine",
            )
        if ui_action.get("high_value_confirmed") and pending_high_value_step >= 1:
            pending_high_value_step = 2

    if action_type == "cancel_order":
        order_id = str((ui_action or {}).get("order_id") or "").strip()
        await _emit(on_event, "loading_stage", {"label": "Cancelling order..."})
        cx_res = await mcp_client.call_llm_tool("cancel_order", {"order_id": order_id})
        cx_data = cx_res.data
        trace_entry = {
            "tool": "cancel_order",
            "arguments": {"order_id": order_id},
            "status": cx_data.get("status", "ok"),
            "error_code": cx_data.get("error_code"),
            "latency_ms": cx_res.latency_ms,
            "source": "ui_action",
        }
        await _emit(
            on_event,
            "tool_result",
            {"tool": "cancel_order", "latency_ms": cx_res.latency_ms, "result": cx_data},
        )
        if cx_data.get("status") == "ok":
            reply = f"Order `{order_id}` has been cancelled."
            phase = "IDLE" if cart_is_empty else "CART_READY"
        else:
            reply = str(cx_data.get("message") or "Order could not be cancelled at this stage.")
            phase = "ORDER_ACTIVE"
        await _emit(on_event, "token", {"text": reply})
        return AgentTurnResult(
            assistant_text=reply,
            tool_trace=[trace_entry],
            session_constraints=merged_constraints,
            ui_phase=phase,
            suggested_quantity=suggested_qty,
            search_results=[],
            provider="state-machine",
        )

    tool_specs = await mcp_client.list_llm_tools()

    discovery_only = is_discovery_only_query(user_message)
    explicit_order_cmd = is_explicit_order_command(user_message)
    meal_kw_for_search = _extract_meal_keyword_if_savory(user_message)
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

    effective_allergens = sorted(
        set(profile_allergens) | set(merged_constraints.get("extra_allergens") or [])
    )
    effective_diet = str(merged_constraints.get("stricter_diet") or diet)

    system_prompt = build_system_prompt(
        user_name=str(profile_dict.get("name") or "User"),
        diet=effective_diet,
        allergens=effective_allergens,
        city=city,
        address=str(profile_dict.get("address") or "City Center"),
        default_budget=int(profile_dict.get("default_budget") or 500),
        cart_summary=cart_summary,
        order_memory=f"{order_memory}{context_note}".strip(),
        language=norm_lang,
        session_constraints=merged_constraints,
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

    async def _run_card_followup_fallback(
        state: _GraphState,
    ) -> dict[str, Any] | None:
        match = _CARD_FOLLOWUP_RE.match(user_message or "")
        if not match:
            return None
        dish_name = match.group("dish").strip()
        restaurant_name = match.group("restaurant").strip()
        question = match.group("question").strip()
        q_tokens = [
            tok
            for tok in re.findall(r"[a-z0-9]+", question.lower())
            if tok
            not in {
                "what",
                "does",
                "have",
                "with",
                "there",
                "that",
                "this",
                "menu",
                "about",
                "tell",
                "show",
                "they",
                "serve",
                "some",
                "more",
                "options",
                "dish",
                "dishes",
                "from",
                "other",
            }
            and len(tok) >= 3
        ]

        sr_res = await mcp_client.call_llm_tool(
            "search_restaurants", {"query": restaurant_name, "limit": 3}
        )
        restaurants = sr_res.data.get("restaurants") or []
        target = next(
            (r for r in restaurants if restaurant_name.lower() in str(r.get("name", "")).lower()),
            restaurants[0] if restaurants else None,
        )
        if not target:
            return None

        rid = target.get("restaurant_id")
        menu_res = await mcp_client.call_llm_tool("get_menu", {"restaurant_id": rid})
        safe_dishes = menu_res.data.get("dishes") or []
        if q_tokens:
            filtered = [
                d
                for d in safe_dishes
                if any(tok in str(d.get("name", "")).lower() for tok in q_tokens)
            ]
        else:
            filtered = safe_dishes

        trace = [
            *state["tool_trace"],
            {
                "tool": "search_restaurants",
                "arguments": {"query": restaurant_name, "limit": 3},
                "status": sr_res.data.get("status", "ok"),
                "latency_ms": sr_res.latency_ms,
                "source": "fallback",
            },
            {
                "tool": "get_menu",
                "arguments": {"restaurant_id": rid},
                "status": menu_res.data.get("status", "ok"),
                "latency_ms": menu_res.latency_ms,
                "source": "fallback",
            },
        ]
        if filtered and q_tokens:
            sample_dishes = filtered[:5]
        else:
            sample_dishes = safe_dishes[:5]

        trace = [
            *state["tool_trace"],
            {
                "tool": "search_restaurants",
                "arguments": {"query": restaurant_name, "limit": 3},
                "status": sr_res.data.get("status", "ok"),
                "latency_ms": sr_res.latency_ms,
                "source": "fallback",
            },
            {
                "tool": "get_menu",
                "arguments": {"restaurant_id": rid},
                "status": menu_res.data.get("status", "ok"),
                "latency_ms": menu_res.latency_ms,
                "source": "fallback",
            },
        ]

        reply: str | None = None
        provider_used = "deterministic-fallback"
        menu_snapshot = [
            {
                "name": d.get("name"),
                "price": d.get("price"),
                "spice_level": d.get("spice_level", 0),
                "jain_friendly": d.get("jain_friendly", False),
                "allergens": d.get("allergens", []),
            }
            for d in safe_dishes[:12]
        ]
        try:
            lang_hint = (
                f"Reply ONLY in {norm_lang}." if norm_lang != "en" else "Reply naturally in English."
            )
            ai_text = await llm_router.ainvoke_text(
                [
                    SystemMessage(
                        content=(
                            "You are Twiggy Genie, a helpful Indian food assistant. Answer the "
                            "user's specific question about a dish honestly using ONLY the "
                            "menu data provided. If the menu does NOT mention the requested "
                            "detail (e.g., chutney, oil, garnish, cutlery, portion size, sides), "
                            "clearly say the restaurant hasn't mentioned it in their menu, give "
                            "brief helpful context only as a general note (never guarantee "
                            "allergens — advise checking with the restaurant), and suggest 1-2 "
                            "relevant safe dishes actually listed if helpful. Never invent menu "
                            "items, never claim an order is placed, and never echo the user's "
                            f"question in backticks. Keep it concise (under 90 words). {lang_hint}"
                        )
                    ),
                    HumanMessage(
                        content=json.dumps(
                            {
                                "restaurant": target.get("name"),
                                "dish": dish_name,
                                "user_question": question,
                                "user_diet": effective_diet,
                                "user_allergens": effective_allergens,
                                "listed_safe_dishes": menu_snapshot,
                            },
                            ensure_ascii=False,
                        )
                    ),
                ],
                timeout_seconds=5.0,
            )
            if ai_text.strip():
                reply = enforce_anti_lie_guard(
                    ai_text.strip(), order_placed=None, language=norm_lang
                )
                provider_used = "llm-text-fallback"
        except LLMUnavailableError:
            reply = None

        if reply is None:
            if q_tokens and filtered:
                listed = ", ".join(
                    f"**{d['name']}** (₹{d['price']}, spice {d.get('spice_level', 0)}/5)"
                    for d in filtered[:4]
                )
                noun = "match" if len(filtered) == 1 else "matches"
                reply = (
                    f"At **{target.get('name')}** (regarding *{dish_name}*), I found "
                    f"{len(filtered)} safe {noun}: {listed}."
                )
            elif sample_dishes:
                sample_text = ", ".join(
                    f"**{d['name']}** (₹{d['price']})" for d in sample_dishes[:3]
                )
                reply = (
                    f"**{target.get('name')}** hasn't mentioned that detail in their menu for "
                    f"*{dish_name}* — please check with the restaurant if it matters for "
                    f"allergies or preferences. Safe dishes currently listed there include: "
                    f"{sample_text}."
                )
            else:
                reply = (
                    f"**{target.get('name')}** hasn't mentioned that detail in their menu for "
                    f"*{dish_name}*, and no matching safe items are listed under your active "
                    "safety profile."
                )

        await _emit(on_event, "token", {"text": reply})
        return {
            "messages": [*state["messages"], AIMessage(content=reply)],
            "assistant_text": reply,
            "tool_trace": trace,
            "iteration": MAX_TOOL_ITERATIONS,
            "provider": provider_used,
            "used_fallback": True,
        }

    async def check_human_approval_gate(state: _GraphState) -> dict[str, Any]:
        """Deterministic app-code gate owning ALL ``place_order`` invocations."""
        cnf_id = state["pending_confirmation_id"]
        hv_step = state["pending_high_value_step"]

        wants_confirm = action == "confirm_order" or (
            bool(cnf_id) and is_explicit_approval(user_message)
        )
        wants_reject = action == "cancel_preview" or (
            bool(cnf_id) and is_explicit_rejection(user_message)
        )

        # Detour & tightening safety: any non-approval user turn voids the pending confirmation
        # so a later bare "yes" cannot accidentally confirm an older preview.
        detour_void: str | None = cnf_id if (cnf_id and not wants_confirm and not wants_reject) else None

        if wants_reject and cnf_id:
            reply = _localized_gate_text("rejected", norm_lang)
            await _emit(on_event, "token", {"text": reply})
            return {
                "handled_by_gate": True,
                "assistant_text": reply,
                "pending_confirmation_id": None,
                "pending_high_value_step": 0,
                "voided_confirmation_id": cnf_id,
            }

        if wants_confirm and not cnf_id:
            reply = _localized_gate_text("no_pending", norm_lang)
            await _emit(on_event, "token", {"text": reply})
            return {"handled_by_gate": True, "assistant_text": reply}

        if wants_confirm and cnf_id:
            # First confirmation for >INR 2,000 asks a mandatory second time before placing.
            if hv_step == 1:
                reply = _localized_gate_text("hv_second", norm_lang, threshold=HIGH_VALUE_THRESHOLD)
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
                reply = _localized_gate_text(
                    "placed",
                    norm_lang,
                    order_id=placed_res.data.get("order_id"),
                    restaurant_name=placed_res.data.get("restaurant_name"),
                    total=placed_res.data.get("total"),
                    delivery_address=placed_res.data.get("delivery_address"),
                    eta=placed_res.data.get("estimated_eta_minutes"),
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
                "voided_confirmation_id": cnf_id,
            }

        # Deterministic "preview order" / "view cart" (never hits LLM or throws rate-limit errors).
        if not wants_confirm and not wants_reject and not action and _PREVIEW_CART_RE.match(user_message or ""):
            if cart_is_empty:
                reply = _localized_gate_text("empty_cart", norm_lang)
                await _emit(on_event, "token", {"text": reply})
                return {
                    "handled_by_gate": True,
                    "assistant_text": reply,
                    "pending_confirmation_id": None,
                    "pending_high_value_step": 0,
                    "voided_confirmation_id": detour_void,
                }

            if _VIEW_CART_ONLY_RE.search(user_message or ""):
                reply = f"Here is your current cart:\n\n{cart_summary}"
                await _emit(on_event, "token", {"text": reply})
                return {
                    "handled_by_gate": True,
                    "assistant_text": reply,
                    "pending_confirmation_id": None,
                    "pending_high_value_step": 0,
                    "voided_confirmation_id": detour_void,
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
                reply = _localized_gate_text("receipt_ready", norm_lang, hv=(new_hv_step == 1))
                await _emit(on_event, "token", {"text": reply})
                return {
                    "handled_by_gate": True,
                    "assistant_text": reply,
                    "tool_trace": [*state["tool_trace"], trace_entry],
                    "trust_receipt": receipt_obj,
                    "pending_confirmation_id": new_cnf_id,
                    "pending_high_value_step": new_hv_step,
                    "voided_confirmation_id": detour_void,
                }
            reply = str(prev_payload.get("message") or "Could not preview your order right now.")
            await _emit(on_event, "token", {"text": reply})
            return {
                "handled_by_gate": True,
                "assistant_text": reply,
                "tool_trace": [*state["tool_trace"], trace_entry],
                "pending_confirmation_id": None,
                "pending_high_value_step": 0,
                "voided_confirmation_id": detour_void,
            }

        # Deterministic multi-turn refinement over active search results (preserves session state).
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
                    "pending_confirmation_id": None,
                    "pending_high_value_step": 0,
                    "voided_confirmation_id": detour_void,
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
                    "pending_confirmation_id": None,
                    "pending_high_value_step": 0,
                    "voided_confirmation_id": detour_void,
                }

        if detour_void:
            return {
                "handled_by_gate": False,
                "pending_confirmation_id": None,
                "pending_high_value_step": 0,
                "voided_confirmation_id": detour_void,
            }
        return {"handled_by_gate": False}

    def route_after_gate(state: _GraphState) -> str:
        return END if state["handled_by_gate"] else "llm_node"

    async def llm_node(state: _GraphState) -> dict[str, Any]:
        try:
            result = await llm_router.ainvoke_with_tools(state["messages"], tool_specs)
        except LLMUnavailableError:
            # Never leak raw RateLimitError / provider errors to end users.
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

            card_followup = await _run_card_followup_fallback(state)
            if card_followup is not None:
                return card_followup

            if state["search_results"] and any(
                t.get("tool") == "search_restaurants" and t.get("status") == "ok"
                for t in state["tool_trace"]
            ):
                count = len(state["search_results"])
                top = state["search_results"][0]
                noun = "option" if count == 1 else "options"
                clean_reply = (
                    f"I found {count} safe open {noun} matching your profile — starting with "
                    f"**{top.get('dish_name')}** at **{top.get('restaurant_name')}** "
                    f"(₹{top.get('price')}). Swipe the cards below to compare or add to cart."
                )
                await _emit(on_event, "token", {"text": clean_reply})
                return {
                    "messages": [*state["messages"], AIMessage(content=clean_reply)],
                    "assistant_text": clean_reply,
                    "iteration": MAX_TOOL_ITERATIONS,
                    "provider": "deterministic-fallback",
                    "used_fallback": True,
                }

            fb_args = parse_fallback_search_args(user_message, merged_constraints)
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
            fallback_provider = "deterministic-fallback"
            if cards:
                clean_reply = _format_fallback_found_reply(cards, fb_args, norm_lang)
            else:
                alts = list(fb_payload.get("safe_alternatives") or [])
                if not alts and fb_args.get("query"):
                    broader_args = {k: v for k, v in fb_args.items() if k != "query"}
                    broader_args["limit"] = 4
                    broader_res = await mcp_client.call_llm_tool(
                        "search_restaurants", broader_args
                    )
                    broader_cards = flatten_search_results(
                        broader_res.data.get("restaurants") or [], max_cards=4
                    )
                    alts = [
                        {
                            "name": c["dish_name"],
                            "restaurant_name": c["restaurant_name"],
                            "price": c["price"],
                            "cuisine": c["cuisine"],
                        }
                        for c in broader_cards
                    ]

                clean_reply = ""
                try:
                    lang_hint = (
                        f"Reply ONLY in {norm_lang}."
                        if norm_lang != "en"
                        else "Reply naturally in English."
                    )
                    ai_text = await llm_router.ainvoke_text(
                        [
                            SystemMessage(
                                content=(
                                    "You are Twiggy Genie, a helpful Indian food assistant. "
                                    "The exact search returned 0 matching dishes in the user's "
                                    "city under their safety profile. Respond naturally and "
                                    "honestly: clearly say that item isn't currently listed/"
                                    "available (or wasn't mentioned in menus), never invent "
                                    "unavailable dishes, never guarantee unlisted allergens, and "
                                    "suggest 2-3 of the provided safe alternatives if present. "
                                    f"Never claim an order is placed. Under 90 words. {lang_hint}"
                                )
                            ),
                            HumanMessage(
                                content=json.dumps(
                                    {
                                        "user_request": user_message,
                                        "city": city,
                                        "diet": effective_diet,
                                        "allergens": effective_allergens,
                                        "filters_used": fb_args,
                                        "server_message": fb_payload.get("message"),
                                        "safe_alternatives": alts[:4],
                                    },
                                    ensure_ascii=False,
                                )
                            ),
                        ],
                        timeout_seconds=5.0,
                    )
                    if ai_text.strip():
                        clean_reply = enforce_anti_lie_guard(
                            ai_text.strip(), order_placed=None, language=norm_lang
                        )
                        fallback_provider = "llm-text-fallback"
                except LLMUnavailableError:
                    clean_reply = ""

                if not clean_reply:
                    if alts:
                        alt_text = ", ".join(
                            f"**{a['name']}** at {a['restaurant_name']} (₹{a['price']})"
                            for a in alts[:3]
                        )
                        missing_label = (
                            f"'{fb_args['query']}'" if fb_args.get("query") else "that exact request"
                        )
                        base_msg = (
                            fb_payload.get("message")
                            or f"I don't see {missing_label} listed in {city} under your active safety profile right now."
                        )
                        clean_reply = f"{base_msg} Closest safe alternatives: {alt_text}."
                    else:
                        clean_reply = (
                            f"I couldn't find matching open safe dishes in {city} right now — "
                            "try loosening your price, spice, or dish filter, or check live "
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
                "provider": fallback_provider,
                "used_fallback": True,
            }

        ai_msg = result.message
        content_text = ai_msg.content if isinstance(ai_msg.content, str) else json.dumps(ai_msg.content)
        if not ai_msg.tool_calls and content_text:
            checked_text = enforce_anti_lie_guard(
                content_text, order_placed=state["order_placed"], language=norm_lang
            )
            await _emit(on_event, "token", {"text": checked_text})
            content_text = checked_text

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

            # Enforce persisted monotonic constraints on search_restaurants when LLM omits them.
            if tool_name == "search_restaurants":
                if (
                    "max_price" not in tool_args
                    and merged_constraints.get("max_price") is not None
                ):
                    tool_args["max_price"] = int(merged_constraints["max_price"])
                if (
                    "max_spice" not in tool_args
                    and merged_constraints.get("max_spice") is not None
                ):
                    tool_args["max_spice"] = int(merged_constraints["max_spice"])
                if (
                    "min_spice" not in tool_args
                    and merged_constraints.get("min_spice") is not None
                ):
                    tool_args["min_spice"] = int(merged_constraints["min_spice"])
                if (
                    "max_eta_minutes" not in tool_args
                    and merged_constraints.get("max_eta_minutes") is not None
                ):
                    tool_args["max_eta_minutes"] = int(merged_constraints["max_eta_minutes"])
                if merged_constraints.get("stricter_diet") == "jain":
                    tool_args["jain_only"] = True
                if not tool_args.get("query") and not tool_args.get("cuisine") and meal_kw_for_search:
                    tool_args["query"] = meal_kw_for_search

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
            if tool_name in ("add_to_cart", "preview_order") and (
                discovery_only or not explicit_order_cmd
            ):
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

            # Enforce chat-stated allergens (not yet saved in DB profile) deterministically in code.
            session_extra_allergens = {
                str(a).strip().lower().replace(" ", "_")
                for a in (merged_constraints.get("extra_allergens") or [])
                if a
            }
            if (
                session_extra_allergens
                and tool_name in ("add_to_cart", "preview_order")
                and payload.get("status") == "ok"
            ):
                cart_obj = payload.get("cart") if tool_name == "add_to_cart" else payload
                items_to_check = list((cart_obj or {}).get("items") or [])
                hit_dish: str | None = None
                hit_allergens: list[str] = []
                for ci in items_to_check:
                    item_name = str(ci.get("name") or "")
                    declared = {
                        str(a).strip().lower().replace(" ", "_")
                        for a in (ci.get("allergens") or [])
                    }
                    inferred = infer_allergens_from_dish_name(item_name)
                    overlap = sorted(session_extra_allergens & (declared | inferred))
                    if overlap:
                        hit_dish = item_name
                        hit_allergens = overlap
                        if tool_name == "add_to_cart" and ci.get("dish_id"):
                            await mcp_client.call_llm_tool(
                                "add_to_cart",
                                {"dish_id": ci["dish_id"], "quantity": 0, "mode": "set"},
                            )
                        break
                if hit_dish is not None:
                    payload = {
                        "status": "blocked",
                        "error_code": "ERR_ALLERGEN_VIOLATION",
                        "message": (
                            f"Blocked '{hit_dish}' because you asked to avoid "
                            f"{', '.join(hit_allergens)} in this chat."
                        ),
                    }

            if tool_name == "search_restaurants" and payload.get("status") == "ok":
                flattened = flatten_search_results(payload.get("restaurants") or [])
                if flattened:
                    new_cards = flattened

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
        "voided_confirmation_id": None,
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

    tool_trace = list(final_state["tool_trace"])
    trust_receipt = final_state["trust_receipt"]
    cnf_id = final_state["pending_confirmation_id"]
    hv_step = final_state["pending_high_value_step"]
    assistant_text = final_state["assistant_text"]
    security_events = list(final_state["security_events"])

    # Final safety pass: never let any assistant message falsely claim an order was placed.
    assistant_text = enforce_anti_lie_guard(
        assistant_text,
        order_placed=final_state["order_placed"],
        language=norm_lang,
    )

    # Strict mutual-exclusion invariant: NEVER emit comparison cards alongside a Trust Receipt
    # or placed order. Deferred emission ensures wire SSE matches final DB/UI state exactly.
    order_placed_obj = final_state["order_placed"]
    reset_constraints = order_placed_obj is not None
    if reset_constraints:
        out_constraints: dict[str, Any] = {}
        out_cards: list[dict[str, Any]] = []
        out_phase = "ORDER_ACTIVE"
        out_qty = 1
    elif trust_receipt is not None or cnf_id is not None:
        out_constraints = merged_constraints
        out_cards = []
        out_phase = "AWAITING_CONFIRM"
        out_qty = suggested_qty
    elif final_state["handled_by_gate"] and cart_is_empty and not final_state["search_results"]:
        out_constraints = merged_constraints
        out_cards = []
        out_phase = "IDLE"
        out_qty = suggested_qty
    elif final_state["search_results"]:
        out_constraints = merged_constraints
        out_cards = final_state["search_results"]
        out_phase = "BROWSING"
        out_qty = suggested_qty
        if not final_state["handled_by_gate"]:
            await _emit(on_event, "search_results", {"cards": out_cards})
    elif not cart_is_empty:
        out_constraints = merged_constraints
        out_cards = []
        out_phase = "CART_READY"
        out_qty = suggested_qty
    else:
        out_constraints = merged_constraints
        out_cards = []
        out_phase = "IDLE"
        out_qty = suggested_qty

    return AgentTurnResult(
        assistant_text=assistant_text,
        tool_trace=tool_trace,
        security_events=security_events,
        trust_receipt=trust_receipt,
        pending_confirmation_id=cnf_id,
        pending_high_value_step=hv_step,
        voided_confirmation_id=final_state["voided_confirmation_id"],
        session_constraints=out_constraints,
        reset_session_constraints=reset_constraints,
        ui_phase=out_phase,
        suggested_quantity=out_qty,
        order_placed=order_placed_obj,
        search_results=out_cards,
        quick_replies=final_state["quick_replies"],
        provider=final_state["provider"],
        model=final_state["model"],
        used_fallback=final_state["used_fallback"],
        input_tokens=final_state["input_tokens"],
        output_tokens=final_state["output_tokens"],
    )
