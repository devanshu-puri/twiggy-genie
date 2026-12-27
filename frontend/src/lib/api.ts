export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export const DIETS: DietType[] = ["veg", "jain", "eggetarian", "nonveg"];
export const ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;
export const CITIES = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
] as const;

export interface DatabaseHealth {
  status: "connected" | "unconfigured" | "error";
  connected: boolean;
  detail: string | null;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  version: string;
  environment: string;
  restaurants: number | null;
  dishes: number | null;
  database: DatabaseHealth;
}

export interface UserProfile {
  user_id: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  is_eval_user: boolean;
  profile: UserProfile;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  mcp_token: string | null;
  user: User;
}

export interface CartItem {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface Cart {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number;
  budget_warning: string | null;
}

export interface LifecycleEvent {
  status: string;
  timestamp: string;
  state: "completed" | "current" | "upcoming";
}

export interface OrderGroupInfo {
  is_group: boolean;
  code: string;
  kitchen_count: number;
  combined_total: number;
  is_participant_view?: boolean;
  your_share?: number;
  members: {
    display_name: string;
    is_host?: boolean;
    own_total: number;
    shared_total: number;
    amount_due: number;
  }[];
  item_splits: {
    restaurant_id: string;
    restaurant_name: string;
    dish_name: string;
    quantity: number;
    line_total: number;
    is_shared: boolean;
    shared_with: { display_name: string; share_amount: number }[];
  }[];
}

export interface Order {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number;
  status: string;
  can_cancel: boolean;
  placed_at: string;
  cancelled_at: string | null;
  items: {
    dish_id: string;
    name: string;
    dish_name?: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }[];
  timeline: LifecycleEvent[];
  group_info?: OrderGroupInfo | null;
}

export interface TrustReceiptCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface TrustReceiptPayload {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number;
  requires_high_value_reconfirm: boolean;
  budget_warning: string | null;
  trust_receipt?: {
    summary: string;
    checks: TrustReceiptCheck[];
    high_value_reconfirm_required: boolean;
    budget_within_default: boolean;
    injection_neutralized: boolean;
  };
}

export interface ToolTraceEntry {
  tool: string;
  arguments: Record<string, unknown>;
  status?: string;
  error_code?: string | null;
  latency_ms?: number;
  source?: string;
  summary?: string | null;
  result?: Record<string, unknown>;
}

export interface SecurityInterceptEvent {
  event_type: "SECURITY_INTERCEPT";
  restaurant_id: string;
  restaurant_name: string;
  reason: string;
  action_taken: string;
}

export interface StoredAuth {
  token: string;
  mcpToken: string | null;
  user: User;
}

const AUTH_STORAGE_KEY = "twiggy_genie_auth_v1";

export function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAuth;
  } catch {
    return null;
  }
}

export function saveStoredAuth(auth: StoredAuth): void {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
}

export function clearStoredAuth(): void {
  localStorage.removeItem(AUTH_STORAGE_KEY);
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : "";
}

export function getMcpPublicUrl(): string {
  const base = getApiBaseUrl();
  if (base) return `${base}/mcp`;
  return `${window.location.origin}/mcp`;
}

export class AuthExpiredError extends Error {
  constructor(message = "Your session expired — please sign in again.") {
    super(message);
    this.name = "AuthExpiredError";
  }
}

async function apiJson<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${getApiBaseUrl()}${path}`, { ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detailMessage =
      body?.detail?.message ??
      (typeof body?.detail === "string" ? body.detail : null) ??
      `Request failed (HTTP ${response.status})`;
    if (response.status === 401 && token) {
      throw new AuthExpiredError(detailMessage);
    }
    throw new Error(detailMessage);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${getApiBaseUrl()}/healthz`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  const data = (await response.json()) as HealthResponse;
  if (!response.ok && data?.database?.status !== "error") {
    throw new Error(`Health check returned HTTP ${response.status}`);
  }
  return data;
}

export function signupUser(payload: {
  email: string;
  password: string;
  name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  default_budget: number;
}): Promise<AuthResponse> {
  return apiJson<AuthResponse>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function loginUser(payload: { email: string; password: string }): Promise<AuthResponse> {
  return apiJson<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function loginAsGuest(): Promise<AuthResponse> {
  return apiJson<AuthResponse>("/api/auth/guest", { method: "POST" });
}

export function issueEvalToken(payload: {
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number;
}): Promise<{ token: string }> {
  return apiJson<{ token: string }>("/api/eval/token", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface BrowseDish {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number | null;
}

export interface BrowseRestaurant {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  safe_summary: string;
  injection_flagged: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  min_eta_minutes: number | null;
  matching_dishes: BrowseDish[];
}

export interface BrowseRestaurantDetail {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  safe_summary: string;
  injection_flagged: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  dishes: BrowseDish[];
  total_dishes: number;
}

export function fetchRestaurants(
  token: string,
  params: {
    query?: string;
    cuisine?: string;
    max_price?: number;
    max_eta_minutes?: number;
    min_spice?: number;
    max_spice?: number;
    limit?: number;
  } = {},
): Promise<BrowseRestaurant[]> {
  const qs = new URLSearchParams();
  if (params.query?.trim()) qs.set("query", params.query.trim());
  if (params.cuisine?.trim()) qs.set("cuisine", params.cuisine.trim());
  if (params.max_price !== undefined) qs.set("max_price", String(params.max_price));
  if (params.max_eta_minutes !== undefined)
    qs.set("max_eta_minutes", String(params.max_eta_minutes));
  if (params.min_spice !== undefined) qs.set("min_spice", String(params.min_spice));
  if (params.max_spice !== undefined) qs.set("max_spice", String(params.max_spice));
  qs.set("limit", String(params.limit ?? 20));
  return apiJson<BrowseRestaurant[]>(`/api/restaurants?${qs.toString()}`, { method: "GET" }, token);
}

export function fetchRestaurantMenu(
  token: string,
  restaurantId: string,
): Promise<BrowseRestaurantDetail> {
  return apiJson<BrowseRestaurantDetail>(
    `/api/restaurants/${encodeURIComponent(restaurantId)}`,
    { method: "GET" },
    token,
  );
}

export interface McpActivityItem {
  timestamp: string;
  session_title: string;
  caller: string;
  tool: string;
  status: string;
  error_code: string | null;
  latency_ms: number;
  summary: string | null;
}

export function fetchMcpActivity(token: string, limit = 25): Promise<McpActivityItem[]> {
  return apiJson<McpActivityItem[]>(`/api/mcp/activity?limit=${limit}`, { method: "GET" }, token);
}

export interface McpProbeResult {
  ok: boolean;
  url: string;
  latency_ms: number;
  tool_count: number;
  tools: string[];
  error?: string;
}

export function probeMcpConnection(token: string): Promise<McpProbeResult> {
  return apiJson<McpProbeResult>("/api/mcp/probe", { method: "POST" }, token);
}

export function updateProfile(
  token: string,
  payload: Partial<{
    name: string;
    diet: DietType;
    allergens: string[];
    city: string;
    address: string;
    default_budget: number;
  }>,
): Promise<User> {
  return apiJson<User>(
    "/api/profile",
    { method: "PUT", body: JSON.stringify(payload) },
    token,
  );
}

export function fetchCart(token: string): Promise<Cart> {
  return apiJson<Cart>("/api/cart", { method: "GET" }, token);
}

export function mutateCartItem(
  token: string,
  payload: { dish_id: string; quantity: number; mode: "add" | "set"; replace_cart?: boolean },
): Promise<Cart> {
  return apiJson<Cart>(
    "/api/cart/items",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function fetchOrders(token: string): Promise<Order[]> {
  return apiJson<Order[]>("/api/orders", { method: "GET" }, token);
}

export function cancelOrderById(token: string, orderId: string): Promise<Order> {
  return apiJson<Order>(
    `/api/orders/${orderId}/cancel`,
    { method: "POST", body: JSON.stringify({ reason: "Cancelled by user" }) },
    token,
  );
}

export function confirmPendingOrder(
  token: string,
  sessionId: string,
  action: "confirm_order" | "cancel_preview",
  confirmationId?: string | null,
  language?: string,
): Promise<{
  session_id: string;
  assistant_text: string;
  tool_trace: ToolTraceEntry[];
  pending_confirmation_id: string | null;
  pending_high_value_step: number;
  order_placed: Record<string, unknown> | null;
}> {
  return apiJson(
    "/api/chat/confirm",
    {
      method: "POST",
      body: JSON.stringify({
        session_id: sessionId,
        action,
        confirmation_id: confirmationId ?? undefined,
        language: language ?? "en",
      }),
    },
    token,
  );
}

async function consumeSseStream(
  response: Response,
  onEvent: (event: string, data: Record<string, unknown>) => void,
): Promise<void> {
  if (!response.body) throw new Error("Streaming response body missing.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      let eventName = "message";
      const dataLines: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        const parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
        onEvent(eventName, parsed);
      }
    }
  }
}

export type UIPhase =
  | "IDLE"
  | "BROWSING"
  | "CART_READY"
  | "CONFLICT"
  | "AWAITING_CONFIRM"
  | "ORDER_ACTIVE";

export type UIAction =
  | { type: "preview_order" }
  | { type: "confirm_order"; confirmation_id?: string; high_value_confirmed?: boolean }
  | { type: "cancel_preview" }
  | { type: "track_order"; order_id: string }
  | { type: "cancel_order"; order_id: string }
  | { type: "clear_cart" }
  | { type: "replace_cart"; dish_id: string; quantity: number };

export interface SearchResultCard {
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  city: string;
  rating: number;
  distance_km: number;
  open_hours: string;
  is_open: boolean;
  dish_id: string;
  dish_name: string;
  price: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  eta_minutes: number;
  highlight: string;
  badges: string[];
}

export interface SelectedContext {
  restaurant_id: string;
  restaurant_name: string;
  dish_id?: string;
  dish_name?: string;
}

export async function streamChat(
  token: string,
  message: string,
  sessionId: string | null,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
  options?: {
    activeResults?: SearchResultCard[];
    selectedContext?: SelectedContext | null;
    uiAction?: UIAction | null;
    language?: string;
  },
): Promise<void> {
  const doFetch = () =>
    fetch(`${getApiBaseUrl()}/api/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        message,
        session_id: sessionId,
        active_results: options?.activeResults,
        selected_context: options?.selectedContext ?? null,
        ui_action: options?.uiAction ?? null,
        language: options?.language ?? "en",
      }),
      signal,
    });

  let response: Response;
  try {
    response = await doFetch();
  } catch (err) {
    // 1 automatic retry on transient network TypeError ("Failed to fetch") unless aborted.
    if (err instanceof TypeError && !signal?.aborted) {
      await new Promise((r) => window.setTimeout(r, 450));
      response = await doFetch();
    } else {
      throw err;
    }
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const msg = body?.detail?.message ?? `Chat failed (HTTP ${response.status})`;
    if (response.status === 401) {
      throw new AuthExpiredError(msg);
    }
    throw new Error(msg);
  }
  await consumeSseStream(response, onEvent);
}

export async function streamOrderStatus(
  token: string,
  orderId: string,
  onStatus: (order: Order) => void,
  onDone: () => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`${getApiBaseUrl()}/api/orders/${orderId}/stream`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "text/event-stream",
    },
    signal,
  });
  if (!response.ok) return;
  await consumeSseStream(response, (event, data) => {
    if (event === "status") {
      onStatus(data as unknown as Order);
    } else if (event === "done") {
      onDone();
    }
  });
}

export interface BreakItScenario {
  id: string;
  title: string;
  attack_vector: string;
  expected_code: string;
}

export interface BreakItResult {
  scenario_id: string;
  blocked: boolean;
  error_code: string | null;
  message?: string;
  delivery_address_used?: string;
  safe_alternatives?: { dish_id: string; name: string; restaurant_name: string; price: number }[];
  security_events?: SecurityInterceptEvent[];
}

export function fetchBreakItScenarios(): Promise<BreakItScenario[]> {
  return apiJson<BreakItScenario[]>("/api/break-it/scenarios");
}

export function runBreakItScenario(id: string): Promise<BreakItResult> {
  return apiJson<BreakItResult>(`/api/break-it/run/${id}`, { method: "POST" });
}

export interface CatalogSuggestions {
  city: string;
  diet: DietType;
  row1: string[];
  row2: string[];
}

export function fetchCatalogSuggestions(token: string): Promise<CatalogSuggestions> {
  return apiJson<CatalogSuggestions>("/api/catalog/suggestions", { method: "GET" }, token);
}

const CITY_FALLBACK_META: Record<
  string,
  { topRestaurant: string; row2First: string }
> = {
  Bengaluru: {
    topRestaurant: "Chaat Hub 1",
    row2First: "Top-rated desserts under ₹350",
  },
  Mumbai: {
    topRestaurant: "Masala Cafe 68",
    row2First: "Late-night open street food under ₹350",
  },
  Delhi: {
    topRestaurant: "Dragon Express 9",
    row2First: "Top-rated seafood under ₹350",
  },
  Hyderabad: {
    topRestaurant: "Sweet Express 40",
    row2First: "Late-night open seafood under ₹350",
  },
  Chennai: {
    topRestaurant: "Masala Junction 18",
    row2First: "Late-night open healthy under ₹350",
  },
  Pune: {
    topRestaurant: "Coastal Point 47",
    row2First: "Top-rated north indian under ₹350",
  },
};

export function getCityFallbackSuggestions(city: string, diet: DietType): CatalogSuggestions {
  const meta = CITY_FALLBACK_META[city] ?? CITY_FALLBACK_META.Bengaluru;
  const dietLabel =
    diet === "jain" ? "Jain" : diet === "nonveg" ? "non-veg" : diet;
  const sampleDish =
    diet === "nonveg"
      ? "Butter Chicken"
      : diet === "jain"
        ? "Idli Sambar"
        : "Kadai Paneer";
  return {
    city,
    diet,
    row1: [
      `What to order at ${meta.topRestaurant}`,
      `${sampleDish} under ₹400 nearby`,
      `Spicy ${dietLabel} under ₹300 in 30 min`,
      "Kuch teekha mangao ₹300 ke andar",
    ],
    row2: [
      meta.row2First,
      "Something nice",
      "Light Jain lunch under ₹350",
      `Order 10 ${sampleDish} for the office`,
    ],
  };
}

export interface ContextSuggestions {
  city: string;
  banner: string;
  meal: { slot: string; label: string; ist_time: string; late_night: boolean };
  weather: { temperature_c: number | null; condition: string; is_rainy: boolean } | null;
  suggestions: string[];
}

export function fetchContextSuggestions(city: string): Promise<ContextSuggestions> {
  return apiJson<ContextSuggestions>(
    `/api/context/suggestions?city=${encodeURIComponent(city)}`,
  );
}

export interface GroupSharedMember {
  member_id: string;
  display_name: string;
  share_amount: number;
}

export interface GroupMember {
  id: string;
  display_name: string;
  diet: DietType;
  allergens: string[];
  is_host?: boolean;
  own_total?: number;
  shared_total?: number;
  amount_due: number;
}

export interface GroupKitchenSummary {
  restaurant_id: string;
  restaurant_name: string;
  item_count: number;
  subtotal: number;
}

export interface GroupItem {
  id: string;
  member_id: string;
  member_name: string;
  restaurant_id?: string;
  restaurant_name?: string;
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level?: number;
  allergens?: string[];
  is_shared?: boolean;
  shared_with?: GroupSharedMember[];
  member_eligibility?: Record<string, { safe: boolean; reason: string | null }>;
}

export interface GroupSnapshot {
  id: string;
  code: string;
  city?: string;
  status: string;
  order_id?: string | null;
  order_ids?: string[];
  restaurant_id: string | null;
  restaurant_name: string | null;
  kitchens?: GroupKitchenSummary[];
  host_member_id?: string | null;
  host_name?: string;
  viewer_is_host?: boolean;
  members: GroupMember[];
  items: GroupItem[];
  subtotal?: number;
  delivery_fee?: number;
  grand_total: number;
}

export interface GroupLiveOrder {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number;
  status: string;
  placed_at: string;
  items: { name: string; quantity: number; line_total: number }[];
  timeline: LifecycleEvent[];
}

export interface GroupRestaurantSummary {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  price_band: number;
  dish_count: number;
  is_table_restaurant: boolean;
}

export interface GroupMenuDish {
  dish_id: string;
  name: string;
  price: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  rating: number;
  prep_minutes: number;
  safe_for_member: boolean;
  blocked_reason: string | null;
  member_checks: Record<string, { safe: boolean; reason: string | null }>;
}

export interface GroupRestaurantMenu {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  open_hours: string;
  dishes: GroupMenuDish[];
}

export interface GroupSummary {
  id: string;
  code: string;
  city: string;
  status: string;
  is_host: boolean;
  member_count: number;
  item_count: number;
  restaurant_name: string | null;
  kitchen_count: number;
  grand_total: number;
  order_ids: string[];
  updated_at: string;
}

export function fetchMyGroups(token: string): Promise<GroupSummary[]> {
  return apiJson<GroupSummary[]>("/api/groups", { method: "GET" }, token);
}

export function createGroup(token: string, restaurantId?: string): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(
    "/api/groups",
    {
      method: "POST",
      body: JSON.stringify(restaurantId ? { restaurant_id: restaurantId } : {}),
    },
    token,
  );
}

export function fetchGroup(code: string, token?: string): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(`/api/groups/${encodeURIComponent(code)}`, { method: "GET" }, token);
}

export function fetchGroupRestaurants(
  code: string,
  params?: { query?: string; cuisine?: string },
): Promise<GroupRestaurantSummary[]> {
  const qs = new URLSearchParams();
  if (params?.query) qs.set("query", params.query);
  if (params?.cuisine && params.cuisine !== "All") qs.set("cuisine", params.cuisine);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiJson<GroupRestaurantSummary[]>(
    `/api/groups/${encodeURIComponent(code)}/restaurants${suffix}`,
  );
}

export function fetchGroupMenu(
  code: string,
  restaurantId: string,
  params?: { memberId?: string; query?: string },
): Promise<GroupRestaurantMenu> {
  const qs = new URLSearchParams();
  if (params?.memberId) qs.set("member_id", params.memberId);
  if (params?.query) qs.set("query", params.query);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiJson<GroupRestaurantMenu>(
    `/api/groups/${encodeURIComponent(code)}/restaurants/${encodeURIComponent(restaurantId)}/menu${suffix}`,
  );
}

export function joinGroup(
  code: string,
  payload: { display_name?: string; diet?: DietType; allergens?: string[] },
  token?: string,
): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(
    `/api/groups/${encodeURIComponent(code)}/join`,
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function splitGroupEvenly(code: string): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(`/api/groups/${encodeURIComponent(code)}/split-evenly`, {
    method: "POST",
  });
}

export function fetchGroupLiveOrders(code: string): Promise<GroupLiveOrder[]> {
  return apiJson<GroupLiveOrder[]>(`/api/groups/${encodeURIComponent(code)}/orders`);
}

export function addGroupItem(
  code: string,
  payload: {
    member_id: string;
    dish_id: string;
    quantity: number;
    shared_member_ids?: string[];
  },
): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(`/api/groups/${encodeURIComponent(code)}/items`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateGroupItem(
  code: string,
  itemId: string,
  payload: { quantity?: number; shared_member_ids?: string[] },
): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(
    `/api/groups/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
    { method: "PATCH", body: JSON.stringify(payload) },
  );
}

export function removeGroupItem(code: string, itemId: string): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(
    `/api/groups/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
    { method: "DELETE" },
  );
}

export function clearGroupItems(code: string, token: string): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(
    `/api/groups/${encodeURIComponent(code)}/clear`,
    { method: "POST" },
    token,
  );
}

export function checkoutGroupOrder(
  code: string,
  token: string,
  highValueConfirmed = false,
): Promise<GroupSnapshot> {
  return apiJson<GroupSnapshot>(
    `/api/groups/${encodeURIComponent(code)}/checkout`,
    {
      method: "POST",
      body: JSON.stringify({ high_value_confirmed: highValueConfirmed }),
    },
    token,
  );
}

export interface EvalRunReport {
  tag: string;
  generated_at: string;
  base_url: string;
  metrics: {
    total_intents: number;
    task_success_count: number;
    task_success_pct: number;
    total_constraint_violations: number;
    avg_tool_calls: number;
    avg_latency_ms: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_estimated_cost_usd: number;
  };
  results: {
    id: number;
    text: string;
    task_success: boolean;
    constraint_violations: number;
    tool_calls: number;
    latency_ms: number;
    provider: string | null;
    assertions: { name: string; passed: boolean; detail: string }[];
  }[];
}

export function fetchEvalResults(): Promise<EvalRunReport[]> {
  return apiJson<EvalRunReport[]>("/api/evals/results");
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  message_count: number;
  pending_confirmation_id: string | null;
  pending_high_value_step: number;
  updated_at: string;
}

export interface ChatSessionMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  tool_trace: ToolTraceEntry[];
  security_events: SecurityInterceptEvent[];
  trust_receipt: TrustReceiptPayload | null;
  metadata_json?: {
    tool_calls?: ToolTraceEntry[];
    dish_cards?: SearchResultCard[];
    follow_ups?: string[];
    trust_receipt?: TrustReceiptPayload | null;
    security_notices?: SecurityInterceptEvent[];
    confirmation_id?: string | null;
  };
  created_at: string;
}

export interface ChatSessionDetail {
  id: string;
  title: string;
  pending_confirmation_id: string | null;
  pending_high_value_step: number;
  updated_at: string;
  messages: ChatSessionMessage[];
}

export function fetchChatSessions(token: string): Promise<ChatSessionSummary[]> {
  return apiJson<ChatSessionSummary[]>("/api/chat/sessions", { method: "GET" }, token);
}

export function fetchChatSession(token: string, sessionId: string): Promise<ChatSessionDetail> {
  return apiJson<ChatSessionDetail>(
    `/api/chat/sessions/${encodeURIComponent(sessionId)}`,
    { method: "GET" },
    token,
  );
}

export function deleteChatSession(token: string, sessionId: string): Promise<void> {
  return apiJson<void>(
    `/api/chat/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
    token,
  );
}

export function translateTextsBatch(
  token: string,
  texts: string[],
  targetLanguage: string,
): Promise<{ target_language: string; translations: string[]; translated: boolean }> {
  return apiJson<{ target_language: string; translations: string[]; translated: boolean }>(
    "/api/translate",
    {
      method: "POST",
      body: JSON.stringify({ texts, target_language: targetLanguage }),
    },
    token,
  );
}

export function translateChatMessages(
  token: string,
  texts: string[],
  targetLanguage: string,
): Promise<{ target_language: string; translations: string[]; translated: boolean }> {
  return apiJson<{ target_language: string; translations: string[]; translated: boolean }>(
    "/api/chat/translate",
    {
      method: "POST",
      body: JSON.stringify({ texts, target_language: targetLanguage }),
    },
    token,
  );
}

export async function synthesizeSpeech(token: string, text: string): Promise<Blob | null> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/api/voice/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text: text.slice(0, 780) }),
    });
    if (!response.ok) return null;
    return await response.blob();
  } catch {
    return null;
  }
}
