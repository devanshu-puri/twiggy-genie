import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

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

const COUNT = WHEEL_LANGUAGES.length;
const SLOT_HEIGHT = 34;
const OFFSETS = [-3, -2, -1, 0, 1, 2, 3] as const;
const TAP_THRESHOLD_PX = 6;

interface Props {
  value: WheelLanguage["id"];
  onChange: (lang: WheelLanguage) => void;
}

function wrapIndex(index: number): number {
  return ((index % COUNT) + COUNT) % COUNT;
}

export default function LanguageWheelPicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const initialIdx = Math.max(
    0,
    WHEEL_LANGUAGES.findIndex((lang) => lang.id === value),
  );
  const [renderPos, setRenderPos] = useState<number>(initialIdx);

  const capsuleRef = useRef<HTMLDivElement>(null);
  const posRef = useRef<number>(initialIdx);
  const velRef = useRef<number>(0);
  const targetRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const lastFrameTimeRef = useRef<number>(0);
  const committedIdxRef = useRef<number>(initialIdx);
  const onChangeRef = useRef(onChange);
  const reducedMotionRef = useRef(false);

  // Drag state refs (pointer + touch unified cleanly).
  const draggingRef = useRef(false);
  const lastYRef = useRef(0);
  const dragDistanceRef = useRef(0);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    reducedMotionRef.current = mq.matches;
    const listener = (ev: MediaQueryListEvent) => {
      setReducedMotion(ev.matches);
      reducedMotionRef.current = ev.matches;
    };
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const commitBoundary = useCallback((pos: number) => {
    const wrapped = wrapIndex(Math.round(pos));
    if (wrapped !== committedIdxRef.current) {
      committedIdxRef.current = wrapped;
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(6);
        } catch {
          // Ignore unsupported vibrate errors
        }
      }
      onChangeRef.current(WHEEL_LANGUAGES[wrapped]);
    }
  }, []);

  const stopAnimation = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    lastFrameTimeRef.current = 0;
  }, []);

  const startLoop = useCallback(() => {
    if (rafRef.current) return;
    lastFrameTimeRef.current = performance.now();

    const step = (now: number) => {
      const dt = Math.min(48, Math.max(4, now - (lastFrameTimeRef.current || now)));
      lastFrameTimeRef.current = now;
      const frameScale = dt / 16.6667;

      if (draggingRef.current) {
        rafRef.current = 0;
        return;
      }

      if (targetRef.current !== null) {
        // Explicit spring-ease toward tapped/keyboard target.
        const diff = targetRef.current - posRef.current;
        if (Math.abs(diff) < 0.002) {
          posRef.current = targetRef.current;
          targetRef.current = null;
          velRef.current = 0;
          setRenderPos(posRef.current);
          commitBoundary(posRef.current);
          rafRef.current = 0;
          return;
        }
        const ease = 1 - Math.pow(1 - 0.22, frameScale);
        posRef.current += diff * ease;
        setRenderPos(posRef.current);
        commitBoundary(posRef.current);
        rafRef.current = window.requestAnimationFrame(step);
        return;
      }

      // Momentum inertia decay (0.92 per 16ms frame).
      if (Math.abs(velRef.current) >= 0.015) {
        posRef.current += velRef.current * frameScale;
        velRef.current *= Math.pow(0.92, frameScale);
        setRenderPos(posRef.current);
        commitBoundary(posRef.current);
        rafRef.current = window.requestAnimationFrame(step);
        return;
      }

      // Magnetic snap to nearest integer slot.
      velRef.current = 0;
      const snapTarget = Math.round(posRef.current);
      const snapDiff = snapTarget - posRef.current;
      if (Math.abs(snapDiff) < 0.002) {
        posRef.current = snapTarget;
        setRenderPos(posRef.current);
        commitBoundary(posRef.current);
        rafRef.current = 0;
        return;
      }
      const ease = 1 - Math.pow(1 - 0.22, frameScale);
      posRef.current += snapDiff * ease;
      setRenderPos(posRef.current);
      commitBoundary(posRef.current);
      rafRef.current = window.requestAnimationFrame(step);
    };

    rafRef.current = window.requestAnimationFrame(step);
  }, [commitBoundary]);

  const animateToVirtualSlot = useCallback(
    (virtualSlot: number) => {
      velRef.current = 0;
      if (reducedMotionRef.current) {
        posRef.current = virtualSlot;
        targetRef.current = null;
        setRenderPos(virtualSlot);
        commitBoundary(virtualSlot);
        return;
      }
      targetRef.current = virtualSlot;
      startLoop();
    },
    [commitBoundary, startLoop],
  );

  // Sync external value changes when not actively dragging/animating.
  useEffect(() => {
    const extIdx = Math.max(
      0,
      WHEEL_LANGUAGES.findIndex((lang) => lang.id === value),
    );
    if (extIdx === committedIdxRef.current) return;
    committedIdxRef.current = extIdx;
    // Choose shortest wrapped distance from current float position.
    const currentWrapped = wrapIndex(Math.round(posRef.current));
    let delta = extIdx - currentWrapped;
    if (delta > COUNT / 2) delta -= COUNT;
    if (delta < -COUNT / 2) delta += COUNT;
    const nextPos = Math.round(posRef.current) + delta;
    stopAnimation();
    posRef.current = nextPos;
    targetRef.current = null;
    velRef.current = 0;
    setRenderPos(nextPos);
  }, [value, stopAnimation]);

  // Clean up animation frame on unmount.
  useEffect(() => stopAnimation, [stopAnimation]);

  // Close on Escape while open.
  useEffect(() => {
    if (!open) return;
    const onEscape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [open]);

  // Non-passive native DOM listeners so page NEVER scrolls while wheel/touching capsule.
  useEffect(() => {
    if (!open) return;
    const el = capsuleRef.current;
    if (!el) return;

    const onWheel = (ev: globalThis.WheelEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (Math.abs(ev.deltaY) < 0.5) return;
      targetRef.current = null;
      if (reducedMotionRef.current) {
        const next = Math.round(posRef.current) + (ev.deltaY > 0 ? 1 : -1);
        posRef.current = next;
        setRenderPos(next);
        commitBoundary(next);
        return;
      }
      const deltaSlots = Math.max(-0.85, Math.min(0.85, ev.deltaY / 140));
      posRef.current += deltaSlots;
      velRef.current = velRef.current * 0.45 + deltaSlots * 0.55;
      setRenderPos(posRef.current);
      commitBoundary(posRef.current);
      startLoop();
    };

    const onTouchStart = (ev: globalThis.TouchEvent) => {
      ev.stopPropagation();
      const y = ev.touches[0]?.clientY;
      if (y === undefined) return;
      stopAnimation();
      draggingRef.current = true;
      targetRef.current = null;
      lastYRef.current = y;
      dragDistanceRef.current = 0;
      velRef.current = 0;
    };

    const onTouchMove = (ev: globalThis.TouchEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!draggingRef.current) return;
      const y = ev.touches[0]?.clientY;
      if (y === undefined) return;
      const dy = y - lastYRef.current;
      lastYRef.current = y;
      dragDistanceRef.current += Math.abs(dy);
      const deltaSlots = -dy / SLOT_HEIGHT;
      posRef.current += deltaSlots;
      // Exponential moving average velocity in slots/frame.
      velRef.current = velRef.current * 0.55 + deltaSlots * 0.45;
      setRenderPos(posRef.current);
      commitBoundary(posRef.current);
    };

    const onTouchEnd = (ev: globalThis.TouchEvent) => {
      ev.stopPropagation();
      if (!draggingRef.current) return;
      draggingRef.current = false;
      if (reducedMotionRef.current) {
        const snap = Math.round(posRef.current);
        posRef.current = snap;
        velRef.current = 0;
        setRenderPos(snap);
        commitBoundary(snap);
      } else {
        startLoop();
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [open, commitBoundary, startLoop, stopAnimation]);

  // Desktop pointer drag (mouse click-drag inside wheel).
  const handlePointerDown = (ev: PointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === "touch") return; // handled by native non-passive touch listeners
    stopAnimation();
    draggingRef.current = true;
    targetRef.current = null;
    lastYRef.current = ev.clientY;
    dragDistanceRef.current = 0;
    velRef.current = 0;
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const handlePointerMove = (ev: PointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === "touch" || !draggingRef.current) return;
    const dy = ev.clientY - lastYRef.current;
    lastYRef.current = ev.clientY;
    dragDistanceRef.current += Math.abs(dy);
    const deltaSlots = -dy / SLOT_HEIGHT;
    posRef.current += deltaSlots;
    velRef.current = velRef.current * 0.55 + deltaSlots * 0.45;
    setRenderPos(posRef.current);
    commitBoundary(posRef.current);
  };

  const handlePointerUp = (ev: PointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === "touch" || !draggingRef.current) return;
    draggingRef.current = false;
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore if capture already released
    }
    if (dragDistanceRef.current >= TAP_THRESHOLD_PX) {
      startLoop();
    }
  };

  const handleKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "ArrowUp") {
      ev.preventDefault();
      animateToVirtualSlot(Math.round(posRef.current) - 1);
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      animateToVirtualSlot(Math.round(posRef.current) + 1);
    } else if (ev.key === "Enter" || ev.key === "Escape") {
      ev.preventDefault();
      setOpen(false);
    }
  };

  const handleSlotClick = (virtualSlot: number, isCenter: boolean) => {
    // Ignore accidental click fired at end of a drag/swipe gesture.
    if (dragDistanceRef.current >= TAP_THRESHOLD_PX) {
      dragDistanceRef.current = 0;
      return;
    }
    if (isCenter) {
      setOpen(false);
    } else {
      animateToVirtualSlot(virtualSlot);
    }
  };

  const roundedCenter = Math.round(renderPos);
  const activeLang = WHEEL_LANGUAGES[wrapIndex(roundedCenter)];

  return (
    <div
      className="relative h-11 w-11 shrink-0"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Invisible full-screen click-away backdrop eliminating stray page scroll */}
      {open ? (
        <div
          className="fixed inset-0 z-30 touch-none"
          aria-hidden="true"
          onClick={() => setOpen(false)}
          onWheel={(ev) => {
            ev.preventDefault();
            setOpen(false);
          }}
        />
      ) : null}

      {/* Collapsed 44x44 obsidian liquid glass circle */}
      {!open ? (
        <button
          type="button"
          onClick={() => {
            const idx = Math.max(
              0,
              WHEEL_LANGUAGES.findIndex((lang) => lang.id === value),
            );
            posRef.current = idx;
            committedIdxRef.current = idx;
            targetRef.current = null;
            velRef.current = 0;
            setRenderPos(idx);
            setOpen(true);
          }}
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
            ref={capsuleRef}
            role="listbox"
            aria-label="Language wheel picker"
            tabIndex={0}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleKeyDown}
            className="prismatic-rim h-[176px] w-[54px] touch-none select-none overscroll-contain rounded-full shadow-2xl shadow-black/80 outline-none focus-visible:ring-2 focus-visible:ring-[#FC8019]/50"
          >
            <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-full border border-white/15 bg-[#090A0E]/95 backdrop-blur-2xl">
              {/* Active center Swiggy-orange selector lens */}
              <div
                className="pointer-events-none absolute inset-x-0 top-1/2 h-[34px] -translate-y-1/2 border-y border-[#FC8019]/45 bg-[#FC8019]/18"
                aria-hidden="true"
              />

              {/* Continuous 3D vertical drum (-3..+3 around rounded position) */}
              <div className="relative flex h-full w-full flex-col items-center justify-center [mask-image:linear-gradient(to_bottom,transparent,black_20%,black_80%,transparent)]">
                {OFFSETS.map((offset) => {
                  const virtualSlot = roundedCenter + offset;
                  const lang = WHEEL_LANGUAGES[wrapIndex(virtualSlot)];
                  const d = virtualSlot - renderPos;
                  const absD = Math.abs(d);
                  const isCenter = absD < 0.35;

                  const translateY = d * SLOT_HEIGHT;
                  const rotateX = reducedMotion
                    ? 0
                    : Math.max(-65, Math.min(65, -d * 24));
                  const scale = Math.max(0.7, 1.06 - absD * 0.14);
                  const opacity = Math.max(0, 1 - absD * 0.36);

                  return (
                    <button
                      key={virtualSlot}
                      type="button"
                      role="option"
                      aria-selected={isCenter}
                      onClick={() => handleSlotClick(virtualSlot, offset === 0 && absD < 0.4)}
                      className={`absolute left-0 right-0 flex h-[34px] cursor-pointer items-center justify-center text-sm will-change-transform ${
                        isCenter ? "font-semibold text-white" : "font-medium text-white/80"
                      }`}
                      style={{
                        opacity,
                        transform: reducedMotion
                          ? `translateY(${translateY}px) scale(${scale})`
                          : `translateY(${translateY}px) perspective(180px) rotateX(${rotateX}deg) scale(${scale})`,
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
