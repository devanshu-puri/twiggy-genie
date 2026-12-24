# Twiggy Genie — Master Agent Operating Instructions

> **Core Engineering Principle:** *The AI proposes, the code decides, the human approves.*
> **Product Theme:** *"Genie you can trust with your wallet."*

You are building **Twiggy Genie** for **India AI Open — Round 2 (AI Engineer · Build)**.
Before writing code, ALWAYS read `builder/CONTEXT.md`, `builder/SPEC.md`, and `builder/PROGRESS_TRACKER.md`.

---

## 1. Fixed Tech Stack (Option B — Production Python AI Backend + React Frontend)
- **Backend & Commerce API:** Python 3.11+, FastAPI, Async SQLAlchemy 2.0, Pydantic v2, Alembic / idempotent SQL seeding, PostgreSQL (Neon or Supabase).
- **MCP Server (`/mcp`):** Official Python MCP SDK (`mcp>=1.14.0,<2.0.0`, `FastMCP` with `stateless_http=True, json_response=True`) mounted onto FastAPI at exact path `/mcp` (no trailing-slash 307 redirect, session manager lifespan wired cleanly).
- **Genie Agent Orchestrator:** LangGraph + `google-genai` (**Gemini 2.5 Flash** primary) + Groq (`llama-3.3-70b-versatile` automatic fallback) connecting to Twiggy's own `/mcp` endpoint via an official MCP HTTP client (NO direct Python service shortcuts bypassing `/mcp`).
- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS (dark-mode high-contrast glassmorphic UI), deployed on Vercel.
- **Backend Hosting:** Render or Railway (always-on health check at `GET /healthz`), staying live through **31 Jan 2027**.
- **Testing & Evals:** `pytest` + `pytest-asyncio` + `httpx` for unit/API/guardrail tests; reproducible `evals/run_evals.py` script saving timestamped JSON + Markdown reports in `evals/results/`.

---

## 2. Non-Negotiable Contract Invariants (NEVER BREAK)
1. **Exact Endpoint:** `POST /api/eval/token` accepting `{"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}` (with sensible defaults if optional fields omitted) -> creates isolated fresh user + profile + returns `{"token": "..."}`.
2. **Exact MCP Endpoint:** `/mcp` using Streamable HTTP transport with `Authorization: Bearer <token>` per-user isolation.
3. **Exact 8 MCP Tool Names (NEVER RENAME):**
   `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
   - Support cart quantity changes and item removal inside `add_to_cart` via optional `mode: Literal["add", "set"] = "add"` (`mode="set", quantity=0` removes the item).
4. **Exact Dataset IDs:** Preserve `R001`–`R120` and `D0001`–`D3000` verbatim. Allow `spice_level` in `0..5` (dataset contains `0`).
5. **Single Policy Gate:** ALL safety rules live in `backend/app/domain/policy.py`. Never rely on LLM prompts for allergen safety, diet safety, closed-restaurant blocking, budget checks, >₹2,000 re-confirmation, or prompt-injection immunity.
6. **Genie Human-Approval Boundary:** Inside Genie's LangGraph agent, **DO NOT expose `place_order` to the LLM**. App code invokes `place_order` over MCP *only* after explicit human approval (clicking Confirm or explicit confirmation turn), and requires a *second* explicit approval if `total > 2000`. On `/mcp` itself, `place_order` IS exposed (for Cursor, Claude Desktop, Inspector, and hidden automated tests) and strictly validates the AP2-inspired Sealed Confirmation (`confirmation_id`, cart SHA-256 hash, TTL, single-use DB lock, and `high_value_confirmed` flag when `total > 2000`).
7. **Zero Trust for Restaurant Data:** Never pass raw restaurant `description` strings into LLM context. Strip/flag injection payloads at seed time and emit sanitized structured fields only. Never accept `delivery_address` from LLM tool inputs in `place_order`—always pull from the authenticated user's DB profile.

---

## 3. Human-in-the-Loop Protocol (ASK DEVANSHU WHEN NEEDED)
**STOP and ask Devanshu explicitly** whenever any of the following is needed—do NOT invent fake keys, fake URLs, or mock away real deployments:
- Creating/providing external accounts or credentials: **Neon/Supabase `DATABASE_URL`**, **Gemini API Key (`GEMINI_API_KEY`)**, **Groq API Key (`GROQ_API_KEY`)**, **GitHub public repo URL**, **Render/Railway backend URL**, **Vercel frontend URL**.
- Before running destructive DB resets, changing public contract schemas, or weakening/modifying any failing test.
- Whenever a real design trade-off arises that affects the 20-minute interview walkthrough.

Check `builder/HUMAN_INPUTS_REQUIRED.md` for the exact list of human-provided inputs.

---

## 4. Mandatory Working Discipline (Every Task / Phase)
1. **Before coding:** Read `builder/PROGRESS_TRACKER.md` to know what is `DONE`, `IN PROGRESS`, and `TODO`.
2. **Code simplicity:** Write clean, idiomatic, modular code (`domain/` -> `services/` -> `repositories/` -> `routers/` & `mcp/`) that Devanshu can confidently explain line-by-line in a 20-minute AI walkthrough.
3. **Never weaken tests:** Never delete, skip, or relax a test to make CI green. Fix the root cause or ask Devanshu first.
4. **No secrets ever:** Never commit `.env`, API keys, or DB passwords. Keep `.env.example` synced.
5. **After every completed task:**
   - Run relevant `pytest` suites and show exact pass/fail output.
   - Update `builder/PROGRESS_TRACKER.md` (mark `DONE` / `IN PROGRESS` with file paths and test counts).
   - Append 1 concise entry to `docs/AI_LOG.md`.
   - Summarize: (a) changed files, (b) plain-English explanation of the logic for interview prep, (c) next step or any input needed from Devanshu.
