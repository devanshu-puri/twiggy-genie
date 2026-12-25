import type { ButtonHTMLAttributes, ReactNode } from "react";

export type LiquidGlassShape = "circle" | "pill";
export type LiquidGlassVariant = "obsidian" | "brand" | "emerald";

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
};

const VARIANT_TEXT: Record<LiquidGlassVariant, string> = {
  obsidian: "text-[#9ca3af] group-hover:text-white",
  brand: "text-[#fde68a] group-hover:text-white",
  emerald: "text-[#6ee7b7] group-hover:text-white",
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
        className={`liquid-glass-surface inline-flex items-center justify-center gap-1.5 rounded-full font-semibold transition-colors duration-150 ${
          isCircle ? "h-full w-full" : "w-full px-4 py-2 text-xs tracking-[-0.01em]"
        } ${VARIANT_TEXT[variant]}`}
      >
        {children}
      </span>
    </button>
  );
}
