/** Tiny 5x5 hardware LED dot-matrix cuisine micro-icon matching Twiggy Genie's hero motif. */

interface Props {
  cuisine: string;
}

const BOWL_PATTERN = [
  "01010",
  "00100",
  "11111",
  "11111",
  "01110",
];

const FLAME_PATTERN = [
  "00100",
  "01110",
  "11011",
  "11111",
  "01110",
];

const DESSERT_PATTERN = [
  "00100",
  "01110",
  "11111",
  "01110",
  "01110",
];

const LEAF_PATTERN = [
  "00111",
  "01101",
  "11010",
  "10100",
  "11000",
];

const WAVE_PATTERN = [
  "01010",
  "10101",
  "01010",
  "10101",
  "01010",
];

function resolvePattern(cuisine: string): { grid: string[]; color: string; glow: string } {
  const c = cuisine.toLowerCase();
  if (c.includes("healthy") || c.includes("veg") || c.includes("salad")) {
    return { grid: LEAF_PATTERN, color: "#34D399", glow: "rgba(52,211,153,0.45)" };
  }
  if (c.includes("dessert") || c.includes("sweet")) {
    return { grid: DESSERT_PATTERN, color: "#FFB067", glow: "rgba(255,176,103,0.45)" };
  }
  if (c.includes("chinese") || c.includes("street")) {
    return { grid: FLAME_PATTERN, color: "#FF5200", glow: "rgba(255,82,0,0.5)" };
  }
  if (c.includes("seafood")) {
    return { grid: WAVE_PATTERN, color: "#FB923C", glow: "rgba(251,146,60,0.45)" };
  }
  return { grid: BOWL_PATTERN, color: "#FF6B00", glow: "rgba(255,107,0,0.48)" };
}

export default function CuisineDotIcon({ cuisine }: Props) {
  const { grid, color, glow } = resolvePattern(cuisine);
  const size = 26;
  const step = 4.2;
  const dot = 2.9;
  const offset = (size - (5 - 1) * step - dot) / 2;

  return (
    <span
      aria-hidden="true"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0a0a0c]"
      style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.05), 0 0 18px -8px ${glow}` }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none">
        {grid.map((row, y) =>
          row.split("").map((cell, x) => {
            const lit = cell === "1";
            return (
              <rect
                key={`${x},${y}`}
                x={offset + x * step}
                y={offset + y * step}
                width={dot}
                height={dot}
                rx={0.8}
                fill={color}
                opacity={lit ? 0.96 : 0.14}
              />
            );
          }),
        )}
      </svg>
    </span>
  );
}
