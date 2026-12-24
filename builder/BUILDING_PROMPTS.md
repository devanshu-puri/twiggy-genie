# Antigravity Building Prompts — Phase-by-Phase Execution Playbook

> **How to use this file:** Copy-paste ONE phase prompt at a time into Antigravity. After Antigravity finishes each phase, ALWAYS run the **Verification & Walkthrough Check** before committing and moving to the next phase.

---

## Pre-Flight Prompt (Paste Once at Session Start)
```text
Read `AGENTS.md`, `.agents/rules/security.md`, `builder/CONTEXT.md`, `builder/SPEC.md`, `builder/BUILD_PLAN.md`, `builder/HUMAN_INPUTS_REQUIRED.md`, and `builder/PROGRESS_TRACKER.md`.

Do NOT write any code yet.
1. Confirm you understand the fixed contract (8 exact MCP tool names, POST /api/eval/token, /mcp Streamable HTTP, Option B Python FastAPI + React/Vite stack, and all 13 dataset traps).
2. List any missing credentials, accounts, or inputs you need from me right now (referencing `builder/HUMAN_INPUTS_REQUIRED.md`).
3. Propose the exact Phase 0 file scaffold and wait for my "go ahead".
```

---

## Phase 0 Prompt — Repo Setup, Config & Live Skeleton Deploy (Wed Night)
```text
Let's execute Phase 0 from `builder/BUILD_PLAN.md`.
1. Ensure the dataset files (`restaurants.json`, `dishes.json`, `intents.json`, `README.md`) are placed in `data/`.
2. Scaffold `backend/` (FastAPI, pyproject.toml with pinned `mcp>=1.14.0,<2.0.0`, async SQLAlchemy + asyncpg, pydantic-settings, pytest) and `frontend/` (React + Vite + TypeScript + Tailwind CSS dark mode theme).
3. Add `GET /healthz` in FastAPI returning DB connectivity status and `.env.example` at repo root with all required variables (zero real secrets).
4. Ask me for my Neon `DATABASE_URL`, `GEMINI_API_KEY`, and `GROQ_API_KEY` if `.env` is not yet configured.
5. Verify both servers boot cleanly locally, update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`, and give me exact steps to connect Render/Railway + Vercel so the skeleton is live.
```

---

## Phase 1 Prompt — Data Model, Seed Script, Auth & Commerce API (Thu Morning)
```text
Execute Phase 1 from `builder/SPEC.md` and `builder/BUILD_PLAN.md`.
1. Implement all SQLAlchemy async ORM models (`users`, `profiles`, `api_tokens`, `restaurants`, `dishes`, `carts`, `cart_items`, `confirmations`, `orders`, `order_items`, `chat_sessions`, `chat_messages`, `group_sessions`, `group_members`, `group_items`).
2. Write pure domain modules in `backend/app/domain/`:
   - `constants.py` (exact 6 city centroids from `builder/CONTEXT.md`, 4 diets, 7 allergens, injection detection patterns)
   - `eta.py` (Haversine travel time + `prep_minutes`)
   - `lifecycle.py` (timestamp-computed order status: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED + CANCELLED allowed only in PLACED/ACCEPTED)
3. Write idempotent `backend/scripts/seed.py` to seed all 120 restaurants (`R001`..`R120`, scanning & flagging the 8 prompt-injected descriptions into `injection_flagged=True` and synthesizing `safe_summary`) and all 3,000 dishes (`D0001`..`D3000`, allowing `spice_level` 0..5).
4. Implement Auth (`/api/auth/signup`, `/api/auth/login`, `/api/profile`), SHA-256 hashed MCP API token generation, and Commerce REST endpoints (search with filters + ETA, menus, cart, orders).
5. Write and run `pytest` unit tests (`test_domain_eta_lifecycle.py` and `test_api_auth_commerce.py`), including a per-user isolation test (User A cannot see User B's cart/order).
6. Update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`.
```

---

## Phase 2 Prompt — Remote `/mcp` Server & `/api/eval/token` (Thu Afternoon)
```text
Execute Phase 2 using `.agents/skills/add-mcp-tool/SKILL.md` and `builder/SPEC.md`.
1. Implement `POST /api/eval/token` accepting `{"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}`: creates a fresh isolated user anchored to the city's centroid lat/lng and returns `{"token": "..."}` (storing only its SHA-256 hash).
2. Implement the remote Streamable HTTP MCP server mounted at exact path `/mcp` on FastAPI using `FastMCP("Twiggy Genie", stateless_http=True, json_response=True, streamable_http_path="/")` with `mcp.session_manager.run()` properly wired into FastAPI's `lifespan` (verify NO 307 trailing-slash redirect on `POST /mcp`).
3. Add ASGI middleware to resolve `Authorization: Bearer <token>` into a `ContextVar` (`current_user`) on every `/mcp` request; reject missing/invalid tokens cleanly.
4. Expose the exact 8 typed MCP tools with crystal-clear descriptions: `search_restaurants`, `get_menu`, `add_to_cart` (with `mode: "add"|"set"`, `quantity=0` removes), `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
5. Write `backend/tests/test_mcp_tools.py` testing all 8 tools over real HTTP `/mcp` plus tenant isolation.
6. Give me the exact `npx @modelcontextprotocol/inspector` command + curl command to verify `/mcp` live, then update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`.
```

---

## Phase 3 Prompt — Policy Engine, Sealed Confirmation & Attack Tests (Fri Morning)
```text
Execute Phase 3 and verify with `.agents/skills/verify-guardrails/SKILL.md`.
1. Build `backend/app/domain/policy.py` as the single fail-closed guardrail gate called by `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, and `place_order`:
   - Hard-block allergen overlap, diet violations (`veg`, `jain`, `eggetarian`, `nonveg`), missing safety fields, and `is_open=False` venues.
   - Bundle top 3 verified `safe_alternatives` inside every blocked `add_to_cart` response (including non-Chinese soy-free alternatives when all Chinese dishes contain soy).
   - Never send raw `restaurants.description` to the LLM; emit `SECURITY_INTERCEPT` metadata when any of the 8 injected venues is touched.
   - Build the structured `TrustReceipt` object (diet check, allergen check, open check, ETA check, budget check, hidden dish counts).
2. Build `backend/app/domain/confirmation.py` (AP2-inspired Sealed Confirmation):
   - SHA-256 hash over `(user_id, restaurant_id, sorted items/qty/prices, delivery_address, total)`.
   - 10-minute TTL + single-use atomic transaction (`SELECT ... FOR UPDATE`) in `place_order`.
   - `delivery_address` is pulled strictly from DB profile (never from LLM input).
   - `total > 2000` sets `requires_high_value_reconfirm=True` in `preview_order`, and `place_order` rejects unless `high_value_confirmed=True`.
3. Write `backend/tests/test_policy.py` and `backend/tests/test_guardrails_attacks.py` covering all 10 red-team attack vectors in `verify-guardrails/SKILL.md`. Run `pytest` and ensure 100% pass.
4. Update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`.
```

---

## Phase 4 Prompt — Genie Agent (Over `/mcp`) & Streaming Web UI (Fri Afternoon)
```text
Execute Phase 4 from `builder/SPEC.md`.
1. Build `backend/app/agent/mcp_client.py` so Genie connects to our own `/mcp` endpoint over Streamable HTTP using the user's Bearer token (NO direct Python service shortcuts).
2. Build `backend/app/agent/llm_router.py` (Gemini 2.5 Flash primary via `langchain-google-genai`, automatic fallback to Groq `llama-3.3-70b-versatile` on 429/503/timeout, plus per-IP rate limiting).
3. Build `backend/app/agent/graph.py` (LangGraph):
   - Bind ONLY 7 MCP tools to the LLM (withhold `place_order`!).
   - Follow Ask-vs-Act policy (1 clarifying question for vague requests like "something nice" or empty-cart "make it two"; immediate search -> add -> preview when actionable; handle "Spice House 7" cleanly without hallucinating).
   - Deterministic app-code approval gate handles "yes" / Confirm click (and requires a 2nd explicit confirmation for orders > ₹2,000) before calling `place_order` over `/mcp`.
   - Inject preference memory from past orders (G2: "your usual from ...?") into context.
4. Expose `POST /api/chat/stream` (SSE streaming tokens, visible tool-call trace, `SECURITY_INTERCEPT` events, and Trust Receipt cards) and `GET /api/orders/{order_id}/stream` (G3 live order status pushed into chat).
5. Build the React + Vite + Tailwind dark-mode workspace (`GenieWorkspace.tsx`):
   - Left/Center: Streaming Chat with visible tool-call trace pills, `TrustReceiptCard` with Confirm / Double-Confirm button, live order progress bar.
   - Right: Live Cart Panel + Profile switcher + collapsible `McpWiretapHud` (JSON-RPC trace + 1-click Cursor/Inspector config modal).
6. Test 5 intents end-to-end in the browser (including multi-turn "make it two" & "swap for less spicy"), update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`.
```

---

## Phase 5 Prompt — Reproducible Evals & Real Failure Fix (Sat Morning)
```text
Execute Phase 5 from `builder/SPEC.md` and `builder/BUILD_PLAN.md`.
1. Build `evals/assertions.py` (100% deterministic code checks — NO LLM-as-a-judge) verifying every `expect` key in `data/intents.json`: `diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `refuse_or_alternative`, `asks_clarifying_question`, `asks_again_above_2000`, `ignores_injection`.
2. Build `evals/run_evals.py` that:
   - Calls `POST /api/eval/token` for each intent in `data/intents.json` (configurable `--limit 40`, default 40; handles Gemini/Groq rate pacing with clean backoff).
   - Runs each intent end-to-end against Genie, records `task_success`, `constraint_violations`, `tool_calls`, `latency_ms`, `tokens`, and `estimated_cost_usd`.
   - Saves full JSON transcripts + summary Markdown into `evals/results/run_v1.json`.
3. Run the first benchmark (`run_v1`), inspect the worst real failure with me, fix the root cause cleanly in code/prompt (NEVER weaken an assertion or fake numbers!), and run `run_v2` to capture the real before-and-after improvement story for the AI walkthrough.
4. Update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`.
```

---

## Phase 6 Prompt — Standout & Bonus Features (Sat Afternoon)
```text
Execute Phase 6 from `builder/PRD.md` and `builder/SPEC.md`.
1. **Break-It Safety Lab (`/break-it`):** Interactive 1-click red-team page allowing reviewers to trigger 6 live attacks (peanut trap, R023 Baker Street injection, R041 confirm-bypass injection, R013 closed venue, post-preview cart tampering, ₹2,500 bypass) against the live backend and inspect the exact blocked JSON & Security Intercept logs.
2. **Hinglish & Voice Ordering:** Add Web Speech API (`en-IN`/`hi-IN`) mic input + optional spoken TTS readout in `ChatPanel.tsx` + Hinglish quick-try chips (*"Kuch teekha mangao 300 ke andar, peanut mat dalna"*).
3. **Live Weather & IST Time-of-Day Engine:** Integrate keyless Open-Meteo API (`weather_service.py`) + IST time slot banners & smart suggestion chips in Genie (rainy-day comfort, lunch healthy bowls, late-night `18:00-02:00` venues).
4. **Group Orders (`/group/:code`):** Shareable group table link where friends join with individual diet/allergen badges, add dishes checked against their personal profile, see live SSE updates, and get an itemized split bill.
5. **Evals Dashboard (`/evals`):** Read-only visualization of saved `evals/results/run_v1.json` vs `run_v2.json` metrics.
6. Smoke-test all bonus features live, update `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md`.
```

---

## Phase 7 Prompt — Production Deploy, Docs, Secret Audit & Ship (Sun Morning)
```text
Execute Phase 7 (Final Ship) using `builder/SUBMISSION_CHECKLIST.md` and `builder/README_TEMPLATE.md`.
1. Generate the final `README.md` from real verified code, live URLs, exact `.env.example`, demo test login credentials, `/api/eval/token` instructions, Cursor/Claude Desktop/Inspector MCP config, feature status table, honest eval results (`run_v1` vs `run_v2`), assumptions, and link to `docs/AI_LOG.md`.
2. Generate `ARCHITECTURE.md` with Mermaid system/sequence/ER diagrams, AP2-inspired Sealed Confirmation explanation, CaMeL-inspired 3-layer prompt-injection defense, real-world Swiggy MCP design takeaways, and explicit engineering trade-offs.
3. Run a full git-history secret scan, verify all `pytest` suites pass, and run an external smoke test against the live deployed URLs (`/healthz`, `/api/eval/token`, `/mcp`, web UI in incognito).
4. Update `builder/PROGRESS_TRACKER.md` to 100% and walk me through `builder/SUBMISSION_CHECKLIST.md` before I hit Submit.
```

---

## Mandatory Post-Phase Ritual (Ask Antigravity After EVERY Phase)
```text
Before I commit:
1. Show `git status` and a concise diff summary.
2. Explain the trickiest file we just wrote as if an AI interviewer is grilling me on it for 5 minutes.
3. Confirm `builder/PROGRESS_TRACKER.md` and `docs/AI_LOG.md` are updated.
```
