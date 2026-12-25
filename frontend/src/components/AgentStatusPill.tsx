import { useEffect, useMemo, useRef, useState } from "react";

export type AgentPillState =
  | "thinking"
  | "searching"
  | "checking_safety"
  | "sealing_cart"
  | "blocked"
  | "placing_order";

interface VariantSpec {
  color: string;
  secondary: string;
  defaultLabel: string;
  glow: string;
}

const VARIANTS: Record<AgentPillState, VariantSpec> = {
  thinking: {
    color: "#FC8019",
    secondary: "#FBBF24",
    defaultLabel: "Thinking",
    glow: "rgba(252, 128, 25, 0.45)",
  },
  searching: {
    color: "#38BDF8",
    secondary: "#E0F2FE",
    defaultLabel: "Searching kitchens",
    glow: "rgba(56, 189, 248, 0.45)",
  },
  checking_safety: {
    color: "#10B981",
    secondary: "#6EE7B7",
    defaultLabel: "Checking safety",
    glow: "rgba(16, 185, 129, 0.45)",
  },
  sealing_cart: {
    color: "#A855F7",
    secondary: "#38BDF8",
    defaultLabel: "Sealing Trust Receipt",
    glow: "rgba(168, 85, 247, 0.48)",
  },
  blocked: {
    color: "#EF4444",
    secondary: "#38BDF8",
    defaultLabel: "Blocked by guardrail",
    glow: "rgba(239, 68, 68, 0.55)",
  },
  placing_order: {
    color: "#FF6B2C",
    secondary: "#FDE68A",
    defaultLabel: "Placing order",
    glow: "rgba(255, 107, 44, 0.48)",
  },
};

const GRID = 7;
const REST_OPACITY = 0.14;
const DOT_SIZE = 2.1;
const DOT_STEP = 3.2;
const GRID_OFFSET = (24 - (GRID - 1) * DOT_STEP - DOT_SIZE) / 2;

// Pixel shield mask for `blocked` state (7x7).
const SHIELD_PIXELS = new Set([
  "1,1", "2,1", "3,1", "4,1", "5,1",
  "1,2", "5,2",
  "1,3", "3,3", "5,3",
  "2,4", "3,4", "4,4",
  "2,5", "4,5",
  "3,6",
  "3,2",
]);

// 3-node constellation vertices in grid coords for `checking_safety`.
const CONSTELLATION_NODES: Array<[number, number]> = [
  [3, 1],
  [1, 5],
  [5, 4],
];

// Orbital ring points (clockwise around 7x7 perimeter excluding corners).
const ORBIT_RING: Array<[number, number]> = [
  [2, 0], [3, 0], [4, 0],
  [5, 1], [6, 2], [6, 3], [6, 4],
  [5, 5], [4, 6], [3, 6], [2, 6],
  [1, 5], [0, 4], [0, 3], [0, 2],
  [1, 1],
];

function quantizeDecay(intensity: number): number {
  if (intensity >= 0.72) return 1.0;
  if (intensity >= 0.42) return 0.55;
  if (intensity >= 0.18) return 0.25;
  return REST_OPACITY;
}

function dotCenter(x: number, y: number): [number, number] {
  return [
    GRID_OFFSET + x * DOT_STEP + DOT_SIZE / 2,
    GRID_OFFSET + y * DOT_STEP + DOT_SIZE / 2,
  ];
}

function computeMatrixFrame(
  state: AgentPillState,
  t: number,
  reducedMotion: boolean,
): { opacities: number[]; glitchShift: number } {
  const ops = new Array<number>(GRID * GRID).fill(REST_OPACITY);
  let glitchShift = 0;

  if (reducedMotion) {
    if (state === "blocked") {
      SHIELD_PIXELS.forEach((key) => {
        const [x, y] = key.split(",").map(Number);
        ops[y * GRID + x] = 0.9;
      });
    } else if (state === "checking_safety") {
      CONSTELLATION_NODES.forEach(([x, y]) => {
        ops[y * GRID + x] = 0.95;
      });
    } else {
      ops[3 * GRID + 3] = 1.0;
      [
        [2, 3], [4, 3], [3, 2], [3, 4],
      ].forEach(([x, y]) => {
        ops[y * GRID + x] = 0.55;
      });
    }
    return { opacities: ops, glitchShift: 0 };
  }

  if (state === "thinking") {
    // Center-out radial ring ripple.
    const radius = (t * 2.8) % 5.2;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const dist = Math.hypot(x - 3, y - 3);
        const delta = radius - dist;
        if (delta >= -0.35 && delta <= 1.8) {
          const raw = delta < 0 ? 1 + delta / 0.35 : 1 - delta / 1.8;
          ops[y * GRID + x] = quantizeDecay(raw);
        }
      }
    }
    return { opacities: ops, glitchShift };
  }

  if (state === "searching") {
    // Diagonal cascading matrix wave (top-left -> bottom-right).
    const wave = (t * 5.2) % 16;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const diag = x + y;
        const delta = wave - diag;
        if (delta >= -0.6 && delta <= 4.2) {
          const raw = delta < 0 ? 1 + delta / 0.6 : 1 - delta / 4.2;
          ops[y * GRID + x] = quantizeDecay(raw);
        }
      }
    }
    return { opacities: ops, glitchShift };
  }

  if (state === "checking_safety") {
    // Faint shimmer beneath a pulsing 3-node constellation graph.
    const pulse = 0.65 + 0.35 * Math.sin(t * 4.0);
    const activeNode = Math.floor(t * 1.9) % CONSTELLATION_NODES.length;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const ambient = Math.sin(t * 2.2 + x * 0.9 + y * 1.1);
        if (ambient > 0.72) ops[y * GRID + x] = 0.25;
      }
    }
    CONSTELLATION_NODES.forEach(([x, y], idx) => {
      ops[y * GRID + x] = idx === activeNode ? 1.0 : quantizeDecay(pulse * 0.65);
    });
    return { opacities: ops, glitchShift };
  }

  if (state === "sealing_cart") {
    // Segmented orbital scan ring locking into center dot.
    const head = (t * 11) % ORBIT_RING.length;
    ORBIT_RING.forEach(([x, y], idx) => {
      const dist = (head - idx + ORBIT_RING.length) % ORBIT_RING.length;
      const inSegment = dist < 4.5 || (dist > 8 && dist < 11.2);
      if (inSegment) {
        const trail = dist < 4.5 ? 1 - dist / 4.5 : 1 - (dist - 8) / 3.2;
        ops[y * GRID + x] = quantizeDecay(trail);
      }
    });
    const lockPulse = 0.5 + 0.5 * Math.sin(t * 5.4);
    ops[3 * GRID + 3] = lockPulse > 0.35 ? 1.0 : 0.55;
    return { opacities: ops, glitchShift };
  }

  if (state === "blocked") {
    // Brief chromatic glitch + pixel shield flash.
    const cycle = t % 2.2;
    const inGlitch = cycle < 0.28 || (cycle > 1.05 && cycle < 1.18);
    glitchShift = inGlitch ? (Math.sin(t * 85) > 0 ? 1.1 : -1.1) : 0;
    const flash = inGlitch ? 1.0 : 0.68 + 0.32 * Math.sin(t * 6.5);
    SHIELD_PIXELS.forEach((key) => {
      const [x, y] = key.split(",").map(Number);
      ops[y * GRID + x] = quantizeDecay(flash);
    });
    // Scatter faint glitch pixels horizontally during glitch burst.
    if (inGlitch) {
      ops[1 * GRID + 0] = 0.55;
      ops[4 * GRID + 6] = 0.55;
      ops[2 * GRID + 6] = 0.25;
    }
    return { opacities: ops, glitchShift };
  }

  // placing_order: directional right-sweeping chevron pulse.
  const sweep = (t * 6.2) % 10.5;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const chevronOffset = Math.abs(y - 3) * 0.55;
      const delta = sweep - (x + chevronOffset);
      if (delta >= -0.45 && delta <= 2.9) {
        const raw = delta < 0 ? 1 + delta / 0.45 : 1 - delta / 2.9;
        ops[y * GRID + x] = quantizeDecay(raw);
      }
    }
  }
  return { opacities: ops, glitchShift };
}

export interface AgentStatusPillProps {
  state: AgentPillState;
  label?: string;
  compact?: boolean;
  className?: string;
}

export default function AgentStatusPill({
  state,
  label,
  compact = false,
  className = "",
}: AgentStatusPillProps) {
  const spec = VARIANTS[state];
  const displayLabel = label ?? spec.defaultLabel;
  const [reducedMotion, setReducedMotion] = useState(false);
  const [frame, setFrame] = useState<{ opacities: number[]; glitchShift: number }>(() =>
    computeMatrixFrame(state, 0, false),
  );
  const startRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      setFrame(computeMatrixFrame(state, 0, true));
      return;
    }
    let rafId = 0;
    startRef.current = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - startRef.current) / 1000;
      setFrame(computeMatrixFrame(state, elapsed, false));
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [state, reducedMotion]);

  const coords = useMemo(() => {
    const list: Array<{ key: number; x: number; y: number }> = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        list.push({
          key: y * GRID + x,
          x: GRID_OFFSET + x * DOT_STEP,
          y: GRID_OFFSET + y * DOT_STEP,
        });
      }
    }
    return list;
  }, []);

  const edgeLines = useMemo(() => {
    if (state !== "checking_safety") return [];
    const pairs: Array<[number, number, number, number]> = [];
    for (let i = 0; i < CONSTELLATION_NODES.length; i++) {
      const [x1, y1] = dotCenter(...CONSTELLATION_NODES[i]);
      const [x2, y2] = dotCenter(
        ...CONSTELLATION_NODES[(i + 1) % CONSTELLATION_NODES.length],
      );
      pairs.push([x1, y1, x2, y2]);
    }
    return pairs;
  }, [state]);

  return (
    <div
      className={`inline-flex items-center gap-3 rounded-full border border-white/10 bg-[#08090C] shadow-lg ${
        compact ? "px-3 py-1.5" : "px-3.5 py-2"
      } ${className}`}
      style={{
        boxShadow: `0 10px 28px -12px ${spec.glow}, inset 0 1px 0 rgba(255,255,255,0.06)`,
      }}
      role="status"
      aria-live="polite"
    >
      <svg
        width={24}
        height={24}
        viewBox="0 0 24 24"
        fill="none"
        className="shrink-0 overflow-visible"
        aria-hidden="true"
      >
        {/* Subtle chromatic offset duplicate layer for blocked glitch & sealing scan */}
        {!reducedMotion && (state === "blocked" || state === "sealing_cart") && frame.glitchShift !== 0 ? (
          <g transform={`translate(${frame.glitchShift}, 0)`} opacity={0.45}>
            {coords.map(({ key, x, y }) => {
              const op = frame.opacities[key];
              if (op <= REST_OPACITY) return null;
              return (
                <rect
                  key={`g-${key}`}
                  x={x}
                  y={y}
                  width={DOT_SIZE}
                  height={DOT_SIZE}
                  rx={0.8}
                  fill={spec.secondary}
                  opacity={op * 0.8}
                />
              );
            })}
          </g>
        ) : null}

        {/* Constellation connecting lines for `checking_safety` */}
        {edgeLines.map(([x1, y1, x2, y2], idx) => (
          <line
            key={`e-${idx}`}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={spec.color}
            strokeWidth={0.95}
            strokeLinecap="round"
            opacity={0.78}
            style={{ filter: `drop-shadow(0 0 2px ${spec.glow})` }}
          />
        ))}

        {/* Always render all 49 rounded micro-dots at resting opacity 0.14 */}
        {coords.map(({ key, x, y }) => {
          const op = frame.opacities[key];
          const isLit = op > REST_OPACITY;
          return (
            <rect
              key={key}
              x={x}
              y={y}
              width={DOT_SIZE}
              height={DOT_SIZE}
              rx={0.8}
              fill={isLit && op === 1.0 && state === "searching" ? spec.secondary : spec.color}
              opacity={op}
              style={
                isLit
                  ? { filter: `drop-shadow(0 0 ${op === 1.0 ? 2.4 : 1.2}px ${spec.glow})` }
                  : undefined
              }
            />
          );
        })}
      </svg>

      <span
        className={`oled-shimmer-text select-none font-medium tracking-[-0.01em] ${
          compact ? "text-xs" : "text-[13px]"
        }`}
      >
        {displayLabel}
      </span>
    </div>
  );
}
