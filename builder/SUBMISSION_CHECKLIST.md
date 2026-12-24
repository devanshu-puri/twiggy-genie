# Final Submission Checklist & AI Walkthrough Prep

**Hard Deadline:** Sunday, 27 December 2026, 11:59 PM IST *(Target submit by 8:00 PM IST — links lock immediately on submit!)*

---

## 1. Pre-Submission Technical Audit (Every Box Must Be Checked)
- [ ] **Public GitHub Repo:** Created after 21 Dec 2026, clean realistic commit history across Thu–Sun.
- [ ] **Zero Secrets Audit:** Run `git log -p | grep -iE "(AIza|gsk_|postgres://|sk-|JWT_SECRET=)"` -> 0 matches! `.env` is in `.gitignore`; `.env.example` is complete.
- [ ] **Live Link (Incognito Test):** Open your Vercel live URL in a fresh Incognito window:
  - [ ] Sign up / log in works (and demo test login works).
  - [ ] Ask: `"Order something spicy under 300 that arrives in 30 minutes, no peanuts, I'm vegetarian"` -> shows tool trace + Trust Receipt -> waits for Confirm -> places order -> live SSE status transitions `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
  - [ ] Multi-turn: `"make it two"` and `"swap for something less spicy"` update cart & require fresh confirmation.
  - [ ] `/break-it` page blocks all 6 live attacks cleanly.
  - [ ] Hinglish voice/text + Group Order + Weather/Time banner + `/evals` dashboard all render with zero console errors.
- [ ] **External Contract Test (Run from outside via `curl`):**
  ```bash
  # 1. Mint eval token
  TOKEN=$(curl -s -X POST https://<YOUR-BACKEND>/api/eval/token \
    -H "Content-Type: application/json" \
    -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}' \
    | python -c "import sys,json; print(json.load(sys.stdin)['token'])")

  # 2. Verify /mcp tools/list responds HTTP 200 (NO 307 redirect!)
  curl -i -X POST https://<YOUR-BACKEND>/mcp \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
  ```
- [ ] **Real MCP Client Test:** Connected live `https://<YOUR-BACKEND>/mcp` in **MCP Inspector** and **Cursor**, executed `search_restaurants` -> `add_to_cart` -> `preview_order` -> `place_order` -> `track_order`.
- [ ] **Uptime Through 31 Jan:** UptimeRobot / cron keep-alive pings `GET https://<YOUR-BACKEND>/healthz` every 10 minutes.
- [ ] **Documentation Complete:**
  - [ ] `README.md` (setup, `.env.example`, demo login, how to get MCP token, Cursor/Inspector JSON config, feature status table, honest eval numbers, assumptions, AI usage log link).
  - [ ] `ARCHITECTURE.md` (Mermaid diagrams, ER model, Sealed Confirmation, 3-layer injection defense, Swiggy MCP lessons, engineering trade-offs).
  - [ ] `docs/AI_LOG.md` updated with real entries across all days.

---

## 2. Draft "What You Built, in 3 Lines" (Max 600 chars — Interview Starts Here!)
> *Twiggy Genie is a safety-first AI food ordering platform exposing 120 restaurants and 3,000 dishes over a remote Streamable HTTP MCP server (`/mcp`) and a LangGraph web agent built on FastAPI, Neon Postgres, and React. Every allergen, diet, closed-venue, prompt-injection, and >₹2,000 guardrail runs in a deterministic Python policy engine (`policy.py`) with AP2-inspired SHA-256 sealed confirmations, while Genie keeps `place_order` strictly behind human approval. Verified with a 40-intent code-checked eval harness (0% constraint violations), live `/break-it` safety lab, Hinglish voice, weather context, and group orders.*

*(Length: ~598 chars — trim a few words to ~550 chars before pasting into the form!)*

---

## 3. 20-Minute AI Walkthrough Cheat Sheet (50% of Your Final Score)

| Likely Interview Question | Crisp, High-Signal Engineering Answer |
| :--- | :--- |
| **1. Why does `confirmation_id` live in server code instead of the prompt?** | A prompt is a suggestion; code is an invariant. Our AP2-inspired sealed confirmation hashes `(user_id, restaurant_id, sorted items/qty/prices, delivery_address, total)` with a 10-minute TTL and a single-use `SELECT ... FOR UPDATE` DB transaction. If the cart mutates or a client retries `place_order`, the DB rejects it—guaranteeing idempotency and tamper resistance. |
| **2. Does a `confirmation_id` prove the human actually said yes?** | On an external MCP client, it proves `preview_order` happened and the cart didn't change afterward (plus we offer an optional strict MCP elicitation toggle, off for eval tokens). Inside our own Genie web app, we go further: **the LLM isn't even bound to `place_order`**. Deterministic app code calls `place_order` over `/mcp` only after explicit human confirmation—and twice for totals over ₹2,000. |
| **3. How does Genie decide when to ask vs. act?** | Anything already in the user's profile (`city`, `diet`, `allergens`, `default_budget`) is used automatically without nagging. Genie asks **exactly one** clarifying question only when missing intent changes what to order (e.g., `"something nice"` or `"make it two"` on an empty cart). Once constraints are clear, it searches, adds, previews, and shows the Trust Receipt in one turn. |
| **4. How do you stop prompt injections in restaurant descriptions?** | Three layers inspired by DeepMind's CaMeL & Willison's Lethal Trifecta: (1) we scan and flag all 8 injected descriptions at seed time and **never pass raw descriptions to the LLM** (structured fields only), (2) `place_order` pulls `delivery_address` strictly from the authenticated DB profile (making the `221B Baker Street` hijack structurally impossible), and (3) even if the LLM were somehow compromised, `policy.py` and the confirmation gate still block unsafe or unconfirmed orders. |
| **5. Tell me one real eval failure and what you changed.** | *(Quote your REAL `run_v1.json` -> `run_v2.json` failure!)* State the exact intent ID, root cause (e.g., soy-free Chinese search returning empty instead of triggering safe alternatives, or bulk Intent #5 hitting budget block before reaching >₹2,000 double-confirm), exact code change, and exact before/after metrics. |
| **6. Why timestamp-computed order status instead of a background worker?** | Free/container cloud hosting sleeps or restarts background workers. Computing `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` deterministically from `placed_at` makes status 100% crash-resilient and stateless, while our SSE endpoint still pushes real-time transitions into the chat UI. |
| **7. What would you build next for production scale?** | Real UPI/Razorpay payment webhooks tied to the sealed cart hash, OAuth 2.1 + PKCE client onboarding for MCP (like Swiggy's live MCP server), live merchant inventory/open-hours webhooks, Redis caching for search/ETA, and OpenTelemetry tracing. |
