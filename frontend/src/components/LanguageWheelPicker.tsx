import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent, type WheelEvent } from "react";

export interface WheelLanguage {
  id: "en" | "hi" | "kn" | "te" | "ta";
  code: string;
  label: string;
  speechLang: string;
  placeholder: string;
}

export const WHEEL_LANGUAGES: WheelLanguage[] = [
  {
    id: "en",
    code: "EN",
    label: "English",
    speechLang: "en-IN",
    placeholder: "Ask in English...",
  },
  {
    id: "hi",
    code: "हिं",
    label: "Hindi / Hinglish",
    speechLang: "hi-IN",
    placeholder: "Hindi ya Hinglish mein poochein...",
  },
  {
    id: "kn",
    code: "ಕನ್",
    label: "Kannada",
    speechLang: "kn-IN",
    placeholder: "ಕನ್ನಡದಲ್ಲಿ ಕೇಳಿ...",
  },
  {
    id: "te",
    code: "తె",
    label: "Telugu",
    speechLang: "te-IN",
    placeholder: "తెలుగులో అడగండి...",
  },
  {
    id: "ta",
    code: "தமி",
    label: "Tamil",
    speechLang: "ta-IN",
    placeholder: "தமிழில் கேளுங்கள்...",
  },
];

const OFFSETS = [-2, -1, 0, 1, 2] as const;
const SLOT_HEIGHT = 32;
const WHEEL_THROTTLE_MS = 110;
const TOUCH_STEP_PX = 28;

interface Props {
  value: WheelLanguage["id"];
  onChange: (lang: WheelLanguage) => void;
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length;
}

export default function LanguageWheelPicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastWheelRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);

  const activeIndex = Math.max(
    0,
    WHEEL_LANGUAGES.findIndex((lang) => lang.id === value),
  );
  const activeLang = WHEEL_LANGUAGES[activeIndex];

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const listener = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  const stepIndex = (delta: number) => {
    const nextIdx = wrapIndex(activeIndex + delta, WHEEL_LANGUAGES.length);
    onChange(WHEEL_LANGUAGES[nextIdx]);
  };

  const handleWheel = (ev: WheelEvent<HTMLDivElement>) => {
    if (!open) return;
    ev.preventDefault();
    const now = performance.now();
    if (now - lastWheelRef.current < WHEEL_THROTTLE_MS) return;
    if (Math.abs(ev.deltaY) < 4) return;
    lastWheelRef.current = now;
    stepIndex(ev.deltaY > 0 ? 1 : -1);
  };

  const handleTouchStart = (ev: TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = ev.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (ev: TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null) return;
    const currentY = ev.touches[0]?.clientY ?? touchStartYRef.current;
    const diff = touchStartYRef.current - currentY;
    if (Math.abs(diff) >= TOUCH_STEP_PX) {
      stepIndex(diff > 0 ? 1 : -1);
      touchStartYRef.current = currentY;
    }
  };

  const handleTouchEnd = () => {
    touchStartYRef.current = null;
  };

  const handleKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "ArrowUp") {
      ev.preventDefault();
      stepIndex(-1);
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      stepIndex(1);
    } else if (ev.key === "Enter" || ev.key === "Escape") {
      ev.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="relative h-11 w-11 shrink-0"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Collapsed 44x44 obsidian liquid glass circle */}
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Select language (current: ${activeLang.label})`}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="prismatic-rim group flex h-11 w-11 cursor-pointer items-center justify-center rounded-full backdrop-blur-2xl transition hover:shadow-[0_0_22px_rgba(252,128,25,0.38)] active:scale-95"
        >
          <span
            className="flex h-full w-full items-center justify-center rounded-full text-sm font-semibold text-white"
            style={{
              background: "radial-gradient(120% 100% at 50% 0%, #1e2028 0%, #06070a 80%)",
              boxShadow: "inset 0 1px 1px rgba(255,255,255,0.12)",
            }}
          >
            {activeLang.code}
          </span>
        </button>
      ) : (
        /* Expanded vertical frosted capsule growing UPWARD */
        <div className="absolute -left-[5px] bottom-0 z-40">
          <div
            role="listbox"
            aria-label="Language wheel picker"
            tabIndex={0}
            onWheel={handleWheel}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onKeyDown={handleKeyDown}
            className="prismatic-rim h-[176px] w-[54px] rounded-full shadow-2xl shadow-black/80 outline-none focus-visible:ring-2 focus-visible:ring-[#FC8019]/50"
          >
            <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-full border border-white/15 bg-[#090A0E]/95 backdrop-blur-2xl">
              {/* Active center Swiggy-orange selector lens */}
              <div
                className="pointer-events-none absolute inset-x-0 top-1/2 h-[34px] -translate-y-1/2 border-y border-[#FC8019]/45 bg-[#FC8019]/18"
                aria-hidden="true"
              />

              {/* Vertical drum with top/bottom fade mask */}
              <div className="relative flex h-full w-full flex-col items-center justify-center [mask-image:linear-gradient(to_bottom,transparent,black_20%,black_80%,transparent)]">
                {OFFSETS.map((offset) => {
                  const idx = wrapIndex(activeIndex + offset, WHEEL_LANGUAGES.length);
                  const lang = WHEEL_LANGUAGES[idx];
                  const isCenter = offset === 0;
                  const abs = Math.abs(offset);

                  const tiltDeg = reducedMotion ? 0 : offset * -24;
                  const scale = isCenter ? 1.05 : abs === 1 ? 0.9 : 0.75;
                  const opacity = isCenter ? 1 : abs === 1 ? 0.6 : 0.25;
                  const translateY = offset * SLOT_HEIGHT;

                  return (
                    <button
                      key={`${offset}-${lang.id}`}
                      type="button"
                      role="option"
                      aria-selected={isCenter}
                      onClick={() => {
                        if (isCenter) {
                          setOpen(false);
                        } else {
                          onChange(lang);
                        }
                      }}
                      className={`absolute left-0 right-0 flex h-[32px] cursor-pointer items-center justify-center text-sm ${
                        reducedMotion ? "" : "transition-all duration-150 ease-out"
                      } ${
                        isCenter
                          ? "font-semibold text-white"
                          : abs === 1
                            ? "font-medium text-white/70 hover:text-white"
                            : "font-normal text-white/35 hover:text-white/70"
                      }`}
                      style={{
                        opacity,
                        transform: reducedMotion
                          ? `translateY(${translateY}px) scale(${scale})`
                          : `translateY(${translateY}px) perspective(180px) rotateX(${tiltDeg}deg) scale(${scale})`,
                      }}
                    >
                      {lang.code}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Floating tooltip pill showing full language name */}
            <span
              className="pointer-events-none absolute left-[64px] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-white/[0.12] bg-[#0B0C10]/95 px-2.5 py-1 text-[11px] font-medium text-white/90 shadow-xl backdrop-blur-xl"
              aria-hidden="true"
            >
              {activeLang.label}
            </span>
          </div>
        </div>
      )}

      {/* Subtle hover tooltip when collapsed */}
      {!open && hovered ? (
        <span
          className="pointer-events-none absolute -top-9 left-0 z-40 whitespace-nowrap rounded-full border border-white/[0.12] bg-[#0B0C10]/95 px-2.5 py-1 text-[11px] font-medium text-white/85 shadow-xl backdrop-blur-xl"
          aria-hidden="true"
        >
          {activeLang.label}
        </span>
      ) : null}
    </div>
  );
}
