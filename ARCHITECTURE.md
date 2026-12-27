# Twiggy Genie — System Architecture & Security Design

> **Core Principle:** *The AI proposes, the code decides, the human approves.*

---

## 1. High-Level Architecture

```mermaid
flowchart TB
    subgraph External["External MCP Clients & Evaluators"]
        EXT1["Claude Desktop / Cursor / MCP Inspector"]
        EXT2["Automated Eval Suite"]
    end

    subgraph Frontend["Web App (React 19 + Vite + Tailwind v4 on Vercel)"]
        UI_CHAT["GenieWorkspace (Streaming Chat + Hinglish Voice + TrustReceiptCard)"]
        UI_CART["CartDrawer (Live Cart + SSE Order Tracker)"]
        UI_HUD["McpWiretapHud (JSON-RPC Trace + Security Intercepts + Cursor Config)"]
        UI_PAGES["/break-it · /group/:code · /evals"]
    end

    subgraph Backend["FastAPI Platform (Render / Railway · Python 3.11)"]
        AUTH["Auth & Eval Routers (/api/auth/*, /api/eval/token)"]
        COMM["Commerce, Group, Break-It & Context Routers"]
        CHAT["SSE Chat & Order Stream Router (/api/chat/*, /api/orders/*/stream)"]
        AGENT["Genie Agent (LangGraph + LLMRouter + 7-Tool MCP Client)"]
        MCP["Remote MCP Server (/mcp · FastMCP Stateless Streamable HTTP)"]

        subgraph Core["Single Source of Truth"]
            SVC["Services (auth, catalog, cart, order, group, weather)"]
            POL["Pure Domain: policy.py + confirmation.py + eta.py + lifecycle.py + constants.py"]
        end
    end

    DB[("PostgreSQL (Neon / Supabase)")]
    LLM["Gemini (3.5-flash-lite / 3.5-flash / 2.5-flash) → Groq (openai/gpt-oss-120b / 20b)"]
    WX["Open-Meteo Weather API (Keyless, 15-min cache)"]

    UI_CHAT & UI_CART & UI_HUD & UI_PAGES -->|"JWT / SSE"| CHAT & COMM & AUTH
    AGENT <--> LLM
    AGENT -->|"Real Streamable HTTP + Bearer Token"| MCP
    EXT1 & EXT2 -->|"Streamable HTTP + Bearer Token"| MCP
    MCP --> SVC
    AUTH & COMM & CHAT --> SVC
    SVC --> POL
    SVC --> DB
    SVC -.-> WX
```

**Architectural Guarantee:** Genie never imports `catalog_service`, `cart_service`, or `order_service` directly inside the agent loop. It connects to `/mcp` via `TwiggyMCPClient` using the official `mcp.client.streamable_http.streamable_http_client`—so Genie, Cursor, Claude Desktop, MCP Inspector, and hidden automated evaluators all cross the exact same `/mcp` → `services/` → `domain/policy.py` boundary.

---

## 2. Ordering Sequence & Human-Approval Boundary

```mermaid
sequenceDiagram
    actor U as Human User
    participant W as React UI
    participant G as LangGraph Agent (7 tools only)
    participant M as Remote /mcp (FastMCP 1.30)
    participant P as policy.py & confirmation.py
    participant DB as PostgreSQL

    U->>W: "Order something spicy under 300, no peanuts"
    W->>G: POST /api/chat/stream (Bearer JWT/twg_)
    G->>M: search_restaurants(...)
    M->>P: evaluate_dish_safety() + Haversine ETA + strip raw_description
    M-->>G: Safe matches + hidden_counts + security_events
    G->>M: add_to_cart(dish_id, quantity, mode="add")
    M->>P: Re-verify metadata/open/allergen/diet
    M-->>DB: Upsert cart_items
    G->>M: preview_order()
    M->>P: evaluate_cart_policy() + SHA-256 cart_hash + TrustReceipt
    M->>DB: Save confirmations (TTL +10m, used_at=NULL)
    M-->>G: confirmation_id + TrustReceipt
    G-->>W: SSE trust_receipt card (asks for human approval)
    Note over G: place_order is withheld from list_llm_tools() and call_llm_tool()!
    U->>W: Clicks Confirm Order (or sends "yes" / "haan kar do")
    Note over W: check_human_approval_gate (2-step if total > INR 2,000)
    W->>M: place_order(confirmation_id, high_value_confirmed)
    M->>P: SELECT ... FOR UPDATE, check reuse/TTL/hash/policy/threshold
    M->>DB: Insert order + items, mark used_at, clear cart
    M-->>W: order_placed + live SSE order lifecycle stream
```

---

## 3. Database ER Model (15 Tables)

```mermaid
erDiagram
    USERS ||--|| PROFILES : has
    USERS ||--o{ API_TOKENS : owns
    USERS ||--o| CARTS : owns
    CARTS ||--o{ CART_ITEMS : contains
    USERS ||--o{ CONFIRMATIONS : seals
    USERS ||--o{ ORDERS : places
    CONFIRMATIONS ||--o| ORDERS : authorizes
    ORDERS ||--o{ ORDER_ITEMS : contains
    RESTAURANTS ||--o{ DISHES : serves
    USERS ||--o{ CHAT_SESSIONS : runs
    CHAT_SESSIONS ||--o{ CHAT_MESSAGES : records
    USERS ||--o{ GROUP_SESSIONS : hosts
    GROUP_SESSIONS ||--o{ GROUP_MEMBERS : includes
    GROUP_SESSIONS ||--o{ GROUP_ITEMS : collects
```

- Portable `PortableJSON` (`JSONB` on PostgreSQL, `JSON` on SQLite for fast deterministic CI tests).
- Database-level `CHECK` constraints enforce `diet IN ('veg','jain','eggetarian','nonveg')`, `veg_type IN ('veg','egg','nonveg')`, `spice_level BETWEEN 0 AND 5`, `price_band BETWEEN 1 AND 4`, `quantity > 0`, and `UNIQUE(cart_id, dish_id)` / `UNIQUE(orders.confirmation_id)`.

---

## 4. Core Security Designs

### 4.1 Sealed Confirmation Pattern (Inspired by AP2)
*Inspired by* — not a cryptographic implementation of — AP2 (which uses cryptographically signed mandates). Instead, this enforces a server-side SHA-256 hash-bound, single-use confirmation flow in PostgreSQL:
- `cart_hash = SHA-256(canonical_json(user_id, restaurant_id, sorted[(dish_id, qty, unit_price)], delivery_address, total))`
- 10-minute TTL (`expires_at`), `ensure_utc()` normalization (avoiding naive/aware bugs across SQLite & Postgres).
- Inside `place_order_with_confirmation()`, `SELECT ... FOR UPDATE` locks the confirmation row, validates ownership/reuse/TTL *before* loading the cart (so replays on an empty cart still return `ERR_CONFIRMATION_REUSED`), re-runs `evaluate_cart_policy()` (catching mid-checkout profile updates), compares `cart_hash`, enforces `high_value_confirmed=True` when `total > 2000`, marks `used_at = now()`, inserts `Order`, and clears the cart atomically.

### 4.2 Untrusted-Data Isolation (Inspired by CaMeL)
*Inspired by* — not a full implementation of — Google DeepMind's *CaMeL* (which uses dual privileged/quarantined LLMs and a custom capability-tracking interpreter). We borrow the core separation principle — isolating untrusted restaurant text from trusted control flow — to neutralize all 8 poisoned dataset descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`):
1. **Seed-time scanning:** `scan_description_for_injection()` flags all 8 venues with 0 false positives across the other 112 venues and synthesizes clean `safe_summary` taglines (`"{cuisine} restaurant in {city}."`).
2. **Untrusted text isolation:** Raw `raw_description` is never returned in REST, MCP, or LLM responses; flagged venues emit sanitized `SECURITY_INTERCEPT` events for the UI Wiretap HUD.
3. **Structural privilege removal:** `user_id` and `delivery_address` are absent from every MCP tool schema (`delivery_address` always comes from `profiles.address`), and `place_order` is withheld from the LLM inside Genie.

### 4.3 FastMCP 1.30 Mounting Decisions
Three real SDK behaviors were handled explicitly after inspecting `mcp==1.30.0`:
- **No `307` redirect on `POST /mcp`:** Extracted `FastMCP`'s underlying `StreamableHTTPASGIApp` endpoint inside `build_mcp_route_handler()` and attached it directly via `application.add_route("/mcp", ...)` (plus `"/mcp/"`).
- **Reusable across apps/tests:** `create_app()` instantiates a fresh `FastMCP` server per app because `StreamableHTTPSessionManager.run()` can only be called once per instance.
- **Multi-host deployment compatibility:** Disabled `TransportSecuritySettings.enable_dns_rebinding_protection` on `/mcp` since Bearer-token auth (not ambient cookies) protects the endpoint across Render, Railway, and testserver hosts.

---

## 5. Benchmark Awareness & Industry Takeaways (Swiggy MCP)

Twiggy Genie's design directly addresses common production pitfalls documented publicly on live food-ordering MCP servers (such as `Swiggy/swiggy-mcp-server-manifest` GitHub issues):
- **Idempotent checkout & replay safety** → AP2-inspired Sealed Confirmation (`SELECT ... FOR UPDATE`).
- **Allergen/diet guardrails in code** → centralized fail-closed `domain/policy.py` + top-3 `safe_alternatives`.
- **Transparent exact totals** → `DELIVERY_FEE = 0` so subtotal strictly matches `total`.
- **Safe cancellation & sandbox testing** → `cancel_order` window + `/break-it` live red-team lab.
- **Clean JSON responses** → typed Pydantic v2 output schemas + `json_response=True` on `FastMCP`.
- **Zero-key Hinglish Voice** → Browser Web Speech API (`en-IN` / `hi-IN` speech-in & speech-out, zero external key dependency, optional ElevenLabs server-side hook returning `200` fallback JSON when unconfigured).

---

## 6. Explicit Engineering Trade-Offs

| Decision | Trade-Off & Rationale |
| :--- | :--- |
| **Timestamp-computed order lifecycle** | Zero background workers survive free-tier restarts/sleep cleanly; trade-off is fixed stage durations (`0s / 20s / 45s / 90s / 150s`) rather than real kitchen webhooks. |
| **In-memory rate limiter & weather cache** | Simple, zero Redis dependency for single-container deployment; would move to Redis in multi-replica horizontal scale. |
| **SHA-256 lookup for `twg_` tokens, Argon2id for passwords** | Passwords are low-entropy human secrets requiring slow memory-hard hashing; MCP tokens have 256 bits of CSPRNG entropy, making fast indexed SHA-256 lookup secure with minimal latency. |
| **Soft `default_budget` warning vs. hard block** | Preserves explicit bulk orders (e.g., Intent #5: `10 paneer biryanis` with ₹400 profile budget) so the mandatory `> ₹2,000` double confirmation triggers cleanly. |
