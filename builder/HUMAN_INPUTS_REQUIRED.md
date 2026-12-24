# Human Inputs & Account Checklist (Devanshu's 10-Minute Prep)

> Antigravity should **pause and ask Devanshu** whenever it reaches a step requiring any item below. Devanshu can prepare these once right now so building runs without friction.

| # | Item Needed | Where to Get It (Free Tier) | When Needed | Status |
| :-: | :--- | :--- | :--- | :---: |
| 1 | **New Public GitHub Repo** | GitHub (`https://github.com/devanshu-puri/twiggy-genie`) — MUST be created **after 21 Dec 2026** | Phase 0 | `[ ]` |
| 2 | **PostgreSQL `DATABASE_URL`** | [Neon.tech](https://neon.tech) (recommended: serverless Postgres, free 0.5 GB, no auto-pause deletion) or Supabase | Phase 0 | `[ ]` |
| 3 | **`GEMINI_API_KEY`** | [Google AI Studio](https://aistudio.google.com/apikey) — Primary LLM (`gemini-2.5-flash`) | Phase 0 / 4 | `[ ]` |
| 4 | **`GROQ_API_KEY`** | [console.groq.com](https://console.groq.com/keys) — Automatic fallback LLM (`llama-3.3-70b-versatile`) | Phase 0 / 4 | `[ ]` |
| 5 | **`JWT_SECRET`** | Generate locally via `python -c "import secrets; print(secrets.token_urlsafe(32))"` | Phase 0 | `[ ]` |
| 6 | **Backend Hosting URL** | [Render](https://render.com) or [Railway](https://railway.app) — hosts FastAPI + `/mcp` (note: if using Render free tier, set up free [UptimeRobot](https://uptimerobot.com) / cron-job.org ping every 10 min to `/healthz` so cold starts never break judge tests!) | Phase 0 / 7 | `[ ]` |
| 7 | **Frontend Hosting URL** | [Vercel](https://vercel.com) — connects to `frontend/` directory with `VITE_API_BASE_URL` pointing to your live backend | Phase 0 / 7 | `[ ]` |
| 8 | **MCP Client Verification** | Run `npx @modelcontextprotocol/inspector` and connect **Cursor** (or Claude Desktop) to your live `/mcp` URL; save 1–2 clean screenshots for `README.md` | Phase 2 / 7 | `[ ]` |

### Note on LLM Quota for Evals (Important!)
- Running all 40 intents × ~5–6 LLM calls = **~200–240 LLM requests**.
- Check your current **Gemini 2.5 Flash** free RPM/RPD quota in Google AI Studio. Add a 1–2s pacing delay inside `evals/run_evals.py` and enable automatic Groq fallback so all 40 intents complete smoothly without hitting 429 errors.
