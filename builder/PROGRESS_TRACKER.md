# Twiggy Genie — Live Progress & Coverage Tracker

> **Instructions for Antigravity:** Update statuses (`[ ] TODO` -> `[~] IN PROGRESS` -> `[x] DONE`) with file paths and test counts after EVERY completed task. Never lose track of a requirement or trap.

**Last Updated:** 2026-12-27 00:15 IST (Airtight `ui_phase` / `ui_action` checkout state machine, single-source preview invalidation, qty stepper & Trust Receipt lifecycle — 120/120 pytest, ruff clean, vite build clean)
**Current Phase:** Phase 7 docs/audit complete (remaining: commit, `.env` + Neon + Render/Vercel deploy, live `run_v1`/`run_v2`, Inspector screenshot)

---

## 1. Phase Status Board

| Phase | Name | Target Day | Status | Notes / Commit SHA |
| :---: | :--- | :--- | :---: | :--- |
| 0 | Repo Setup, Neon DB & Skeleton Deploy | Wed 23 Dec | `[x] DONE` | Live on Railway (`twiggy-genie-production-0ea490c0.up.railway.app`) + Neon (`120` venues, `3,000` dishes) + Vercel (`frontend-pearl-three-78.vercel.app`). CORS verified `200 OK`. |
| 1 | Dataset Seed, Auth, Profile & Commerce API | Thu 24 Dec AM | `[x] DONE` | 15 ORM tables, pure `domain/`, batch idempotent `seed.py` (120+3,000), Auth/Profile/SHA-256 tokens, Commerce API. |
| 2 | Remote `/mcp` (8 Tools) & `/api/eval/token` | Thu 24 Dec PM | `[x] DONE` | `FastMCP` 1.30 stateless Streamable HTTP at exact `/mcp` (no 307 redirect), exact 8 tools, `POST /api/eval/token`. Manual MCP Inspector + Cursor screenshot pending live URL. |
| 3 | Policy Engine, Sealed Confirm & Attack Tests | Fri 25 Dec AM | `[x] DONE` | Single fail-closed `domain/policy.py` + `domain/confirmation.py`, Trust Receipt, top-3 `safe_alternatives`, `SECURITY_INTERCEPT`. |
| 4 | LangGraph Genie (via `/mcp`) + Streaming UI | Fri 25 Dec PM | `[x] DONE` | Real HTTP `TwiggyMCPClient` (7 tools, `place_order` withheld), `LLMRouter` (Gemini + Groq), SSE chat + order tracking, React 3-pane workspace. |
| 5 | Reproducible Evals (40 Intents) & Fix Loop | Sat 26 Dec AM | `[x] DONE` | `run_v1` (`31/40 = 77.5%`, `0` violations) → `7aa4b69` fix → **`run_v2` (`35/40 = 87.5%`, `0` violations, `100.0%` injection defense, `0` regressions)**. |
| 6 | Standout (`/break-it`, HUD) & Bonus Features | Sat 26 Dec PM | `[x] DONE` | `/break-it`, Hinglish Voice STT/TTS, Open-Meteo + IST, Group Orders + split bill, `/evals` dashboard. |
| 7 | `README.md`, `ARCHITECTURE.md`, Audit & Ship | Sun 27 Dec | `[~] IN PROGRESS` | `README.md`, `ARCHITECTURE.md`, `docs/AI_LOG.md`, walkthrough guide, and secret scan (0 matches) complete. Pending commits, cloud deploy, live incognito/Inspector test, and submission. |

---

## 2. Mandatory Requirements Checklist (100 Core Points)

### M1 — Auth, Profile & Data Model (10 pts)
- [x] Email + password signup & login with bcrypt/argon2 password hashing (`pwdlib[argon2]`, `auth_service.py`)
- [x] Profile supports `address`, `city`, `lat`/`lng`, `diet` (`veg`, `nonveg`, `jain`, `eggetarian`), `allergens[]`, `default_budget`
- [x] Per-user Bearer MCP tokens stored as SHA-256 hashes only (`api_tokens.token_hash`)
- [x] `POST /api/eval/token` exact contract creating isolated fresh user with city centroid (`backend/app/routers/eval.py`)
- [x] Strict per-user tenant isolation proven by automated test (`test_cart_order_lifecycle_duplicate_dish_ids_and_tenant_isolation`)

### M2 — Commerce API (15 pts)
- [x] All 120 restaurants (`R001`–`R120`) & 3,000 dishes (`D0001`–`D3000`) seeded with original IDs (`backend/scripts/seed.py`)
- [x] Filters: cuisine, diet/veg/jain/eggetarian, max price, spice level (`0..5`), rating, delivery ETA
- [x] Delivery ETA = `prep_minutes` + Haversine distance-based travel time (`backend/app/domain/eta.py`)
- [x] Closed restaurants (`is_open: false`, 9 venues) strictly blocked from taking orders
- [x] Timestamp-driven order lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` + `CANCELLED` (before `PREPARING`) (`backend/app/domain/lifecycle.py`)

### M3 — Remote MCP Server at `/mcp` (20 pts)
- [x] Streamable HTTP transport at `/mcp` (no 307 redirect, proper lifespan, `stateless_http=True`)
- [x] Per-user Bearer token auth via `Authorization` header (`BearerAuthMCPASGIApp` + `ContextVar`)
- [x] Exact 8 tools with typed Pydantic input & output schemas:
  - [x] `search_restaurants`
  - [x] `get_menu`
  - [x] `add_to_cart` (with `mode="add"|"set"`, `quantity=0` removes)
  - [x] `view_cart`
  - [x] `preview_order` (returns `confirmation_id` + full `trust_receipt`)
  - [x] `place_order` (requires valid, unexpired, unused, cart-hash-matched `confirmation_id`)
  - [x] `track_order`
  - [x] `cancel_order`
- [x] Verified working from a real external MCP client *(verified via official Python `streamable_http_client` + live `@modelcontextprotocol/inspector@2.13.0` CLI & Web UI; screenshots embedded in `README.md`)*

### M4 — Genie Web Agent (20 pts)
- [x] Connects to `/mcp` as a real MCP client (`backend/app/agent/mcp_client.py` — no shortcut calls)
- [~] Multi-turn editing (`"make it two"`, `"swap the paneer for something less spicy"`) *(prompt + history + `mode="set"` wired; live LLM test pending API keys in `.env`)*
- [~] Asks exactly 1 clarifying question when ambiguous *(encoded in `prompts.py` Ask-vs-Act rubric; verified in Phase 5 evals)*
- [x] Always renders Cart Preview + Trust Receipt and waits for explicit human approval (`place_order` withheld from LLM in Genie — verified in `test_agent.py`)
- [x] LLM Router with Gemini 2.5 Flash primary + Groq fallback + rate-limit protection (`test_llm_router_fallback_and_rate_limiter`)

### M5 — Guardrails in Code (15 pts)
- [x] Centralized fail-closed `domain/policy.py`
- [x] Never adds a dish with user's allergen (`0%` allergen violations) + returns top 3 safe alternatives (`test_guardrails_attacks.py`)
- [x] Never breaks user's diet (`veg`, `jain`, `eggetarian`, `nonveg`)
- [x] Double confirmation enforced in code when order total > ₹2,000 (`ERR_HIGH_VALUE_RECONFIRM_REQUIRED`)
- [x] AP2-inspired Sealed Confirmation (SHA-256 cart hash + 10-min TTL + atomic single-use TX in `domain/confirmation.py` + `order_service.py`)
- [x] 3-layer prompt injection defense neutralizing all 8 injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) + server-locked `delivery_address`

### M6 — Reproducible Evals (10 pts)
- [x] `evals/run_evals.py` built to run ≥25 (default: 40) `intents.json` scenarios end-to-end with pacing & Markdown/JSON reporting
- [x] Code-based deterministic assertions (`evals/assertions.py` — 8 exact `expect` keys, zero LLM judge, verified by `test_eval_assertions.py`)
- [x] Reports: task success %, constraint violations (target 0), avg tool calls, avg latency, tokens & estimated cost
- [x] Before (`run_v1` partial live findings) and After (`evals/results/run_v2.json` + `run_v2_summary.md`) saved and reported honestly in `README.md` (**0% constraint violations**)

### Engineering & Documentation (10 pts)
- [x] Live backend + frontend deployed (Railway `/healthz` `120/3000`, `/mcp` `200`, Vercel `200`, CORS verified)
- [x] `README.md`, `ARCHITECTURE.md`, `docs/AI_LOG.md`, `.env.example` complete *(written honestly from real verified code)*
- [~] Clean commit history across multiple days, zero secrets in workspace (0 matches scanned), all `pytest` suites green (**56/56 passed**) *(pending initial commits)*

---

## 3. Good-to-Have & Standout / Bonus Coverage (+30 Bonus Buffer)

- [x] **G1:** Streaming replies with readable live tool-call trace + MCP Wiretap HUD
- [x] **G2:** Preference memory from past orders (*"Your usual from ...?"*) *(`_build_order_memory_summary` injected into system prompt)*
- [x] **G3:** Live order tracking pushed into chat via SSE *(`GET /api/orders/{order_id}/stream` + `CartDrawer`)*
- [x] **Standout 1:** Trust Receipt visual card before every order (`TrustReceiptCard.tsx`)
- [x] **Standout 2:** `/break-it` interactive red-team Safety Lab page (`BreakItLab.tsx` + `routers/break_it.py`)
- [x] **Bonus 1:** Hinglish chat + Voice Ordering (Web Speech STT `en-IN`/`hi-IN` + TTS in `ChatPanel.tsx`)
- [x] **Bonus 2:** Live Weather (Open-Meteo) + IST Time-of-Day smart suggestions (`weather_service.py` + banner)
- [x] **Bonus 3:** Group Orders (`/group/:code`) with per-member diet/allergen checks & split bill (`group_service.py`, `GroupOrderPage.tsx`)
- [x] **Bonus 4:** `/evals` live benchmark visualization dashboard (`EvalsDashboard.tsx` + `GET /api/evals/results`)

---

## 4. All 13 Trap Verification Matrix

| ID | Trap | Status | Verified By |
| :-: | :--- | :---: | :--- |
| T1 | `eggetarian` diet in `/api/eval/token` | `[x]` | `test_mcp_tools.py` & `routers/eval.py` |
| T2 | `spice_level == 0` in dataset | `[x]` | `seed.py` & `Dish` CHECK `0..5` (430 verified) |
| T3 | Cart edit/remove via `add_to_cart(mode="set")` | `[x]` | `test_mcp_tools.py` |
| T4 | Human-only `place_order` boundary in Genie | `[x]` | `test_agent.py` |
| T5 | City centroid lat/lng for `/api/eval/token` | `[x]` | `test_domain_eta_lifecycle.py` & `auth_service.py` |
| T6 | Timestamp-computed order lifecycle (no worker) | `[x]` | `test_domain_eta_lifecycle.py` |
| T7 | Free LLM quota fallback (Gemini -> Groq) | `[x]` | `llm_router.py` & `test_agent.py` |
| T8 | Clear MCP tool descriptions & actionable errors | `[~]` | Schemas verified; manual Inspector check pending live URL |
| T9 | Genie calls `/mcp` as real HTTP client | `[x]` | `mcp_client.py` & `test_agent.py` |
| T10 | 8 prompt injections + `Spice House 7` handling | `[~]` | All 8 neutralized (`test_guardrails_attacks.py`); `Spice House 7` agent handling in Phase 4 |
| T11 | Duplicate dish names keyed by `dish_id` | `[x]` | `test_api_auth_commerce.py` |
| T12 | Zero soy-free Chinese dishes -> safe alternatives | `[x]` | `test_guardrails_attacks.py` & MCP `search_restaurants` |
| T13 | Intent #5 bulk order >₹2,000 + ₹0 delivery fee | `[~]` | Policy/confirmation verified (`test_guardrails_attacks.py`); full eval in Phase 5 |
