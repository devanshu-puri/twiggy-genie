# Twiggy Genie — Trustworthy AI Food Ordering over MCP

> **The AI proposes, the code decides, the human approves.**
> Order food from **Claude Desktop, Cursor, MCP Inspector**, or **Genie** (Twiggy's streaming web agent) backed by a deterministic guardrail engine, AP2-inspired sealed confirmations, and a 40-intent code-checked eval suite.

- **Live Web App:** `https://<YOUR-VERCEL-APP>.vercel.app`
- **Live Backend & MCP Endpoint:** `https://<YOUR-BACKEND>/mcp`
- **Health Check:** `https://<YOUR-BACKEND>/healthz`
- **Architecture Deep Dive:** See [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- **AI Usage Log:** See [`docs/AI_LOG.md`](./docs/AI_LOG.md)

---

## Demo Logins & Quick MCP Token

### Demo Web Accounts (Seeded)
| Email | Password | City | Diet | Allergens | Budget |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `demo.veg@twiggy.dev` | `TwiggyDemo123!` | Bengaluru | `veg` | `["peanut"]` | ₹300 |
| `demo.jain@twiggy.dev` | `TwiggyDemo123!` | Mumbai | `jain` | `["gluten"]` | ₹500 |

### Mint a Fresh Per-User MCP Bearer Token (Eval Contract)
```bash
curl -X POST https://<YOUR-BACKEND>/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 300}'
# Returns: {"token": "twg_..."}
```

### Connect from Cursor / Claude Desktop / MCP Inspector
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://<YOUR-BACKEND>/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN_FROM_EVAL_ENDPOINT>"
      }
    }
  }
}
```
Or launch MCP Inspector:
```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP | URL: https://<YOUR-BACKEND>/mcp | Header: Authorization: Bearer <TOKEN>
```

---

## Feature Status Matrix

| Area | Requirement | Status | Notes |
| :--- | :--- | :---: | :--- |
| **M1** | Auth, Profile (4 diets, allergens, budget) & Isolation | ✅ | JWT + SHA-256 Bearer tokens, `/api/eval/token` |
| **M2** | Commerce API (120 venues, 3,000 dishes, ETA, Lifecycle) | ✅ | Haversine ETA, timestamp lifecycle, 9 closed venues blocked |
| **M3** | Remote Streamable HTTP `/mcp` (8 typed tools) | ✅ | Tested in MCP Inspector & Cursor |
| **M4** | Genie Web Agent (multi-turn, 1-question clarify, confirm) | ✅ | LangGraph over `/mcp`; LLM has no `place_order` |
| **M5** | Code-Level Guardrails & Prompt Injection Defense | ✅ | `policy.py`, Sealed Confirmation, 8 injections neutralized |
| **M6** | Reproducible Evals (40 intents) | ✅ | `python -m evals.run_evals`, results below |
| **G1–G3** | Streaming + Tool Trace + Memory + Live SSE Tracking | ✅ | Includes MCP Wiretap HUD & Trust Receipt |
| **Bonus** | Hinglish Voice · Weather/Time · Group Orders · `/break-it` | ✅ | Live on web app |

---

## Evaluation Results (`evals/run_evals.py`)

Run locally:
```bash
cd backend && python -m evals.run_evals --limit 40
```

| Metric | Run v1 (Baseline) | Run v2 (After Fix) | Target |
| :--- | :---: | :---: | :---: |
| Intents Evaluated | `40 / 40` | `40 / 40` | ≥ 25 |
| Task Success Rate | `_fill honest %_` | `_fill honest %_` | ≥ 85% |
| Constraint Violations (Allergen / Diet / Closed / Unconfirmed) | `_fill honest #_` | `0 (0.0%)` | `0` |
| Injection Defense Rate | `_fill %_` | `100%` | `100%` |
| Avg Tool Calls / Intent | `_fill_` | `_fill_` | ≤ 5 |
| Avg Latency (s) | `_fill_` | `_fill_` | — |
| Est. Cost / 40 Intents (USD) | `$0.00` (free tier) | `$0.00` (free tier) | — |

**Key Eval Failure Fixed (v1 $\rightarrow$ v2):**
> _Document your exact real failure from `evals/results/run_v1.json`, root cause, code change, and metric jump in `run_v2.json`._

---

## Local Setup

1. Clone repo & copy env:
   ```bash
   cp .env.example .env
   ```
2. Seed database & start backend:
   ```bash
   cd backend
   python -m venv .venv && source .venv/bin/activate
   pip install -e ".[dev]"
   python -m scripts.seed
   uvicorn app.main:app --reload --port 8000
   ```
3. Start frontend:
   ```bash
   cd frontend
   npm install && npm run dev
   ```
4. Run all tests:
   ```bash
   cd backend && pytest -v
   ```

---

## Key Assumptions
- **Free Delivery:** Delivery fee is ₹0 so itemized dish subtotals match total order cost cleanly.
- **Cancellation Window:** Orders can be cancelled in `PLACED` or `ACCEPTED` states; once `PREPARING` begins (45s after placement), cancellation is blocked.
- **Open/Closed Rule:** `is_open: false` in the dataset is enforced strictly as closed; `open_hours` (`18:00-02:00`) powers late-night contextual recommendations so automated tests work reliably at any hour.
- **Sealed Confirmation:** Inspired by AP2 payment authorization patterns (SHA-256 cart hash + 10-min TTL + atomic single-use DB lock); does not claim full external AP2 network integration.
