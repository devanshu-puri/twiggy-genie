# Build Plan & Industry Folder Architecture — Twiggy Genie

**Timeline:** Wed 23 Dec (Night) $\rightarrow$ Sun 27 Dec (Submit by 8:00 PM IST, 4 hours before 11:59 PM hard lock).

---

## 1. Clean Industry-Grade Monorepo Structure

```text
twiggy-genie/
├── AGENTS.md                           # Always-loaded Antigravity instructions
├── README.md                           # Final submission README (setup, evals, MCP config, AI log)
├── ARCHITECTURE.md                     # Mermaid diagrams, ER model, security & trade-offs
├── .env.example                        # All required env vars (zero real secrets)
├── .gitignore
├── .agents/
│   ├── rules/security.md               # Always-on guardrail & tenant isolation rules
│   └── skills/
│       ├── add-mcp-tool/SKILL.md
│       └── verify-guardrails/SKILL.md
├── builder/                            # Spec, context, prompts, progress tracker, checklists
├── data/                               # Original dataset files (restaurants.json, dishes.json, intents.json)
├── docs/
│   └── AI_LOG.md                       # Chronological AI usage log
├── backend/
│   ├── pyproject.toml                  # Pinned deps: fastapi, uvicorn, mcp>=1.14,<2, sqlalchemy, asyncpg, langgraph, langchain-google-genai, langchain-groq, pytest
│   ├── app/
│   │   ├── main.py                     # FastAPI app, CORS, Bearer ContextVar middleware, lifespan + /mcp mount
│   │   ├── config.py                   # pydantic-settings config
│   │   ├── database.py                 # Async SQLAlchemy engine & session factory
│   │   ├── domain/                     # PURE LOGIC (zero DB/HTTP imports, 100% unit-tested)
│   │   │   ├── constants.py            # 6 city centroids, diet enums, allergen enums, injection regexes
│   │   │   ├── eta.py                  # Haversine distance + ETA calculator
│   │   │   ├── lifecycle.py            # Timestamp-computed order status & cancel window
│   │   │   ├── confirmation.py         # AP2-inspired SHA-256 cart hash & seal verification
│   │   │   └── policy.py               # Single Policy Gate + Trust Receipt builder + injection scanner
│   │   ├── models/                     # SQLAlchemy ORM models
│   │   │   ├── user.py                 # User, Profile, ApiToken
│   │   │   ├── catalog.py              # Restaurant, Dish
│   │   │   ├── commerce.py             # Cart, CartItem, Confirmation, Order, OrderItem
│   │   │   ├── chat.py                 # ChatSession, ChatMessage
│   │   │   └── group.py                # GroupSession, GroupMember, GroupItem
│   │   ├── schemas/                    # Pydantic v2 DTOs (auth, catalog, commerce, chat, group)
│   │   ├── services/                   # Transactional business logic (uses domain/ + DB)
│   │   │   ├── auth_service.py
│   │   │   ├── catalog_service.py      # Filters, ETA, safe alternatives, weather/time boost
│   │   │   ├── cart_service.py         # Guardrailed add/set/remove + single-restaurant rule
│   │   │   ├── order_service.py        # Preview (seal), atomic place_order, track, cancel, memory
│   │   │   ├── group_service.py        # Group order room, per-member guardrail checks, bill split
│   │   │   └── weather_service.py      # Keyless Open-Meteo cache + IST meal context
│   │   ├── mcp/                        # THIN Remote MCP Server layer
│   │   │   ├── auth_context.py         # ContextVar extracting Bearer token -> User
│   │   │   ├── schemas.py              # Strict typed MCP input/output schemas
│   │   │   └── server.py               # FastMCP with exact 8 tools
│   │   ├── agent/                      # Genie Orchestrator (connects to /mcp as real client!)
│   │   │   ├── mcp_client.py           # Official MCP Streamable HTTP client hitting /mcp
│   │   │   ├── llm_router.py           # Gemini 2.5 Flash primary + Groq fallback + rate-limit
│   │   │   ├── prompts.py              # System prompt (Ask vs Act, Hinglish, Trust Receipt)
│   │   │   └── graph.py                # LangGraph workflow + deterministic human-approval gate
│   │   └── routers/                    # REST & SSE endpoints for web app + /api/eval/token
│   │       ├── auth.py
│   │       ├── eval.py                 # POST /api/eval/token
│   │       ├── commerce.py             # Catalog, cart, orders, SSE order tracking, memory
│   │       ├── chat.py                 # POST /api/chat/stream (SSE), POST /api/chat/confirm
│   │       ├── group.py                # Group order CRUD + SSE lobby sync
│   │       └── break_it.py             # Live red-team attack triggers for /break-it page
│   ├── scripts/
│   │   └── seed.py                     # Idempotent loader for 120 restaurants + 3,000 dishes + injection scan
│   └── tests/
│       ├── test_domain_eta_lifecycle.py
│       ├── test_policy.py
│       ├── test_guardrails_attacks.py
│       ├── test_api_auth_commerce.py
│       └── test_mcp_tools.py
├── evals/
│   ├── run_evals.py                    # Reproducible CLI harness over intents.json (25..40 intents)
│   ├── assertions.py                   # Deterministic code-based evaluators
│   └── results/                        # Saved run_v1.json, run_v2.json, summary.md
└── frontend/
    ├── package.json                    # React 19, Vite, Tailwind CSS, Lucide icons
    └── src/
        ├── App.tsx                     # Routes: /, /break-it, /group/:code, /evals, /login
        ├── lib/api.ts                  # Typed REST + SSE client
        ├── components/
        │   ├── ChatPanel.tsx           # Streaming messages, tool-call pills, Hinglish voice mic/TTS
        │   ├── TrustReceiptCard.tsx    # Visual guardrail verification + Confirm / Double-Confirm button
        │   ├── CartDrawer.tsx          # Live synced cart + quantity controls + live order tracker
        │   ├── McpWiretapHud.tsx       # Collapsible JSON-RPC trace + Security Intercept alerts + Cursor modal
        │   └── ProfileModal.tsx        # Diet (4 options), allergens, city, address, default budget
        └── pages/
            ├── GenieWorkspace.tsx      # Main 3-pane workspace (Chat | Live Cart | Wiretap HUD)
            ├── BreakItLab.tsx          # 1-click red-team attack playground
            ├── GroupOrderPage.tsx      # Shared group table with per-member safety badges & split bill
            └── EvalsDashboard.tsx      # Visualizes saved benchmark metrics from evals/results/
```

---

## 2. Phase-by-Phase Execution Plan (4 Days)

```mermaid
flowchart LR
    P0["Phase 0 (Wed Night)<br/>Setup, Repo, Neon DB,<br/>Live Skeleton Deploy"]
    P1["Phase 1 (Thu AM)<br/>Seed 120+3000 Data,<br/>Auth & Commerce API"]
    P2["Phase 2 (Thu PM)<br/>Remote /mcp (8 tools),<br/>/api/eval/token, Inspector"]
    P3["Phase 3 (Fri AM)<br/>Policy Engine, Sealed Confirm,<br/>Red-Team Attack Tests"]
    P4["Phase 4 (Fri PM)<br/>LangGraph Genie over /mcp,<br/>Streaming UI + Trust Receipt"]
    P5["Phase 5 (Sat AM)<br/>40-Intent Eval Harness,<br/>Fix 1 Real Failure, Re-run"]
    P6["Phase 6 (Sat PM)<br/>Break-It Lab, Hinglish Voice,<br/>Weather/Time, Group Orders"]
    P7["Phase 7 (Sun AM-PM)<br/>README, ARCHITECTURE,<br/>Secret Scan, Submit"]

    P0 --> P1 --> P2 --> P3 --> P4 --> P5 --> P6 --> P7
```

| Phase | Target Window | Definition of Done (Hard Verification Gate) |
| :--- | :--- | :--- |
| **Phase 0: Setup & Skeleton** | Wed 23 Dec (Tonight) | Public GitHub repo created (>21 Dec), dataset in `data/`, FastAPI `/healthz` live on Render/Railway, React skeleton live on Vercel, Neon Postgres connected. |
| **Phase 1: Data, Auth & Commerce API** | Thu 24 Dec (Morning) | `seed.py` loads 120 restaurants (8 injection-flagged, 9 closed) + 3,000 dishes (`spice_level` 0..5). Auth/Profile + Search + Filters + Haversine ETA + Cart + Timestamp Lifecycle live. All `test_domain_*` & `test_api_*` tests pass. |
| **Phase 2: Remote `/mcp` Server** | Thu 24 Dec (Afternoon/Eve) | `/mcp` serves exact 8 tools via Streamable HTTP (no 307 redirect, no lifespan errors) with per-user Bearer auth + `POST /api/eval/token`. Verified end-to-end in `npx @modelcontextprotocol/inspector` and Cursor. |
| **Phase 3: Guardrails & Sealed Confirmation** | Fri 25 Dec (Morning) | `policy.py` + `confirmation.py` (SHA-256 cart hash, 10m TTL, atomic `SELECT ... FOR UPDATE`, >₹2,000 double-confirm, safe alternatives on block, zero raw descriptions to LLM). 100% of `test_guardrails_attacks.py` green. |
| **Phase 4: Genie Agent & Web Workspace** | Fri 25 Dec (Afternoon/Eve) | LangGraph agent calls `/mcp` over HTTP (without `place_order`), streams tokens + tool traces via SSE, renders **Trust Receipt** + human-only Confirm button, handles multi-turn edits (`"make it two"`, `"swap paneer"`), live SSE order tracking (G3), and preference memory (G2). |
| **Phase 5: Reproducible Evals & Failure Fix** | Sat 26 Dec (Morning) | `python -m evals.run_evals` executes all 40 (min 25) intents with deterministic code assertions, saves `run_v1.json`, diagnoses 1 real failure, fixes it, and saves `run_v2.json` with 0% constraint violations. |
| **Phase 6: Standout & Bonus Features** | Sat 26 Dec (Afternoon/Eve) | `/break-it` Safety Lab, MCP Wiretap & Quick-Connect HUD, Hinglish + Browser Voice (STT/TTS), Open-Meteo Weather + IST Time suggestions, Group Orders (`/group/:code`), `/evals` dashboard—all verified live. |
| **Phase 7: Docs, Audit & Submit** | Sun 27 Dec (By 8 PM IST) | `README.md`, `ARCHITECTURE.md`, `docs/AI_LOG.md` written from real code; git history scanned for secrets; live URL tested in incognito; Cursor/Inspector tested against production `/mcp`; submitted before deadline. |

---

## 3. Cut-Order Priority (If Behind Schedule on Sat Night)
Cut strictly in this order — **NEVER cut Guardrails, Evals, MCP verification, or Docs**:
1. Cut first: MCP Apps external widget (`ext-apps`)
2. Cut second: Group Orders (`/group/:code`)
3. Cut third: Weather API (keep IST time-of-day suggestions)
4. Cut fourth: Voice TTS output (keep Hinglish text + mic input)
5. Never cut: Core M1–M6, Trust Receipt, Sealed Confirmation, `/break-it` page, `README.md`, `ARCHITECTURE.md`.
