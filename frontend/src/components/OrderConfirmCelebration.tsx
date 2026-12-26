import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

interface Props {
  orderId: string | null;
}

const STORAGE_KEY = "twiggy_celebrated_orders_v1";
const MAX_STORED = 40;
const celebratedIds = new Set<string>();
let storageHydrated = false;

function hydrateCelebrated(): void {
  if (storageHydrated) return;
  storageHydrated = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      parsed.forEach((id) => {
        if (typeof id === "string" && id) celebratedIds.add(id);
      });
    }
  } catch {
    // Ignore storage read issues
  }
}

function markCelebrated(orderId: string): void {
  celebratedIds.add(orderId);
  try {
    const recent = Array.from(celebratedIds).slice(-MAX_STORED);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(recent));
  } catch {
    // Ignore storage write issues
  }
}

const PALETTE = ["#22C55E", "#4ADE80", "#FF6B00", "#FBBF24", "#F8FAFC"] as const;

interface ConfettiPiece {
  id: number;
  startX: number; // vw %
  driftX: number; // px horizontal drift
  fallVh: number; // 32..50 vh
  width: number;
  height: number;
  borderRadius: number;
  color: string;
  rotateZ: number;
  rotateX: number;
  delay: number;
  duration: number;
  glow: boolean;
}

/** Deterministic PRNG so confetti layout stays consistent without layout thrash. */
function seededRand(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function buildConfettiPieces(seed: number): ConfettiPiece[] {
  const rand = seededRand(seed);
  const pieces: ConfettiPiece[] = [];
  const total = 36;

  for (let i = 0; i < total; i += 1) {
    // Spread across 3 party-popper clusters: top-left, top-center, top-right.
    const cluster = i % 3;
    const startX =
      cluster === 0
        ? 10 + rand() * 22
        : cluster === 1
          ? 36 + rand() * 28
          : 68 + rand() * 22;

    const arcBias = cluster === 0 ? 1 : cluster === 2 ? -1 : rand() > 0.5 ? 1 : -1;
    const driftX = arcBias * (26 + rand() * 78);
    const fallVh = 32 + rand() * 18; // strictly 32vh–50vh (vanishes mid-screen)

    // Mix: mini ribbons, angled confetti strips, and tiny glowing dot-matrix squares.
    const kind = i % 4 === 0 ? "dot" : i % 2 === 0 ? "ribbon" : "strip";
    const width = kind === "dot" ? 5 : kind === "ribbon" ? 4 : 3.5;
    const height = kind === "dot" ? 5 : kind === "ribbon" ? 13 : 9;
    const borderRadius = kind === "dot" ? 1.2 : 1;
    const color = PALETTE[i % PALETTE.length];

    pieces.push({
      id: i,
      startX,
      driftX,
      fallVh,
      width,
      height,
      borderRadius,
      color,
      rotateZ: (rand() > 0.5 ? 1 : -1) * (160 + rand() * 260),
      rotateX: (rand() > 0.5 ? 1 : -1) * (180 + rand() * 320),
      delay: rand() * 0.24,
      duration: 1.15 + rand() * 0.78,
      glow: kind === "dot",
    });
  }
  return pieces;
}

export default function OrderConfirmCelebration({ orderId }: Props) {
  hydrateCelebrated();
  const reducedMotion = Boolean(useReducedMotion());
  const localSeenRef = useRef<Set<string>>(new Set());
  const [activeBurstId, setActiveBurstId] = useState<string | null>(null);

  useEffect(() => {
    if (!orderId) return;
    if (localSeenRef.current.has(orderId) || celebratedIds.has(orderId)) return;
    localSeenRef.current.add(orderId);
    markCelebrated(orderId);
    setActiveBurstId(orderId);

    const unmountDelayMs = reducedMotion ? 1350 : 2500;
    const timer = window.setTimeout(() => {
      setActiveBurstId((cur) => (cur === orderId ? null : cur));
    }, unmountDelayMs);
    return () => window.clearTimeout(timer);
  }, [orderId, reducedMotion]);

  const pieces = useMemo(() => {
    if (!activeBurstId) return [];
    let hash = 2166136261;
    for (let i = 0; i < activeBurstId.length; i += 1) {
      hash ^= activeBurstId.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return buildConfettiPieces(hash);
  }, [activeBurstId]);

  if (!activeBurstId) return null;

  return (
    <div
      key={activeBurstId}
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[55vh] overflow-hidden"
      style={{
        maskImage: "linear-gradient(to bottom, black 0%, black 50%, transparent 100%)",
        WebkitMaskImage: "linear-gradient(to bottom, black 0%, black 50%, transparent 100%)",
      }}
      aria-hidden="true"
    >
      {/* Top 2px glowing emerald shimmer bar */}
      <motion.div
        className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#22C55E] to-transparent"
        style={{ boxShadow: "0 0 18px 2px rgba(34, 197, 94, 0.65)" }}
        initial={{ opacity: 0, scaleX: 0.45 }}
        animate={
          reducedMotion
            ? { opacity: [0, 0.9, 0], scaleX: 1 }
            : { opacity: [0, 1, 0.85, 0], scaleX: [0.45, 1, 1, 1] }
        }
        transition={{
          duration: reducedMotion ? 1.2 : 2.2,
          times: reducedMotion ? [0, 0.35, 1] : [0, 0.16, 0.55, 1],
          ease: "easeOut",
        }}
      />

      {/* Soft top emerald radial bloom */}
      <motion.div
        className="absolute inset-x-0 top-0 h-full"
        style={{
          background:
            "radial-gradient(ellipse 75% 65% at 50% 0%, rgba(34, 197, 94, 0.38) 0%, rgba(34, 197, 94, 0.14) 40%, transparent 78%)",
        }}
        initial={{ opacity: 0 }}
        animate={reducedMotion ? { opacity: [0, 0.75, 0] } : { opacity: [0, 1, 0.78, 0] }}
        transition={{
          duration: reducedMotion ? 1.2 : 2.2,
          times: reducedMotion ? [0, 0.35, 1] : [0, 0.16, 0.55, 1],
          ease: "easeOut",
        }}
      />

      {/* Party-popper confetti dissolving mid-screen */}
      {!reducedMotion
        ? pieces.map((p) => (
            <motion.span
              key={p.id}
              className="absolute top-0 will-change-transform"
              style={{
                left: `${p.startX}%`,
                width: p.width,
                height: p.height,
                borderRadius: p.borderRadius,
                backgroundColor: p.color,
                boxShadow: p.glow ? `0 0 8px ${p.color}` : undefined,
                transformStyle: "preserve-3d",
              }}
              initial={{ y: -12, x: 0, opacity: 0, rotate: 0, rotateX: 0, scale: 0.7 }}
              animate={{
                y: `${p.fallVh}vh`,
                x: p.driftX,
                opacity: [0, 1, 0.95, 0],
                rotate: p.rotateZ,
                rotateX: p.rotateX,
                scale: [0.7, 1.05, 0.95, 0.6],
              }}
              transition={{
                duration: p.duration,
                delay: p.delay,
                times: [0, 0.14, 0.62, 1],
                ease: [0.16, 0.84, 0.44, 1],
              }}
            />
          ))
        : null}
    </div>
  );
}
