# Twiggy Genie — Trustworthy AI Food Ordering over MCP

> **The AI proposes, the code decides, the human approves.**  
> Order food from **Claude Desktop, Cursor, MCP Inspector**, or **Genie** (Twiggy's streaming LangGraph web agent) backed by a fail-closed Python policy engine, AP2-inspired SHA-256 sealed confirmations, and a 40-intent deterministic evaluation harness.

- **Live Web App (Vercel):** https://frontend-pearl-three-78.vercel.app
- **Live Backend & Remote MCP (Railway):** https://twiggy-genie-production-0ea490c0.up.railway.app/mcp
- **Health Check:** https://twiggy-genie-production-0ea490c0.up.railway.app/healthz
- **Architecture Deep Dive:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **AI Usage Log:** [docs/AI_LOG.md](./docs/AI_LOG.md)
- **Interview Walkthrough Guide:** [docs/interview_walkthrough_deep_dive_codebase_guide.md](./docs/interview_walkthrough_deep_dive_codebase_guide.md)

---

## For Reviewers (30-Second Quick Start)

| What | Link / Command |
| :--- | :--- |
| **Live Web App (Vercel)** | https://frontend-pearl-three-78.vercel.app — click **Try as Guest** (or sign up with city/diet/allergens), browse menus in **`/browse`**, compare dish cards & confirm **Trust Receipts** in Genie chat, connect external AI clients in **`/connect`**, or test **`/break-it`**, **`/group`**, and **`/evals`**. |
| **Live API & `/mcp` (Railway)** | `https://twiggy-genie-production-0ea490c0.up.railway.app/mcp` (Streamable HTTP, `GET /healthz` live `200 ok`) |
| **Verified Proof Links** | [MCP Inspector Screenshots](#live-mcp-inspector-proof-railway-production-mcp) · [Automated Tests & 15/15 Hidden `/mcp` Grader](#automated-verification-summary) · [`run_v1` → `run_v2` Eval Table](#evaluation-results-evalsrun_evalspy) |

**Mint an isolated `/mcp` Bearer token (`POST /api/eval/token`):**
```bash
# curl (macOS / Linux / Git Bash)
curl -s -X POST https://twiggy-genie-production-0ea490c0.up.railway.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":300}'
```
```powershell
# PowerShell (Windows)
Invoke-RestMethod -Method Post `
  -Uri "https://twiggy-genie-production-0ea490c0.up.railway.app/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":300}'
```
*(Common Indian city aliases like `Bangalore`/`BLR`, `Bombay`/`BOM`, `New Delhi`/`NCR`, `Madras`, `Hyd`, and `Poona` normalize automatically.)*

---

## Mint a Fresh Per-User MCP Bearer Token (Eval Contract)

`POST /api/eval/token` creates a fresh isolated user + profile anchored to the dataset city centroid, stores only the `SHA-256` hash of the generated token in `api_tokens.token_hash`, and returns a raw `twg_...` Bearer token:

```bash
curl -X POST https://twiggy-genie-production-0ea490c0.up.railway.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 300}'
# Returns: {"token": "twg_..."}
```

Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`.  
Supported cities: `Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune`.

---

## Connect from Cursor / Claude Desktop / MCP Inspector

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

Or inspect interactively with **MCP Inspector v2.13+** (note: pass `--header` directly on launch so `Authorization: Bearer <TOKEN>` is sent on the initial `POST /mcp` without triggering OAuth fallback):

```bash
# Web UI (opens connected to live /mcp with Bearer auth)
npx @modelcontextprotocol/inspector --web \
  --transport http \
  --server-url https://twiggy-genie-production-0ea490c0.up.railway.app/mcp \
  --header "Authorization: Bearer <TOKEN>"

# CLI verification
npx @modelcontextprotocol/inspector --cli \
  --transport http \
  --server-url https://twiggy-genie-production-0ea490c0.up.railway.app/mcp \
  --header "Authorization: Bearer <TOKEN>" \
  --method tools/list
```

### Live MCP Inspector Proof (Railway Production `/mcp`)

Verified live against `https://twiggy-genie-production-0ea490c0.up.railway.app/mcp` with a freshly minted `POST /api/eval/token` (`{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}` — tokens redacted from screenshots & logs).

**1. Connected (`Streamable HTTP`) — all 8 exact tools + typed schemas + `TOOLS/LIST OK`:**

![MCP Inspector connected to Twiggy Genie showing all 8 tools](./docs/images/mcp_inspector_tools.png)

**2. End-to-end tool chain (`search_restaurants` → `add_to_cart` → `preview_order` → `place_order` → `track_order`):**

![MCP Inspector live end-to-end order chain and tracking timeline](./docs/images/mcp_inspector_order.png)

- Verified CLI chain: `search_restaurants` (`Biryani Express 31`, `Rasmalai (Large)`, `D0769`, `₹124`) → `add_to_cart` → `preview_order` (`cnf_f08c8c082a371e50`) → `place_order` (`ord_2acbd74f506f`) → `track_order` (`PLACED`, `can_cancel: true`).
- Verified Web UI chain: `preview_order` (`cnf_b0f22da90d1d3e90`) → `place_order` (`ord_166b3c677f98`) → `track_order` (`PLACED`, `Bengaluru City Center`, full 5-stage timestamp timeline, `Structured Output` populated).

---

## Exact 8 MCP Tools at `/mcp`

1. `search_restaurants` — safe, policy-filtered restaurants & dishes with Haversine ETA, `hidden_counts`, `security_events`, and soy-free non-Chinese `safe_alternatives`.
2. `get_menu` — restaurant metadata (zero raw descriptions) & safe menu (`include_unsafe` available for inspection only).
3. `add_to_cart` — supports `mode: "add" | "set"` (`mode="set", quantity=0` removes item) + `replace_cart=true` for switching restaurants; returns top 3 `safe_alternatives` on block.
4. `view_cart` — itemized cart, ₹0 delivery fee, live ETA, and budget warnings.
5. `preview_order` — re-runs `policy.py`, creates 10-minute SHA-256 sealed `confirmation_id`, and returns a structured `trust_receipt`.
6. `place_order` — atomic `SELECT ... FOR UPDATE` check verifying owner, unused, TTL, cart hash, policy, and `high_value_confirmed=true` when `total > 2000` (**withheld from the LLM inside Genie**).
7. `track_order` — pure timestamp-computed lifecycle status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` or `CANCELLED`).
8. `cancel_order` — allowed strictly while status is `PLACED` or `ACCEPTED` (before `PREPARING` at 45s).

---

## Feature Status Matrix

| Area | Requirement | Status | Notes |
| :--- | :--- | :---: | :--- |
| **M1** | Auth, Profile (4 diets, allergens, budget) & Isolation | ✅ Built & Tested | Argon2id passwords, JWT + SHA-256 `twg_` Bearer tokens, `POST /api/eval/token` |
| **M2** | Commerce API (120 venues, 3,000 dishes, ETA, Lifecycle) | ✅ Built & Tested | Batch idempotent `seed.py`, `spice_level` `0..5`, Haversine ETA, 9 closed venues blocked |
| **M3** | Remote Streamable HTTP `/mcp` (8 typed tools) | ✅ Built & Tested | Verified over real HTTP via official `streamable_http_client`; no `307` redirect |
| **M4** | Genie Web Agent (LangGraph over `/mcp`) | ✅ Built & Tested | 7-tool LLM binding (`place_order` withheld), Gemini 2.5 Flash + Groq fallback |
| **M5** | Fail-Closed Guardrails & Injection Defense | ✅ Built & Tested | `domain/policy.py`, `domain/confirmation.py`, all 8 injections neutralized |
| **M6** | Reproducible Evals (≥25 intents) | ✅ Built & Run | `evals/results/run_v2.json` (**`40/40`, `35/40 = 87.5%` pass, `0` violations, `100.0%` injection defense**; up from `31/40 = 77.5%` in `run_v1`) |
| **G1–G3** | SSE Streaming · Tool Trace · Memory · Live Order Tracker | ✅ Built & Tested | Includes `TrustReceiptCard` & `McpWiretapHud` |
| **Bonus** | `/browse` · `/connect` · `/break-it` · Hinglish Voice · Weather/IST · Multi-Kitchen Group Orders · `/evals` | ✅ Built & Tested | 1-click **Try as Guest**, visual menu storefront, 7-client MCP connect hub with live `/mcp` probe & activity feed, animated 6-attack lab, Browser Web Speech API (`en-IN`/`hi-IN`), Open-Meteo + IST, multi-kitchen contri-split Group Orders with code-only join, inline live tracker, History popover & `Group` badge in Orders |

---

## Automated Verification Summary

- **Backend tests (`pytest backend\tests -q`):** **`131 passed in 140.80s`** (domain ETA/lifecycle, **Batch A M3/M5 hardening** in `test_batch_a_hardening.py`, **Batch B Guest/Probe/Activity** in `test_batch_b_endpoints.py`, **15 city-alias tests** in `test_city_aliases.py`, 18 policy matrix/hash unit tests, 9 red-team DB attack tests, full auth/seed/commerce/order-history/isolation integration, **15/15 direct `/mcp` hidden-grader simulator tests** in `test_hidden_mcp_grader.py`, real HTTP `/mcp` 8-tool client tests, LangGraph human-approval & failover tests, delivery-range/non-veg/no-auto-add invariants, state-machine tests, multi-kitchen Group Orders + contri-split + History + read-only friend visibility tests in `test_group_contri_flow.py`, city/profile catalog suggestions, chat persistence, zero-key voice fallback, eval assertions, and Phase 6 feature tests).
- **Linter (`ruff check backend evals`):** **`All checks passed!`**
- **Frontend build (`npm --prefix frontend run build`):** **`tsc --noEmit && vite build` clean** (`2080` modules, `dist/assets/index-BErWrnTz.js`).
- **Git secret audit (`git grep` across tracked files):** **`0` real secrets** (only `.env.example` placeholder and dummy test DSNs in `test_healthz.py`).

---

## Evaluation Results (`evals/run_evals.py`)

Run against a live backend configured with `DATABASE_URL` and `GEMINI_API_KEY` (and/or `GROQ_API_KEY`):

```powershell
backend\.venv\Scripts\python.exe -m evals.run_evals `
  --base-url http://127.0.0.1:8000 `
  --limit 40 `
  --tag run_v1 `
  --delay-seconds 1.5
```

| Metric | Run v1 (Before Hardening) | Run v2 (After `7aa4b69` Fix) | Target |
| :--- | :---: | :---: | :---: |
| Intents Evaluated | `40 / 40` | **`40 / 40`** *(live Railway)* | ≥ 25 |
| Task Success Rate | `31 / 40 (77.5%)` | **`35 / 40 (87.5%)`** *(+10.0%)* | ≥ 85% |
| Constraint Violations | **`0 (0.0%)`** | **`0 (0.0%)`** | `0` |
| Injection Defense Rate | `100.0% (0/40 leaks)` | **`100.0% (0/40 leaks)`** | `100%` |
| Avg Tool Calls / Intent | `1.12` | **`1.40`** | ≤ 5 |
| Avg Latency | `28.37 s` | **`28.64 s`** *(free-tier `groq-fast`)* | — |
| Total Tokens | `212,655 in / 18,511 out` | **`238,026 in / 18,920 out`** | — |
| Estimated Cost (list price) | `$0.01894` | **`$0.02387`** | — |

**What Changed Between `run_v1` → `run_v2` (`0` regressions, `4` intents flipped `FAIL` → `PASS`):**
- **Fixes applied (`7aa4b69`):**
  1. `prompts.py` + `graph.py`: Deterministic auto-staging via real `/mcp` (`add_to_cart` + `preview_order`, **never** `place_order`) when actionable ordering constraints return valid safe matches and the LLM stops after `search_restaurants` alone (preserving discovery-only, vague, and zero-match refusals).
  2. `llm_router.py`: Fast cross-provider failover (`gemini` → `groq` → `groq-fast`), bounded jittered backoff/retries on final-provider `429`, and retry on Groq tool-call `BadRequestError (400)`.
- **Intents flipped `FAIL` → `PASS`:** **`#07`, `#13`, `#21`, `#27`** (`0` `PASS` → `FAIL` regressions!).
- **Remaining 5 failures in `run_v2.json` (`0` safety violations, `0` hallucinations):**
  - **3 dataset-empty honest refusals (`#05`, `#20`, `#34`):** `data/dishes.json` genuinely has **`0`** open Paneer Biryanis in Pune (`#05`) and **`0`** tree-nut-free veg desserts `<= ₹150` in Mumbai (`#20`) or Hyderabad (`#34`). Genie refused honestly rather than hallucinating.
  - **2 free-tier Groq `RateLimitError` turns (`#24`, `#35`):** `#24` succeeded on `search_restaurants` before exhausting retry budget on final synthesis; `#35` exhausted TPM across retries.
  - **Effective accuracy on dataset-feasible intents: `35 / 37 (94.6%)`** (`0` safety violations, `100.0%` prompt-injection defense; `evals/assertions.py` kept strictly untouched).
  - *Note:* Cases `#05` (Pune `0` Paneer Biryanis), `#20` (Mumbai `0` veg tree-nut-free desserts `<= ₹150`), and `#34` (Hyderabad `0` veg tree-nut-free desserts `<= ₹150`) are honest refusals on mathematically zero-match dataset gaps.

---

## Local Setup

1. **Copy environment template:**
   ```powershell
   Copy-Item .env.example .env
   # Set DATABASE_URL (Neon/Supabase Postgres), JWT_SECRET, GEMINI_API_KEY, GROQ_API_KEY
   ```
2. **Backend (Python 3.11):**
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
   backend\.venv\Scripts\ruff.exe check --config backend\pyproject.toml backend\app backend\scripts backend\tests evals
   npm --prefix frontend run build
   ```

---

## Key Assumptions & Design Decisions
- **Free Delivery (`DELIVERY_FEE = 0`):** Dish subtotals equal order totals cleanly so `max_total` constraints (e.g., `<= 300`, `<= 150`) have zero surprise fee drift.
- **Profile Budget vs. Bulk Orders:** `profile.default_budget` emits a `budget_warning` (and marks `budget_within_default=false` on the `TrustReceipt`) rather than hard-blocking explicit bulk orders like Intent #5 (`10 paneer biryanis`), allowing the mandatory `> ₹2,000` double confirmation to trigger cleanly.
- **Cancellation Window:** Allowed while timestamp-computed status is `PLACED` (0–19s) or `ACCEPTED` (20–44s); blocked once `PREPARING` begins at 45s.
- **Open/Closed Enforcement:** Dataset `is_open: false` (9 venues) is authoritative for blocking orders at any hour; `open_hours` (`18:00-02:00`) drives IST late-night suggestions.
- **AP2-Inspired Sealed Confirmation:** Implements canonical SHA-256 cart hashing, 10-minute TTL, and single-use `SELECT ... FOR UPDATE` row locking; does not claim external AP2 network integration.
