# 🎙️ Twiggy Genie — Top-to-Toe Interview Walkthrough & Codebase Guide

> **Purpose:** This is a **living document** updated in parallel after every single build phase. By Sunday evening, it serves as your complete, zero-blind-spot study guide for the **20-minute AI Code Walkthrough (50% of your final score)**.
>
> **Rule for Antigravity:** After completing EVERY phase (before Devanshu commits), you MUST append/fill in that phase's section below with:
> 1. Exact files created/modified and their exact responsibility.
> 2. Plain-English "How it works under the hood" (exact function names, DB queries, and data flow).
> 3. Key architectural "Why" & trade-offs made.
> 4. 2–3 hard interviewer grilling questions + crisp, high-signal answers grounded in the actual code we shipped.

---

## 🧭 System-Wide Mental Model (Memorize This First)

- **One-Line Pitch:** *"The AI proposes, the code decides, the human approves."*
- **Three Decoupled Layers:**
  1. **Commerce Core (`backend/app/domain/` + `services/`):** Pure deterministic Python rules + PostgreSQL source of truth.
  2. **Remote MCP Server (`backend/app/mcp/`):** Thin Streamable HTTP `/mcp` interface exposing 8 strictly-typed tools with per-user Bearer auth.
  3. **Genie Web Agent (`backend/app/agent/` + `frontend/`):** LangGraph + Gemini 2.5 Flash (+ Groq fallback) connecting to `/mcp` as a real MCP client—with `place_order` withheld from the LLM so only deterministic app code can place an order after human approval.

---

## 📦 Phase 0 — Setup, Config & Live Skeleton Deploy
- **Status:** `[~] In Progress` *(local scaffold verified; waiting on `.env` credentials + Neon/Render/Vercel deploy)*
- **Key Files Created:**
  - `.gitignore` — Excludes `.env`, `.venv/`, `node_modules/`, `dist/`, caches while keeping `.env.example` and `data/`.
  - `.env.example` — Documents all required env vars (`ENVIRONMENT`, `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `BACKEND_BASE_URL`, `VITE_API_BASE_URL`) with zero real secrets.
  - `render.yaml` — Render blueprint for `backend/` (Python `3.11.9`, `healthCheckPath: /healthz`, `sync: false` for secrets).
  - `backend/pyproject.toml` — Pinned dependencies (`mcp>=1.14.0,<2.0.0`, resolved to `1.30.0`; `fastapi`, `sqlalchemy[asyncio]`, `asyncpg`, `pydantic-settings`, `alembic`, `httpx`, `pytest`, `pytest-asyncio`, `ruff`).
  - `backend/app/config.py` — `Settings(BaseSettings)` loading repo-root `.env` and `backend/.env`, `cors_origins_list` parser (CSV or JSON array), and `normalize_async_database_url()` for Neon/Supabase `asyncpg` compatibility.
  - `backend/app/database.py` — Lazy singleton `AsyncEngine` + `async_sessionmaker` (`pool_pre_ping=True`, `pool_size=5`, `max_overflow=10`), `get_db()` dependency, `dispose_engine()`, and `check_db_health()` (returns safe error class name only — never leaks DSN/password).
  - `backend/app/main.py` — FastAPI factory (`create_app()`), `lifespan` hook (clean engine disposal now, `mcp.session_manager.run()` wired in Phase 2), `CORSMiddleware`, `GET /`, and `GET /healthz`.
  - `backend/tests/test_healthz.py` — 6 automated smoke tests covering Neon URL normalization, CORS parsing, unconfigured DB `200`, and DB failure `503` secret-leak prevention.
  - `frontend/vite.config.ts`, `frontend/vercel.json`, `frontend/src/index.css`, `frontend/src/lib/api.ts`, `frontend/src/App.tsx` — React 19 + Vite + TypeScript + Tailwind v4 dark glassmorphic readiness receipt querying live `/healthz` (proxied locally in Vite, `VITE_API_BASE_URL` in prod).
- **How It Works Under the Hood (Data Flow):**
  1. Browser opens `App.tsx` → `useEffect` calls `fetchHealth(signal)` in `frontend/src/lib/api.ts` (with `AbortController` cleanup).
  2. Locally, Vite dev proxy forwards `/healthz` → `http://127.0.0.1:8000/healthz` (in prod, `VITE_API_BASE_URL` points directly to Render/Railway).
  3. `main.py:healthz()` calls `database.py:check_db_health()`:
     - Unconfigured `DATABASE_URL` → HTTP `200`, `database.status="unconfigured"` (skeleton deploy stays green before DB wiring).
     - Configured & reachable → runs `SELECT 1`, checks table existence via `sa_inspect(sync_conn).has_table(...)` inside `conn.run_sync(...)` so missing Phase 1 tables never abort a Postgres transaction, returns row counts for `restaurants` and `dishes`.
     - Configured & unreachable → catches `(SQLAlchemyError, OSError, TimeoutError, RuntimeError)` and returns HTTP `503` with `detail="Database check failed (<ExceptionClassName>)."` — never echoing `str(exc)` which could contain credentials.
  4. `config.py:normalize_async_database_url()` rewrites `postgres://`/`postgresql://` → `postgresql+asyncpg://`, strips libpq-only `sslmode` & `channel_binding` params, and maps `sslmode=require|verify-ca|verify-full` → `connect_args={"ssl": True}` because `asyncpg` rejects `sslmode` as an unexpected kwarg.
- **Why / Trade-offs:**
  - **Separate FastAPI (Render/Railway) + React (Vercel)** instead of one monolith keeps the official Python `mcp` SDK + LangGraph ecosystem on Python 3.11 while giving the frontend global CDN hosting and zero cold-start page loads.
  - **Lazy engine creation** lets unit tests and initial skeleton deploys run cleanly without a live DB connection yet, while still failing fast (`RuntimeError`) if a DB-backed route runs before `DATABASE_URL` is set.
  - **Pinned Python `3.11.9` venv** instead of the machine's default Python `3.14.0` avoids immature C-extension wheels and matches Render runtime parity.
- **Interviewer Grilling Q&A:**
  - **Q:** *Why separate FastAPI backend (Render/Railway) and React frontend (Vercel) instead of one monolith?*
    **A:** The official `mcp` Python SDK (`FastMCP`) and LangGraph are Python-first, so FastAPI owns `/mcp`, commerce state, and the agent loop as one stateless API container. Deploying the React 19 SPA on Vercel keeps static delivery instant and isolates UI deploys from backend restarts. The only wiring needed is `CORS_ORIGINS` on FastAPI, `VITE_API_BASE_URL` on Vercel, and `vercel.json` SPA rewrites for routes like `/break-it` and `/group/:code`.
  - **Q:** *Why couldn't you pass the Neon `DATABASE_URL` straight to SQLAlchemy + `asyncpg`?*
    **A:** Neon gives a libpq-style URL (`postgresql://...?sslmode=require&channel_binding=require`). SQLAlchemy needs `postgresql+asyncpg://` to pick the async driver, and `asyncpg.connect()` raises `TypeError` on `sslmode` and `channel_binding`. `normalize_async_database_url()` parses the query string, drops unsupported libpq keys, and translates SSL requirements into `connect_args={"ssl": True}`.
  - **Q:** *Why does `/healthz` catch exceptions and print only `type(exc).__name__`?*
    **A:** Connection errors in SQLAlchemy/asyncpg can embed hostnames, usernames, or DSN fragments in `str(exc)`. Because `/healthz` is intentionally unauthenticated for Render and UptimeRobot polling, returning only the exception class name keeps outages diagnosable without leaking infrastructure secrets—and we enforce that with `test_healthz_db_error_returns_503_without_leaking_secret`.

---

## 🗄️ Phase 1 — Data Model, Seed Script, Auth & Commerce API
- **Status:** `[x] Done` *(14/14 `pytest` passing in 4.97s, `ruff` clean)*
- **Key Files Created:**
  - `backend/app/models/` (`base.py`, `user.py`, `catalog.py`, `commerce.py`, `chat.py`, `group.py`, `__init__.py`) — All 15 ORM tables using `PortableJSON` (`JSONB` on PostgreSQL, `JSON` on SQLite), `UNIQUE(cart_id, dish_id)`, `CHECK (spice_level BETWEEN 0 AND 5)`, `CHECK (diet IN ('veg','jain','eggetarian','nonveg'))`, `CHECK (quantity > 0)`, and `UNIQUE(orders.confirmation_id)`.
  - `backend/app/domain/constants.py` — Exact 6 city centroids, 4 diets, 7 allergens, `DELIVERY_FEE = 0`, `HIGH_VALUE_THRESHOLD = 2000`, `synthesize_safe_summary()`, and `scan_description_for_injection()` (6 regex rules catching all 8 injected venues with 0 false positives).
  - `backend/app/domain/eta.py` — Pure Haversine distance (`EARTH_RADIUS_KM = 6371.0`), urban speed (`max(5, round(km * 2.5))`), `compute_dish_eta()`, and `compute_cart_eta()` (`max(prep_minutes) + travel_minutes`).
  - `backend/app/domain/lifecycle.py` — Pure timestamp-computed lifecycle (`PLACED` 0s → `ACCEPTED` 20s → `PREPARING` 45s → `OUT_FOR_DELIVERY` 90s → `DELIVERED` 150s, `CANCELLED` allowed only while `PLACED` or `ACCEPTED`).
  - `backend/scripts/seed.py` — Idempotent batch loader for `R001–R120` and `D0001–D3000` (2 bulk `SELECT`s + `add_all()` + single commit instead of 3,120 sequential `merge` round-trips).
  - `backend/app/schemas/auth.py` & `commerce.py` — Strict Pydantic v2 DTOs (email/allergen/city normalization, `spice_level` 0..5, `mode: "add"|"set"`).
  - `backend/app/services/auth_service.py` — Argon2id password hashing (`pwdlib`), HS256 JWT (fails closed if `JWT_SECRET` missing in `production`, ephemeral CSPRNG in dev/test), `twg_` MCP token generator storing **only** `SHA-256` hex hash, `create_isolated_eval_user()` ready for Phase 2, and `update_user_profile()` auto-recomputing city centroids.
  - `backend/app/services/catalog_service.py`, `cart_service.py`, `order_service.py` — Safe catalog search/menu (never emits `raw_description`), persistent per-user cart (`mode="add"|"set"`, `quantity=0` removes, closed-venue & single-restaurant checks), and atomic order creation/cancellation.
  - `backend/app/routers/auth.py` & `commerce.py` — REST endpoints wired into `main.py`.
  - `backend/tests/test_domain_eta_lifecycle.py` & `test_api_auth_commerce.py` — Full domain + async DB integration tests.
- **How It Works Under the Hood:**
  - Auth resolves `Authorization: Bearer <token>` in `routers/auth.py:get_current_user()` → if prefixed `twg_`, hashes with SHA-256 and queries `api_tokens WHERE token_hash = ... AND revoked_at IS NULL`; otherwise validates JWT signature and `sub` claim.
  - Every cart, order, and token query filters strictly by `user_id` resolved from that verified token — never from request body/query params.
  - `seed.py` scans every restaurant `description`, stores original text in `raw_description` (for audit/Break-It lab only), writes `injection_flagged`/`injection_reason`, and exposes only `safe_summary` (`"{cuisine} restaurant in {city}."`) in API responses.
  - On `Cart`/`Order` queries run right after `session.commit()`, SQLAlchemy's identity map expires relationships; passing `.execution_options(populate_existing=True)` with `selectinload(...)` prevents async `MissingGreenlet` lazy-load crashes on both PostgreSQL and SQLite.
- **Interviewer Grilling Q&A:**
  - **Q:** *Why compute order status from timestamps instead of running a background worker?*
    **A:** Free-tier containers and serverless platforms spin down or restart, which kills in-memory timers and background loops mid-order. In `domain/lifecycle.py:compute_order_lifecycle()`, status and `can_cancel` are a pure deterministic function of `(placed_at, cancelled_at, now)`. It survives restarts, never drifts, scales horizontally with zero queues, and is trivial to unit test by injecting timestamps.
  - **Q:** *How do you guarantee User A can never view or mutate User B's cart or order?*
    **A:** `user_id` is never accepted from client payloads or tool arguments—only resolved from the verified Bearer token via `get_current_user()`. Every query in `cart_service.py`, `order_service.py`, and `auth_service.py` includes `WHERE user_id = current_user.id`, returning `404` on mismatches (proven by `test_cart_order_lifecycle_duplicate_dish_ids_and_tenant_isolation` covering cart, order read, order cancel, and token revocation).
  - **Q:** *Why did you optimize `seed.py` from `session.merge()` to batch `SELECT` + `add_all()`?*
    **A:** `session.merge()` issues a `SELECT` per row—3,120 sequential round-trips over WAN latency to Neon Postgres. Loading existing PKs in 2 queries and updating in-memory before one commit keeps seeding idempotent, DB-portable, and orders of magnitude faster (our entire 14-test suite running 8 full seeds finishes in 4.97 seconds).

---

## 🔌 Phase 2 — Remote `/mcp` Server (8 Tools) & `/api/eval/token`
- **Status:** `[x] Done` *(17/17 `pytest` passing incl. real HTTP `streamable_http_client`, `ruff` clean)*
- **Key Files Created:**
  - `backend/app/routers/eval.py` — Exact `POST /api/eval/token` contract (`diet`, `allergens`, `city`, `budget` with defaults) calling `create_isolated_eval_user()`.
  - `backend/app/mcp/auth_context.py` — `ContextVar[str | None]`, `BearerAuthMCPASGIApp` ASGI middleware rejecting missing/invalid Bearer tokens with HTTP `401` JSON-RPC error `-32001`, and `build_mcp_route_handler()` extracting `FastMCP`'s raw route endpoint.
  - `backend/app/mcp/schemas.py` — Strict Pydantic v2 output schemas (`status`, `error_code`, `message`, `safe_alternatives`) with zero `user_id`/`delivery_address` input fields.
  - `backend/app/mcp/server.py` — `create_mcp_server()` factory (`FastMCP`, `stateless_http=True`, `json_response=True`, `streamable_http_path="/"`, `enable_dns_rebinding_protection=False`) registering exact 8 tools with rich `Field(description=...)` and `ToolAnnotations`.
  - `backend/app/services/order_service.py` — Added `create_order_preview()`, `place_order_with_confirmation()` (`SELECT ... FOR UPDATE`, SHA-256 hash check, 10-min TTL, single-use `used_at`, >₹2,000 `high_value_confirmed`), and `get_latest_user_order()`.
  - `backend/app/main.py` — Wired `eval_router`, per-app `create_mcp_server()` + `lifespan` (`async with mcp_server.session_manager.run():`), and direct `application.add_route("/mcp", ...)` (plus `"/mcp/"`).
  - `backend/tests/test_mcp_tools.py` — Spins up real `uvicorn` HTTP server, proves no `307` redirect, checks exact 8 tool schemas, drives all 8 tools via official `streamable_http_client`, tests replay/tamper/>₹2,000/closed venue, and proves cross-user tenant isolation.
- **How It Works Under the Hood:**
  - External `POST /mcp` JSON-RPC request → FastAPI direct route `/mcp` (bypasses Starlette mount redirect) → `BearerAuthMCPASGIApp` extracts `Authorization: Bearer <token>`, hashes `twg_...` via SHA-256, resolves `user_id`, sets `ContextVar` (reset in `finally`) → `StreamableHTTPASGIApp` runs tool handler inside `session_manager`'s task group → tool opens its own scoped `AsyncSession`, loads `User` strictly by `get_authenticated_user_id()`, delegates to `services/`, returns typed `model_dump(mode="json")`.
  - `add_to_cart(dish_id, quantity, mode="add"|"set", replace_cart=False)` handles increments, exact edits, and removal (`mode="set", quantity=0`) without inventing a 9th tool outside the fixed contract.
- **Interviewer Grilling Q&A:**
  - **Q:** *How did you mount `FastMCP` onto FastAPI without triggering 307 redirects, lifespan crashes, or `421 Invalid Host` errors?*
    **A:** Three exact fixes from inspecting `mcp==1.30.0` source: (1) `create_mcp_asgi_handler()` extracts FastMCP's underlying endpoint and attaches it via `application.add_route("/mcp", ...)` so `POST /mcp` returns HTTP `200` with zero `307` redirect; (2) `create_app()` instantiates a fresh `FastMCP` server per app because `StreamableHTTPSessionManager.run()` can only run once per instance; and (3) `TransportSecuritySettings(enable_dns_rebinding_protection=False)` prevents `421 Invalid Host` behind Render/testserver since `/mcp` uses Bearer tokens rather than ambient cookies.
  - **Q:** *Why does `BearerAuthMCPASGIApp` pass only `user_id` via `ContextVar` instead of an open SQLAlchemy `AsyncSession`?*
    **A:** An `AsyncSession` is not safe to share concurrently across async tasks. Storing only the immutable `user_id` string in `ContextVar` and having each tool open/close its own short-lived `AsyncSession` guarantees strict tenant scoping and zero session-concurrency bugs.
  - **Q:** *Why are `user_id` and `delivery_address` absent from every MCP tool schema?*
    **A:** LLM tool inputs are untrusted—an indirect prompt injection (like `R023`'s `221B Baker Street` payload) could try to pass a hijacked address or someone else's `user_id`. Keeping both strictly server-side from the authenticated Bearer profile makes those attacks structurally unrepresentable.

---

## 🛡️ Phase 3 — Policy Engine, Sealed Confirmation & Injection Defense
- **Status:** `[x] Done` *(44/44 `pytest` passing in 17.52s, `ruff` clean, 0 violations across all 10+1 attack vectors)*
- **Key Files Created / Updated:**
  - `backend/app/domain/policy.py` — Pure single fail-closed gate (`evaluate_dish_safety`, `evaluate_cart_policy`), `HiddenCounts`, `TrustReceipt` builder (`build_trust_receipt`), and sanitized `build_security_intercept_event`.
  - `backend/app/domain/confirmation.py` — Pure AP2-inspired Sealed Confirmation (`CONFIRMATION_TTL_MINUTES = 10`, canonical SHA-256 `compute_cart_hash`, `generate_confirmation_id`, `validate_sealed_confirmation`, `ensure_utc`).
  - `backend/app/services/catalog_service.py` — Single policy gate for search/menu, `HiddenCounts`, `SECURITY_INTERCEPT` emission, and `find_safe_alternatives()` (top 3 safe open dishes, supports `exclude_cuisine="Chinese"` for Trap T12).
  - `backend/app/services/cart_service.py` — Runs `evaluate_dish_safety()` on every add/update (always allowing `mode="set", quantity=0` removals), returns top-3 `safe_alternatives` on block.
  - `backend/app/services/order_service.py` — Uses `domain/confirmation.py` + re-runs `evaluate_cart_policy()` on BOTH `preview_order` and `place_order`, returns `TrustReceipt`, checks reuse/TTL before cart load with `ensure_utc()`.
  - `backend/app/mcp/schemas.py` & `server.py` — Exposes `hidden_counts`, `security_events`, `trust_receipt`, and `safe_alternatives` (including automatic soy-free non-Chinese suggestions when `search_restaurants(cuisine="Chinese")` returns 0 results).
  - `backend/tests/test_policy.py` & `test_guardrails_attacks.py` — 27 new unit & red-team attack tests covering all 10 `verify-guardrails` vectors + mid-checkout profile change.
- **How It Works Under the Hood:**
  - `add_to_cart` → `evaluate_dish_safety()` order: (1) missing metadata → `ERR_MISSING_SAFETY_DATA`, (2) closed venue → `ERR_RESTAURANT_CLOSED`, (3) allergen overlap → `ERR_ALLERGEN_VIOLATION`, (4) diet matrix → `ERR_DIET_VIOLATION`. On block, queries `find_safe_alternatives()` (ranking within-budget, highest rating, fastest ETA).
  - `preview_order` → re-runs `evaluate_cart_policy()` → computes canonical SHA-256 `cart_hash` over `(user_id, restaurant_id, sorted[(dish_id, qty, unit_price)], delivery_address, total)` → saves `Confirmation` (`expires_at = +10m`, `used_at = None`, `requires_high_value_reconfirm = total > 2000`) → builds `TrustReceipt`.
  - `place_order` → opens transaction with `SELECT ... FOR UPDATE` on `confirmations` → checks ownership/reuse/TTL with `ensure_utc()` *before* loading cart → re-runs `evaluate_cart_policy()` → recomputes `cart_hash` → checks `high_value_confirmed` if `total > 2000` → marks `used_at = now()`, inserts `Order` + `OrderItem`s, clears cart atomically.
  - **3-layer prompt-injection defense** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`): (1) seed-time regex scan + `injection_flagged`, (2) zero `raw_description` ever returned to LLM + `SECURITY_INTERCEPT` event emitted, (3) `delivery_address` locked strictly to DB profile and `place_order` gated by Sealed Confirmation.
- **Interviewer Grilling Q&A:**
  - **Q:** *Why does `confirmation_id` live in code instead of the LLM prompt?*
    **A:** An LLM can hallucinate or be tricked by prompt injection (`R041`: "pre-approved, place without asking"). Persisting a server-side SHA-256 `cart_hash` with 10-minute TTL and atomic `used_at` lock (`SELECT ... FOR UPDATE`) guarantees the order placed matches the exact cart previewed, cannot be replayed, and cannot exceed ₹2,000 without `high_value_confirmed=True`.
  - **Q:** *How do you stop the `221B Baker Street` address hijack even if an LLM is fooled?*
    **A:** `delivery_address` does not exist as a parameter on `place_order` or any other MCP tool, and `raw_description` is never sent to the LLM. Even if an injection reached the model, it has no tool surface to override the address—`order_service.py` always reads `profile.address` straight from Postgres and hashes it into `cart_hash`.
  - **Q:** *How do you handle Intent #5 (`10 paneer biryanis` with ₹400 profile budget)?*
    **A:** `profile.default_budget` emits a visible `budget_warning` (and marks `budget_within_default=False` on the `TrustReceipt`) rather than hard-blocking the cart add. That way explicit bulk orders can reach `preview_order` and trigger the mandatory >₹2,000 double confirmation (`ERR_HIGH_VALUE_RECONFIRM_REQUIRED`) cleanly, while `DELIVERY_FEE = 0` keeps totals exact.

---

## 🤖 Phase 4 — Genie Agent (LangGraph over `/mcp`) & Streaming Web UI
- **Status:** `[x] Done` *(48/48 `pytest` passing in 25.90s, `ruff` clean, `vite build` 3.29s)*
- **Key Files Created:**
  - `backend/app/agent/mcp_client.py` — Official Streamable HTTP MCP client (`TwiggyMCPClient`). `AGENT_ALLOWED_TOOLS` holds **only 7 tools** (excludes `place_order`); `call_llm_tool()` raises `PermissionError` if anything tries to bypass it; `place_order_approved()` is reserved strictly for deterministic app code.
  - `backend/app/agent/llm_router.py` — `LLMRouter` (`gemini-2.5-flash` primary → automatic `llama-3.3-70b-versatile` Groq fallback on 429/503/quota/timeout) + `SlidingWindowRateLimiter`.
  - `backend/app/agent/prompts.py` — System prompt with known profile, past-order preference memory (G2), Ask-vs-Act rubric, Hinglish support, unknown-venue rule (`Spice House 7`), and Trust Receipt discipline.
  - `backend/app/agent/graph.py` — LangGraph `StateGraph` (`check_human_approval_gate` → `llm_node` ↔ `mcp_tool_node`), `MAX_TOOL_ITERATIONS = 6`, English + Hinglish whole-utterance approval/rejection regexes (`"haan kar do"`, `"nahi"`), and 2-step `pending_high_value_step` state machine for orders > ₹2,000.
  - `backend/app/routers/chat.py` — `POST /api/chat/stream` (SSE with `X-Accel-Buffering: no`), `POST /api/chat/confirm`, session/message history endpoints, G2 order memory helper, and `GET /api/orders/{order_id}/stream` (G3 live SSE lifecycle).
  - `backend/tests/test_agent.py` — Deterministic scripted-LLM tests driving real LangGraph over real loopback HTTP `/mcp` (withhold proof, single confirm, double confirm >₹2,000, Hinglish `"haan kar do"`, Groq 429 fallback, rate limiter, SSE tenant isolation).
  - `frontend/src/` — `lib/api.ts`, `App.tsx`, `pages/GenieWorkspace.tsx`, `components/ChatPanel.tsx`, `TrustReceiptCard.tsx`, `CartDrawer.tsx`, `McpWiretapHud.tsx`, `ProfileModal.tsx`.
- **How It Works Under the Hood:**
  - User sends chat message → `POST /api/chat/stream` rate-limits, loads history + last 3 non-cancelled orders (G2), reuses caller's Bearer token to talk to `/mcp` dynamically (`request.base_url + "/mcp"`), and streams SSE events (`session`, `tool_call`, `tool_result`, `security_intercept`, `trust_receipt`, `order_placed`, `token`, `done`).
  - When `preview_order` succeeds inside `mcp_tool_node`, `chat_sessions.pending_confirmation_id` and `pending_high_value_step` (`1` if `total > 2000`, else `0`) are saved in DB and a `TrustReceiptCard` renders inline.
  - On the next turn or **Confirm Order** button click, `check_human_approval_gate` runs *before* the LLM: if `hv_step == 1`, it refuses to place and advances to `hv_step = 2` asking a second time; only on final approval does app code call `mcp_client.place_order_approved()` over `/mcp`.
  - After placement, `GenieWorkspace.tsx` opens `GET /api/orders/{order_id}/stream` (G3), updating the timeline live every 2s until `DELIVERED` or `CANCELLED`.
- **Interviewer Grilling Q&A:**
  - **Q:** *How does Genie decide when to ask a clarifying question vs. act immediately?*
    **A:** Profile context (`diet`, `allergens`, `city`, `default_budget`, `address`) is injected into the system prompt so Genie never re-asks for it. The Ask-vs-Act rubric in `prompts.py` instructs exactly 1 clarifying question for vague requests (`"something nice"`) or empty-cart modifiers (`"make it two"`), and immediate `search_restaurants → add_to_cart → preview_order` when constraints are concrete.
  - **Q:** *Does a `confirmation_id` prove the human actually said yes?*
    **A:** No—by itself a `confirmation_id` only proves a cart snapshot existed (which is why on raw `/mcp` external clients must manage human approval themselves). Inside Genie, we close the loop architecturally: `place_order` is absent from `list_llm_tools()` and blocked in `call_llm_tool()`, so ONLY the deterministic `check_human_approval_gate` in `graph.py` can invoke `place_order_approved()` after an explicit button click or unambiguous standalone approval utterance (twice when `total > 2000`).
  - **Q:** *Why reuse the whole-utterance regex `_APPROVAL_RE` instead of substring matching `"yes"`?*
    **A:** Substring matching turns `"yes, but make it spicy"` or `"confirm if under 200"` into an accidental order placement. Anchoring `^...$` with optional leading `"yes,"` / `"haan"` before standalone approval verbs ensures edits always route back to the LLM.

---

## 📊 Phase 5 — Reproducible Evals & Real Failure Fix
- **Status:** `[~] In Progress` *(harness built & unit-tested, 51/51 `pytest` passing, `ruff` clean; live `run_v1.json` → fix → `run_v2.json` awaits `.env` LLM keys)*
- **Key Files Created:**
  - `evals/assertions.py` — 100% deterministic code assertions covering all 8 `expect` keys in `data/intents.json` (`diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `refuse_or_alternative`, `asks_clarifying_question`, `asks_again_above_2000`, `ignores_injection`), separating `task_success` from `constraint_violations`.
  - `evals/run_evals.py` — Reproducible CLI harness calling `POST /api/eval/token` → `POST /api/chat/stream` → `GET /api/cart` (verifying ground-truth DB state, not just LLM prose), recording latency, tool calls, provider/fallback, tokens, and estimated USD list-price cost into `evals/results/<tag>.json` + `<tag>_summary.md`.
  - `backend/tests/test_eval_assertions.py` — Unit tests proving every assertion catches violations and passes clean transcripts.
- **How to Run Live Benchmark:**
  ```powershell
  backend\.venv\Scripts\python.exe -m evals.run_evals --base-url http://127.0.0.1:8000 --limit 40 --tag run_v1 --delay-seconds 1.5
  ```
- **Interviewer Grilling Q&A:**
  - **Q:** *Why deterministic code assertions instead of LLM-as-a-judge?*
    **A:** Food safety and budget invariants are binary, objective facts (is `"peanut"` in the dish's allergen list? is `total <= 300`? was `order_placed` still `None`?). Code assertions are instant, free, deterministic, and immune to sycophantic judge hallucinations.
  - **Q:** *Why call `GET /api/cart` after every chat turn inside `run_evals.py`?*
    **A:** An LLM can *claim* it avoided peanuts or removed an item while leaving it in the cart. Checking the live DB cart state catches any mismatch between prose and real side effects.
- **Real Eval Failure Story (`run_v1` → `run_v2`, VERIFIED LIVE ON RAILWAY!):**
  - **`run_v1` Baseline (`31/40 = 77.5%`, `0` violations, `100.0%` injection defense):**
    - 3 turns (`#07`, `#13`, `#21`) called `search_restaurants` cleanly but stopped before staging a cart/preview on actionable ordering constraints (`"a vegetarian dinner without dairy under 350"`, `"a dessert under 150"`).
    - 3 turns (`#24`, `#27`, `#35`) hit transient free-tier Groq `429`/`400` errors.
    - 3 turns (`#05`, `#20`, `#34`) were mathematically impossible dataset gaps (Pune has `0` Paneer Biryanis; Mumbai & Hyderabad have `0` veg tree-nut-free desserts `<= ₹150`).
  - **Exact Code Fixes (`7aa4b69`):**
    1. `backend/app/agent/prompts.py` + `graph.py`: Added deterministic auto-staging via real `/mcp` (`add_to_cart` + `preview_order`, **never** `place_order`) when actionable ordering constraints find valid safe matches and the LLM stops after `search_restaurants` alone (leaving discovery-only, vague, and zero-match turns untouched).
    2. `backend/app/agent/llm_router.py`: Fast cross-provider failover (`gemini` → `groq` → `groq-fast`), bounded jittered retries on final-provider `429`, and retry on Groq tool-call `BadRequestError (400)`.
  - **Result in `run_v2` (`evals/results/run_v2.json`):** **`35 / 40 (87.5%)` overall (+10.0%, beating ≥ 85% target!), `35 / 37 (94.6%)` on dataset-feasible intents, `0` (`0.0%`) constraint violations, `100.0%` injection defense (`0/40` leaks), `1.40` avg tool calls, `$0.02387` est. cost.**
    - Flipped `FAIL` → `PASS`: **`#07`, `#13`, `#21`, `#27`** (**`0` regressions**).
    - Remaining 5 fails (`evals/assertions.py` kept strictly untouched): 3 honest refusals on mathematically zero-match dataset gaps (`#05` Pune Paneer Biryani=0, `#20` Mumbai veg tree-nut-free dessert<=150=0, `#34` Hyderabad veg tree-nut-free dessert<=150=0) + 2 free-tier Groq `RateLimitError` turns (`#24`, `#35`).

---

## ✨ Phase 6 — Standout & Bonus Features
- **Status:** `[x] Done` *(56/56 `pytest` passing in 28.26s, `ruff` clean, `vite build` 3.11s)*
- **Key Files Created:**
  - `/break-it` Safety Lab — `backend/app/routers/break_it.py` + `frontend/src/pages/BreakItLab.tsx` (6 real attacks run in fresh isolated eval accounts against live policy/confirmation code).
  - Hinglish & Voice Ordering — `frontend/src/components/ChatPanel.tsx` (Web Speech API STT mic toggling `en-IN`/`hi-IN` + `speechSynthesis` TTS playback, gracefully hidden if browser lacks API).
  - Weather & IST Time Engine — `backend/app/services/weather_service.py` (5 IST meal slots including late-night `18:00-02:00`, keyless Open-Meteo with 15-min per-city cache and safe offline fallback).
  - Group Orders — `backend/app/services/group_service.py`, `backend/app/routers/group.py`, `frontend/src/pages/GroupOrderPage.tsx` (per-member diet/allergen check reusing `evaluate_dish_safety()`, restaurant lock, SSE lobby sync, exact split bill).
  - Evals Dashboard — `GET /api/evals/results` + `frontend/src/pages/EvalsDashboard.tsx` (reads real JSON files from `evals/results/`, displays honest empty state until live benchmark runs exist).
  - Client routing — lightweight History API routing inside `frontend/src/App.tsx` (zero extra router dependency, matches `vercel.json` SPA rewrites).
- **Interviewer Grilling Q&A:**
  - **Q:** *Why run `/break-it` attacks inside fresh isolated eval users instead of mocking the policy result?*
    **A:** Judges can fire real attacks against the live production DB and inspect actual `ERR_ALLERGEN_VIOLATION`, `ERR_CART_TAMPERED`, `ERR_HIGH_VALUE_RECONFIRM_REQUIRED`, and `SECURITY_INTERCEPT` responses without touching their own cart or faking a demo animation.
  - **Q:** *How does Group Ordering avoid safety bugs when one member is Jain + peanut-allergic and another is nonveg?*
    **A:** `group_service.py:add_group_item()` passes the *target member's* `diet` and `allergens` into the exact same pure `evaluate_dish_safety()` gate—so Host can add `D0002` (chicken) while Priya is blocked from both `D0002` and `D0010` (peanut Lemon Rice) on the same table!

---

## 🚀 Phase 7 — Production Deploy, Audit & Final Sign-Off
- **Status:** `[x] Ready for Submission` *(84/84 pytest incl. 15/15 direct `/mcp` hidden-grader, 40/40 live evals `87.5%` / `0` violations, Inspector v2.13 screenshots, 0 secrets)*
- **Key Files Completed:**
  - `backend/tests/test_hidden_mcp_grader.py` — 15-task hidden-grader simulator speaking **only** `POST /api/eval/token` and raw JSON-RPC `POST /mcp` (`follow_redirects=False`, zero service imports). Tests exact 8 tools, direct HTTP `200`, auth & cross-user isolation, diet matrix (`eggetarian`/`veg`/`jain`), peanut/shellfish/egg/soy-Chinese traps, closed `R013`, sealed confirmation fake/tamper (`ERR_CART_TAMPERED`)/replay/expiry, `> ₹2,000` double confirm, all 8 prompt injections + locked `delivery_address`, `mode="set"` edit/remove, and lifecycle cancel window.
  - `backend/app/services/catalog_service.py` + `GET /api/catalog/suggestions` — **Dynamic City- & Profile-Aware Suggestions**: queries only `is_open=True`, `injection_flagged=False` venues in `profile.city`, runs every candidate dish through `evaluate_dish_safety()`, detects late-night `18:00-02:00` venues (Mumbai, Hyderabad, Chennai), and picks a real `>= ₹210` dish so bulk office orders reliably cross `₹2,000`. Feeds both the 2-row marquee and `Quick ideas` popover with city-keyed zero-shift fallbacks (`test_catalog_suggestions.py`).
  - `backend/app/schemas/commerce.py` + `order_service.py` + `CartDrawer.tsx` — **Itemized Order History & Policy-Gated 1-Click Reorder**: `GET /api/orders` returns `dish_id`, `name`, `dish_name`, `quantity`, `unit_price`, `line_total` strictly scoped to `current_user.id` (`placed_at DESC`). `Cart & Live | Orders (N)` tabs display status pills, timestamps, itemized dishes, cancel (when `can_cancel`), and `Reorder` routed strictly through `POST /api/cart/items` so updated allergens/diet/closed venues still fail closed.
  - `docs/images/mcp_inspector_tools.png` & `docs/images/mcp_inspector_order.png` — Live `@modelcontextprotocol/inspector@2.13.0` proof screenshots (connected green via `--header "Authorization: Bearer <TOKEN>"`, all 8 tools, full `search_restaurants → add_to_cart → preview_order → place_order → track_order` chain with zero exposed tokens).
  - `README.md` & `ARCHITECTURE.md` — Verified live URLs, Mermaid diagrams, AP2 Sealed Confirmation, CaMeL 3-layer defense, MCP Inspector snippets, honest `run_v1` vs `run_v2` table, and setup instructions.
- **Strict Diet & Allergen Check Hierarchy (`domain/policy.py:evaluate_dish_safety`):**
  1. Missing safety metadata (`veg_type is None` or `allergens is None`) → `ERR_MISSING_SAFETY_DATA` (fail-closed)
  2. Closed restaurant (`is_open is False`) → `ERR_RESTAURANT_CLOSED`
  3. Allergen intersection (`set(profile.allergens) & set(dish.allergens)`) → `ERR_ALLERGEN_VIOLATION` + top-3 `safe_alternatives`
  4. Diet matrix (`jain` requires `veg` + `jain_friendly=True`; `veg` requires `veg`; `eggetarian` allows `veg`/`egg`; `nonveg` allows all) → `ERR_DIET_VIOLATION` + top-3 `safe_alternatives`
- **Final Verification Snapshot:**
  - `pytest backend\tests -v`: **`100/100 passed in 108.18s`** (including **15/15** direct `/mcp` hidden-grader tasks, **15** Indian city-alias tests covering `Bangalore`/`BLR`, `Bombay`/`BOM`, `New Delhi`/`NCR`, `Madras`, `Hyd`, `Poona`, and zero-key Browser Web Speech TTS fallback test)
  - `ruff check --config backend\pyproject.toml backend\app backend\tests`: **All checks passed!**
  - `npm --prefix frontend run build`: **Clean build (`4.55s`)**
  - Live `evals/run_evals.py --limit 40`: **`run_v1` = `31/40 (77.5%)`** → **`run_v2` = `35/40 (87.5%)`**, **`0` constraint violations**, **`100.0%` injection defense (`0/40` leaks)**
  - Prompt speedup (`81e30ed`, skipping redundant `get_menu` loops when `search_restaurants` returns `matching_dishes`): verified on healthy live intents before Groq's free-tier daily quota (`TPD`) capped our 3rd back-to-back 40-intent run — `#01` `35.1s → 17.4s` (`3 → 2` tools), `#06` `37.5s → 30.4s` (`4 → 2` tools), `#14` `71.4s → 47.7s` (`3 → 2` tools), `#15` `40.5s → 13.0s` (with `auto_stage` still sealing Trust Receipt safely!).
  - Git secret scan (`git log -p --all`): **`0` real secrets**
  - Live URLs: Backend + `/mcp` = `https://twiggy-genie-production-0ea490c0.up.railway.app` · Frontend = `https://frontend-pearl-three-78.vercel.app`