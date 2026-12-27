import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  History,
  Link2,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import AppHeader from "../components/AppHeader";
import CuisineDotIcon from "../components/CuisineDotIcon";
import GroupTableDotMatrix, { MicroDotBadge } from "../components/GroupTableDotMatrix";
import LiquidGlassButton from "../components/LiquidGlassButton";
import OrderStageDotMatrix from "../components/OrderStageDotMatrix";
import {
  ALLERGENS,
  DIETS,
  addGroupItem,
  checkoutGroupOrder,
  clearGroupItems,
  createGroup,
  fetchGroup,
  fetchGroupLiveOrders,
  fetchGroupMenu,
  fetchGroupRestaurants,
  fetchMyGroups,
  getApiBaseUrl,
  joinGroup,
  removeGroupItem,
  splitGroupEvenly,
  updateGroupItem,
  type DietType,
  type GroupItem,
  type GroupLiveOrder,
  type GroupMenuDish,
  type GroupRestaurantMenu,
  type GroupRestaurantSummary,
  type GroupSnapshot,
  type GroupSummary,
  type StoredAuth,
} from "../lib/api";

interface Props {
  codeFromRoute: string | null;
  auth: StoredAuth | null;
  onGuestLogin?: () => Promise<void>;
  onNavigate: (path: string) => void;
}

const DIET_LABELS: Record<DietType, string> = {
  veg: "Veg",
  jain: "Jain",
  eggetarian: "Egg",
  nonveg: "Non-veg",
};

const ALLERGEN_LABELS: Record<string, string> = {
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  peanut: "Peanut",
  tree_nut: "Tree nut",
  egg: "Egg",
  shellfish: "Shellfish",
};

function humanAllergen(key: string): string {
  return ALLERGEN_LABELS[key] ?? key.replace(/_/g, " ");
}

function humanStatus(status: string): string {
  switch (status) {
    case "PLACED":
      return "Order placed";
    case "ACCEPTED":
      return "Kitchen accepted";
    case "PREPARING":
      return "Preparing";
    case "OUT_FOR_DELIVERY":
      return "On the way";
    case "DELIVERED":
      return "Delivered";
    case "CANCELLED":
      return "Cancelled";
    default:
      return status.replace(/_/g, " ");
  }
}

function spiceLabel(level: number): string {
  if (level <= 1) return "Mild";
  if (level === 2) return "Medium";
  if (level === 3) return "Spicy";
  return "Very spicy";
}

function dietDotColor(vegType: "veg" | "egg" | "nonveg"): string {
  if (vegType === "veg") return "bg-emerald-400";
  if (vegType === "egg") return "bg-amber-400";
  return "bg-red-400";
}

function shortenReason(reason: string | null | undefined): string {
  if (!reason) return "Not suitable for this diet";
  const cleaned = reason
    .replace(/^Blocked for [^:]+:\s*/i, "")
    .replace(/^Not safe for [^:]+:\s*/i, "")
    .replace(/^Can't split with [^:]+:\s*/i, "")
    .replace(/\s*\([RD]\d{3,5}\)/g, "")
    .trim();
  if (cleaned.length <= 44) return cleaned;
  return `${cleaned.slice(0, 42)}…`;
}

function splitPreview(total: number, count: number): number {
  if (count <= 0) return total;
  return Math.round(total / count);
}

export default function GroupOrderPage({
  codeFromRoute,
  auth,
  onGuestLogin,
  onNavigate,
}: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const [group, setGroup] = useState<GroupSnapshot | null>(null);
  const [groupHistory, setGroupHistory] = useState<GroupSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyPos, setHistoryPos] = useState<{ top: number; right: number; isMobile: boolean }>({
    top: 112,
    right: 24,
    isMobile: false,
  });
  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const [liveOrders, setLiveOrders] = useState<GroupLiveOrder[]>([]);
  const [liveConnected, setLiveConnected] = useState(false);

  // Join / Add friend form state
  const [joinCode, setJoinCode] = useState(codeFromRoute ?? "");
  const [displayName, setDisplayName] = useState("");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [showCustomJoinFields, setShowCustomJoinFields] = useState(false);
  const [showAddFriend, setShowAddFriend] = useState(false);

  // Who is currently acting/ordering on this device
  const [activeMemberId, setActiveMemberId] = useState("");
  const [addMode, setAddMode] = useState<"solo" | "split_all">("solo");

  // Menu picker state (multi-kitchen browsing NEVER clears the table!)
  const [kitchens, setKitchens] = useState<GroupRestaurantSummary[]>([]);
  const [kitchenQuery, setKitchenQuery] = useState("");
  const [selectedKitchenId, setSelectedKitchenId] = useState<string | null>(null);
  const [menu, setMenu] = useState<GroupRestaurantMenu | null>(null);
  const [dishQuery, setDishQuery] = useState("");
  const [spiceFilter, setSpiceFilter] = useState<"all" | "mild" | "medium" | "spicy">("all");
  const [loadingMenu, setLoadingMenu] = useState(false);

  // Split ("contri") pickers
  const [openSplitDishId, setOpenSplitDishId] = useState<string | null>(null);
  const [splitSelection, setSplitSelection] = useState<string[]>([]);
  const [expandedItemSplitId, setExpandedItemSplitId] = useState<string | null>(null);

  // Checkout confirmation state
  const [confirmStep, setConfirmStep] = useState<0 | 1 | 2>(0);
  const [busy, setBusy] = useState(false);
  const [copiedType, setCopiedType] = useState<"code" | "link" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const trackerRef = useRef<HTMLDivElement | null>(null);

  const rememberKey = (code: string) => `twiggy_group_me_${code.toUpperCase()}`;

  const pickDefaultMember = useCallback((snap: GroupSnapshot, currentId: string) => {
    if (currentId && snap.members.some((m) => m.id === currentId)) return currentId;
    try {
      const saved = sessionStorage.getItem(rememberKey(snap.code));
      if (saved && snap.members.some((m) => m.id === saved)) return saved;
    } catch {
      // ignore storage errors
    }
    if (snap.viewer_is_host && snap.host_member_id) return snap.host_member_id;
    return snap.members[0]?.id ?? "";
  }, []);

  const loadRoom = useCallback(
    async (code: string) => {
      try {
        const snap = await fetchGroup(code, auth?.token);
        setGroup(snap);
        setActiveMemberId((cur) => pickDefaultMember(snap, cur));
        if (snap.restaurant_id) {
          setSelectedKitchenId((cur) => cur ?? snap.restaurant_id);
        }
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not open this table.");
      }
    },
    [auth?.token, pickDefaultMember],
  );

  const refreshHistory = useCallback(async () => {
    if (!auth?.token) {
      setGroupHistory([]);
      return;
    }
    try {
      const list = await fetchMyGroups(auth.token);
      setGroupHistory(list);
    } catch {
      // Keep existing history quietly
    }
  }, [auth?.token]);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory, group?.code, group?.status]);

  const openHistoryPopover = () => {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    const rect = historyBtnRef.current?.getBoundingClientRect();
    const isMobile = window.innerWidth < 640;
    setHistoryPos({
      top: rect ? rect.bottom + 8 : 112,
      right: rect ? Math.max(16, window.innerWidth - rect.right) : 16,
      isMobile,
    });
    setHistoryOpen(true);
    void refreshHistory();
  };

  useEffect(() => {
    if (codeFromRoute) {
      void loadRoom(codeFromRoute);
    } else {
      setGroup(null);
      setLiveOrders([]);
      setSelectedKitchenId(null);
      setMenu(null);
    }
  }, [codeFromRoute, loadRoom]);

  // Live SSE sync so friends joining, adding, or splitting appear automatically on every device.
  useEffect(() => {
    if (!group?.code) {
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
      setLiveConnected(false);
      return;
    }
    const url = `${getApiBaseUrl()}/api/groups/${encodeURIComponent(group.code)}/stream`;
    const es = new EventSource(url);
    eventSourceRef.current = es;

    es.onopen = () => setLiveConnected(true);
    es.onerror = () => setLiveConnected(false);
    es.addEventListener("group", (evt) => {
      try {
        const snap = JSON.parse((evt as MessageEvent).data) as GroupSnapshot;
        setLiveConnected(true);
        setGroup((prev) => ({
          ...snap,
          viewer_is_host:
            prev && prev.code === snap.code ? prev.viewer_is_host : snap.viewer_is_host,
        }));
        setActiveMemberId((cur) => pickDefaultMember(snap, cur));
      } catch {
        // Ignore malformed SSE frame
      }
    });

    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, [group?.code, pickDefaultMember]);

  // Inline live order tracker polling directly inside this Group Order page (no redirect!).
  useEffect(() => {
    if (!group?.code || group.status !== "ordered") {
      setLiveOrders([]);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const list = await fetchGroupLiveOrders(group.code);
        if (cancelled) return;
        setLiveOrders(list);
        const stillRunning = list.some(
          (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED",
        );
        if (stillRunning) {
          timer = window.setTimeout(() => void poll(), 4000);
        }
      } catch {
        if (!cancelled) {
          timer = window.setTimeout(() => void poll(), 6000);
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [group?.code, group?.status]);

  // Always load open kitchens while the table is open so users can switch freely & keep items!
  useEffect(() => {
    if (!group?.code || group.status !== "open") return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await fetchGroupRestaurants(group.code, {
          query: kitchenQuery.trim() || undefined,
        });
        if (!cancelled) setKitchens(list);
      } catch {
        // keep last list quietly
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [group?.code, group?.status, group?.items.length, kitchenQuery]);

  // Load selected kitchen's menu annotated with safety checks for the active member.
  useEffect(() => {
    if (!group?.code || !selectedKitchenId || group.status !== "open") {
      setMenu(null);
      return;
    }
    let cancelled = false;
    setLoadingMenu(true);
    void (async () => {
      try {
        const resp = await fetchGroupMenu(group.code, selectedKitchenId, {
          memberId: activeMemberId || undefined,
        });
        if (!cancelled) setMenu(resp);
      } catch {
        if (!cancelled) setMenu(null);
      } finally {
        if (!cancelled) setLoadingMenu(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [group?.code, group?.status, selectedKitchenId, activeMemberId, group?.members.length]);

  const activeMember = useMemo(
    () => group?.members.find((m) => m.id === activeMemberId) ?? null,
    [group?.members, activeMemberId],
  );

  const filteredDishes = useMemo(() => {
    if (!menu) return [];
    const q = dishQuery.trim().toLowerCase();
    return menu.dishes.filter((d) => {
      if (q && !d.name.toLowerCase().includes(q)) return false;
      if (spiceFilter === "mild" && d.spice_level > 1) return false;
      if (spiceFilter === "medium" && d.spice_level !== 2) return false;
      if (spiceFilter === "spicy" && d.spice_level < 3) return false;
      return true;
    });
  }, [menu, dishQuery, spiceFilter]);

  const selectActiveMember = (memberId: string) => {
    setActiveMemberId(memberId);
    setOpenSplitDishId(null);
    if (group?.code) {
      try {
        sessionStorage.setItem(rememberKey(group.code), memberId);
      } catch {
        // ignore
      }
    }
  };

  const applySnapshot = (snap: GroupSnapshot) => {
    setGroup((prev) => ({
      ...snap,
      viewer_is_host:
        prev && prev.code === snap.code
          ? Boolean(snap.viewer_is_host || prev.viewer_is_host)
          : snap.viewer_is_host,
    }));
  };

  const handleCopy = async (kind: "code" | "link") => {
    if (!group) return;
    const text =
      kind === "code" ? group.code : `${window.location.origin}/group/${group.code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 1800);
    } catch {
      setError(`Could not copy automatically. Share this code: ${group.code}`);
    }
  };

  const handleCreate = async () => {
    if (!auth) {
      setError("Sign in (or tap Try as Guest) to start a group order.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const snap = await createGroup(auth.token);
      setGroup(snap);
      const firstId = snap.members[0]?.id ?? "";
      setActiveMemberId(firstId);
      setMessage(`Table ${snap.code} is ready! Share the invite link with your friends.`);
      onNavigate(`/group/${snap.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the group order.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: FormEvent, isAddFriendForm = false) => {
    e.preventDefault();
    const targetCode = (group?.code ?? joinCode).trim().toUpperCase();
    if (!targetCode) return;

    const useProfileDirectly = Boolean(auth && !isAddFriendForm && !showCustomJoinFields);
    if (!useProfileDirectly && !displayName.trim()) {
      setError("Enter your name to join this table.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const snap = await joinGroup(
        targetCode,
        useProfileDirectly
          ? {}
          : {
              display_name: displayName.trim(),
              diet,
              allergens,
            },
        !isAddFriendForm && auth ? auth.token : undefined,
      );
      applySnapshot(snap);
      const me = useProfileDirectly
        ? snap.members.find(
            (m) => m.display_name.toLowerCase() === (auth?.user.name ?? "").toLowerCase(),
          ) ?? snap.members[snap.members.length - 1]
        : snap.members[snap.members.length - 1];
      if (me) {
        setActiveMemberId(me.id);
        try {
          sessionStorage.setItem(rememberKey(snap.code), me.id);
        } catch {
          // ignore
        }
      }
      setDisplayName("");
      setAllergens([]);
      setShowAddFriend(false);
      setShowCustomJoinFields(false);
      setMessage(`${me?.display_name ?? "You"} joined Table ${snap.code}!`);
      if (!codeFromRoute) onNavigate(`/group/${snap.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't join that table.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddDish = async (dish: GroupMenuDish, sharedIds?: string[]) => {
    if (!group || !activeMember) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      let participants = sharedIds && sharedIds.length > 0 ? sharedIds : [activeMember.id];
      if (!sharedIds && addMode === "split_all" && group.members.length >= 2) {
        const eligible = group.members
          .filter((m) => dish.member_checks[m.id]?.safe !== false)
          .map((m) => m.id);
        if (eligible.length > 0) {
          participants = eligible;
        }
      }
      const snap = await addGroupItem(group.code, {
        member_id: activeMember.id,
        dish_id: dish.dish_id,
        quantity: 1,
        shared_member_ids: participants,
      });
      applySnapshot(snap);
      setOpenSplitDishId(null);
      setSplitSelection([]);
      setConfirmStep(0);
      setMessage(
        participants.length > 1
          ? `Added ${dish.name} split ${participants.length} ways.`
          : `Added ${dish.name} for ${activeMember.display_name}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "That dish isn't safe for someone selected.");
    } finally {
      setBusy(false);
    }
  };

  const handleSplitAllEvenly = async () => {
    if (!group) return;
    setBusy(true);
    setError(null);
    try {
      const snap = await splitGroupEvenly(group.code);
      applySnapshot(snap);
      setMessage("Split every dish evenly across everyone who can safely eat it!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not split the bill right now.");
    } finally {
      setBusy(false);
    }
  };

  const openSplitPicker = (dish: GroupMenuDish) => {
    if (!group || !activeMember) return;
    if (openSplitDishId === dish.dish_id) {
      setOpenSplitDishId(null);
      return;
    }
    const defaultIds = group.members
      .filter((m) => dish.member_checks[m.id]?.safe !== false)
      .map((m) => m.id);
    setSplitSelection(defaultIds.length > 0 ? defaultIds : [activeMember.id]);
    setOpenSplitDishId(dish.dish_id);
  };

  const handleToggleSplitMember = async (item: GroupItem, memberId: string) => {
    if (!group) return;
    const current = (item.shared_with ?? []).map((s) => s.member_id);
    const next = current.includes(memberId)
      ? current.filter((id) => id !== memberId)
      : [...current, memberId];
    if (next.length === 0) {
      setError("At least one person needs to pay for this dish — tap the trash icon to remove it.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const snap = await updateGroupItem(group.code, item.id, { shared_member_ids: next });
      applySnapshot(snap);
      setConfirmStep(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That friend can't safely share this dish.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangeQty = async (item: GroupItem, delta: number) => {
    if (!group) return;
    const nextQty = item.quantity + delta;
    setBusy(true);
    setError(null);
    try {
      const snap =
        nextQty <= 0
          ? await removeGroupItem(group.code, item.id)
          : await updateGroupItem(group.code, item.id, { quantity: nextQty });
      applySnapshot(snap);
      setConfirmStep(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update quantity.");
    } finally {
      setBusy(false);
    }
  };

  const handleClearTable = async () => {
    if (!group || !auth) return;
    setBusy(true);
    setError(null);
    try {
      const snap = await clearGroupItems(group.code, auth.token);
      applySnapshot(snap);
      setConfirmStep(0);
      setMessage("Cleared all dishes from the table.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear the table.");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async (secondConfirm = false) => {
    if (!group || !auth) return;
    if (!secondConfirm && group.grand_total > 2000 && confirmStep < 2) {
      setConfirmStep(2);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const snap = await checkoutGroupOrder(group.code, auth.token, secondConfirm);
      applySnapshot(snap);
      setConfirmStep(0);
      const count = snap.kitchens?.length ?? 1;
      setMessage(
        count > 1
          ? `Placed ${count} kitchen orders! Track them live below.`
          : `Order placed at ${snap.restaurant_name}! Track it live below.`,
      );
      window.setTimeout(() => {
        trackerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 150);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not place the group order.";
      if (/over ₹2,000/i.test(msg)) {
        setConfirmStep(2);
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const subtotal = group?.subtotal ?? group?.grand_total ?? 0;
  const deliveryFee = group?.delivery_fee ?? 0;
  const isHost = Boolean(group?.viewer_is_host);
  const isOrdered = group?.status === "ordered";
  const kitchenCount = group?.kitchens?.length ?? (group?.restaurant_id ? 1 : 0);

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader activeRoute="group" onNavigate={onNavigate} profile={auth?.user.profile} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:px-6">
        {/* Header */}
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                <GroupTableDotMatrix size="md" ordered={Boolean(group?.status === "ordered")} />
                Group order
              </h1>
              {group ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 font-mono text-xs font-semibold text-white">
                  Table {group.code}
                  {liveConnected ? (
                    <span className="ml-1 inline-flex items-center gap-1 font-sans text-[10px] font-medium text-emerald-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                      Live
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Order from one or more kitchens together. Everyone&apos;s diet and allergies are
              checked automatically.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {auth ? (
              <button
                ref={historyBtnRef}
                type="button"
                onClick={openHistoryPopover}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-white transition hover:border-[#FC8019]/45 hover:bg-white/[0.09]"
              >
                <History className="h-3.5 w-3.5 text-[#FC8019]" />
                History
                {groupHistory.length > 0 ? (
                  <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white/85">
                    {groupHistory.length}
                  </span>
                ) : null}
              </button>
            ) : null}
            {group ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy("code")}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-white transition hover:border-white/25 hover:bg-white/[0.09]"
                >
                  {copiedType === "code" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-white/70" />
                  )}
                  {copiedType === "code" ? "Code copied" : "Copy code"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy("link")}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_8px_22px_-8px_rgba(255,82,0,0.6)] transition hover:brightness-110"
                >
                  {copiedType === "link" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  {copiedType === "link" ? "Link copied!" : "Share invite link"}
                </button>
              </>
            ) : null}
          </div>
        </header>

        {/* Feedback banners */}
        {error ? (
          <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="cursor-pointer opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
        {message ? (
          <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage(null)}
              className="cursor-pointer opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {/* ENTRY SCREEN (No room open yet) */}
        {!group ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Start a new table */}
            <section className="glass-panel flex flex-col justify-between rounded-2xl p-6">
              <div>
                <div className="flex items-center gap-4">
                  <GroupTableDotMatrix size="lg" />
                  <div>
                    <h2 className="text-lg font-semibold text-white">Start a new table</h2>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                      Friends join with a code, order from any kitchen, split dishes cleanly, and
                      track live together.
                    </p>
                  </div>
                </div>

                {auth ? (
                  <div className="mt-5 rounded-2xl border border-white/[0.08] bg-black/30 px-4 py-3">
                    <p className="text-xs text-white/55">
                      Hosting as{" "}
                      <span className="ml-1 text-sm font-semibold text-white">{auth.user.name}</span>
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <MicroDotBadge
                        kind={auth.user.profile.diet}
                        label={DIET_LABELS[auth.user.profile.diet]}
                      />
                      {auth.user.profile.allergens.map((a) => (
                        <MicroDotBadge
                          key={a}
                          kind="allergy"
                          label={`No ${humanAllergen(a)}`}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-amber-200/80">
                    You&apos;re not signed in yet — try as a guest to host right away.
                  </p>
                )}
              </div>

              <div className="mt-6 flex flex-wrap gap-2.5">
                {auth ? (
                  <LiquidGlassButton
                    shape="pill"
                    variant="brand"
                    disabled={busy}
                    onClick={() => void handleCreate()}
                    className="w-full sm:w-auto"
                  >
                    <span className="inline-flex items-center gap-2 px-2 py-0.5 text-sm font-semibold text-white">
                      <Plus className="h-4 w-4 text-[#FFB067]" />
                      Start a group order
                    </span>
                  </LiquidGlassButton>
                ) : (
                  <>
                    {onGuestLogin ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onGuestLogin()}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_-8px_rgba(255,82,0,0.65)] transition hover:brightness-110"
                      >
                        Try as Guest
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onNavigate("/")}
                      className="cursor-pointer rounded-full border border-white/15 bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-white hover:bg-white/[0.1]"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </section>

            {/* Join a friend's table — code-only when signed in! */}
            <section className="glass-panel rounded-2xl p-6">
              <h2 className="text-lg font-semibold text-white">Join a friend&apos;s table</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {auth && !showCustomJoinFields
                  ? "Just enter the table code — we'll use your saved profile automatically."
                  : "Enter the table code and tell us what you eat so we can flag safe dishes for you."}
              </p>

              <form onSubmit={(e) => void handleJoin(e, false)} className="mt-4 space-y-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-white/70">
                    Table code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. TWG-4921"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    className="w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-2.5 font-mono text-sm uppercase text-white placeholder:font-sans placeholder:text-white/30"
                  />
                </div>

                {auth && !showCustomJoinFields ? (
                  <div className="rounded-2xl border border-white/[0.08] bg-black/30 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-white/55">
                        Joining as{" "}
                        <span className="ml-1 text-sm font-semibold text-white">
                          {auth.user.name}
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowCustomJoinFields(true)}
                        className="shrink-0 cursor-pointer text-[11px] text-[#FFB088] hover:underline"
                      >
                        Change
                      </button>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <MicroDotBadge
                        kind={auth.user.profile.diet}
                        label={DIET_LABELS[auth.user.profile.diet]}
                      />
                      {auth.user.profile.allergens.map((a) => (
                        <MicroDotBadge
                          key={a}
                          kind="allergy"
                          label={`No ${humanAllergen(a)}`}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-white/70">
                        Your name
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Priya"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-white/70">
                        What do you eat?
                      </label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {DIETS.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setDiet(d)}
                            className={`cursor-pointer rounded-xl border py-2 text-xs font-medium transition ${
                              diet === d
                                ? "border-[#FC8019]/70 bg-[#FC8019]/18 text-[#FFD1B3]"
                                : "border-white/10 bg-white/[0.04] text-[var(--text-muted)] hover:border-white/20"
                            }`}
                          >
                            {DIET_LABELS[d]}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-white/70">
                        Any allergies? <span className="text-white/35">(optional)</span>
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {ALLERGENS.map((item) => {
                          const active = allergens.includes(item);
                          return (
                            <button
                              key={item}
                              type="button"
                              onClick={() =>
                                setAllergens((prev) =>
                                  prev.includes(item)
                                    ? prev.filter((a) => a !== item)
                                    : [...prev, item],
                                )
                              }
                              className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition ${
                                active
                                  ? "border-red-400/50 bg-red-500/18 text-red-200"
                                  : "border-white/10 bg-white/[0.04] text-[var(--text-muted)] hover:border-white/20"
                              }`}
                            >
                              {humanAllergen(item)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {auth ? (
                      <button
                        type="button"
                        onClick={() => setShowCustomJoinFields(false)}
                        className="cursor-pointer text-[11px] text-white/55 hover:text-white"
                      >
                        ← Use my saved profile ({auth.user.name}) instead
                      </button>
                    ) : null}
                  </>
                )}

                <LiquidGlassButton
                  type="submit"
                  shape="pill"
                  variant="brand"
                  disabled={busy}
                  className="w-full"
                >
                  <span className="py-0.5 text-sm font-semibold text-white">Join table</span>
                </LiquidGlassButton>
              </form>
            </section>
          </div>
        ) : (
          /* INSIDE A LIVE TABLE */
          <div className="space-y-5">
            {/* People strip */}
            <section className="glass-panel rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-white/55">
                    People at this table ({group.members.length})
                  </span>
                  {activeMember && !isOrdered ? (
                    <span className="hidden rounded-full border border-[#FC8019]/35 bg-[#FC8019]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#FFD1B3] sm:inline-flex">
                      Ordering as {activeMember.display_name}
                    </span>
                  ) : null}
                </div>

                {!isOrdered ? (
                  <button
                    type="button"
                    onClick={() => setShowAddFriend((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition hover:border-[#FC8019]/40 hover:bg-white/[0.1]"
                  >
                    <UserPlus className="h-3.5 w-3.5 text-[#FC8019]" />
                    {showAddFriend ? "Close" : "Add a friend"}
                  </button>
                ) : null}
              </div>

              <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
                {group.members.map((m) => {
                  const selected = m.id === activeMemberId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => selectActiveMember(m.id)}
                      className={`shrink-0 cursor-pointer rounded-xl border px-3 py-2 text-left transition ${
                        selected
                          ? "border-[#FC8019]/65 bg-[#FC8019]/15"
                          : "border-white/[0.08] bg-black/25 hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-white">{m.display_name}</span>
                        {m.is_host ? (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] font-medium text-white/70">
                            Host
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>
                          {DIET_LABELS[m.diet]}
                          {m.allergens.length > 0
                            ? ` · No ${m.allergens.map(humanAllergen).join(", ")}`
                            : ""}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[#FFB088]">
                          ₹{m.amount_due}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {showAddFriend && !isOrdered ? (
                <form
                  onSubmit={(e) => void handleJoin(e, true)}
                  className="mt-4 grid grid-cols-1 gap-3 border-t border-white/10 pt-4 sm:grid-cols-2"
                >
                  <input
                    type="text"
                    required
                    placeholder="Friend's name (e.g. Rohan)"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/30"
                  />
                  <div className="grid grid-cols-4 gap-1.5">
                    {DIETS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDiet(d)}
                        className={`cursor-pointer rounded-xl border py-2 text-xs font-medium ${
                          diet === d
                            ? "border-[#FC8019]/70 bg-[#FC8019]/18 text-[#FFD1B3]"
                            : "border-white/10 bg-white/[0.04] text-[var(--text-muted)]"
                        }`}
                      >
                        {DIET_LABELS[d]}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
                    <span className="mr-1 text-[11px] text-white/50">Allergies:</span>
                    {ALLERGENS.map((item) => {
                      const active = allergens.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() =>
                            setAllergens((prev) =>
                              prev.includes(item)
                                ? prev.filter((a) => a !== item)
                                : [...prev, item],
                            )
                          }
                          className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] ${
                            active
                              ? "border-red-400/50 bg-red-500/18 text-red-200"
                              : "border-white/10 bg-white/[0.04] text-[var(--text-muted)]"
                          }`}
                        >
                          {humanAllergen(item)}
                        </button>
                      );
                    })}
                    <button
                      type="submit"
                      disabled={busy}
                      className="ml-auto cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-1.5 text-xs font-semibold text-white hover:brightness-110"
                    >
                      Add to table
                    </button>
                  </div>
                </form>
              ) : null}
            </section>

            {/* Ordered banner */}
            {isOrdered ? (
              <section className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" />
                    <div>
                      <h2 className="text-base font-semibold text-white">Group order placed!</h2>
                      <p className="mt-0.5 text-xs text-emerald-100/85">
                        {kitchenCount > 1
                          ? `${kitchenCount} kitchens are preparing your table's order.`
                          : `Ordered from ${group.restaurant_name}.`}{" "}
                        Live tracking is right below — and tagged{" "}
                        <span className="font-semibold text-white">Group</span> in Orders.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      trackerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                    className="cursor-pointer rounded-full bg-emerald-500 px-4 py-2 text-xs font-semibold text-black hover:bg-emerald-400"
                  >
                    Live tracker ↓
                  </button>
                </div>
              </section>
            ) : null}

            {/* Main 2-column workspace */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.18fr_0.82fr]">
              {/* LEFT: Kitchen & Visual Menu Picker OR Inline Live Order Tracker */}
              {!isOrdered ? (
                <section className="glass-panel rounded-2xl p-5">
                  {!selectedKitchenId ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="text-base font-semibold text-white">
                            Pick a kitchen in {group.city ?? "your city"}
                          </h2>
                          <p className="text-xs text-[var(--text-muted)]">
                            Add dishes from as many kitchens as you like — your table items stay
                            saved.
                          </p>
                        </div>
                      </div>

                      <div className="relative mt-4">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
                        <input
                          type="text"
                          placeholder="Search kitchens or dishes (e.g. biryani, dosa, dessert)…"
                          value={kitchenQuery}
                          onChange={(e) => setKitchenQuery(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#121215] py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-white/35 focus:border-[#FC8019]/50 focus:outline-none"
                        />
                      </div>

                      <div className="mt-4 grid max-h-[540px] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                        {kitchens.map((k) => (
                          <button
                            key={k.restaurant_id}
                            type="button"
                            onClick={() => {
                              setSelectedKitchenId(k.restaurant_id);
                              setDishQuery("");
                            }}
                            className={`flex cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition ${
                              k.is_table_restaurant
                                ? "border-[#FC8019]/40 bg-[#FC8019]/[0.07] hover:border-[#FC8019]/65"
                                : "border-white/[0.08] bg-[#121215] hover:border-[#FC8019]/40 hover:bg-[#17171c]"
                            }`}
                          >
                            <CuisineDotIcon cuisine={k.cuisine} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-sm font-semibold text-white">{k.name}</p>
                                {k.is_table_restaurant ? (
                                  <span className="shrink-0 rounded-full bg-[#FC8019]/20 px-1.5 py-0.5 text-[9px] font-semibold text-[#FFD1B3]">
                                    Added
                                  </span>
                                ) : null}
                              </div>
                              <p className="truncate text-xs text-[var(--text-muted)]">
                                {k.cuisine} · ★ {k.rating.toFixed(1)} · {k.dish_count} dishes
                              </p>
                            </div>
                          </button>
                        ))}
                        {kitchens.length === 0 ? (
                          <p className="col-span-full py-10 text-center text-xs text-[var(--text-muted)]">
                            No open kitchens matched your search.
                          </p>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Menu header */}
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-3.5">
                        <div className="flex items-center gap-3">
                          {menu ? <CuisineDotIcon cuisine={menu.cuisine} /> : null}
                          <div>
                            <h2 className="text-base font-semibold text-white">
                              {menu?.name ?? group.restaurant_name ?? "Loading menu…"}
                            </h2>
                            <p className="text-xs text-[var(--text-muted)]">
                              {menu ? `${menu.cuisine} · ★ ${menu.rating.toFixed(1)} · ` : ""}
                              {activeMember
                                ? `Showing what's safe for ${activeMember.display_name}`
                                : "Pick a person above"}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedKitchenId(null);
                            setMenu(null);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/[0.05] px-3 py-1.5 text-xs text-white/85 transition hover:border-[#FC8019]/45 hover:bg-white/[0.1]"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          All kitchens
                        </button>
                      </div>

                      {/* Dish search + Add Mode toggle + Spice filter */}
                      <div className="mt-3.5 space-y-2.5">
                        {group.members.length >= 2 && activeMember ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 text-xs">
                            <span className="text-[var(--text-muted)]">When tapping + Add:</span>
                            <div className="inline-flex rounded-full border border-white/10 bg-black/40 p-0.5">
                              <button
                                type="button"
                                onClick={() => setAddMode("solo")}
                                className={`cursor-pointer rounded-full px-3 py-1 text-[11px] font-medium transition ${
                                  addMode === "solo"
                                    ? "bg-white/12 text-white"
                                    : "text-white/55 hover:text-white"
                                }`}
                              >
                                Just {activeMember.display_name}
                              </button>
                              <button
                                type="button"
                                onClick={() => setAddMode("split_all")}
                                className={`cursor-pointer rounded-full px-3 py-1 text-[11px] font-medium transition ${
                                  addMode === "split_all"
                                    ? "bg-[#FC8019] text-white"
                                    : "text-white/55 hover:text-white"
                                }`}
                              >
                                Split with table
                              </button>
                            </div>
                          </div>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative min-w-[180px] flex-1">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
                            <input
                              type="text"
                              placeholder="Find a dish (paneer, biryani, dessert)…"
                              value={dishQuery}
                              onChange={(e) => setDishQuery(e.target.value)}
                              className="w-full rounded-xl border border-white/10 bg-[#121215] py-2 pl-8 pr-3 text-xs text-white placeholder:text-white/35 focus:border-[#FC8019]/50 focus:outline-none"
                            />
                          </div>
                          <div className="flex gap-1">
                            {(["all", "mild", "medium", "spicy"] as const).map((level) => (
                              <button
                                key={level}
                                type="button"
                                onClick={() => setSpiceFilter(level)}
                                className={`cursor-pointer rounded-full border px-2.5 py-1.5 text-[11px] capitalize transition ${
                                  spiceFilter === level
                                    ? "border-[#FC8019]/55 bg-[#FC8019]/15 text-[#FFD1B3]"
                                    : "border-white/10 bg-white/[0.03] text-[var(--text-muted)] hover:text-white"
                                }`}
                              >
                                {level}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Menu list */}
                      <div className="mt-3 max-h-[540px] divide-y divide-white/[0.07] overflow-y-auto pr-1">
                        {loadingMenu ? (
                          <p className="py-10 text-center text-xs text-[var(--text-muted)]">
                            Loading menu…
                          </p>
                        ) : filteredDishes.length === 0 ? (
                          <p className="py-10 text-center text-xs text-[var(--text-muted)]">
                            No dishes match that filter.
                          </p>
                        ) : (
                          filteredDishes.map((dish) => {
                            const splitOpen = openSplitDishId === dish.dish_id;
                            const perPerson = splitPreview(
                              dish.price,
                              Math.max(1, splitSelection.length),
                            );
                            const safeCount = group.members.filter(
                              (m) => dish.member_checks[m.id]?.safe !== false,
                            ).length;
                            return (
                              <div key={dish.dish_id} className="py-3">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span
                                        className={`h-2 w-2 shrink-0 rounded-full ${dietDotColor(dish.veg_type)}`}
                                        aria-hidden="true"
                                      />
                                      <span className="text-sm font-medium text-white">
                                        {dish.name}
                                      </span>
                                      {dish.jain_friendly ? (
                                        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                                          Jain
                                        </span>
                                      ) : null}
                                      <span className="text-[11px] text-white/45">
                                        {spiceLabel(dish.spice_level)}
                                      </span>
                                    </div>

                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                                      <span className="font-mono font-semibold tabular-nums text-white/90">
                                        ₹{dish.price}
                                      </span>
                                      {activeMember ? (
                                        dish.safe_for_member ? (
                                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300/90">
                                            <Check className="h-3 w-3" />
                                            Safe for {activeMember.display_name}
                                            {addMode === "split_all" && safeCount > 1
                                              ? ` · ~₹${splitPreview(dish.price, safeCount)} each`
                                              : ""}
                                          </span>
                                        ) : (
                                          <span className="text-[11px] text-red-300/90">
                                            Not for {activeMember.display_name} ·{" "}
                                            {shortenReason(dish.blocked_reason)}
                                          </span>
                                        )
                                      ) : null}
                                    </div>
                                  </div>

                                  {dish.safe_for_member && activeMember ? (
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {group.members.length >= 2 ? (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => openSplitPicker(dish)}
                                          className={`cursor-pointer rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition ${
                                            splitOpen
                                              ? "border-[#FC8019]/60 bg-[#FC8019]/15 text-[#FFD1B3]"
                                              : "border-white/12 bg-white/[0.04] text-white/80 hover:border-white/25"
                                          }`}
                                        >
                                          Split
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleAddDish(dish)}
                                        className="cursor-pointer rounded-full bg-[#FC8019] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#FF5200] disabled:opacity-50"
                                      >
                                        + Add
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[10.5px] text-white/35">
                                      Skipped
                                    </span>
                                  )}
                                </div>

                                {/* Inline Split ("Contri") chooser */}
                                {splitOpen && dish.safe_for_member ? (
                                  <div className="mt-2.5 rounded-xl border border-[#FC8019]/30 bg-black/35 p-3">
                                    <p className="text-[11px] font-medium text-white/75">
                                      Who is sharing this dish?
                                    </p>
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                      {group.members.map((m) => {
                                        const check = dish.member_checks[m.id];
                                        const canEat = check ? check.safe : true;
                                        const picked = splitSelection.includes(m.id);
                                        return (
                                          <button
                                            key={m.id}
                                            type="button"
                                            disabled={!canEat}
                                            title={canEat ? "" : shortenReason(check?.reason)}
                                            onClick={() =>
                                              setSplitSelection((prev) =>
                                                prev.includes(m.id)
                                                  ? prev.filter((id) => id !== m.id)
                                                  : [...prev, m.id],
                                              )
                                            }
                                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                                              !canEat
                                                ? "cursor-not-allowed border-white/[0.06] bg-white/[0.02] text-white/30 line-through"
                                                : picked
                                                  ? "cursor-pointer border-[#FC8019]/65 bg-[#FC8019]/20 text-[#FFD1B3]"
                                                  : "cursor-pointer border-white/12 bg-white/[0.04] text-white/75 hover:border-white/25"
                                            }`}
                                          >
                                            {picked ? <Check className="h-3 w-3" /> : null}
                                            {m.display_name}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <div className="mt-2.5 flex items-center justify-between gap-2">
                                      <span className="font-mono text-[11px] text-white/65">
                                        {splitSelection.length > 0
                                          ? `~₹${perPerson} each (${splitSelection.length} ${splitSelection.length === 1 ? "person" : "people"})`
                                          : "Pick at least one person"}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={busy || splitSelection.length === 0}
                                        onClick={() => void handleAddDish(dish, splitSelection)}
                                        className="cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-3.5 py-1 text-[11px] font-semibold text-white hover:brightness-110 disabled:opacity-50"
                                      >
                                        Add split dish
                                      </button>
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </section>
              ) : (
                /* INLINE LIVE ORDER TRACKER directly on the Group Order page! */
                <section ref={trackerRef} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-white">Live order tracker</h2>
                    <span className="inline-flex items-center gap-2 rounded-full border border-[#FC8019]/35 bg-[#FC8019]/12 px-2.5 py-1 text-[11px] font-medium text-[#FFD1B3]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FC8019]" />
                      Group · {group.code}
                    </span>
                  </div>

                  {liveOrders.length === 0 ? (
                    <div className="glass-panel rounded-2xl p-6 text-center text-xs text-[var(--text-muted)]">
                      Loading live order status…
                    </div>
                  ) : (
                    liveOrders.map((lo) => (
                      <div key={lo.order_id} className="glass-panel rounded-2xl p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3 pb-3">
                          <div>
                            <h3 className="text-sm font-semibold text-white">
                              {lo.restaurant_name}
                            </h3>
                            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                              <Clock className="h-3.5 w-3.5 text-[#FC8019]" />
                              ETA ~{lo.estimated_eta_minutes} min ·{" "}
                              <span className="font-mono text-white">₹{lo.total}</span>
                            </p>
                          </div>
                          <AnimatePresence mode="wait">
                            <motion.span
                              key={lo.status}
                              initial={reducedMotion ? false : { opacity: 0, y: -3 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={reducedMotion ? undefined : { opacity: 0, y: 3 }}
                              transition={{ duration: 0.2 }}
                              className={`rounded-full border px-3 py-1 text-[11px] font-semibold ${
                                lo.status === "DELIVERED"
                                  ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                                  : lo.status === "CANCELLED"
                                    ? "border-red-400/30 bg-red-500/12 text-red-200"
                                    : "border-[#FC8019]/40 bg-[#FC8019]/15 text-[#FFD1B3]"
                              }`}
                            >
                              {humanStatus(lo.status)}
                            </motion.span>
                          </AnimatePresence>
                        </div>

                        <ol className="mt-1 space-y-0">
                          {lo.timeline.map((step, idx) => {
                            const visualState =
                              step.state === "completed"
                                ? "completed"
                                : step.state === "current"
                                  ? "active"
                                  : "upcoming";
                            const isLast = idx === lo.timeline.length - 1;
                            return (
                              <li
                                key={step.status}
                                className="relative flex items-start gap-3 text-xs"
                              >
                                <div className="flex shrink-0 flex-col items-center">
                                  <OrderStageDotMatrix
                                    status={step.status}
                                    state={visualState}
                                    size="sm"
                                    orderId={lo.order_id}
                                  />
                                  {!isLast ? (
                                    <span
                                      className={`my-0.5 block h-3.5 w-[2px] rounded-full ${
                                        step.state === "completed"
                                          ? "bg-gradient-to-b from-emerald-400 to-[#FF6B00]"
                                          : "bg-white/12"
                                      }`}
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                </div>
                                <span
                                  className={`pt-0.5 font-medium ${
                                    step.state === "current"
                                      ? "text-white"
                                      : step.state === "completed"
                                        ? "text-emerald-300/90"
                                        : "text-white/35"
                                  }`}
                                >
                                  {humanStatus(step.status)}
                                </span>
                              </li>
                            );
                          })}
                        </ol>

                        <ul className="mt-4 space-y-1 border-t border-white/[0.08] pt-3 text-xs">
                          {lo.items.map((it, idx) => (
                            <li key={`${it.name}-${idx}`} className="flex justify-between gap-2">
                              <span className="text-white/85">
                                {it.quantity}× {it.name}
                              </span>
                              <span className="font-mono text-[var(--text-muted)]">
                                ₹{it.line_total}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))
                  )}
                </section>
              )}

              {/* RIGHT: Dishes on the Table + Who Pays What + Place Order */}
              <section className="glass-panel flex flex-col gap-5 rounded-2xl p-5 lg:sticky lg:top-6 lg:self-start">
                {/* Table dishes */}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-white">Dishes on the table</h2>
                    <div className="flex items-center gap-2">
                      {group.items.length > 0 ? (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {group.items.reduce((sum, i) => sum + i.quantity, 0)} items
                        </span>
                      ) : null}
                      {isHost && !isOrdered && group.items.length > 0 ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleClearTable()}
                          className="cursor-pointer text-[11px] text-white/45 hover:text-red-300"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Multi-kitchen summary pills */}
                  {group.kitchens && group.kitchens.length > 1 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {group.kitchens.map((k) => (
                        <span
                          key={k.restaurant_id}
                          className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/75"
                        >
                          {k.restaurant_name} · ₹{k.subtotal}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {group.items.length === 0 ? (
                    <p className="mt-3 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                      No dishes yet — pick a dish on the left to start building your table order.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2.5">
                      {group.items.map((item) => {
                        const sharedList = item.shared_with ?? [];
                        const activeInSplit = Boolean(
                          activeMember && sharedList.some((s) => s.member_id === activeMember.id),
                        );
                        const activeEligibility = activeMember
                          ? item.member_eligibility?.[activeMember.id]
                          : undefined;
                        const activeCanJoin = activeEligibility ? activeEligibility.safe : true;
                        const splitExpanded = expandedItemSplitId === item.id;

                        return (
                          <li
                            key={item.id}
                            className="rounded-xl border border-white/[0.08] bg-black/25 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${dietDotColor(item.veg_type)}`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate text-xs font-semibold text-white">
                                    {item.dish_name}
                                  </span>
                                </div>
                                {item.restaurant_name ? (
                                  <p className="mt-0.5 text-[10px] text-white/40">
                                    {item.restaurant_name}
                                  </p>
                                ) : null}
                                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                  {sharedList.length > 1
                                    ? `Split: ${sharedList.map((s) => `${s.display_name} ₹${s.share_amount}`).join(", ")}`
                                    : `Just ${sharedList[0]?.display_name ?? item.member_name}`}
                                </p>
                              </div>
                              <span className="font-mono text-xs font-semibold tabular-nums text-white">
                                ₹{item.line_total}
                              </span>
                            </div>

                            {!isOrdered ? (
                              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                                {/* Qty stepper */}
                                <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleChangeQty(item, -1)}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                                    aria-label="Decrease quantity"
                                  >
                                    {item.quantity === 1 ? (
                                      <Trash2 className="h-3 w-3 text-red-300" />
                                    ) : (
                                      <Minus className="h-3 w-3" />
                                    )}
                                  </button>
                                  <span className="min-w-[1.1rem] text-center font-mono text-[11px] font-semibold text-white">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleChangeQty(item, 1)}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                                    aria-label="Increase quantity"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                </div>

                                {/* One-tap Join / Leave split + Edit split */}
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {activeMember && group.members.length >= 2 ? (
                                    activeInSplit ? (
                                      sharedList.length > 1 ? (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() =>
                                            void handleToggleSplitMember(item, activeMember.id)
                                          }
                                          className="cursor-pointer rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-0.5 text-[10.5px] text-white/75 hover:border-red-400/40 hover:text-red-200"
                                        >
                                          Leave split
                                        </button>
                                      ) : null
                                    ) : activeCanJoin ? (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                          void handleToggleSplitMember(item, activeMember.id)
                                        }
                                        className="cursor-pointer rounded-full border border-[#FC8019]/50 bg-[#FC8019]/15 px-2.5 py-0.5 text-[10.5px] font-medium text-[#FFD1B3] hover:bg-[#FC8019]/25"
                                      >
                                        Join split
                                      </button>
                                    ) : (
                                      <span
                                        className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[10px] text-white/40"
                                        title={shortenReason(activeEligibility?.reason)}
                                      >
                                        Not safe for {activeMember.display_name}
                                      </span>
                                    )
                                  ) : null}

                                  {group.members.length >= 2 ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedItemSplitId(splitExpanded ? null : item.id)
                                      }
                                      className="cursor-pointer text-[10.5px] text-white/55 underline-offset-2 hover:text-white hover:underline"
                                    >
                                      {splitExpanded ? "Done" : "Edit split"}
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}

                            {splitExpanded && !isOrdered ? (
                              <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-white/[0.07] pt-2">
                                {group.members.map((m) => {
                                  const elig = item.member_eligibility?.[m.id];
                                  const canEat = elig ? elig.safe : true;
                                  const inSplit = sharedList.some((s) => s.member_id === m.id);
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      disabled={!canEat || busy}
                                      title={canEat ? "" : shortenReason(elig?.reason)}
                                      onClick={() => void handleToggleSplitMember(item, m.id)}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] ${
                                        !canEat
                                          ? "cursor-not-allowed border-white/[0.06] bg-white/[0.02] text-white/30 line-through"
                                          : inSplit
                                            ? "cursor-pointer border-[#FC8019]/60 bg-[#FC8019]/18 text-[#FFD1B3]"
                                            : "cursor-pointer border-white/12 bg-white/[0.04] text-white/70"
                                      }`}
                                    >
                                      {inSplit ? <Check className="h-2.5 w-2.5" /> : null}
                                      {m.display_name}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Who pays what */}
                <div className="border-t border-white/10 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-white">Who pays what</h2>
                      <span className="font-mono text-xs font-semibold tabular-nums text-[#FC8019]">
                        Total ₹{group.grand_total}
                      </span>
                    </div>
                    {!isOrdered && group.members.length >= 2 && group.items.length > 0 ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSplitAllEvenly()}
                        className="cursor-pointer rounded-full border border-[#FC8019]/45 bg-[#FC8019]/12 px-2.5 py-1 text-[10.5px] font-semibold text-[#FFD1B3] transition hover:bg-[#FC8019]/22 disabled:opacity-50"
                      >
                        Split evenly
                      </button>
                    ) : null}
                  </div>

                  <ul className="mt-2.5 space-y-2">
                    {group.members.map((m) => {
                      const own = m.own_total ?? 0;
                      const shared = m.shared_total ?? 0;
                      const detail =
                        own > 0 && shared > 0
                          ? `Own ₹${own} · Shared ₹${shared}`
                          : shared > 0
                            ? `Shared dishes ₹${shared}`
                            : own > 0
                              ? `Own dishes ₹${own}`
                              : "No dishes yet";
                      return (
                        <li
                          key={m.id}
                          className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-medium text-white">
                              {m.display_name}
                              {m.is_host ? (
                                <span className="ml-1.5 text-[10px] font-normal text-white/45">
                                  Host
                                </span>
                              ) : null}
                            </p>
                            <p className="text-[11px] text-[var(--text-muted)]">{detail}</p>
                          </div>
                          <span className="font-mono text-sm font-semibold tabular-nums text-[#FFB088]">
                            ₹{m.amount_due}
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-3 space-y-1 border-t border-dashed border-white/12 pt-3 font-mono text-xs tabular-nums">
                    <div className="flex justify-between text-[var(--text-muted)]">
                      <span className="font-sans">Subtotal</span>
                      <span>₹{subtotal}</span>
                    </div>
                    <div className="flex justify-between text-[var(--text-muted)]">
                      <span className="font-sans">Delivery</span>
                      <span>{deliveryFee === 0 ? "Free" : `₹${deliveryFee}`}</span>
                    </div>
                    <div className="flex justify-between pt-1 text-sm font-bold text-white">
                      <span className="font-sans">Total</span>
                      <span className="text-[#FC8019]">₹{group.grand_total}</span>
                    </div>
                  </div>
                </div>

                {/* Place group order */}
                {!isOrdered && group.items.length > 0 ? (
                  <div className="border-t border-white/10 pt-4">
                    {isHost ? (
                      confirmStep === 0 ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmStep(1)}
                          className="w-full cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_-8px_rgba(255,82,0,0.65)] transition hover:brightness-110 disabled:opacity-60"
                        >
                          Place group order · ₹{group.grand_total}
                        </button>
                      ) : (
                        <div className="space-y-2.5 rounded-xl border border-[#FC8019]/35 bg-[#FC8019]/10 p-3.5 text-xs">
                          {confirmStep === 2 ? (
                            <p className="flex items-start gap-1.5 font-medium text-amber-200">
                              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                              This order is over ₹2,000. Please confirm once more to place it.
                            </p>
                          ) : (
                            <p className="text-white/90">
                              Delivering{" "}
                              <span className="font-semibold">
                                {kitchenCount > 1
                                  ? `${kitchenCount} kitchens`
                                  : group.restaurant_name}
                              </span>{" "}
                              to{" "}
                              <span className="font-semibold">{auth?.user.profile.address}</span>.
                            </p>
                          )}
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCheckout(confirmStep === 2)}
                              className="flex-1 cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
                            >
                              {busy
                                ? "Placing…"
                                : confirmStep === 2
                                  ? `Confirm again · ₹${group.grand_total}`
                                  : `Confirm & place · ₹${group.grand_total}`}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmStep(0)}
                              className="cursor-pointer rounded-full border border-white/15 px-3 py-2 text-xs text-white/80 hover:bg-white/10"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )
                    ) : (
                      <p className="rounded-xl border border-white/[0.08] bg-black/20 px-3.5 py-2.5 text-center text-xs text-[var(--text-muted)]">
                        Once everyone finishes adding dishes,{" "}
                        <span className="font-medium text-white">
                          {group.host_name ?? "the host"}
                        </span>{" "}
                        will place the order.
                      </p>
                    )}
                  </div>
                ) : null}
              </section>
            </div>
          </div>
        )}
      </main>

      {historyOpen
        ? createPortal(
            <>
              <div
                className="fixed inset-0 z-[50] bg-black/35"
                onClick={() => setHistoryOpen(false)}
                aria-hidden="true"
              />
              <div
                role="dialog"
                aria-label="Group table history"
                style={
                  historyPos.isMobile
                    ? { top: historyPos.top, left: 16, right: 16 }
                    : { top: historyPos.top, right: historyPos.right, width: 340 }
                }
                className="fixed z-[60] max-h-[65vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0B0D13]/96 p-3 shadow-2xl backdrop-blur-2xl"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] px-1 pb-2">
                  <span className="text-xs font-semibold text-white">Your group tables</span>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(false)}
                    className="cursor-pointer rounded-md p-1 text-white/50 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {groupHistory.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-[var(--text-muted)]">
                    No group tables yet — start or join one to see it here.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {groupHistory.map((item) => {
                      const active = group?.code === item.code;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setHistoryOpen(false);
                              onNavigate(`/group/${item.code}`);
                            }}
                            className={`w-full cursor-pointer rounded-xl border px-3 py-2.5 text-left transition ${
                              active
                                ? "border-[#FC8019]/60 bg-[#FC8019]/15"
                                : "border-white/[0.07] bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.07]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-semibold text-white">
                                Table {item.code}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] text-white/75">
                                  {item.is_host ? "Host" : "Joined"}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
                                    item.status === "ordered"
                                      ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                                      : "border-[#FC8019]/35 bg-[#FC8019]/15 text-[#FFD1B3]"
                                  }`}
                                >
                                  {item.status === "ordered" ? "Ordered" : "Open"}
                                </span>
                              </div>
                            </div>
                            <p className="mt-1 truncate text-[11px] text-[var(--text-muted)]">
                              {item.restaurant_name ?? "No kitchen yet"} · {item.member_count}{" "}
                              {item.member_count === 1 ? "person" : "people"}
                              {item.grand_total > 0 ? ` · ₹${item.grand_total}` : ""}
                            </p>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
