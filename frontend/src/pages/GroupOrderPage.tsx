import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Plus, Users } from "lucide-react";
import {
  ALLERGENS,
  DIETS,
  addGroupItem,
  createGroup,
  fetchGroup,
  joinGroup,
  type DietType,
  type GroupSnapshot,
  type StoredAuth,
} from "../lib/api";

interface Props {
  codeFromRoute: string | null;
  auth: StoredAuth | null;
  onNavigate: (path: string) => void;
}

export default function GroupOrderPage({ codeFromRoute, auth, onNavigate }: Props) {
  const [group, setGroup] = useState<GroupSnapshot | null>(null);
  const [joinCode, setJoinCode] = useState(codeFromRoute ?? "");
  const [displayName, setDisplayName] = useState("");
  const [diet, setDiet] = useState<DietType>("jain");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [selectedMember, setSelectedMember] = useState("");
  const [dishId, setDishId] = useState("D0001");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRoom = useCallback(async (code: string) => {
    try {
      const snap = await fetchGroup(code);
      setGroup(snap);
      if (snap.members.length > 0 && !selectedMember) {
        setSelectedMember(snap.members[0].id);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load group room.");
    }
  }, [selectedMember]);

  useEffect(() => {
    if (codeFromRoute) {
      void loadRoom(codeFromRoute);
    }
  }, [codeFromRoute, loadRoom]);

  const handleCreate = async () => {
    if (!auth) {
      setError("Sign in on the main Genie page first to host a group table.");
      return;
    }
    try {
      const snap = await createGroup(auth.token);
      setGroup(snap);
      setSelectedMember(snap.members[0]?.id ?? "");
      onNavigate(`/group/${snap.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create group.");
    }
  };

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    const targetCode = group?.code ?? joinCode.trim().toUpperCase();
    if (!targetCode || !displayName.trim()) return;
    try {
      const snap = await joinGroup(targetCode, {
        display_name: displayName.trim(),
        diet,
        allergens,
      });
      setGroup(snap);
      setDisplayName("");
      setMessage("Joined table with personal safety profile.");
      setError(null);
      if (!codeFromRoute) onNavigate(`/group/${snap.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to join group.");
    }
  };

  const handleAddItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!group || !selectedMember || !dishId.trim()) return;
    try {
      const snap = await addGroupItem(group.code, {
        member_id: selectedMember,
        dish_id: dishId.trim().toUpperCase(),
        quantity: 1,
      });
      setGroup(snap);
      setMessage(`Added ${dishId.trim().toUpperCase()} — verified against member profile.`);
      setError(null);
    } catch (err) {
      setMessage(null);
      setError(err instanceof Error ? err.message : "Item blocked by policy engine.");
    }
  };

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-8">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => onNavigate("/")}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Genie
          </button>
          <h1 className="font-display mt-1 flex items-center gap-2 text-3xl font-bold text-[var(--text-primary)]">
            <Users className="h-6 w-6 text-[#FC8019]" />
            Group orders {group ? `· ${group.code}` : ""}
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Every dish is checked against the individual member&apos;s diet and allergen rules with
            an automatic split bill.
          </p>
        </div>

        {!group ? (
          <button
            type="button"
            onClick={() => void handleCreate()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-2 text-xs font-semibold text-white shadow-[0_8px_22px_-8px_rgba(255,82,0,0.65)] hover:brightness-110"
          >
            <Plus className="h-4 w-4" />
            Start new table
          </button>
        ) : null}
      </header>

      {error ? (
        <p className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {message}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="glass-panel rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {group ? "Add a friend to this table" : "Join by room code"}
          </h2>
          <form onSubmit={(e) => void handleJoin(e)} className="mt-3 space-y-3">
            {!group ? (
              <input
                type="text"
                placeholder="Room code (e.g. TWG-4921)"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-sm"
              />
            ) : null}
            <input
              type="text"
              required
              placeholder="Friend's name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {DIETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`cursor-pointer rounded-lg border py-1.5 text-xs capitalize ${
                    diet === d
                      ? "border-[#FC8019]/60 bg-[#FC8019]/15 text-[#FFB088]"
                      : "border-white/10 bg-white/5 text-[var(--text-muted)]"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((item) => {
                const active = allergens.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() =>
                      setAllergens((prev) =>
                        prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
                      )
                    }
                    className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] ${
                      active
                        ? "border-red-400/50 bg-red-500/15 text-red-200"
                        : "border-white/10 bg-white/5 text-[var(--text-muted)]"
                    }`}
                  >
                    {item.replace("_", " ")}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              className="cursor-pointer rounded-full bg-gradient-to-r from-[#FF5200] to-[#FC8019] px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
            >
              Join table
            </button>
          </form>

          {group ? (
            <form
              onSubmit={(e) => void handleAddItem(e)}
              className="mt-6 space-y-2 border-t border-white/10 pt-4"
            >
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Add dish (checked against selected member)
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={selectedMember}
                  onChange={(e) => setSelectedMember(e.target.value)}
                  className="rounded-xl border border-white/12 bg-[#0f131a] px-3 py-2 text-xs"
                >
                  {group.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display_name} ({m.diet})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Dish ID (e.g. D0001)"
                  value={dishId}
                  onChange={(e) => setDishId(e.target.value)}
                  className="rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                className="cursor-pointer rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
              >
                Add &amp; verify safety
              </button>
            </form>
          ) : null}
        </section>

        <section className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Split bill</h2>
            {group ? (
              <span className="font-mono text-sm font-bold tabular-nums text-[#FC8019]">
                ₹{group.grand_total}
              </span>
            ) : null}
          </div>

          {!group ? (
            <p className="py-8 text-center text-xs text-[var(--text-muted)]">
              Create or join a table to see per-member safety badges and split totals.
            </p>
          ) : (
            <div className="mt-3 space-y-4">
              {group.restaurant_name ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Locked to: <span className="text-[var(--text-primary)]">{group.restaurant_name}</span>
                </p>
              ) : null}

              <ul className="space-y-2">
                {group.members.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-medium text-[var(--text-primary)]">{m.display_name}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {m.diet}
                        {m.allergens.length > 0 ? ` · no ${m.allergens.join(", ")}` : ""}
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-[#FFB088]">
                      ₹{m.amount_due}
                    </span>
                  </li>
                ))}
              </ul>

              {group.items.length > 0 ? (
                <ul className="space-y-1 border-t border-white/10 pt-3 text-xs">
                  {group.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between">
                      <span className="text-[var(--text-muted)]">
                        {item.member_name}: {item.quantity}× {item.dish_name}
                      </span>
                      <span className="text-[var(--text-primary)]">₹{item.line_total}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
