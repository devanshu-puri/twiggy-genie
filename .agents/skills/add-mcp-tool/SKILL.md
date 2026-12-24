---
name: add-mcp-tool
description: Standardized procedure for adding or updating one of the 8 Twiggy Genie MCP tools with strict Pydantic schemas, Bearer auth, policy checks, and automated tests.
---
# Skill: Add / Update an MCP Tool

Follow these steps strictly whenever creating or modifying a tool in `backend/app/mcp/`:

1. **Verify Contract Name:**
   Confirm the tool name is one of the exact 8 required names:
   `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

2. **Define Typed Pydantic v2 Input & Output Schemas (`backend/app/mcp/schemas.py`):**
   - Every input field MUST have a clear `Field(description=...)` so external AI clients (Claude, Cursor, hidden test judge) call it accurately on the first try.
   - Never include `user_id` or `delivery_address` in tool input schemas.
   - Return structured JSON (Pydantic `model_dump()`) including machine-readable `status` (`"ok"` | `"blocked"` | `"error"`), `error_code`, `message`, and `safe_alternatives` (when blocked by guardrails).

3. **Keep MCP Handlers Thin (`backend/app/mcp/server.py`):**
   - Resolve `current_user` from the HTTP `Authorization: Bearer <token>` header via `get_authenticated_user(ctx)`.
   - Reject missing/invalid tokens with a clear unauthorized error.
   - Delegate ALL business logic and policy checks to `CommerceService` (`backend/app/services/`). Never put SQL queries or safety logic directly inside the MCP decorator function.

4. **Write Automated Tests (`backend/tests/test_mcp_tools.py`):**
   - Test happy path over real HTTP `/mcp` (or FastMCP client).
   - Test tenant isolation (User A token cannot read/modify User B's cart or order).
   - Test guardrail rejection (allergen, diet, closed restaurant, invalid/expired/reused/tampered `confirmation_id`).

5. **Verify Live:**
   - Run `pytest backend/tests/test_mcp_tools.py`.
   - Confirm tool appears cleanly with typed JSON Schema in `npx @modelcontextprotocol/inspector`.
