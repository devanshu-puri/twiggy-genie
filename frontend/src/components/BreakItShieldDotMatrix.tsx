import { useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "motion/react";

export type ShieldMatrixMode = "idle" | "attacking" | "blocked" | "all_defended";

interface Props {
  mode: ShieldMatrixMode;
  size?: "sm" | "lg";
}

const GRID = 13;
const REST_OPACITY = 0.095;
const ORANGE = "#FF6B00";
const RED = "#EF4444";
const RED_LIGHT = "#FCA5A5";
const EMERALD = "#22C55E";
const EMERALD_LIGHT = "#86EFAC";

type Tone = "orange" | "red" | "red_hi" | "emerald" | "emerald_hi";
type PixelMap = Map<string, { opacity: number; tone: Tone }>;

function setPx(map: PixelMap, x: number, y: number, opacity = 1, tone: Tone = "orange") {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix >= 0 && ix < GRID && iy >= 0 && iy < GRID) {
    map.set(`${ix},${iy}`, { opacity, tone });
  }
}

const SHIELD_OUTLINE: Array<[number, number]> = [
  [6, 1],
  [5, 2], [4, 2], [3, 2], [7, 2], [8, 2], [9, 2],
  [3, 3], [9, 3],
  [3, 4], [9, 4],
  [3, 5], [9, 5],
  [3, 6], [9, 6],
  [4, 7], [8, 7],
  [4, 8], [8, 8],
  [5, 9], [7, 9],
  [6, 10],
];

const CHECK_MARK: Array<[number, number]> = [
  [4, 6],
  [5, 7],
  [6, 6],
  [7, 5],
  [8, 4],
];

function buildShieldPixels(tick: number, mode: ShieldMatrixMode): PixelMap {
  const map: PixelMap = new Map();

  const outlineTone: Tone =
    mode === "blocked" || mode === "all_defended"
      ? "emerald"
      : mode === "attacking"
        ? "orange"
        : "red";

  // Draw crisp shield outline with gentle scan wave
  SHIELD_OUTLINE.forEach(([x, y], idx) => {
    const wave = 0.5 + 0.5 * Math.sin(tick * 0.55 - idx * 0.45);
    const op =
      mode === "all_defended"
        ? 0.78 + 0.22 * wave
        : mode === "attacking"
          ? 0.75 + 0.25 * wave
          : 0.55 + 0.4 * wave;
    setPx(map, x, y, op, outlineTone);
  });

  if (mode === "attacking") {
    // Fast crimson threat bolt streaking from left edge and shattering against shield wall x=3
    const boltX = tick % 6;
    if (boltX <= 3) {
      setPx(map, boltX, 5, 1, "red_hi");
      setPx(map, boltX - 1, 5, 0.55, "red");
      setPx(map, boltX - 2, 5, 0.25, "red");
    } else {
      // Impact deflection sparks bouncing off left wall
      const sp = boltX - 3;
      setPx(map, 2 - sp * 0.5, 4 - sp * 0.5, 0.9, "red_hi");
      setPx(map, 2 - sp * 0.5, 6 + sp * 0.5, 0.9, "red_hi");
      setPx(map, 3, 5, 1, "orange");
    }
    // Pulsing orange inner core while evaluating policy
    setPx(map, 6, 5, 0.9, "orange");
    setPx(map, 6, 6, 0.7, "orange");
    setPx(map, 5, 5, 0.45, "orange");
    setPx(map, 7, 5, 0.45, "orange");
  } else if (mode === "blocked" || mode === "all_defended") {
    // Bold emerald checkmark inside shield
    CHECK_MARK.forEach(([x, y], idx) => {
      const glow = 0.8 + 0.2 * Math.sin(tick * 0.6 - idx * 0.6);
      setPx(map, x, y, glow, "emerald_hi");
    });
    if (mode === "all_defended") {
      // Radiating corner sparkles celebrating 6/6 intercepted
      const corners: Array<[number, number]> = [
        [1, 1], [11, 1], [1, 11], [11, 11], [0, 6], [12, 6],
      ];
      corners.forEach(([cx, cy], idx) => {
        const s = Math.max(0, Math.sin(tick * 0.5 + idx * 1.1));
        if (s > 0.35) setPx(map, cx, cy, 0.4 + 0.6 * s, "emerald_hi");
      });
    }
  } else {
    // Idle radar sweep inside shield waiting for live red-team probes
    const scanY = 3 + (tick % 6);
    for (let x = 5; x <= 7; x++) {
      setPx(map, x, scanY, 0.48, "red");
    }
    setPx(map, 6, 5, 0.85, "red_hi");
    setPx(map, 6, 6, 0.65, "red");
    setPx(map, 6, 8, 0.8, "red_hi");
  }

  return map;
}

export default function BreakItShieldDotMatrix({ mode, size = "lg" }: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const px = size === "lg" ? 84 : 44;
  const step = size === "lg" ? 5.95 : 3.05;
  const dot = size === "lg" ? 3.8 : 2.0;
  const offset = (px - (GRID - 1) * step - dot) / 2;
  const rx = size === "lg" ? 1.1 : 0.6;

  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reducedMotion) return undefined;
    const interval = mode === "attacking" ? 110 : 190;
    const id = window.setInterval(() => setTick((t) => (t + 1) % 240), interval);
    return () => window.clearInterval(id);
  }, [reducedMotion, mode]);

  const pixels = useMemo(() => buildShieldPixels(tick, mode), [tick, mode]);

  const cells = useMemo(() => {
    const arr: Array<{ x: number; y: number; key: string; cx: number; cy: number }> = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        arr.push({ x, y, key: `${x},${y}`, cx: offset + x * step, cy: offset + y * step });
      }
    }
    return arr;
  }, [offset, step]);

  const glow =
    mode === "blocked" || mode === "all_defended"
      ? "rgba(34,197,94,0.42)"
      : mode === "attacking"
        ? "rgba(255,107,0,0.45)"
        : "rgba(239,68,68,0.34)";

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center border border-white/[0.08] bg-[#08090C] ${
        size === "lg" ? "rounded-2xl p-2" : "rounded-xl p-1"
      }`}
      style={{
        width: px + (size === "lg" ? 16 : 8),
        height: px + (size === "lg" ? 16 : 8),
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.06), 0 0 28px -8px ${glow}`,
      }}
    >
      <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} fill="none">
        {cells.map((cell) => {
          const hit = pixels.get(cell.key);
          const color =
            hit?.tone === "emerald_hi"
              ? EMERALD_LIGHT
              : hit?.tone === "emerald"
                ? EMERALD
                : hit?.tone === "red_hi"
                  ? RED_LIGHT
                  : hit?.tone === "red"
                    ? RED
                    : ORANGE;
          return (
            <rect
              key={cell.key}
              x={cell.cx}
              y={cell.cy}
              width={dot}
              height={dot}
              rx={rx}
              fill={hit ? color : mode === "blocked" || mode === "all_defended" ? EMERALD : RED}
              opacity={hit ? hit.opacity : REST_OPACITY}
              style={{ transition: "opacity 120ms linear, fill 220ms ease" }}
            />
          );
        })}
      </svg>
    </span>
  );
}
