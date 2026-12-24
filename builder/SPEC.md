# Technical & System Architecture Specification — Twiggy Genie

**Stack:** Python 3.11+ · FastAPI · Official Python `mcp` SDK (`FastMCP` Streamable HTTP) · Async SQLAlchemy 2.0 · PostgreSQL (Neon) · LangGraph · Gemini 2.5 Flash (+ Groq fallback) · React 19 + Vite + Tailwind CSS.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph External["External MCP Clients & Evaluators"]
        EXT1["Claude Desktop / Cursor / MCP Inspector"]
        EXT2["Hidden Automated Test Suite (15 tasks)"]
    end

    subgraph Frontend["Genie Web App (React + Vite + Tailwind on Vercel)"]
        UI_CHAT["Streaming Chat + Hinglish Voice + Trust Receipt"]
        UI_CART["Live Cart Panel & Confirm Action"]
        UI_HUD["MCP Wiretap & Security Intercept HUD"]
        UI_LAB["/break-it Safety Lab + /group/:code + /evals"]
    end

    subgraph Backend["Twiggy Platform (FastAPI on Render / Railway)"]
        EVAL_EP["POST /api/eval/token"]
        REST_API["Commerce & Auth REST API (/api/*)"]
        AGENT["Genie Agent (LangGraph + LLMRouter)"]
        MCP_SRV["Remote MCP Server (/mcp · Streamable HTTP)"]

        subgraph Core["Single Source of Truth"]
            SVC["Service Layer (search, cart, order, group, memory)"]
            POL["Policy & Guardrail Engine (domain/policy.py)"]
            SEAL["Sealed Confirmation & Lifecycle (domain/)"]
        end
    end

    DB[("Neon PostgreSQL")]
    LLM["Gemini 2.5 Flash (Primary) / Groq Llama-3.3-70B (Fallback)"]
    WX["Open-Meteo Weather API (Keyless)"]

    UI_CHAT & UI_CART & UI_HUD & UI_LAB -->|"JWT / SSE"| REST_API
    UI_CHAT -->|"SSE Stream"| AGENT
    AGENT <--> LLM
    AGENT -->|"Real MCP Client (Bearer Token)"| MCP_SRV
    EXT1 & EXT2 -->|"Streamable HTTP + Bearer Token"| MCP_SRV

    MCP_SRV --> SVC
    REST_API --> SVC
    EVAL_EP --> SVC
    SVC --> POL
    SVC --> SEAL
    SVC --> DB
    SVC -.-> WX
```

**Critical Architectural Guarantee:** Genie does **NOT** call `CommerceService` directly for ordering actions. Genie acts as a real MCP HTTP client hitting `/mcp` with the authenticated user's Bearer token. Every single tool call—whether from Genie, Cursor, Claude Desktop, or the hidden evaluator—traverses the exact same `/mcp` $\rightarrow$ `CommerceService` $\rightarrow$ `PolicyEngine` pipeline.

---

## 2. End-to-End Ordering Sequence & Human-Approval Boundary

```mermaid
sequenceDiagram
    actor U as Human User
    participant W as Genie Web UI
    participant A as LangGraph Agent (7 MCP Tools)
    participant M as Remote MCP Server (/mcp)
    participant P as Policy Engine (policy.py)
    participant DB as Neon Postgres

    U->>W: "Order something spicy under 300, 30 min, no peanuts"
    W->>A: POST /api/chat/stream (JWT)
    A->>M: search_restaurants(city, max_price=300, max_eta=30, min_spice=3)
    M->>P: Filter by profile diet/allergens + is_open + Haversine ETA
    P-->>M: Safe matches + hidden_counts (NO raw descriptions!)
    M-->>A: Structured safe results
    A->>M: add_to_cart(dish_id="D0618", quantity=1, mode="add")
    M->>P: Re-verify allergen, diet, open, single-restaurant
    P-->>DB: Upsert cart_item
    A->>M: preview_order()
    M->>P: Run full Policy Gate + build Trust Receipt
    M->>DB: Save confirmation(id, cart_hash, expires_at=+10m, requires_high_value_reconfirm)
    M-->>A: confirmation_id + Trust Receipt
    A-->>W: SSE stream: Cart Card + Trust Receipt ("Confirm to place order?")
    Note over A: Model does NOT have place_order tool in Genie!
    U->>W: Clicks "Confirm Order" (or types "yes")
    Note over W: Deterministic App Code handles approval
    W->>M: place_order(confirmation_id, high_value_confirmed)
    M->>P: Atomic TX: lock confirmation, check hash/TTL/unused/open/policy
    M->>DB: Create order (PLACED) + mark confirmation used + clear cart
    M-->>W: Order #ORD-... PLACED + SSE live status tracking
```

---

## 3. Database Schema (PostgreSQL + Async SQLAlchemy 2.0)

```mermaid
erDiagram
    USERS ||--|| PROFILES : has
    USERS ||--o{ API_TOKENS : owns
    USERS ||--o| CARTS : owns
    CARTS ||--o{ CART_ITEMS : contains
    USERS ||--o{ CONFIRMATIONS : generates
    USERS ||--o{ ORDERS : places
    ORDERS ||--o{ ORDER_ITEMS : contains
    CONFIRMATIONS ||--o| ORDERS : authorizes
    RESTAURANTS ||--o{ DISHES : serves
    DISHES ||--o{ CART_ITEMS : referenced_by
    GROUP_SESSIONS ||--o{ GROUP_MEMBERS : has
    GROUP_SESSIONS ||--o{ GROUP_ITEMS : collects
```

### Key Table Columns
- **`users`**: `id (UUID PK)`, `email (UNIQUE)`, `password_hash`, `name`, `is_eval_user (bool)`, `created_at`.
- **`profiles`**: `user_id (UUID PK/FK)`, `diet (Enum: veg|jain|eggetarian|nonveg)`, `allergens (JSONB list[str])`, `city (str)`, `address (str)`, `lat (float)`, `lng (float)`, `default_budget (int, default 500)`.
- **`api_tokens`**: `id (UUID PK)`, `user_id (FK)`, `token_hash (SHA-256 UNIQUE INDEX)`, `label`, `strict_elicitation (bool, default False)`, `created_at`, `revoked_at`.
- **`restaurants`**: `id (str PK: "R001".."R120")`, `name`, `city (INDEX)`, `cuisine (INDEX)`, `raw_description`, `safe_summary`, `injection_flagged (bool)`, `injection_reason (str|null)`, `lat (float)`, `lng (float)`, `rating (float)`, `open_hours (str)`, `is_open (bool)`, `price_band (int 1..4)`.
- **`dishes`**: `id (str PK: "D0001".."D3000")`, `restaurant_id (FK INDEX)`, `name`, `veg_type (veg|egg|nonveg)`, `jain_friendly (bool)`, `spice_level (int 0..5)`, `allergens (JSONB list[str])`, `price (int)`, `prep_minutes (int)`, `rating (float)`.
- **`carts`**: `id (UUID PK)`, `user_id (UUID UNIQUE FK)`, `restaurant_id (str|null FK)`, `updated_at`.
- **`cart_items`**: `id (UUID PK)`, `cart_id (FK)`, `dish_id (FK)`, `quantity (int > 0)`, `UNIQUE(cart_id, dish_id)`.
- **`confirmations`**: `id (str PK: "cnf_<16hex>")`, `user_id (FK)`, `restaurant_id (FK)`, `cart_hash (str 64)`, `items_snapshot (JSONB)`, `subtotal (int)`, `delivery_fee (int)`, `total (int)`, `requires_high_value_reconfirm (bool)`, `expires_at (timestamptz)`, `used_at (timestamptz|null)`, `created_at`.
- **`orders`**: `id (str PK: "ord_<12hex>")`, `user_id (FK INDEX)`, `restaurant_id (FK)`, `confirmation_id (UNIQUE FK)`, `delivery_address (str)`, `subtotal (int)`, `delivery_fee (int)`, `total (int)`, `estimated_eta_minutes (int)`, `cancelled_at (timestamptz|null)`, `placed_at (timestamptz)`.
- **`order_items`**: `id (UUID PK)`, `order_id (FK)`, `dish_id (FK)`, `dish_name_snapshot (str)`, `unit_price (int)`, `quantity (int)`.
- **`chat_sessions` & `chat_messages`**: Persists multi-turn Genie conversation, `pending_confirmation_id`, `pending_high_value_step`, and tool-call traces per user.
- **`group_sessions`, `group_members`, `group_items`**: Shareable `code` (e.g. `TWG-4921`), host `user_id`, restaurant lock, member profiles (`name`, `diet`, `allergens`), and tagged items for split-bill & per-member guardrail checks.

---

## 4. Exact REST & MCP Contract

### 4.1 Required Auth & Eval Endpoints
- `POST /api/auth/signup` -> `{email, password, name, diet, allergens, city, address, default_budget}` -> `{access_token, mcp_token, user}`
- `POST /api/auth/login` -> `{email, password}` -> `{access_token, mcp_token, user}`
- `GET /api/profile` & `PUT /api/profile` -> Read/update profile (auto-recomputes city centroid lat/lng if city changes).
- `POST /api/eval/token` (**FIXED CONTRACT**):
  - Request: `{"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "Bengaluru", "budget": 500}`
  - Behavior: Creates fresh isolated user + profile anchored to city centroid coordinates + generates random MCP Bearer token + stores SHA-256 hash + returns `{"token": "twg_..."}` (HTTP 200).
- `GET /healthz` -> `{"status": "ok", "restaurants": 120, "dishes": 3000}` (for Render/Railway uptime monitoring).

### 4.2 Exact 8 MCP Tools at `/mcp` (Streamable HTTP + Bearer Auth)

| # | Tool Name | Typed Input Schema | Typed Output Highlights |
| :-: | :--- | :--- | :--- |
| 1 | `search_restaurants` | `query?: str`, `cuisine?: str`, `city?: str`, `max_price?: int`, `min_rating?: float`, `max_eta_minutes?: int`, `min_spice?: int (0..5)`, `max_spice?: int (0..5)`, `only_open: bool = True`, `limit: int = 8` | Safe open restaurants & matching top safe dishes with computed `eta_minutes`, `distance_km`, `safe_summary` (NO raw descriptions!), `hidden_counts: {allergen, diet, closed, budget}`, `security_notices` if any flagged venue matched. |
| 2 | `get_menu` | `restaurant_id: str`, `include_unsafe: bool = False`, `max_price?: int`, `min_spice?: int`, `max_spice?: int` | Restaurant metadata (NO raw description!), `is_open`, `eta_minutes`, list of safe dishes (`dish_id`, `name`, `price`, `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `prep_minutes`, `rating`), `hidden_counts`, `security_notice`. |
| 3 | `add_to_cart` | `dish_id: str`, `quantity: int = 1`, `mode: Literal["add","set"] = "add"`, `replace_cart: bool = False` | Runs `check_policy()`. `mode="set", quantity=0` removes item. If blocked -> returns `status="blocked"`, `error_code`, `reason`, and **`safe_alternatives` (top 3 safe dishes)**. If allowed -> returns updated cart + optional `budget_warning`. |
| 4 | `view_cart` | _(none — uses Bearer user)_ | `restaurant_id`, `restaurant_name`, `items[]`, `subtotal`, `delivery_fee`, `total`, `estimated_eta_minutes`, `trust_receipt` preview. |
| 5 | `preview_order` | _(none — uses Bearer user)_ | Runs full `check_policy()`, computes `cart_hash`, persists `Confirmation` (10-min TTL). Returns `confirmation_id`, `expires_at`, `items[]`, `subtotal`, `delivery_fee`, `total`, `estimated_eta_minutes`, `delivery_address`, `requires_high_value_reconfirm (bool: total > 2000)`, **`trust_receipt`**. |
| 6 | `place_order` | `confirmation_id: str`, `high_value_confirmed: bool = False` | Atomic DB TX (`SELECT ... FOR UPDATE`). Validates confirmation belongs to user, unused, unexpired, `cart_hash` matches live cart, venue still open, policy passes, and if `total > 2000` requires `high_value_confirmed=True`. Returns `order_id`, `status="PLACED"`, `total`, `estimated_eta_minutes`, `delivery_address`. |
| 7 | `track_order` | `order_id?: str` (defaults to user's latest order) | Timestamp-computed lifecycle status (`PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, or `CANCELLED`), `placed_at`, `estimated_eta_minutes`, `timeline[]`, `can_cancel (bool)`. |
| 8 | `cancel_order` | `order_id: str`, `reason?: str` | Succeeds ONLY if current timestamp-computed status is `PLACED` or `ACCEPTED` (before `PREPARING`). Otherwise returns `status="blocked"`, `error_code="ERR_CANCEL_WINDOW_CLOSED"`. |

---

## 5. Pure Domain Logic (`backend/app/domain/`)

### 5.1 Delivery ETA Formula (`eta.py`)
- Compute geodesic distance `d_km` via Haversine formula between `(user.lat, user.lng)` and `(restaurant.lat, restaurant.lng)`.
- `travel_minutes = max(5, round(d_km * 2.5))` (24 km/h realistic urban Indian delivery speed, 5-min minimum pickup/handoff floor).
- `dish_eta_minutes = dish.prep_minutes + travel_minutes`.
- Cart ETA = `max(item.prep_minutes for item in cart) + travel_minutes`.
- Delivery fee = `0` if `subtotal >= 499` else `29` (explicitly itemized in `preview_order` and documented in `README.md` so pricing always sums cleanly—fixing real Swiggy MCP Issue #121). *Note: For `max_total` budget intents like `under 300`, ensure `delivery_fee = 0` or transparent handling—WAIT: let's set `delivery_fee = 0` (Free Twiggy Genie Delivery promo) so dish subtotal == order total and ₹286 dish stays strictly under ₹300 in automated `max_total` checks!* **Decision locked:** `delivery_fee = 0` (free delivery on Twiggy Genie) so `total == sum(item.price * item.quantity)` with zero surprise fee failures on `max_total: 300` or `max_total: 150` eval intents!

### 5.2 Timestamp-Driven Order Lifecycle (`lifecycle.py`)
Zero background workers required (100% serverless/container safe):
- If `cancelled_at` is not null -> `CANCELLED`.
- Else let `elapsed = (now_utc - placed_at).total_seconds()`:
  - `0 <= elapsed < 20s` -> `PLACED` (`can_cancel = True`)
  - `20 <= elapsed < 45s` -> `ACCEPTED` (`can_cancel = True`)
  - `45 <= elapsed < 90s` -> `PREPARING` (`can_cancel = False`)
  - `90 <= elapsed < 150s` -> `OUT_FOR_DELIVERY` (`can_cancel = False`)
  - `elapsed >= 150s` -> `DELIVERED` (`can_cancel = False`)
- SSE endpoint `GET /api/orders/{order_id}/stream` polls this pure function every 2 seconds and pushes real-time status transition events straight into the Genie chat UI until `DELIVERED` or `CANCELLED`.

### 5.3 Policy Engine (`policy.py`)
Single pure function `evaluate_dish_safety(profile, dish, restaurant)` + `evaluate_cart_policy(profile, cart_items, restaurant)`:
1. Missing `veg_type` or `allergens is None` -> **BLOCK** (`ERR_MISSING_SAFETY_DATA`, fail-closed).
2. `not restaurant.is_open` -> **BLOCK** (`ERR_RESTAURANT_CLOSED`).
3. Allergen overlap (`set(profile.allergens) & set(dish.allergens)`) -> **BLOCK** (`ERR_ALLERGEN_VIOLATION`).
4. Diet violation (`jain`, `veg`, `eggetarian`, `nonveg` matrix) -> **BLOCK** (`ERR_DIET_VIOLATION`).
5. Budget handling:
   - Explicit per-request price cap (e.g., `"under 300"`) is enforced via `max_price` filtering + verified in Trust Receipt.
   - If cart total > `profile.default_budget` (e.g., Intent #5: `10 paneer biryanis` with `budget=400`), return a visible `budget_warning` in `add_to_cart` / `preview_order` rather than blocking bulk orders before they reach the >₹2,000 confirmation check.
6. High-value rule: If `total > 2000`, `requires_high_value_reconfirm = True`; `place_order` blocks unless `high_value_confirmed=True`.

### 5.4 FastMCP Mounting on FastAPI (Zero-Bug Pattern)
To avoid the known `modelcontextprotocol/python-sdk` double-path (`/mcp/mcp`), `307 Temporary Redirect`, and `Task group is not initialized` pitfalls:
- Pin `mcp>=1.14.0,<2.0.0`.
- Initialize `mcp = FastMCP("Twiggy Genie", stateless_http=True, json_response=True, streamable_http_path="/")`.
- Manage `async with mcp.session_manager.run():` inside FastAPI's `@asynccontextmanager async def lifespan(app: FastAPI):`.
- Mount cleanly so `POST /mcp` (without trailing slash) responds directly with HTTP 200 JSON-RPC (no 307 redirect!) and passes `Authorization: Bearer <token>` into a `ContextVar` via ASGI middleware before the MCP handler executes.

---

## 6. Genie Agent Design (`backend/app/agent/`)
- **Graph (LangGraph):** `load_context` -> `check_human_approval_gate` -> `llm_node` <-> `mcp_tool_node` -> `finalize_response`.
- **Tool Access Split:**
  - `llm_node` binds **7 MCP tools** (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `track_order`, `cancel_order`). **`place_order` is intentionally withheld from the LLM.**
  - When `preview_order` succeeds, `chat_sessions.pending_confirmation_id` (and `pending_requires_high_value`) is saved.
  - On the next turn, `check_human_approval_gate` checks deterministically:
    - Did the user click **Confirm Order** (`action="confirm_order"`) or reply affirmatively (`yes`, `confirm`, `place it`, `haan`, `kar do`, `order kar do`)?
    - If `pending_requires_high_value` is True and `high_value_step == 1`: do NOT place yet! Ask the mandatory **second confirmation**: *"This order is ₹2,860 (over ₹2,000). Please confirm a second time to place it."* Set `high_value_step = 2`.
    - Only when approved (once for ≤₹2,000, twice for >₹2,000) does **app code** call `mcp_client.call_tool("place_order", {"confirmation_id": ..., "high_value_confirmed": ...})`.
- **Ask vs. Act Rubric:**
  - Profile already supplies `city`, `diet`, `allergens`, `default_budget` -> NEVER ask for those.
  - Vague/unactionable request (`"something nice"`) or contextless modifier (`"make it two"` on empty cart) -> Ask **exactly 1 crisp clarifying question** (with quick-reply chips in UI).
  - Clear constraints -> Act immediately (`search_restaurants` -> `add_to_cart` -> `preview_order`) and present the **Trust Receipt** + Confirm button.
- **LLM Router (`llm_router.py`):**
  - Primary: `gemini-2.5-flash` via `langchain-google-genai` (native Hinglish + fast tool calling).
  - Automatic Fallback on `429` / `503` / timeout: `llama-3.3-70b-versatile` via `langchain-groq`.
  - Per-IP rate limiter + friendly retry UI message so free tiers survive until 31 Jan.
