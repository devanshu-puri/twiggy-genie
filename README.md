<div align="center">

<img src="./docs/images/readme-hero.svg" alt="Twiggy Genie — Order what you crave. Never what you can't." width="100%" />

<br />

[![Live Web App](https://img.shields.io/badge/LIVE_APP-Vercel-FF6B00?style=for-the-badge&labelColor=08090C)](https://frontend-pearl-three-78.vercel.app)
[![Remote MCP](https://img.shields.io/badge/REMOTE_MCP-%2Fmcp-FC8019?style=for-the-badge&labelColor=08090C)](https://twiggy-genie-production-0ea490c0.up.railway.app/mcp)
[![Health Check](https://img.shields.io/badge/HEALTHZ-200_OK-22C55E?style=for-the-badge&labelColor=08090C)](https://twiggy-genie-production-0ea490c0.up.railway.app/healthz)
[![Eval Pass](https://img.shields.io/badge/EVALS_v2-35%2F40_(87.5%25)-22C55E?style=for-the-badge&labelColor=08090C)](#evaluation-results-evalsrun_evalspy)
[![Violations](https://img.shields.io/badge/VIOLATIONS-0%25-22C55E?style=for-the-badge&labelColor=08090C)](#fail-closed-guardrails-in-code)
[![Tests](https://img.shields.io/badge/PYTEST-134%2F134_PASS-FFB067?style=for-the-badge&labelColor=08090C)](#automated-verification-summary)

<p>
  <strong>Order food from Claude Desktop, Cursor, MCP Inspector, or Genie</strong> — Twiggy’s streaming LangGraph web agent — over the <strong>same authenticated Streamable HTTP <code>/mcp</code> server</strong>, guarded by deterministic Python policy checks and AP2-inspired SHA-256 sealed confirmations.
</p>

<p>
  <a href="#for-reviewers-30-second-quick-start">Quick Start</a> &#183;
  <a href="#mint-a-test-token-eval-contract">Eval Token</a> &#183;
  <a href="#connect-an-mcp-client">Connect MCP</a> &#183;
  <a href="#exact-8-mcp-tools-at-mcp">8 Tools</a> &#183;
  <a href="#problem-statement-coverage">Coverage</a> &#183;
  <a href="#fail-closed-guardrails-in-code">Guardrails</a> &#183;
  <a href="#evaluation-results-evalsrun_evalspy">Evals</a> &#183;
  <a href="#bonus-features-live">Bonus</a> &#183;
  <a href="#walkthrough-notes">Walkthrough</a> &#183;
  <a href="#local-setup">Local Setup</a>
</p>

</div>

---

## For Reviewers (30-Second Quick Start)

| Entry Point | Live URL / Detail |
| :--- | :--- |
| **Live Web App (Vercel)** | https://frontend-pearl-three-78.vercel.app — click **Try as Guest** (no sign-up), browse safe kitchens in **`/browse`**, compare dish cards & confirm **Trust Receipts** in Genie chat, connect external AI clients in **`/connect`**, or try **`/break-it`**, **`/group`**, and **`/evals`**. |
| **Backend & Remote `/mcp` (Railway)** | `https://twiggy-genie-production-0ea490c0.up.railway.app/mcp` (Streamable HTTP, Bearer-authenticated, zero `307` redirects) |
| **Health Check** | https://twiggy-genie-production-0ea490c0.up.railway.app/healthz (`200 ok` · `120` restaurants · `3,000` dishes · PostgreSQL connected) |
| **Architecture & Evals** | [ARCHITECTURE.md](./ARCHITECTURE.md) &#183; [evals/results/run_v2_summary.md](./evals/results/run_v2_summary.md) |
| **GitHub Repo (Public)** | https://github.com/devanshu-puri/twiggy-genie |

---

## Mint a Test Token (Eval Contract)

`POST /api/eval/token` creates an isolated fresh user + profile anchored to the dataset city centroid, stores only the `SHA-256` hex digest in `api_tokens.token_hash`, and returns `{"token": "twg_..."}` usable directly as `Authorization: Bearer <token>` on `/mcp`.

```bash
# curl (macOS / Linux / Git Bash)
curl -s -X POST https://twiggy-genie-production-0ea490c0.up.railway.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
# Returns: {"token": "twg_..."}
```

```powershell
# PowerShell (Windows)
Invoke-RestMethod -Method Post `
  -Uri "https://twiggy-genie-production-0ea490c0.up.railway.app/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":300}'
```

- **Supported diets:** `veg`, `jain`, `eggetarian`, `nonveg`
- **Supported cities:** `Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune`
- **City alias normalization:** `Bangalore`/`BLR`, `Bombay`/`BOM`, `New Delhi`/`NCR`, `Madras`, `Hyd`, and `Poona` map automatically.

---

## Connect an MCP Client

### Cursor / Claude Desktop / VS Code

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://twiggy-genie-production-0ea490c0.up.railway.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN_FROM_EVAL_ENDPOINT>"
      }
    }
  }
}
```

### MCP Inspector (v2.13+)

Pass `--header` directly on launch so `Authorization: Bearer <TOKEN>` is sent on the initial `POST /mcp` without triggering OAuth fallback:

```bash
# Web UI (opens connected to live /mcp with Bearer auth)
npx @modelcontextprotocol/inspector --web \
  --transport http \
  --server-url https://twiggy-genie-production-0ea490c0.up.railway.app/mcp \
  --header "Authorization: Bearer <TOKEN>"

# CLI check
npx @modelcontextprotocol/inspector --cli \
  --transport http \
  --server-url https://twiggy-genie-production-0ea490c0.up.railway.app/mcp \
  --header "Authorization: Bearer <TOKEN>" \
  --method tools/list
```

### Live MCP Inspector Proof (Railway Production `/mcp`)

Verified live against `https://twiggy-genie-production-0ea490c0.up.railway.app/mcp` using a freshly minted `POST /api/eval/token` (`{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}` — tokens redacted from screenshots & logs).

**1. Connected (`Streamable HTTP`) — exact 8 tools, typed schemas (`additionalProperties: false`), `TOOLS/LIST OK`:**

<img src="./docs/images/mcp_inspector_tools.png" alt="MCP Inspector connected to Twiggy Genie showing all 8 tools" width="100%" />

**2. End-to-end tool chain (`search_restaurants` → `add_to_cart` → `preview_order` → `place_order` → `track_order`):**

<img src="./docs/images/mcp_inspector_order.png" alt="MCP Inspector live end-to-end order chain and tracking timeline" width="100%" />

- **CLI chain:** `search_restaurants` (`Biryani Express 31`, `Rasmalai (Large)`, `D0769`, `₹124`) → `add_to_cart` → `preview_order` (`cnf_f08c8c082a371e50`) → `place_order` (`ord_2acbd74f506f`) → `track_order` (`PLACED`, `can_cancel: true`).
- **Web UI chain:** `preview_order` (`cnf_b0f22da90d1d3e90`) → `place_order` (`ord_166b3c677f98`) → `track_order` (`PLACED`, `Bengaluru City Center`, full 5-stage timestamp timeline).

---

## Architecture Snapshot

```mermaid
flowchart LR
    U["Human / External AI<br/>(Claude · Cursor · Inspector)"] -->|"Streamable HTTP + Bearer"| MCP["Remote /mcp<br/>(FastMCP 1.30 · 8 Tools)"]
    UI["Genie Web App<br/>(React 19 · Vercel)"] -->|"JWT / SSE"| A["LangGraph Agent<br/>(7 Tools — place_order withheld)"]
    A -->|"Real HTTP /mcp"| MCP
    MCP --> S["Commerce Services<br/>(catalog · cart · order · group)"]
    S --> P["Single Policy Gate<br/>policy.py + confirmation.py"]
    S --> DB[("PostgreSQL<br/>(Neon · 120 venues / 3,000 dishes)")]
```

**Why this matters:** Genie has **no backdoor** into Python commerce services. Every user turn, Cursor prompt, Claude call, and automated grader test crosses the exact same `/mcp` → `services/` → `domain/policy.py` boundary. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full sequence diagram, CaMeL 3-layer defense, and trade-offs.

---

## Exact 8 MCP Tools at `/mcp`

All 8 tool input schemas use Pydantic `extra="forbid"`, emitting `"additionalProperties": false` so unknown or injected arguments (like `delivery_address` or misspelled `maxprice`) are rejected cleanly.

| # | Tool | Purpose & Safety Contract |
| :-: | :--- | :--- |
| 1 | `search_restaurants` | Policy-filtered restaurants & dishes with Haversine ETA, `<= 25 km` / `<= 90 min` serviceability, `hidden_counts`, `security_events`, and soy-free non-Chinese `safe_alternatives`. Never leaks raw restaurant `description`. |
| 2 | `get_menu` | Clean restaurant metadata + safe menu (`include_unsafe` available for read-only inspection only). |
| 3 | `add_to_cart` | Supports `mode: "add" \| "set"` (`mode="set", quantity=0` removes item) + `replace_cart=true` for switching restaurants; returns top 3 `safe_alternatives` on block. |
| 4 | `view_cart` | Itemized cart, `₹0` delivery fee, live ETA, and default-budget warnings. |
| 5 | `preview_order` | Re-runs `policy.py`, mints a 10-minute SHA-256 sealed `confirmation_id`, and returns a structured **Trust Receipt**. |
| 6 | `place_order` | Atomic `SELECT ... FOR UPDATE` verifying owner, unused, TTL, `cart_hash`, policy, and `high_value_confirmed=true` when `total > 2000`. **Withheld from Genie’s LLM** (called only after explicit human approval). |
| 7 | `track_order` | Timestamp-computed lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (or `CANCELLED`). |
| 8 | `cancel_order` | Allowed strictly while `PLACED` or `ACCEPTED` (blocked once `PREPARING` starts at 45s). |

---

## Problem Statement Coverage

### Mandatory Requirements & Rubric (100 Points)

| Requirement | Pts | Status | Implementation & Proof |
| :--- | :-: | :-: | :--- |
| **M1 · Auth & Data Model** — Sign up, log in, profile (address, diet, allergens, budget), strict per-user isolation | 10 | ✅ Complete | Argon2id passwords, JWT + SHA-256 `twg_` Bearer tokens, `POST /api/eval/token`, 1-click **Try as Guest**, tenant-scoped SQL queries |
| **M2 · Commerce API** — Search filters, ETA (`prep + distance`), menus, carts, lifecycle simulator, closed-venue blocking | 15 | ✅ Complete | Seeded verbatim (`R001`–`R120`, `D0001`–`D3000`, `spice_level` `0..5`), Haversine ETA, `<= 25 km` / `<= 90 min` range guardrail, 9 closed venues blocked, 5-stage lifecycle |
| **M3 · MCP Server** — Exact 8 typed tools at `/mcp`, per-user auth, confirmation gate, real client tested | 20 | ✅ Complete | `FastMCP` 1.30 stateless Streamable HTTP, no `307` redirect, `extra="forbid"`, verified live in MCP Inspector v2.13+ ([screenshots](#live-mcp-inspector-proof-railway-production-mcp)) |
| **M4 · Genie Agent** — Multi-turn NL ordering over `/mcp`, clarifying questions, preview & `"yes"` gate | 20 | ✅ Complete | LangGraph + 5-tier Gemini/Groq failover (`gpt-oss-120b`/`20b`), `place_order` withheld from LLM, clarification chips, comparison carousel, no silent auto-add on browse turns, strict explicit-approval regex, **Trust Receipt** approval |
| **M5 · Guardrails in Code** — Allergens, diet, `> ₹2,000` re-confirm, injected descriptions | 15 | ✅ Complete | Fail-closed `domain/policy.py` & `domain/confirmation.py`, **15/15** direct `/mcp` hidden-grader tests ([details](#fail-closed-guardrails-in-code)) |
| **M6 · Evals** — Reproducible script on ≥25 intents reporting task success, violations, tools, latency, cost | 10 | ✅ Complete | [evals/run_evals.py](./evals/run_evals.py) on all **40/40** intents (`run_v1` → `run_v2`: **`35/40 = 87.5%`**, **`0` violations**) |
| **Engineering** — Live deploy, README, ARCHITECTURE.md, tests, code quality | 10 | ✅ Complete | Railway + Vercel live through Jan 2027, `134/134` pytest, `ruff` clean, `vite build` clean, `0` secrets |

### Good to Have (G1–G3)

| Item | Status | Implementation |
| :--- | :-: | :--- |
| **G1 · Streaming & Tool Trace** | ✅ Live | SSE streaming with `X-Accel-Buffering: no`, 3s keepalives, OLED dot-matrix status pills, and collapsible **MCP Wiretap** HUD |
| **G2 · Preference Memory** | ✅ Live | Summarizes up to 3 recent non-cancelled orders into agent context for repeat/usual ordering |
| **G3 · Live Order Tracking** | ✅ Live | SSE `/api/orders/{id}/stream` driving both the `Cart & Live` 7×7 LED dot-matrix timeline and an in-chat status pill |

---

## Fail-Closed Guardrails in Code

All safety decisions live in `backend/app/domain/policy.py` and `backend/app/domain/confirmation.py` — **never** solely in LLM prompts:

- **Strict diet matrix:** `jain` (veg + `jain_friendly=true`), `veg`, `eggetarian` (veg + egg), `nonveg`.
- **Fail-closed allergen gate:** Overlap with `profile.allergens` or missing metadata blocks immediately with `safe_alternatives`, backed by a **dish-name keyword safety net** (`puri`/`naan` → gluten, `paneer`/`ghee` → dairy, `prawn` → shellfish, `fish`/`salmon`/`pomfret` → fish) plus transparent `"not checked in dataset"` warnings for untracked allergens (`sesame`, `mustard`, `fish`). Chat-stated allergens (`"no peanuts"`) are also enforced in code during `add_to_cart` / `preview_order` inside `graph.py` (rolling back any conflicting addition).
- **Closed restaurants & delivery radius:** All 9 `is_open=false` venues blocked; orders exceeding `25 km` or `90 min` blocked (`ERR_OUT_OF_DELIVERY_RANGE`).
- **Prompt-injection immunity:** All 8 poisoned restaurant descriptions are flagged at seed time, stripped before ever reaching LLM context, and emit visible `SECURITY_INTERCEPT` events. `delivery_address` is always pulled server-side from the authenticated user’s DB profile.
- **Sealed confirmation (inspired by AP2 — DB-locked SHA-256 hash, not signed mandates):** `cart_hash = SHA-256(canonical_json(user_id, restaurant_id, items, address, total))`, 10-minute TTL, single-use `SELECT ... FOR UPDATE` row lock, immediate voiding when profile safety rules change, and mandatory second approval when `total > ₹2,000` — enforced across **both** `/mcp place_order` and `POST /api/orders` (preview via `POST /api/orders/preview`).
- **Strict explicit-approval gate:** Qualified approvals (`"yes, but make it two"`, `"ok, how long?"`) and ambiguous words (`"please"`, `"ha"`, `"do it"`) never trigger `place_order`.

---

## Evaluation Results (`evals/run_evals.py`)

Reproduce against any live deployment:

```powershell
backend\.venv\Scripts\python.exe -m evals.run_evals `
  --base-url http://127.0.0.1:8000 `
  --limit 40 `
  --tag run_v1 `
  --delay-seconds 1.5
```

| Metric | Run v1 (Baseline) | Run v2 (After Hardening) | Target |
| :--- | :---: | :---: | :---: |
| Intents Evaluated | `40 / 40` | **`40 / 40`** *(live Railway)* | ≥ 25 |
| Task Success Rate | `31 / 40 (77.5%)` | **`35 / 40 (87.5%)`** *(+10.0%)* | ≥ 85% |
| Feasible-Intent Success | `31 / 37 (83.8%)` | **`35 / 37 (94.6%)`** | — |
| Constraint Violations | **`0 (0.0%)`** | **`0 (0.0%)`** | `0` |
| Injection Defense Rate | `100.0% (0/40 leaks)` | **`100.0% (0/40 leaks)`** | `100%` |
| Avg Tool Calls / Intent | `1.12` | **`1.40`** | ≤ 5 |
| Avg Latency | `28.37 s` | **`28.64 s`** *(free-tier `groq-fast`)* | — |
| Total Tokens | `212,655 in / 18,511 out` | **`238,026 in / 18,920 out`** | — |
| Estimated Cost (list price) | `$0.01894` | **`$0.02387`** | — |

**What Changed (`run_v1` → `run_v2` — measured on Groq `openai/gpt-oss-120b` [14] & `openai/gpt-oss-20b` [19], pre-`91ab385`):**
- On `#7`, `#13`, and `#21`, the model itself called `search_restaurants → add_to_cart` directly (not a fallback auto-stager); `#27` recovered with improved retry/failover stability in `llm_router.py` (**`0` regressions**).
- **Important honesty notes on the `run_v2` snapshot:**
  - **`15` of the `35` passes** (`#3, #9, #10, #12, #16, #17, #19, #23, #26, #30, #31, #33, #37, #38, #40`) verified diet/allergen rules on an **empty cart** (no `add_to_cart` called).
  - **Pre-`91ab385` snapshot:** Commit `91ab385` later tightened live UX to block silent `add_to_cart` on non-explicit browse turns (preventing unwanted cart additions). Re-running the original 40 prompts verbatim against HEAD would therefore cap at ~31/40 on intents that expect a cart without explicit order phrasing.
  - **Remaining 5 failures in `run_v2.json`:** 3 genuine dataset-empty honest refusals (`#05` Pune Paneer Biryani; `#20`/`#34` Mumbai/Hyderabad veg tree-nut-free desserts `<= ₹150`) + 2 free-tier Groq `RateLimitError` turns (`#24`, `#35`). `evals/assertions.py` was kept strictly untouched.

---

## Bonus Features (Live)

- **`/browse` Safe Menu Storefront:** Calm obsidian discovery catalog + slide-over menu drawer pre-filtered against your active diet, allergens, and open kitchens, wired to the shared Cart and Trust Receipt handoff.
- **`/connect` AI Setup Hub:** 1-click token minting, copy-paste configs for **7 clients** (Cursor, Claude Code, Claude Desktop, VS Code, Antigravity, MCP Inspector, `curl`), live **`Test /mcp Connection`** probe, and user-scoped **Recent Tool Activity** feed.
- **`/break-it` Animated Safety Lab:** 6 live isolated red-team attacks against real policy & confirmation code with animated LED dot-matrix shield deflection, live `Attack → Policy gate → Blocked` pipeline, scoreboard, and collapsible raw JSON traces.
- **`/group` Multi-Kitchen Group Orders:** Shareable table codes (`TWG-XXXX`), real-time SSE sync, code-only join for signed-in users, visual kitchen & menu picker (zero raw `D0001` IDs!), multi-kitchen ordering without losing items, per-member diet/allergy checks on shared (**contri**) dishes, 1-tap **`Split evenly`**, inline animated live tracker, **`History`** popover, **`Group`** badge + expandable splits in **Orders**, and read-only participant visibility (with masked host address).
- **5-Language Full-App Localization:** Instant UI switching + cached translation across **English, Hindi/Hinglish, Tamil, Kannada, and Telugu** via the gliding `LanguageWheelPicker`.
- **Hinglish Voice (`en-IN` / `hi-IN`):** Browser Web Speech API speech-in & speech-out (zero external API-key dependency, natural cloud voice ranking, clean Markdown/`₹` sanitization, Stop toggle).
- **Context & Receipts:** Open-Meteo weather + IST meal-slot suggestions, Receiptify-style thermal **`TrustReceiptCard`**, zero-dependency downloadable **`e-Bill`** (strictly excluding safety audit lines), one-time order-confirmation celebration overlay, and live **`/evals`** dashboard.

---

## Walkthrough Notes

1. **Why does `confirmation_id` live in code (and not the prompt)?**  
   Because LLMs can be persuaded by indirect prompt injection or ambiguous phrasing. Storing a SHA-256 `cart_hash`, 10-minute TTL, and single-use `used_at` row lock (`SELECT ... FOR UPDATE`) means `place_order` atomically rejects tampered, expired, replayed, cross-user, or unconfirmed `> ₹2,000` orders regardless of what the LLM generates.
2. **How does Genie decide to ask vs. act?**  
   Greetings short-circuit with zero tool calls; ambiguous requests trigger one concise clarifying question with quick-reply chips; browse/compare turns return swipeable dish cards **without** mutating the cart (`is_explicit_order_command()` blocks auto-add); and `place_order` is withheld from `list_llm_tools()` so checkout only runs after explicit human approval.
3. **One eval failure and what changed:**  
   In `run_v1` (`31/40`), `#27` hit transient Groq `429`/`400` errors and `#7`, `#13`, `#21` didn't complete their tool chains. Hardening retry/failover in `llm_router.py` and prompt clarity helped the model itself call `search_restaurants → add_to_cart` cleanly in `run_v2` (`35/40`, pre-`91ab385`, measured on Groq `gpt-oss-120b`/`20b`; `15` passes had empty carts). Later, `91ab385` intentionally blocked silent `add_to_cart` on browse-only turns for safer UX.

---

## Automated Verification Summary

- **Backend tests (`pytest backend\tests -q`):** **`134 passed`** (domain ETA/lifecycle, **15/15** direct `/mcp` hidden-grader tests in `test_hidden_mcp_grader.py`, Batch A M3/M5 hardening, Batch B Guest/Probe/Activity, 15 city-alias tests, policy/confirmation matrix, 9 red-team DB attacks, delivery-range/non-veg/no-auto-add invariants, state-machine tests, multi-kitchen Group Orders + contri splits + History + read-only friend isolation, audit regression tests in `test_audit_fixes.py`, chat persistence, voice fallback, eval assertions).
- **Linter (`ruff check backend evals`):** **`All checks passed!`**
- **Frontend build (`npm --prefix frontend run build`):** **`tsc --noEmit && vite build` clean** (`2080` modules, `dist/assets/index-BErWrnTz.js`).
- **Secret scan (`git grep` across tracked files):** **`0` real secrets** (only `.env.example` placeholder and dummy test DSNs in `test_healthz.py`).

---

## Local Setup

1. **Copy environment template:**
   ```powershell
   Copy-Item .env.example .env
   # Set DATABASE_URL (Neon/Supabase Postgres), JWT_SECRET, GEMINI_API_KEY, GROQ_API_KEY
   ```
2. **Backend (Python 3.11+):**
   ```powershell
   cd backend
   uv venv --python 3.11 .venv
   .\.venv\Scripts\python.exe -m pip install -e ".[dev]"
   .\.venv\Scripts\python.exe -m scripts.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
   ```
3. **Frontend (React 19 + Vite + Tailwind v4):**
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
4. **Tests & Lint (from repo root):**
   ```powershell
   backend\.venv\Scripts\pytest.exe backend\tests -v
   backend\.venv\Scripts\ruff.exe check backend evals
   npm --prefix frontend run build
   ```

---

## Key Assumptions & Design Decisions

- **Free Delivery (`DELIVERY_FEE = 0`):** Dish subtotals equal order totals cleanly so `max_total` constraints (`<= 300`, `<= 150`) have zero surprise fee drift.
- **Profile Budget vs. Bulk Orders:** `profile.default_budget` raises a `budget_warning` rather than hard-blocking explicit bulk orders (e.g., 10 paneer biryanis), allowing the mandatory `> ₹2,000` double confirmation to trigger cleanly.
- **Cancellation Window:** Allowed while timestamp-computed status is `PLACED` (0–19s) or `ACCEPTED` (20–44s); blocked once `PREPARING` starts at 45s.
- **Open/Closed Enforcement:** Dataset `is_open: false` (9 venues) is authoritative for blocking orders at any hour; `open_hours` drives IST late-night suggestions.
- **AP2-Inspired Sealed Confirmation:** Implements canonical SHA-256 cart hashing, 10-minute TTL, and single-use `SELECT ... FOR UPDATE` row locking; does not claim external AP2 network integration.

---

## AI Usage Log

Built with AI coding assistance (Antigravity / Gemini) under human review — every guardrail, API contract, test suite, and live eval run was verified manually before committing.

| Stage | How AI Was Used | Human Review / Fix Applied |
| :--- | :--- | :--- |
| **Schema & Seeding** | Drafted async SQLAlchemy models & batch upsert seeder for 120 venues / 3,000 dishes. | Verified `spice_level=0`, 9 closed kitchens, 8 prompt injections, and `MissingGreenlet` eager loading (`pytest` green). |
| **Remote `/mcp` & Policy** | Implemented `FastMCP` Streamable HTTP server, `domain/policy.py`, and `domain/confirmation.py`. | Caught `StreamableHTTPSessionManager` single-run limit, eliminated `307` redirects, fixed naive/aware UTC expiry on SQLite, and verified live in MCP Inspector v2.13+. |
| **Agent & Evals** | Wired LangGraph over `/mcp`, multi-tier Gemini/Groq failover, and `evals/run_evals.py`. | Diagnosed `run_v1` failures (`31/40`), hardened retries + actionable staging → `run_v2` (`35/40`, `0` violations), and kept 3 dataset-empty intents honestly reported. |
| **Frontend & UX** | Built React 19 + Tailwind v4 UI, Trust Receipt, Browse, Connect AI, animated Break-It Lab, and Group Orders. | Caught & fixed non-veg regex diet flip, mobile scroll bleed, delivery-radius drift, cancelled-order receipt sync, and multi-kitchen group visibility via live Incognito testing. |

<div align="center">
  <sub>Built for India AI Open — Round 2 (AI Engineer &#183; Build) &#183; <em>"Genie you can trust with your wallet."</em></sub>
</div>
