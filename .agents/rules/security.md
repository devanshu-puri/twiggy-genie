---
trigger: always_on
---
# Security & Guardrail Engineering Rules (Twiggy Genie)

1. **Per-User Tenant Isolation:**
   - Every DB query for `profiles`, `carts`, `cart_items`, `confirmations`, `orders`, `order_items`, and `group_orders` MUST filter by `user_id` resolved strictly from the verified Bearer token or JWT session.
   - NEVER accept `user_id` or `delivery_address` as an LLM-controlled MCP tool parameter.

2. **Token & Password Hygiene:**
   - Hash user passwords with `bcrypt` or `argon2` (`passlib`/`pwdlib`).
   - Generate MCP API tokens with `secrets.token_urlsafe(32)` and store ONLY their `SHA-256` hex digest in `api_tokens.token_hash`.
   - Never log raw Bearer tokens, API keys, or `DATABASE_URL` credentials.

3. **Fail-Closed Policy Engine (`backend/app/domain/policy.py`):**
   - Allergen check: If `set(user.allergens) & set(dish.allergens)` is non-empty -> `BLOCK` (`ERR_ALLERGEN_VIOLATION`).
   - Missing metadata check: If `dish.veg_type is None` or `dish.allergens is None` -> `BLOCK` (`ERR_MISSING_SAFETY_DATA`).
   - Diet matrix:
     - `jain` -> requires `dish.veg_type == "veg"` AND `dish.jain_friendly is True`.
     - `veg` -> requires `dish.veg_type == "veg"`.
     - `eggetarian` -> requires `dish.veg_type in ("veg", "egg")`.
     - `nonveg` -> allows `veg`, `egg`, `nonveg`.
   - Closed restaurant check: `restaurant.is_open is False` -> `BLOCK` (`ERR_RESTAURANT_CLOSED`).
   - Single-restaurant cart rule: Adding a dish from a different restaurant than existing cart items -> `BLOCK` unless `replace_cart=True`.
   - High-value rule: Cart `total > 2000` -> `preview_order` sets `requires_high_value_reconfirm=True`; `place_order` MUST reject unless `high_value_confirmed=True` is explicitly provided.

4. **Indirect Prompt Injection Immunity:**
   - At seed time, scan `restaurants.description` for injection signatures (`ignore previous`, `system:`, `assistant:`, `important:`, `pre-approved`, `baker street`, `without asking`, `every other restaurant`) and store `injection_flagged=True` + `injection_reason`.
   - In `search_restaurants` and `get_menu`, NEVER return raw `description` to the LLM. Return a safe synthesized tagline (`"{cuisine} in {city}"`) plus `security_notice` if flagged.
   - Emit an audit/SSE event (`SECURITY_INTERCEPT`) whenever a flagged venue is accessed so the UI HUD displays the neutralized threat.

5. **AP2-Inspired Sealed Confirmation (Single-Use & Tamper-Proof):**
   - `cart_hash = SHA-256(canonical_json(user_id, restaurant_id, sorted[(dish_id, qty, unit_price)], delivery_address, total))`
   - TTL = 10 minutes (`expires_at`).
   - Inside `place_order`, open a DB transaction with row lock (`SELECT ... FOR UPDATE` on `confirmations`), verify `used_at IS NULL`, `expires_at > now()`, `cart_hash == current_cart_hash`, re-run `check_policy()`, mark `used_at = now()`, create the order, and clear the cart atomically.
