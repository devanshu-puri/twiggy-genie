import type { ButtonHTMLAttributes, ReactNode } from "react";

export type LiquidGlassShape = "circle" | "pill";
export type LiquidGlassVariant = "obsidian" | "brand" | "emerald" | "light-brand";

interface LiquidGlassButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  shape?: LiquidGlassShape;
  variant?: LiquidGlassVariant;
  children: ReactNode;
}

const VARIANT_RIM: Record<LiquidGlassVariant, string> = {
  obsidian: "prismatic-rim",
  brand: "prismatic-rim prismatic-rim-brand",
  emerald: "prismatic-rim prismatic-rim-emerald",
  "light-brand": "prismatic-rim prismatic-rim-light-brand",
};

const VARIANT_SURFACE: Record<LiquidGlassVariant, string> = {
  obsidian: "liquid-glass-surface text-[#9ca3af] group-hover:text-white",
  brand: "liquid-glass-surface text-[#fde68a] group-hover:text-white",
  emerald: "liquid-glass-surface text-[#6ee7b7] group-hover:text-white",
  "light-brand":
    "bg-[#FDFBF7] text-[#0B0C10] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] group-hover:bg-white",
};

export default function LiquidGlassButton({
  shape = "pill",
  variant = "obsidian",
  disabled = false,
  className = "",
  type = "button",
  children,
  ...rest
}: LiquidGlassButtonProps) {
  const isCircle = shape === "circle";

  return (
    <button
      type={type}
      disabled={disabled}
      className={`group inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 ${
        isCircle ? "h-[39px] w-[39px] aspect-square" : ""
      } ${VARIANT_RIM[variant]} ${className}`}
      {...rest}
    >
      <span
        className={`inline-flex items-center justify-center gap-1.5 rounded-full font-semibold transition-colors duration-150 ${
          isCircle ? "h-full w-full" : "w-full px-4 py-2 text-xs tracking-[-0.01em]"
        } ${VARIANT_SURFACE[variant]}`}
      >
        {children}
      </span>
    </button>
  );
}
