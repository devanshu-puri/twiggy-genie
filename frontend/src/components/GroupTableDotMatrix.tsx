import { useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "motion/react";

interface Props {
  size?: "md" | "lg";
  ordered?: boolean;
  memberCount?: number;
}

const ORANGE = "#FF6B00";
const AMBER = "#FFB067";
const EMERALD = "#22C55E";
const EMERALD_LIGHT = "#86EFAC";
const REST_OPACITY = 0.11;

type Tone = "primary" | "highlight" | "emerald";
type PixelMap = Map<string, { opacity: number; tone: Tone }>;

function setPx(map: PixelMap, grid: number, x: number, y: number, opacity = 1, tone: Tone = "primary") {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix >= 0 && ix < grid && iy >= 0 && iy < grid) {
    map.set(`${ix},${iy}`, { opacity, tone });
  }
}

/** Animated LED dot-matrix showing friends seated around a shared table (with emerald ordered mode). */
function buildSmallTablePixels(tick: number, ordered: boolean): PixelMap {
  const grid = 9;
  const map: PixelMap = new Map();
  const baseTone: Tone = ordered ? "emerald" : "primary";
  const hiTone: Tone = ordered ? "emerald" : "highlight";

  // Center table dish (3x3 rounded glow)
  const pulse = 0.65 + 0.35 * Math.sin(tick * 0.6);
  for (let y = 3; y <= 5; y++) {
    for (let x = 3; x <= 5; x++) {
      if ((x === 3 || x === 5) && (y === 3 || y === 5)) continue;
      setPx(map, grid, x, y, x === 4 && y === 4 ? pulse : 0.72, x === 4 && y === 4 ? hiTone : baseTone);
    }
  }
  setPx(map, grid, 4, 4, 0.98, hiTone);

  // 4 friend nodes seated top/bottom/left/right cycling warm pulses
  const seats: Array<[number, number]> = [
    [4, 1],
    [7, 4],
    [4, 7],
    [1, 4],
  ];
  seats.forEach(([sx, sy], idx) => {
    const wave = 0.5 + 0.5 * Math.sin(tick * 0.55 - idx * 1.4);
    const active = ordered ? 0.95 : 0.45 + 0.55 * wave;
    setPx(map, grid, sx, sy, active, wave > 0.65 ? hiTone : baseTone);
    // Faint connecting dot toward table center
    const mx = (sx + 4) / 2;
    const my = (sy + 4) / 2;
    if (Number.isInteger(mx) && Number.isInteger(my)) {
      setPx(map, grid, mx, my, ordered ? 0.55 : 0.18 + 0.32 * wave, baseTone);
    }
  });

  if (ordered) {
    // Crisp check sparkle corners
    const corners: Array<[number, number]> = [
      [1, 1],
      [7, 1],
      [7, 7],
      [1, 7],
    ];
    corners.forEach(([cx, cy], idx) => {
      const tw = 0.3 + 0.65 * Math.max(0, Math.sin(tick * 0.7 - idx * 1.2));
      setPx(map, grid, cx, cy, tw, "emerald");
    });
  }
  return map;
}

/** 13x13 showcase matrix: cycles gently between friends-around-table & shared dish split beams. */
function buildLargeTablePixels(tick: number): PixelMap {
  const grid = 13;
  const map: PixelMap = new Map();
  const phase = tick % 24;
  const showBeams = phase >= 14;

  // Center table ring (radius ~2.2)
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const d = Math.hypot(x - 6, y - 6);
      if (d >= 1.5 && d <= 2.45) {
        setPx(map, grid, x, y, 0.85, "primary");
      }
    }
  }
  // Glowing shared bowl center
  const centerPulse = 0.7 + 0.3 * Math.sin(tick * 0.65);
  setPx(map, grid, 6, 6, centerPulse, "highlight");
  setPx(map, grid, 5, 6, 0.55, "primary");
  setPx(map, grid, 7, 6, 0.55, "primary");
  setPx(map, grid, 6, 5, 0.65, "highlight");
  setPx(map, grid, 6, 7, 0.55, "primary");

  // 4 friends seated around the table (mini 2x1 head/shoulder clusters)
  const friends: Array<{ x: number; y: number; beam: Array<[number, number]> }> = [
    { x: 6, y: 1, beam: [[6, 3], [6, 2]] },
    { x: 11, y: 6, beam: [[9, 6], [10, 6]] },
    { x: 6, y: 11, beam: [[6, 9], [6, 10]] },
    { x: 1, y: 6, beam: [[3, 6], [2, 6]] },
  ];

  friends.forEach((f, idx) => {
    const wave = 0.5 + 0.5 * Math.sin(tick * 0.5 - idx * 1.5);
    const tone: Tone = showBeams ? "emerald" : wave > 0.6 ? "highlight" : "primary";
    setPx(map, grid, f.x, f.y, 0.6 + 0.4 * wave, tone);
    // Subtle shoulder dots for unmistakable "people" silhouette
    if (f.y === 1 || f.y === 11) {
      setPx(map, grid, f.x - 1, f.y, 0.38 + 0.3 * wave, showBeams ? "emerald" : "primary");
      setPx(map, grid, f.x + 1, f.y, 0.38 + 0.3 * wave, showBeams ? "emerald" : "primary");
    } else {
      setPx(map, grid, f.x, f.y - 1, 0.38 + 0.3 * wave, showBeams ? "emerald" : "primary");
      setPx(map, grid, f.x, f.y + 1, 0.38 + 0.3 * wave, showBeams ? "emerald" : "primary");
    }

    // Animated split beams radiating from shared bowl to each friend
    f.beam.forEach(([bx, by], bi) => {
      const lit = showBeams
        ? 0.45 + 0.55 * Math.max(0, Math.sin(tick * 0.9 - bi * 0.9 - idx * 0.5))
        : (tick + idx * 2) % 8 === bi * 2
          ? 0.65
          : 0.2;
      setPx(map, grid, bx, by, lit, showBeams ? "emerald" : "highlight");
    });
  });

  // Diagonal micro-sparkles
  const sparkles: Array<[number, number]> = [
    [2, 2],
    [10, 2],
    [10, 10],
    [2, 10],
  ];
  sparkles.forEach(([sx, sy], idx) => {
    const on = Math.sin(tick * 0.45 + idx * 1.7) > 0.55;
    if (on) {
      setPx(map, grid, sx, sy, showBeams ? 0.8 : 0.45, showBeams ? "emerald" : "highlight");
    }
  });

  return map;
}

export default function GroupTableDotMatrix({ size = "md", ordered = false }: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const grid = size === "lg" ? 13 : 9;
  const px = size === "lg" ? 116 : 36;
  const step = size === "lg" ? 8.2 : 3.45;
  const dot = size === "lg" ? 5.2 : 2.35;
  const offset = (px - (grid - 1) * step - dot) / 2;
  const rx = size === "lg" ? 1.5 : 0.7;

  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reducedMotion) return undefined;
    const id = window.setInterval(() => setTick((t) => (t + 1) % 240), 180);
    return () => window.clearInterval(id);
  }, [reducedMotion]);

  const pixels = useMemo(
    () => (size === "lg" ? buildLargeTablePixels(tick) : buildSmallTablePixels(tick, ordered)),
    [size, tick, ordered],
  );

  const cells = useMemo(() => {
    const arr: Array<{ x: number; y: number; key: string; cx: number; cy: number }> = [];
    for (let y = 0; y < grid; y++) {
      for (let x = 0; x < grid; x++) {
        arr.push({ x, y, key: `${x},${y}`, cx: offset + x * step, cy: offset + y * step });
      }
    }
    return arr;
  }, [grid, offset, step]);

  const glowColor = ordered ? "rgba(34,197,94,0.35)" : "rgba(255,107,0,0.38)";

  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center justify-center border border-white/[0.08] bg-[#08090C] ${
        size === "lg" ? "rounded-2xl p-2" : "rounded-xl"
      }`}
      style={{
        width: size === "lg" ? px + 16 : px,
        height: size === "lg" ? px + 16 : px,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.06), 0 0 ${size === "lg" ? 36 : 22}px -8px ${glowColor}`,
      }}
    >
      <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} fill="none">
        {cells.map((cell) => {
          const hit = pixels.get(cell.key);
          const color =
            hit?.tone === "emerald"
              ? hit.opacity > 0.85
                ? EMERALD_LIGHT
                : EMERALD
              : hit?.tone === "highlight"
                ? AMBER
                : ordered
                  ? EMERALD
                  : ORANGE;
          return (
            <rect
              key={cell.key}
              x={cell.cx}
              y={cell.cy}
              width={dot}
              height={dot}
              rx={rx}
              fill={color}
              opacity={hit ? hit.opacity : REST_OPACITY}
              style={{ transition: "opacity 160ms linear, fill 240ms ease" }}
            />
          );
        })}
      </svg>
    </span>
  );
}

const MICRO_PATTERNS: Record<"veg" | "jain" | "eggetarian" | "nonveg" | "allergy", string[]> = {
  veg: [
    "00110",
    "01110",
    "11110",
    "11100",
    "10000",
  ],
  jain: [
    "00100",
    "01110",
    "11111",
    "01110",
    "00100",
  ],
  eggetarian: [
    "00100",
    "01110",
    "01110",
    "01110",
    "00100",
  ],
  nonveg: [
    "00100",
    "01110",
    "11011",
    "11111",
    "01110",
  ],
  allergy: [
    "10001",
    "01010",
    "00100",
    "01010",
    "10001",
  ],
};

export function MicroDotBadge({
  kind,
  label,
}: {
  kind: "veg" | "jain" | "eggetarian" | "nonveg" | "allergy";
  label: string;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (reducedMotion) return undefined;
    const id = window.setInterval(() => setTick((t) => (t + 1) % 60), 260);
    return () => window.clearInterval(id);
  }, [reducedMotion]);

  const pattern = MICRO_PATTERNS[kind];
  const color =
    kind === "allergy"
      ? "#F87171"
      : kind === "eggetarian"
        ? "#FBBF24"
        : kind === "nonveg"
          ? "#FB923C"
          : "#34D399";
  const pillStyle =
    kind === "allergy"
      ? "border-red-400/30 bg-red-500/12 text-red-200"
      : kind === "eggetarian"
        ? "border-amber-400/30 bg-amber-500/12 text-amber-200"
        : kind === "nonveg"
          ? "border-[#FC8019]/35 bg-[#FC8019]/12 text-[#FFD1B3]"
          : "border-emerald-400/30 bg-emerald-500/12 text-emerald-200";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${pillStyle}`}
    >
      <svg width={14} height={14} viewBox="0 0 14 14" fill="none" aria-hidden="true">
        {pattern.map((row, y) =>
          row.split("").map((cell, x) => {
            const lit = cell === "1";
            const pulse =
              lit && !reducedMotion
                ? 0.58 + 0.42 * Math.sin(tick * 0.7 - (x + y) * 0.65)
                : lit
                  ? 0.96
                  : 0.14;
            return (
              <rect
                key={`${x},${y}`}
                x={0.9 + x * 2.55}
                y={0.9 + y * 2.55}
                width={1.9}
                height={1.9}
                rx={0.5}
                fill={color}
                opacity={pulse}
                style={{ transition: "opacity 220ms linear" }}
              />
            );
          }),
        )}
      </svg>
      <span>{label}</span>
    </span>
  );
}
