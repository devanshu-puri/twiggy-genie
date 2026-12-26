import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

export interface HeroSceneMeta {
  id: "bowl" | "plate" | "scooter" | "shield";
  caption: string;
}

export const HERO_SCENES: HeroSceneMeta[] = [
  { id: "bowl", caption: "Curated for your diet" },
  { id: "plate", caption: "Zero allergen guesswork" },
  { id: "scooter", caption: "Live kitchen tracking" },
  { id: "shield", caption: "Sealed Trust Receipts" },
];

interface Props {
  activeIndex: number;
  onSelectIndex?: (idx: number) => void;
  size?: "sm" | "lg";
}

const GRID = 17;
const REST_OPACITY = 0.085;
const ORANGE = "#FF6B00";
const AMBER = "#FFB067";
const EMERALD = "#22C55E";
const EMERALD_LIGHT = "#86EFAC";

type PixelMap = Map<string, { opacity: number; tone: "primary" | "highlight" | "emerald" }>;

function setPx(
  map: PixelMap,
  x: number,
  y: number,
  opacity = 1,
  tone: "primary" | "highlight" | "emerald" = "primary",
) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix >= 0 && ix < GRID && iy >= 0 && iy < GRID) {
    map.set(`${ix},${iy}`, { opacity, tone });
  }
}

/** 1. Steaming Biryani Pot / Bowl with gentle animated rising steam plumes. */
function buildBowlPixels(tick: number): PixelMap {
  const map: PixelMap = new Map();
  // Bowl / Handi body
  const rows: Array<[number, number, number, number]> = [
    [9, 3, 13, 1.0],
    [10, 3, 13, 0.92],
    [11, 3, 13, 0.88],
    [12, 4, 12, 0.9],
    [13, 5, 11, 0.95],
    [14, 6, 10, 0.85],
  ];
  for (const [y, x0, x1, op] of rows) {
    for (let x = x0; x <= x1; x++) {
      const isRim = y === 9;
      const isEdge = x === x0 || x === x1;
      setPx(
        map,
        x,
        y,
        isRim ? 1 : isEdge ? op : op * 0.78,
        isRim ? "highlight" : "primary",
      );
    }
  }
  // Side handles
  setPx(map, 2, 9, 0.9, "highlight");
  setPx(map, 14, 9, 0.9, "highlight");
  // Garnish / dome peeking over rim
  for (let x = 5; x <= 11; x++) {
    setPx(map, x, 8, x === 8 ? 0.98 : 0.72, "highlight");
  }
  setPx(map, 7, 7, 0.55, "primary");
  setPx(map, 9, 7, 0.55, "primary");
  // Base shadow line
  for (let x = 6; x <= 10; x++) {
    setPx(map, x, 15, 0.35, "primary");
  }
  // 3 animated curling steam columns rising above the bowl
  const cols = [5, 8, 11];
  cols.forEach((cx, ci) => {
    for (let row = 0; row < 5; row++) {
      const y = 6 - row;
      const wave = Math.round(Math.sin((tick * 0.75 + row * 0.9 + ci * 1.4)) * 0.7);
      const pulse = 0.5 + 0.5 * Math.sin(tick * 0.65 - row * 0.85 + ci * 1.1);
      const op = 0.25 + 0.72 * pulse * (1 - row * 0.14);
      setPx(map, cx + wave, y, op, pulse > 0.65 ? "highlight" : "primary");
    }
  });
  return map;
}

/** 2. Thali Plate with 3 inner katori bowls & spoon + subtle verification ring scan. */
function buildPlatePixels(tick: number): PixelMap {
  const map: PixelMap = new Map();
  const cx = 7;
  const cy = 8;
  // Circular thali rim (radius ~5.6)
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 5.1 && d <= 6.1) {
        const angle = Math.atan2(y - cy, x - cx);
        const sweep = Math.cos(angle - tick * 0.55);
        setPx(
          map,
          x,
          y,
          sweep > 0.55 ? 1.0 : 0.78,
          sweep > 0.55 ? "highlight" : "primary",
        );
      }
    }
  }
  // Three inner katori bowls inside the thali
  const katoris: Array<[number, number]> = [
    [5, 6],
    [9, 6],
    [5, 10],
  ];
  for (const [kx, ky] of katoris) {
    setPx(map, kx, ky - 1, 0.9, "highlight");
    setPx(map, kx - 1, ky, 0.85, "primary");
    setPx(map, kx, ky, 0.55, "highlight");
    setPx(map, kx + 1, ky, 0.85, "primary");
    setPx(map, kx, ky + 1, 0.9, "primary");
  }
  // Rice / flatbread dot cluster bottom-right inside plate
  setPx(map, 9, 9, 0.82, "highlight");
  setPx(map, 10, 10, 0.82, "primary");
  setPx(map, 9, 10, 0.95, "highlight");
  setPx(map, 8, 10, 0.7, "primary");
  // Spoon along right edge (x = 15)
  setPx(map, 15, 3, 0.88, "highlight");
  setPx(map, 14, 4, 0.9, "highlight");
  setPx(map, 15, 4, 1.0, "highlight");
  setPx(map, 16, 4, 0.9, "highlight");
  setPx(map, 15, 5, 0.95, "highlight");
  for (let y = 6; y <= 13; y++) {
    setPx(map, 15, y, y < 10 ? 0.85 : 0.72, "primary");
  }
  return map;
}

/** 3. Delivery Scooter gliding horizontally with rider, thermal box & scrolling road dashes. */
function buildScooterPixels(tick: number): PixelMap {
  const map: PixelMap = new Map();
  // Smooth subtle bounce + horizontal travel across the 17x17 matrix
  const bounce = tick % 4 === 0 ? -1 : 0;

  const body: Array<[number, number, number, "primary" | "highlight"]> = [
    // Thermal delivery box on rear rack
    [0, 6, 0.95, "highlight"],
    [1, 6, 1.0, "highlight"],
    [2, 6, 0.95, "highlight"],
    [0, 7, 0.88, "primary"],
    [1, 7, 0.92, "primary"],
    [2, 7, 0.88, "primary"],
    [0, 8, 0.9, "primary"],
    [1, 8, 0.92, "primary"],
    [2, 8, 0.9, "primary"],
    // Rider helmet & torso
    [5, 4, 0.95, "highlight"],
    [6, 4, 1.0, "highlight"],
    [5, 5, 0.9, "primary"],
    [6, 5, 0.95, "highlight"],
    [4, 6, 0.85, "primary"],
    [5, 6, 0.95, "primary"],
    [6, 6, 0.9, "primary"],
    // Arms reaching handlebars
    [7, 6, 0.9, "highlight"],
    [8, 6, 0.95, "highlight"],
    // Seat & chassis
    [3, 9, 0.95, "primary"],
    [4, 9, 1.0, "primary"],
    [5, 9, 1.0, "primary"],
    [6, 9, 0.95, "primary"],
    [7, 9, 0.95, "primary"],
    [8, 9, 1.0, "primary"],
    [3, 10, 0.85, "primary"],
    [4, 10, 0.85, "primary"],
    [5, 10, 0.85, "primary"],
    [6, 10, 0.85, "primary"],
    [7, 10, 0.85, "primary"],
    [8, 10, 0.9, "primary"],
    // Front column + headlight
    [8, 7, 0.95, "primary"],
    [8, 8, 0.95, "primary"],
    [9, 7, 1.0, "highlight"],
    [10, 7, 0.65, "highlight"],
    // Rear wheel
    [2, 11, 0.95, "highlight"],
    [3, 11, 1.0, "highlight"],
    [2, 12, 0.95, "primary"],
    [3, 12, 0.95, "primary"],
    // Front wheel
    [8, 11, 0.95, "highlight"],
    [9, 11, 1.0, "highlight"],
    [8, 12, 0.95, "primary"],
    [9, 12, 0.95, "primary"],
  ];

  // Keep the full scooter unclipped and cruising smoothly across the 17x17 matrix
  const ox = Math.round(3 + Math.sin(tick * 0.35) * 2);
  for (const [bx, by, op, tone] of body) {
    setPx(map, bx + ox, by + (by <= 10 ? bounce : 0), op, tone);
  }
  // Slipstream speed lines behind the thermal box
  const trailOp = tick % 2 === 0 ? 0.52 : 0.28;
  setPx(map, ox - 2, 6, trailOp, "highlight");
  setPx(map, ox - 3, 6, trailOp * 0.55, "primary");
  setPx(map, ox - 2, 8, trailOp * 0.8, "primary");
  // Scrolling road dashes at y = 13
  for (let x = 0; x < GRID; x++) {
    if ((x + tick) % 3 !== 0) {
      setPx(map, x, 13, 0.34, "primary");
    }
  }
  return map;
}

/** 4. Verified Shield with animated emerald-to-orange glow & checkmark inside. */
function buildShieldPixels(tick: number): PixelMap {
  const map: PixelMap = new Map();
  // Symmetric shield outline on 17x17
  const shieldOutline: Array<[number, number]> = [
    [5, 2], [6, 2], [7, 2], [8, 2], [9, 2], [10, 2], [11, 2],
    [3, 3], [4, 3], [12, 3], [13, 3],
    [3, 4], [13, 4],
    [3, 5], [13, 5],
    [3, 6], [13, 6],
    [3, 7], [13, 7],
    [3, 8], [13, 8],
    [4, 9], [12, 9],
    [4, 10], [12, 10],
    [5, 11], [11, 11],
    [6, 12], [10, 12],
    [7, 13], [9, 13],
    [8, 14],
  ];
  shieldOutline.forEach(([x, y], idx) => {
    const wave = 0.72 + 0.28 * Math.sin(tick * 0.55 - idx * 0.25);
    const tone: "primary" | "highlight" | "emerald" =
      y <= 5 ? "emerald" : y <= 9 ? "highlight" : "primary";
    setPx(map, x, y, wave, tone);
  });
  // Soft inner fill shimmer
  for (let y = 4; y <= 11; y++) {
    const span = y <= 8 ? 4 : y === 9 ? 3 : y === 10 ? 3 : 2;
    for (let dx = -span; dx <= span; dx++) {
      const k = `${8 + dx},${y}`;
      if (!map.has(k)) {
        setPx(map, 8 + dx, y, 0.16, "emerald");
      }
    }
  }
  // Crisp checkmark sequence drawn cleanly inside shield
  const check: Array<[number, number]> = [
    [5, 8],
    [6, 9],
    [7, 10],
    [8, 9],
    [9, 8],
    [10, 7],
    [11, 6],
  ];
  const progress = (tick % 14) + 1;
  check.forEach(([x, y], i) => {
    const lit = i < Math.min(check.length, progress + 2);
    setPx(map, x, y, lit ? 1.0 : 0.25, "emerald");
    if (y + 1 <= 11 && lit && i >= 1 && i <= 5) {
      setPx(map, x, y + 1, 0.55, "emerald");
    }
  });
  return map;
}

export default function HeroFoodDotMatrix({ activeIndex, size = "lg" }: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (reducedMotion) return;
    const id = window.setInterval(() => setTick((t) => (t + 1) % 240), 160);
    return () => window.clearInterval(id);
  }, [reducedMotion]);

  const safeIdx = ((activeIndex % HERO_SCENES.length) + HERO_SCENES.length) % HERO_SCENES.length;
  const scene = HERO_SCENES[safeIdx];

  const pxSize = size === "sm" ? 204 : 256;
  const step = pxSize / GRID;
  const dot = step * 0.66;
  const pad = (step - dot) / 2;

  const activeMap = useMemo(() => {
    const t = reducedMotion ? 4 : tick;
    if (scene.id === "bowl") return buildBowlPixels(t);
    if (scene.id === "plate") return buildPlatePixels(t);
    if (scene.id === "scooter") return buildScooterPixels(t);
    return buildShieldPixels(t);
  }, [scene.id, tick, reducedMotion]);

  const cells = useMemo(() => {
    const out: Array<{ x: number; y: number; key: string }> = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        out.push({ x, y, key: `${x},${y}` });
      }
    }
    return out;
  }, []);

  const isShield = scene.id === "shield";

  return (
    <div className="flex flex-col items-center">
      <div
        className="relative flex items-center justify-center rounded-[32px] border border-white/[0.06] bg-[#0c0c0e]/90 p-5 shadow-[0_28px_80px_-24px_rgba(0,0,0,0.95)]"
        style={{
          boxShadow: isShield
            ? "0 0 90px -22px rgba(34,197,94,0.28), 0 0 60px -18px rgba(255,107,0,0.26), inset 0 1px 0 rgba(255,255,255,0.06)"
            : "0 0 96px -18px rgba(255,107,0,0.34), inset 0 1px 0 rgba(255,255,255,0.06)",
        }}
      >
        {/* Soft physical LED ambient bloom */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[32px] transition-colors duration-700"
          style={{
            background: isShield
              ? "radial-gradient(60% 60% at 50% 42%, rgba(34,197,94,0.16), rgba(255,107,0,0.09) 48%, transparent 78%)"
              : "radial-gradient(58% 58% at 50% 50%, rgba(255,107,0,0.19), transparent 76%)",
          }}
        />

        <AnimatePresence mode="wait">
          <motion.svg
            key={scene.id}
            width={pxSize}
            height={pxSize}
            viewBox={`0 0 ${pxSize} ${pxSize}`}
            fill="none"
            initial={reducedMotion ? false : { opacity: 0.2, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0.2, scale: 1.02 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 overflow-visible"
            role="img"
            aria-label={scene.caption}
          >
            {cells.map(({ x, y, key }) => {
              const info = activeMap.get(key);
              const fill =
                info?.tone === "emerald"
                  ? info.opacity > 0.75
                    ? EMERALD_LIGHT
                    : EMERALD
                  : info?.tone === "highlight"
                    ? AMBER
                    : ORANGE;
              const opacity = info ? info.opacity : REST_OPACITY;
              return (
                <rect
                  key={key}
                  x={x * step + pad}
                  y={y * step + pad}
                  width={dot}
                  height={dot}
                  rx={dot * 0.26}
                  fill={fill}
                  opacity={opacity}
                  style={
                    info && info.opacity >= 0.72
                      ? {
                          filter:
                            info.tone === "emerald"
                              ? "drop-shadow(0 0 3px rgba(34,197,94,0.62))"
                              : "drop-shadow(0 0 3px rgba(255,107,0,0.62))",
                        }
                      : undefined
                  }
                />
              );
            })}
          </motion.svg>
        </AnimatePresence>
      </div>

      <div className="mt-4 h-5 overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.p
            key={scene.id}
            initial={reducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.26 }}
            className="text-center text-xs font-medium tracking-wide text-zinc-400"
          >
            {scene.caption}
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  );
}
