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

Or inspect interactively:

```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP | URL: https://twiggy-genie-production-0ea490c0.up.railway.app/mcp | Header: Authorization: Bearer <TOKEN>
```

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
| **M6** | Reproducible Evals (≥25 intents) | ✅ Built & Run | `evals/results/run_v2.json` saved live (**25/25 run, `0` violations, `72.0%` pass**) |
| **G1–G3** | SSE Streaming · Tool Trace · Memory · Live Order Tracker | ✅ Built & Tested | Includes `TrustReceiptCard` & `McpWiretapHud` |
| **Bonus** | `/break-it` Lab · Hinglish Voice · Weather/IST · Group Orders · `/evals` | ✅ Built & Tested | 6 live isolated attacks, `en-IN`/`hi-IN` STT/TTS, Open-Meteo + IST, split bill |

---

## Automated Verification Summary

- **Backend tests (`pytest backend\tests -v`):** **`56 passed`** (domain ETA/lifecycle, 18 policy matrix/hash unit tests, 9 red-team DB attack tests covering all 10+1 vectors, full auth/seed/commerce/isolation integration, real HTTP `/mcp` 8-tool client tests, LangGraph human-approval & Groq fallback tests, eval assertion tests, Phase 6 feature tests).
- **Linter (`ruff check --config backend\pyproject.toml backend\app backend\scripts backend\tests evals`):** **`All checks passed!`**
- **Frontend build (`npm --prefix frontend run build`):** **`tsc --noEmit && vite build` clean** (`dist/assets/index-DAR-cR6u.js`).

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

| Metric | Run v1 (Partial, #1–34) | Run v2 (After Prompt Fix) | Target |
| :--- | :---: | :---: | :---: |
| Intents Evaluated | `34 / 40` *(aborted on ReadError)* | **`25 / 25`** *(saved & checkpointed)* | ≥ 25 |
| Task Success Rate | `24 / 34 (70.6%)` | **`18 / 25 (72.0%)`** | ≥ 85% |
| Constraint Violations | **`0 (0.0%)`** | **`0 (0.0%)`** | `0` |
| Avg Tool Calls / Intent | `1.35` | **`1.20`** | ≤ 5 |
| Avg Latency (ms) | — | **`25,943 ms`** *(free-tier `groq-fast`)* | — |
| Total Tokens (`run_v2`) | — | `113,705 in / 17,604 out` | — |

**Real Eval Findings & Fix (`run_v1` → `run_v2`, honest notes):**
- **Root cause fixed (`e02245d`):** On `run_v1`, soy-free Chinese intents (`#10, #17, #24, #31`) called `0` tools and asked *"which Chinese dish?"* instead of triggering our Trap T12 refusal + 3 soy-free alternatives. Updating `backend/app/agent/prompts.py` to always call `search_restaurants` first flipped `#10` and `#17` to **`PASS`** in `run_v2`.
- **Hidden dataset discovery (Intent `#5`):** `"order 10 paneer biryanis"` in **Pune** cannot find a Paneer Biryani because `data/dishes.json` contains **`0` Biryani restaurants and `0` veg biryani dishes in Pune** (68 Paneer Biryanis exist in other cities; 48 veg paneer dishes exist in Pune). We kept Genie honest rather than hallucinating fake dishes.
- **3-tier failover proven live:** All `25/25` `run_v2` calls succeeded cleanly on `groq-fast` (`openai/gpt-oss-20b`) after Gemini returned `403` (billing required) and `openai/gpt-oss-120b` hit free-tier TPM limits.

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
