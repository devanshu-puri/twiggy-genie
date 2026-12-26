import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

export type OrderStageStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED"
  | string;

export type OrderStageVisualState = "completed" | "active" | "upcoming";

interface Props {
  status: OrderStageStatus;
  state: OrderStageVisualState;
  size?: "sm" | "md";
  orderId?: string;
}

const GRID = 7;
const REST_OPACITY = 0.14;
const ORANGE = "#FF6B00";
const AMBER = "#FFB067";
const EMERALD = "#22C55E";
const MUTED = "#6B7280";

// Guard so the DELIVERED sparkle/confetti burst fires ONCE per order_id across rerenders.
const deliveredBurstPlayed = new Set<string>();

// Checkmark pixel order (left-to-right draw sequence) on 7x7 grid.
const CHECK_SEQUENCE: Array<[number, number]> = [
  [1, 3],
  [2, 4],
  [3, 5],
  [4, 4],
  [5, 3],
  [6, 2],
];
const CHECK_INDEX_MAP = new Map<string, number>(
  CHECK_SEQUENCE.map(([x, y], i) => [`${x},${y}`, i]),
);

// Outer sparkle ring coordinates for one-time DELIVERED burst.
const SPARKLE_PIXELS = new Set([
  "0,0", "3,0", "6,0",
  "0,3", "6,3",
  "0,6", "3,6", "6,6",
]);

// Base cooking pot/bowl silhouette for PREPARING.
const POT_PIXELS = new Set([
  "1,4", "2,4", "3,4", "4,4", "5,4",
  "1,5", "2,5", "3,5", "4,5", "5,5",
  "2,6", "3,6", "4,6",
]);

// Mini scooter silhouette shifted horizontally by `offset`.
const SCOOTER_TEMPLATE: Array<[number, number, number]> = [
  [0, 5, 0.85], // rear wheel
  [2, 5, 0.85], // front wheel
  [0, 4, 0.95], // deck rear
  [1, 4, 1.0], // deck mid
  [2, 4, 0.95], // front fork
  [2, 3, 1.0], // handlebar stem
  [1, 3, 0.95], // rider body
  [1, 2, 0.9], // rider helmet
];

export default function OrderStageDotMatrix({
  status,
  state,
  size = "sm",
  orderId,
}: Props) {
  const reducedMotion = Boolean(useReducedMotion());
  const px = size === "md" ? 24 : 16;
  const dotSize = size === "md" ? 2.15 : 1.55;
  const step = size === "md" ? 3.2 : 2.15;
  const offset = (px - (GRID - 1) * step - dotSize) / 2;
  const rx = size === "md" ? 0.7 : 0.45;

  const isDelivered = status === "DELIVERED";
  const isCompleted = state === "completed" || (isDelivered && state === "active");
  const isActive = state === "active" && !isDelivered;

  const burstKey = orderId ? `${orderId}:DELIVERED` : "anon:DELIVERED";
  const shouldBurstRef = useRef(false);
  const [burstDone, setBurstDone] = useState(() => deliveredBurstPlayed.has(burstKey));

  useEffect(() => {
    if (isDelivered && !reducedMotion && !deliveredBurstPlayed.has(burstKey)) {
      deliveredBurstPlayed.add(burstKey);
      shouldBurstRef.current = true;
      const timer = window.setTimeout(() => setBurstDone(true), 950);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isDelivered, reducedMotion, burstKey]);

  // Precompute all 49 coordinates once per size.
  const cells = useMemo(() => {
    const arr: Array<{ x: number; y: number; key: string; cx: number; cy: number }> = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        arr.push({
          x,
          y,
          key: `${x},${y}`,
          cx: offset + x * step,
          cy: offset + y * step,
        });
      }
    }
    return arr;
  }, [offset, step]);

  // Lightweight 6-fps frame tick only for active PREPARING / OUT_FOR_DELIVERY animations.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reducedMotion || !isActive) return;
    if (status !== "PREPARING" && status !== "OUT_FOR_DELIVERY") return;
    const interval = window.setInterval(
      () => setTick((n) => (n + 1) % 60),
      status === "PREPARING" ? 240 : 140,
    );
    return () => window.clearInterval(interval);
  }, [reducedMotion, isActive, status]);

  const activeColor = isCompleted ? EMERALD : isActive ? ORANGE : MUTED;

  // Render helper for static / reduced-motion glyphs or upcoming state.
  const getStaticOpacity = (x: number, y: number, key: string): number => {
    if (state === "upcoming") return 0.16;
    if (isCompleted) return CHECK_INDEX_MAP.has(key) ? 1.0 : REST_OPACITY;
    if (status === "PLACED") {
      const d = Math.hypot(x - 3, y - 3);
      return d <= 0.8 ? 1.0 : d <= 1.8 ? 0.55 : REST_OPACITY;
    }
    if (status === "ACCEPTED") return CHECK_INDEX_MAP.has(key) ? 1.0 : REST_OPACITY;
    if (status === "PREPARING") {
      if (POT_PIXELS.has(key)) return 0.9;
      if ((x === 2 || x === 4) && y <= 2) return 0.55;
      return REST_OPACITY;
    }
    if (status === "OUT_FOR_DELIVERY") {
      const hit = SCOOTER_TEMPLATE.find(([sx, sy]) => sx + 2 === x && sy === y);
      return hit ? hit[2] : REST_OPACITY;
    }
    return REST_OPACITY;
  };

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: px, height: px }}
      aria-hidden="true"
    >
      {/* Subtle orange pulse ring behind active dot-matrix */}
      {isActive && !reducedMotion ? (
        <motion.span
          className="pointer-events-none absolute inset-0 rounded-md"
          style={{ boxShadow: `0 0 0 1px ${ORANGE}55, 0 0 10px ${ORANGE}40` }}
          animate={{ opacity: [0.35, 0.9, 0.35], scale: [0.96, 1.06, 0.96] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        />
      ) : null}

      <svg
        width={px}
        height={px}
        viewBox={`0 0 ${px} ${px}`}
        fill="none"
        className="overflow-visible"
      >
        {cells.map(({ x, y, key, cx, cy }) => {
          // 1. Reduced motion or upcoming state -> crisp static dot matrix.
          if (reducedMotion || state === "upcoming") {
            const op = getStaticOpacity(x, y, key);
            return (
              <rect
                key={key}
                x={cx}
                y={cy}
                width={dotSize}
                height={dotSize}
                rx={rx}
                fill={activeColor}
                opacity={op}
              />
            );
          }

          // 2. DELIVERED (one-time radiating sparkle burst) or completed stage checkmark.
          if (isCompleted) {
            const checkIdx = CHECK_INDEX_MAP.get(key);
            const isSparkle = isDelivered && SPARKLE_PIXELS.has(key);
            const playBurst = isSparkle && shouldBurstRef.current && !burstDone;
            if (checkIdx !== undefined) {
              return (
                <motion.rect
                  key={key}
                  x={cx}
                  y={cy}
                  width={dotSize}
                  height={dotSize}
                  rx={rx}
                  fill={EMERALD}
                  initial={isDelivered && shouldBurstRef.current ? { opacity: 0.2, scale: 0.7 } : false}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: checkIdx * 0.045, duration: 0.22 }}
                  style={{
                    transformOrigin: `${cx + dotSize / 2}px ${cy + dotSize / 2}px`,
                    filter: "drop-shadow(0 0 2px rgba(34,197,94,0.55))",
                  }}
                />
              );
            }
            if (playBurst) {
              return (
                <motion.rect
                  key={key}
                  x={cx}
                  y={cy}
                  width={dotSize}
                  height={dotSize}
                  rx={rx}
                  fill={x === 3 || y === 3 ? EMERALD : AMBER}
                  initial={{ opacity: 0, scale: 0.3 }}
                  animate={{ opacity: [0, 1, 0], scale: [0.3, 1.35, 0.4] }}
                  transition={{
                    duration: 0.72,
                    delay: 0.14 + ((x + y) % 3) * 0.06,
                    ease: "easeOut",
                  }}
                  style={{ transformOrigin: `${cx + dotSize / 2}px ${cy + dotSize / 2}px` }}
                />
              );
            }
            return (
              <rect
                key={key}
                x={cx}
                y={cy}
                width={dotSize}
                height={dotSize}
                rx={rx}
                fill={EMERALD}
                opacity={REST_OPACITY}
              />
            );
          }

          // 3. PLACED -> expanding concentric ripple ring.
          if (status === "PLACED") {
            const dist = Math.hypot(x - 3, y - 3);
            const delay = dist * 0.16;
            return (
              <motion.rect
                key={key}
                x={cx}
                y={cy}
                width={dotSize}
                height={dotSize}
                rx={rx}
                fill={dist <= 1.1 ? AMBER : ORANGE}
                animate={{
                  opacity: [REST_OPACITY, dist <= 2.6 ? 1 : 0.65, REST_OPACITY],
                  scale: [0.85, 1.18, 0.85],
                }}
                transition={{
                  duration: 1.45,
                  repeat: Infinity,
                  delay,
                  ease: "easeInOut",
                }}
                style={{ transformOrigin: `${cx + dotSize / 2}px ${cy + dotSize / 2}px` }}
              />
            );
          }

          // 4. ACCEPTED -> sequential dot-by-dot checkmark draw.
          if (status === "ACCEPTED") {
            const checkIdx = CHECK_INDEX_MAP.get(key);
            if (checkIdx !== undefined) {
              return (
                <motion.rect
                  key={key}
                  x={cx}
                  y={cy}
                  width={dotSize}
                  height={dotSize}
                  rx={rx}
                  fill={ORANGE}
                  animate={{ opacity: [0.18, 1, 1, 0.35] }}
                  transition={{
                    duration: 1.6,
                    repeat: Infinity,
                    delay: checkIdx * 0.09,
                    times: [0, 0.2, 0.72, 1],
                    ease: "easeInOut",
                  }}
                  style={{ filter: "drop-shadow(0 0 2px rgba(255,107,0,0.55))" }}
                />
              );
            }
            return (
              <rect
                key={key}
                x={cx}
                y={cy}
                width={dotSize}
                height={dotSize}
                rx={rx}
                fill={ORANGE}
                opacity={REST_OPACITY}
              />
            );
          }

          // 5. PREPARING -> warm cooking bowl glow + rising steam columns.
          if (status === "PREPARING") {
            const isPot = POT_PIXELS.has(key);
            const steamCol = x === 2 || x === 3 || x === 4;
            if (isPot) {
              const glowWave = 0.78 + 0.22 * Math.sin((tick + x) * 0.7);
              return (
                <rect
                  key={key}
                  x={cx}
                  y={cy}
                  width={dotSize}
                  height={dotSize}
                  rx={rx}
                  fill={y === 4 ? AMBER : ORANGE}
                  opacity={glowWave}
                />
              );
            }
            if (steamCol && y <= 3) {
              const phase = (tick + (x === 3 ? 2 : x === 4 ? 4 : 0)) % 5;
              const targetY = 3 - phase;
              const dist = Math.abs(y - targetY);
              const op = dist === 0 ? 0.95 : dist === 1 ? 0.45 : REST_OPACITY;
              return (
                <rect
                  key={key}
                  x={cx}
                  y={cy}
                  width={dotSize}
                  height={dotSize}
                  rx={rx}
                  fill={AMBER}
                  opacity={op}
                />
              );
            }
            return (
              <rect
                key={key}
                x={cx}
                y={cy}
                width={dotSize}
                height={dotSize}
                rx={rx}
                fill={ORANGE}
                opacity={REST_OPACITY}
              />
            );
          }

          // 6. OUT_FOR_DELIVERY -> mini dot-matrix scooter gliding horizontally with motion trail.
          if (status === "OUT_FOR_DELIVERY") {
            const shift = (tick % 11) - 3; // glides cleanly across -3..+7
            const hit = SCOOTER_TEMPLATE.find(([sx, sy]) => sx + shift === x && sy === y);
            const trailHit = SCOOTER_TEMPLATE.find(
              ([sx, sy]) => sx + shift - 1 === x && sy === y && (sy === 3 || sy === 4),
            );
            const isRoad = y === 6;
            let op = REST_OPACITY;
            let fill = ORANGE;
            if (hit) {
              op = hit[2];
              fill = hit[1] <= 2 ? AMBER : ORANGE;
            } else if (trailHit) {
              op = 0.38;
              fill = AMBER;
            } else if (isRoad && (x + tick) % 2 === 0) {
              op = 0.34;
            }
            return (
              <rect
                key={key}
                x={cx}
                y={cy}
                width={dotSize}
                height={dotSize}
                rx={rx}
                fill={fill}
                opacity={op}
                style={hit ? { filter: "drop-shadow(0 0 1.8px rgba(255,107,0,0.55))" } : undefined}
              />
            );
          }

          return (
            <rect
              key={key}
              x={cx}
              y={cy}
              width={dotSize}
              height={dotSize}
              rx={rx}
              fill={activeColor}
              opacity={REST_OPACITY}
            />
          );
        })}
      </svg>
    </span>
  );
}
