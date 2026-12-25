import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  Mic,
  MicOff,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { getLanguageOption, type LanguageCode } from "../lib/i18n";
import {
  synthesizeSpeech,
  type SearchResultCard,
  type SelectedContext,
  type ToolTraceEntry,
  type TrustReceiptPayload,
} from "../lib/api";
import AgentStatusPill, { type AgentPillState } from "./AgentStatusPill";
import LanguageWheelPicker from "./LanguageWheelPicker";
import LiquidGlassButton from "./LiquidGlassButton";
import LoadingSkeleton from "./LoadingSkeleton";
import RestaurantCarousel from "./RestaurantCarousel";
import TrustReceiptCard from "./TrustReceiptCard";

export interface ChatBubble {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceEntry[];
  trustReceipt?: TrustReceiptPayload | null;
  searchResults?: SearchResultCard[];
  quickReplies?: string[];
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechCtor | null {
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/** Safe inline Markdown renderer (**bold**, `code`) without dangerouslySetInnerHTML. */
function renderInlineMarkdown(text: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = text.split(pattern);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-black/35 px-1.5 py-0.5 text-[12px] text-amber-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyBase: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${keyBase}`} className="my-1.5 list-disc space-y-1 pl-4 text-sm">
        {listItems.map((item, idx) => (
          <li key={idx} className="text-[var(--text-primary)]">
            {renderInlineMarkdown(item)}
          </li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      listItems.push(trimmed.slice(2));
      return;
    }
    flushList(idx);
    if (!trimmed) {
      blocks.push(<div key={`sp-${idx}`} className="h-1.5" />);
    } else {
      blocks.push(
        <p key={`p-${idx}`} className="leading-relaxed">
          {renderInlineMarkdown(line)}
        </p>,
      );
    }
  });
  flushList(lines.length);

  return <div className="space-y-0.5">{blocks}</div>;
}

function stripForSpeech(text: string): string {
  return text
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/^[-*]\s+/gm, "")
    .replace(/INR\s+/gi, "rupees ")
    .replace(/₹/g, "rupees ")
    .trim();
}

interface Props {
  authToken?: string;
  userName?: string;
  userCity?: string;
  language?: LanguageCode;
  onLanguageChange?: (lang: LanguageCode) => void;
  onResetChat?: () => void;
  messages: ChatBubble[];
  streaming: boolean;
  loadingStage: string;
  agentState: AgentPillState;
  pendingConfirmationId: string | null;
  pendingHighValueStep: number;
  confirmBusy: boolean;
  selectedContext: SelectedContext | null;
  onClearContext: () => void;
  onSelectAskMore: (card: SearchResultCard) => void;
  onAddCardToCart: (card: SearchResultCard) => void;
  onSend: (text: string) => void;
  onConfirm: () => void;
  onCancelPreview: () => void;
  contextChips?: string[];
  mobileMiniCartBar?: ReactNode;
}

const CONTEXT_FOLLOW_UP_CHIPS = [
  "What's the best dishes to try?",
  "Give me details about this dish",
  "Order this for me",
];

/** Standalone 40x40px OLED 7x7 dot-matrix emblem (no pill border, no text). */
function HeroDotMatrixIcon() {
  const GRID = 7;
  const REST = 0.14;
  const DOT_SIZE = 3.5;
  const STEP = 5.4;
  const OFFSET = (40 - (GRID - 1) * STEP - DOT_SIZE) / 2;

  const [reducedMotion, setReducedMotion] = useState(false);
  const [ops, setOps] = useState<number[]>(() => new Array<number>(GRID * GRID).fill(REST));

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      const staticOps = new Array<number>(GRID * GRID).fill(REST);
      staticOps[3 * GRID + 3] = 1.0;
      [
        [2, 3], [4, 3], [3, 2], [3, 4],
        [2, 2], [4, 2], [2, 4], [4, 4],
      ].forEach(([x, y]) => {
        staticOps[y * GRID + x] = 0.55;
      });
      setOps(staticOps);
      return;
    }

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      const radius = (t * 2.6) % 5.2;
      const next = new Array<number>(GRID * GRID).fill(REST);
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          const dist = Math.hypot(x - 3, y - 3);
          const delta = radius - dist;
          if (delta >= -0.35 && delta <= 1.9) {
            const raw = delta < 0 ? 1 + delta / 0.35 : 1 - delta / 1.9;
            next[y * GRID + x] =
              raw >= 0.72 ? 1.0 : raw >= 0.42 ? 0.55 : raw >= 0.18 ? 0.25 : REST;
          }
        }
      }
      setOps(next);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [reducedMotion]);

  const coords = useMemo(() => {
    const list: Array<{ key: number; x: number; y: number }> = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        list.push({ key: y * GRID + x, x: OFFSET + x * STEP, y: OFFSET + y * STEP });
      }
    }
    return list;
  }, [OFFSET]);

  return (
    <svg
      width={40}
      height={40}
      viewBox="0 0 40 40"
      fill="none"
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      {coords.map(({ key, x, y }) => {
        const op = ops[key];
        const isLit = op > REST;
        return (
          <rect
            key={key}
            x={x}
            y={y}
            width={DOT_SIZE}
            height={DOT_SIZE}
            rx={1.1}
            fill="#FC8019"
            opacity={op}
            style={
              isLit
                ? { filter: `drop-shadow(0 0 ${op === 1.0 ? 3.2 : 1.6}px rgba(252,128,25,0.65))` }
                : undefined
            }
          />
        );
      })}
    </svg>
  );
}

export default function ChatPanel({
  authToken,
  userName,
  userCity = "Bengaluru",
  language = "en",
  onLanguageChange,
  onResetChat,
  messages,
  streaming,
  loadingStage,
  agentState,
  pendingConfirmationId,
  pendingHighValueStep,
  confirmBusy,
  selectedContext,
  onClearContext,
  onSelectAskMore,
  onAddCardToCart,
  onSend,
  onConfirm,
  onCancelPreview,
  mobileMiniCartBar,
}: Props) {
  const firstName = (userName ?? "there").trim().split(/\s+/)[0] || "there";
  const langOpt = getLanguageOption(language);
  const [draft, setDraft] = useState("");
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const speechSupported = typeof window !== "undefined" && getSpeechRecognitionCtor() !== null;
  const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window;

  const stopAllSpeech = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (ttsSupported) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  };

  useEffect(() => {
    return () => {
      stopAllSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = langOpt.speechLang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? "";
      if (transcript) setDraft((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const toggleSpeak = async (messageId: string, text: string) => {
    if (!text) return;
    if (speakingId === messageId) {
      stopAllSpeech();
      return;
    }
    stopAllSpeech();
    setSpeakingId(messageId);

    // Try ElevenLabs server-side proxy first; fall back seamlessly to browser Web Speech TTS.
    if (authToken) {
      const blob = await synthesizeSpeech(authToken, text);
      if (blob) {
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => stopAllSpeech();
        audio.onerror = () => stopAllSpeech();
        try {
          await audio.play();
          return;
        } catch {
          stopAllSpeech();
        }
      }
    }

    if (!ttsSupported) {
      setSpeakingId(null);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(stripForSpeech(text));
    utterance.lang = langOpt.speechLang;
    utterance.onend = () => setSpeakingId((prev) => (prev === messageId ? null : prev));
    utterance.onerror = () => setSpeakingId((prev) => (prev === messageId ? null : prev));
    setSpeakingId(messageId);
    window.speechSynthesis.speak(utterance);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || streaming) return;
    setDraft("");
    onSend(cleaned);
    window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 80);
  };

  return (
    <section className="flex h-full min-h-0 flex-col">
      {messages.length >= 1 ? (
        <div className="mx-auto w-full max-w-3xl shrink-0 px-1 pb-1 sm:px-2">
          <div className="relative flex items-center justify-between gap-2 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 backdrop-blur-xl">
            <button
              type="button"
              onClick={() => {
                setIdeasOpen(false);
                onResetChat?.();
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#FC8019]" />
              New chat
            </button>

            <button
              type="button"
              onClick={() => setIdeasOpen((open) => !open)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-white/80 transition hover:border-[#FC8019]/40 hover:text-white"
              aria-expanded={ideasOpen}
            >
              Quick ideas
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${
                  ideasOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {ideasOpen ? (
              <div className="absolute right-0 top-11 z-40 w-72 space-y-1 rounded-2xl border border-white/[0.12] bg-[#0B0C10]/95 p-2 shadow-2xl shadow-black/80 backdrop-blur-2xl">
                {[...langOpt.marqueeRow1, ...langOpt.marqueeRow2].slice(0, 6).map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    disabled={streaming}
                    onClick={() => {
                      setIdeasOpen(false);
                      onSend(idea);
                    }}
                    className="block w-full cursor-pointer rounded-xl px-3 py-2 text-left text-xs text-white/80 transition hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
                  >
                    {idea}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto px-1 py-4 sm:px-2 sm:py-5">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">
          {messages.length === 0 ? (
            <div className="my-auto flex flex-col items-center justify-center px-2 text-center">
              <div className="mb-5">
                <HeroDotMatrixIcon />
              </div>

              <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
                {langOpt.greetingBefore}{" "}
                <span className="bg-gradient-to-r from-[#FFD1B3] via-[#FC8019] to-[#FF5200] bg-clip-text text-transparent">
                  {firstName}
                </span>
                {langOpt.greetingAfter}
              </h1>

              <div className="mt-7 flex w-full max-w-2xl flex-col gap-2.5 overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_14%,black_86%,transparent)]">
                <div className="marquee-track-row1 flex w-max gap-2.5">
                  {[...langOpt.marqueeRow1, ...langOpt.marqueeRow1].map((prompt, idx) => (
                    <button
                      key={`r1-${language}-${idx}`}
                      type="button"
                      onClick={() => onSend(prompt)}
                      className="shrink-0 cursor-pointer whitespace-nowrap rounded-full border border-white/[0.07] bg-white/[0.06] px-4 py-2 text-sm text-white/80 transition hover:border-[#FC8019]/40 hover:bg-white/[0.11] hover:text-white"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
                <div className="marquee-track-row2 flex w-max gap-2.5">
                  {[...langOpt.marqueeRow2, ...langOpt.marqueeRow2].map((prompt, idx) => (
                    <button
                      key={`r2-${language}-${idx}`}
                      type="button"
                      onClick={() => onSend(prompt)}
                      className="shrink-0 cursor-pointer whitespace-nowrap rounded-full border border-white/[0.07] bg-white/[0.06] px-4 py-2 text-sm text-white/80 transition hover:border-[#FC8019]/40 hover:bg-white/[0.11] hover:text-white"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
          messages.map((msg) => {
            const isSpeaking = speakingId === msg.id;
            const hasCards = Boolean(msg.searchResults && msg.searchResults.length > 0);
            const isLoadingBubble =
              msg.role === "assistant" && streaming && !msg.content && !hasCards;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm sm:max-w-[85%] ${
                    msg.role === "user"
                      ? "bg-[#FC8019]/15 text-[var(--text-primary)] ring-1 ring-[#FC8019]/30 backdrop-blur-md"
                      : "border border-white/[0.08] bg-white/[0.04] text-[var(--text-primary)] backdrop-blur-xl"
                  }`}
                >
                  {msg.content ? (
                    <FormattedMessage content={msg.content} />
                  ) : isLoadingBubble ? (
                    <LoadingSkeleton stageLabel={loadingStage} agentState={agentState} />
                  ) : null}

                  {msg.role === "assistant" && msg.content && (ttsSupported || authToken) ? (
                    <div className="mt-2 flex justify-end border-t border-white/8 pt-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleSpeak(msg.id, msg.content)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                          isSpeaking
                            ? "border-red-400/50 bg-red-500/20 text-red-200 hover:bg-red-500/30"
                            : "border-white/10 bg-black/25 text-[var(--text-muted)] hover:text-amber-300"
                        }`}
                        aria-label={isSpeaking ? "Stop reading reply" : "Read reply aloud"}
                        title={isSpeaking ? "Stop reading" : "Read aloud"}
                      >
                        {isSpeaking ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            Stop
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3 w-3" />
                            Listen
                          </>
                        )}
                      </button>
                    </div>
                  ) : null}
                </div>

                {hasCards && msg.searchResults ? (
                  <div className="w-full max-w-full overflow-hidden">
                    <RestaurantCarousel
                      cards={msg.searchResults}
                      busy={streaming || confirmBusy}
                      onSelectAskMore={onSelectAskMore}
                      onAddToCart={onAddCardToCart}
                    />
                  </div>
                ) : null}

                {msg.role === "assistant" && msg.quickReplies && msg.quickReplies.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {msg.quickReplies.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={streaming}
                        onClick={() => onSend(chip)}
                        className="cursor-pointer rounded-full border border-[#FC8019]/30 bg-[#FC8019]/10 px-3 py-1 text-xs text-[#FFD1B3] transition hover:border-[#FC8019]/55 hover:bg-[#FC8019]/20 disabled:opacity-50"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                ) : null}

                {msg.trustReceipt ? (
                  <div className="w-full max-w-full">
                    <TrustReceiptCard
                      receipt={msg.trustReceipt}
                      highValueStep={pendingHighValueStep}
                      isActive={pendingConfirmationId === msg.trustReceipt.confirmation_id}
                      busy={confirmBusy}
                      onConfirm={onConfirm}
                      onCancel={onCancelPreview}
                    />
                  </div>
                ) : null}

                {/* Contextual zero-dead-end follow-up chips under the latest assistant bubble */}
                {msg.role === "assistant" &&
                !streaming &&
                !msg.trustReceipt &&
                !(msg.quickReplies && msg.quickReplies.length > 0) &&
                msg.content &&
                msg.id === messages[messages.length - 1]?.id ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(/no\s+(?:matching|open|safe|dishes|restaurants)|couldn'?t\s+find|0\s+matches|none\s+matched|not\s+available|adjust|try\s+a\s+higher/i.test(
                      msg.content,
                    )
                      ? ["Search up to ₹450", `Show top safe dishes in ${userCity}`, "Start fresh"]
                      : ["Make it two", "Something less spicy", "Preview order"]
                    ).map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          if (chip === "Start fresh") {
                            onResetChat?.();
                          } else {
                            onSend(chip);
                          }
                        }}
                        className="cursor-pointer rounded-full border border-white/[0.09] bg-white/[0.04] px-3 py-1 text-xs text-white/80 transition hover:border-[#FC8019]/45 hover:bg-[#FC8019]/12 hover:text-white"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
          <div ref={endRef} />
        </div>
      </div>

      {selectedContext ? (
        <div className="mx-auto w-full max-w-3xl px-1 pt-2 sm:px-2">
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5 backdrop-blur-xl">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-[#FFB088]">
                Asking about <strong className="text-white">{selectedContext.restaurant_name}</strong>
                {selectedContext.dish_name ? ` · ${selectedContext.dish_name}` : ""}
              </span>
              <button
                type="button"
                onClick={onClearContext}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/5 px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-white"
                aria-label="Clear focused restaurant"
              >
                <X className="h-3 w-3" />
                Clear
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CONTEXT_FOLLOW_UP_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={streaming}
                  onClick={() => onSend(chip)}
                  className="cursor-pointer rounded-full border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] text-[var(--text-primary)] transition hover:border-[#FC8019]/40 hover:bg-[#FC8019]/12 disabled:opacity-50"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <div className="mx-auto w-full max-w-3xl shrink-0 px-1 pt-2 sm:px-2">
        {streaming && messages.some((m) => m.role === "assistant" && m.content) ? (
          <div className="mb-2.5">
            <AgentStatusPill state={agentState} label={loadingStage || undefined} compact />
          </div>
        ) : null}

        {mobileMiniCartBar}

        <div className="flex items-center gap-2.5">
          {onLanguageChange ? (
            <LanguageWheelPicker
              value={language}
              onChange={(picked) => onLanguageChange(picked.id)}
            />
          ) : null}

          <form
            onSubmit={handleSubmit}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/[0.10] bg-[#090A0E]/85 py-2 pl-5 pr-2 shadow-2xl shadow-black/70 backdrop-blur-2xl transition focus-within:border-[#FC8019]/45"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={langOpt.placeholder}
              className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[#6b7280] focus:outline-none"
            />

            {speechSupported ? (
              <button
                type="button"
                onClick={toggleVoice}
                className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition ${
                  listening
                    ? "animate-pulse bg-[#FC8019]/20 text-[#FC8019] ring-1 ring-[#FC8019]/40"
                    : "text-[#9ca3af] hover:bg-white/[0.06] hover:text-white"
                }`}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                title={
                  listening ? "Stop listening" : `Voice input (${langOpt.label})`
                }
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            ) : null}

            <LiquidGlassButton
              type="submit"
              shape="circle"
              variant="brand"
              disabled={streaming || !draft.trim()}
              aria-label="Send message"
              title="Send message"
            >
              <ArrowUp className="h-4 w-4 stroke-[2.2]" />
            </LiquidGlassButton>
          </form>
        </div>
      </div>
    </section>
  );
}
