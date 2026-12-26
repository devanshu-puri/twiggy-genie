import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  History,
  Mic,
  MicOff,
  RotateCcw,
  Square,
  Trash2,
  Volume2,
  X,
  XCircle,
} from "lucide-react";
import { getLanguageOption, type LanguageCode } from "../lib/i18n";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslatedTexts } from "../hooks/useTranslatedTexts";
import {
  type ChatSessionSummary,
  type Order,
  type SearchResultCard,
  type SelectedContext,
  type ToolTraceEntry,
  type TrustReceiptPayload,
  type UIAction,
  type UIPhase,
} from "../lib/api";
import { trOrderStatus } from "../lib/i18nEnums";
import { useLanguage } from "../lib/LanguageContext";
import {
  type BrowserSpeechRecognitionLike,
  describeSpeechError,
  getSpeechRecognitionCtor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  speakText,
  stopSpeech,
} from "../lib/voice";
import { type AgentPillState } from "./AgentStatusPill";
import LanguageWheelPicker from "./LanguageWheelPicker";
import LiquidGlassButton from "./LiquidGlassButton";
import LoadingSkeleton from "./LoadingSkeleton";
import OrderStageDotMatrix from "./OrderStageDotMatrix";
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
  orderId?: string;
  isError?: boolean;
  retryText?: string;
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

interface Props {
  authToken?: string;
  userName?: string;
  userCity?: string;
  language?: LanguageCode;
  onLanguageChange?: (lang: LanguageCode) => void;
  onResetChat?: () => void;
  sessions?: ChatSessionSummary[];
  activeSessionId?: string | null;
  onSelectSession?: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  messages: ChatBubble[];
  streaming: boolean;
  loadingStage: string;
  agentState: AgentPillState;
  pendingConfirmationId: string | null;
  pendingHighValueStep: number;
  confirmBusy: boolean;
  selectedContext: SelectedContext | null;
  onClearContext: () => void;
  onAskMoreDish: (card: SearchResultCard, question: string) => void;
  onAddCardToCart: (card: SearchResultCard, quantity: number) => void;
  onSend: (text: string, uiAction?: UIAction) => void;
  onStop?: () => void;
  onRetry?: (retryText: string) => void;
  onConfirm: (confirmationId: string) => void;
  onCancelPreview: () => void;
  activeOrder?: Order | null;
  activeChatOrderId?: string | null;
  orders?: Order[];
  onFocusOrderTracker?: () => void;
  uiPhase?: UIPhase;
  suggestedQuantity?: number;
  cartItemCount?: number;
  cartQtyByDish?: Record<string, number>;
  placedConfirmationIds?: string[];
  conflictDish?: { dish_id: string; dish_name: string; quantity: number } | null;
  onResolveConflict?: (replace: boolean) => void;
  contextChips?: string[];
  suggestionRow1?: string[];
  suggestionRow2?: string[];
  mobileMiniCartBar?: ReactNode;
}

const LOCALIZED_FOLLOW_UPS: Record<
  LanguageCode,
  {
    empty: (city: string) => string[];
    normal: string[];
    startFreshLabel: string;
  }
> = {
  en: {
    empty: (city) => ["Search up to ₹450", `Show top safe dishes in ${city}`, "Start fresh"],
    normal: ["Make it two", "Something less spicy", "Preview order"],
    startFreshLabel: "Start fresh",
  },
  hi: {
    empty: (city) => ["₹450 तक खोजें", `${city} में सबसे सुरक्षित डिश दिखाएं`, "नई शुरुआत करें"],
    normal: ["दो कर दो", "कम तीखा दिखाओ", "ऑर्डर प्रीव्यू करें"],
    startFreshLabel: "नई शुरुआत करें",
  },
  ta: {
    empty: (city) => ["₹450 வரை தேடு", `${city} இல் பாதுகாப்பான உணவுகள்`, "புதிதாகத் தொடங்கு"],
    normal: ["இரண்டாக்கு", "காரம் குறைவாகக் காட்டு", "ஆர்டர் முன்னோட்டம்"],
    startFreshLabel: "புதிதாகத் தொடங்கு",
  },
  kn: {
    empty: (city) => ["₹450 ವರೆಗೆ ಹುಡುಕಿ", `${city} ಸುರಕ್ಷಿತ ಆಹಾರ ತೋರಿಸಿ`, "ಹೊಸದಾಗಿ ಪ್ರಾರಂಭಿಸಿ"],
    normal: ["ಎರಡು ಮಾಡಿ", "ಖಾರ ಕಡಿಮೆ ತೋರಿಸಿ", "ಆರ್ಡರ್ ಪ್ರಿವ್ಯೂ"],
    startFreshLabel: "ಹೊಸದಾಗಿ ಪ್ರಾರಂಭಿಸಿ",
  },
  te: {
    empty: (city) => ["₹450 వరకు వెతకండి", `${city} సురక్షిత వంటకాలు చూపించు`, "కొత్తగా ప్రారంభించు"],
    normal: ["రెండు చేయి", "కారం తక్కువ చూపించు", "ఆర్డర్ ప్రివ్యూ"],
    startFreshLabel: "కొత్తగా ప్రారంభించు",
  },
};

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

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export default function ChatPanel({
  authToken,
  userName,
  userCity = "Bengaluru",
  language = "en",
  onLanguageChange,
  onResetChat,
  sessions = [],
  activeSessionId = null,
  onSelectSession,
  onDeleteSession,
  messages,
  streaming,
  loadingStage,
  agentState,
  pendingConfirmationId,
  pendingHighValueStep,
  confirmBusy,
  selectedContext,
  onClearContext,
  onAskMoreDish,
  onAddCardToCart,
  onSend,
  onStop,
  onRetry,
  onConfirm,
  onCancelPreview,
  activeOrder = null,
  activeChatOrderId,
  orders = [],
  onFocusOrderTracker,
  uiPhase = "IDLE",
  suggestedQuantity = 1,
  cartItemCount = 0,
  cartQtyByDish = {},
  placedConfirmationIds = [],
  conflictDish = null,
  onResolveConflict,
  suggestionRow1,
  suggestionRow2,
  mobileMiniCartBar,
}: Props) {
  const firstName = (userName ?? "there").trim().split(/\s+/)[0] || "there";
  const reducedMotion = Boolean(useReducedMotion());
  const { t } = useLanguage();
  // Match only the LATEST order confirmation bubble for the active order so older orders never stack pills.
  const latestOrderBubbleId = useMemo(() => {
    const targetId = activeChatOrderId === undefined ? activeOrder?.order_id : activeChatOrderId;
    if (!targetId) return null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      if (m.orderId === targetId || m.content.includes(targetId)) {
        return m.id;
      }
    }
    return null;
  }, [messages, activeOrder?.order_id, activeChatOrderId]);
  const langOpt = getLanguageOption(language);
  const activeRow1 =
    language !== "en"
      ? langOpt.marqueeRow1
      : suggestionRow1 && suggestionRow1.length > 0
        ? suggestionRow1
        : langOpt.marqueeRow1;
  const activeRow2 =
    language !== "en"
      ? langOpt.marqueeRow2
      : suggestionRow2 && suggestionRow2.length > 0
        ? suggestionRow2
        : langOpt.marqueeRow2;
  const quickIdeas = [...activeRow1, ...activeRow2];
  const assistantTexts = messages
    .filter((m) => m.role === "assistant" && m.content && !m.isError)
    .map((m) => m.content);
  const { tr: trMsg, translating: messagesTranslating } = useTranslatedTexts(
    assistantTexts,
    language,
    authToken,
  );
  const [draft, setDraft] = useState("");
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [ideasPos, setIdeasPos] = useState<{ top: number; right: number; isMobile: boolean }>({
    top: 112,
    right: 24,
    isMobile: false,
  });
  const [historyPos, setHistoryPos] = useState<{ top: number; left: number; isMobile: boolean }>({
    top: 112,
    left: 24,
    isMobile: false,
  });
  const ideasBtnRef = useRef<HTMLButtonElement>(null);
  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const [listening, setListening] = useState(false);

  const openIdeasPopover = () => {
    setHistoryOpen(false);
    if (ideasOpen) {
      setIdeasOpen(false);
      return;
    }
    const rect = ideasBtnRef.current?.getBoundingClientRect();
    const isMobile = window.innerWidth < 640;
    setIdeasPos({
      top: rect ? rect.bottom + 8 : 112,
      right: rect ? Math.max(16, window.innerWidth - rect.right) : 16,
      isMobile,
    });
    setIdeasOpen(true);
  };

  const openHistoryPopover = () => {
    setIdeasOpen(false);
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    const rect = historyBtnRef.current?.getBoundingClientRect();
    const isMobile = window.innerWidth < 640;
    setHistoryPos({
      top: rect ? rect.bottom + 8 : 112,
      left: rect ? Math.max(16, rect.left) : 16,
      isMobile,
    });
    setHistoryOpen(true);
  };
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognitionLike | null>(null);
  const baseInputRef = useRef<string>("");
  const endRef = useRef<HTMLDivElement>(null);
  const speechSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  const stopAllSpeech = () => {
    stopSpeech();
    setSpeakingId(null);
  };

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceHint("Voice input requires Chrome or Edge — you can type your request below.");
      return;
    }
    setVoiceHint(null);
    baseInputRef.current = draft.trim();
    const rec = new Ctor();
    rec.lang = langOpt.speechLang || "en-IN";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const finalParts: string[] = [];
      const interimParts: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = (result?.[0]?.transcript ?? "").trim();
        if (!text) continue;
        const bucket = result.isFinal ? finalParts : interimParts;
        const prev = bucket[bucket.length - 1];
        if (prev && prev.toLowerCase() === text.toLowerCase()) continue;
        if (prev && text.toLowerCase().startsWith(prev.toLowerCase())) {
          bucket[bucket.length - 1] = text;
          continue;
        }
        bucket.push(text);
      }
      const nextDraft = [
        baseInputRef.current,
        finalParts.join(" ").trim(),
        interimParts.join(" ").trim(),
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
      setDraft(nextDraft);
      if (nextDraft) {
        setVoiceHint(null);
      }
    };
    rec.onerror = (ev) => {
      setListening(false);
      setVoiceHint(describeSpeechError(ev?.error || ""));
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try {
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceHint("Could not start microphone — check browser permissions.");
    }
  };

  const toggleSpeak = async (messageId: string, text: string) => {
    if (!text) return;
    if (speakingId === messageId) {
      stopAllSpeech();
      return;
    }
    if (!ttsSupported) {
      setVoiceHint("Read-aloud is not supported in this browser.");
      setSpeakingId(null);
      return;
    }
    setVoiceHint(null);
    setSpeakingId(messageId);
    const started = await speakText(text, {
      preferredLang: langOpt.speechLang || "en-IN",
      onEnd: () => setSpeakingId((prev) => (prev === messageId ? null : prev)),
      onError: () => {
        setSpeakingId((prev) => (prev === messageId ? null : prev));
        setVoiceHint("Audio playback was blocked — tap Listen again or check system volume.");
      },
    });
    if (!started) {
      setSpeakingId(null);
    }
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
    <section className="relative flex h-full min-h-0 flex-col overflow-hidden">
      {messages.length >= 1 || sessions.length > 0 ? (
        <div
          className={`relative z-30 mx-auto shrink-0 px-1 pb-1 sm:px-2 ${
            messages.length >= 1 ? "w-full max-w-3xl" : "w-fit max-w-full"
          }`}
        >
          <div className="flex items-center justify-between gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-1 backdrop-blur-xl sm:gap-2 sm:px-2.5 sm:py-1.5">
            <div className="flex min-w-0 items-center gap-0.5 sm:gap-1">
              {messages.length >= 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    setIdeasOpen(false);
                    setHistoryOpen(false);
                    onResetChat?.();
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium text-white/85 transition hover:bg-white/[0.08] hover:text-white sm:gap-1.5 sm:px-2.5 sm:text-xs"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0 text-[#FC8019]" />
                  {t.newChat}
                </button>
              ) : null}

              {sessions.length > 0 && onSelectSession ? (
                <button
                  ref={historyBtnRef}
                  type="button"
                  onClick={openHistoryPopover}
                  aria-expanded={historyOpen}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium text-white/75 transition hover:bg-white/[0.08] hover:text-white sm:gap-1.5 sm:px-2.5 sm:text-xs"
                >
                  <History className="h-3.5 w-3.5 shrink-0 text-[#FFB088]" />
                  <span>{t.history}</span>
                  <span className="rounded-full bg-white/[0.07] px-1.5 font-mono text-[10px] tabular-nums text-white/60">
                    {sessions.length}
                  </span>
                </button>
              ) : null}
            </div>

            {messages.length >= 1 ? (
              <button
                ref={ideasBtnRef}
                type="button"
                onClick={openIdeasPopover}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-white/80 transition hover:border-[#FC8019]/40 hover:text-white sm:px-2.5 sm:text-xs"
                aria-expanded={ideasOpen}
              >
                {t.quickIdeas}
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                    ideasOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Portal Quick ideas dropdown above ALL message bubbles / backdrop-blur layers */}
      {ideasOpen && typeof document !== "undefined"
        ? createPortal(
            <>
              <div
                className="fixed inset-0 z-[50] bg-black/30"
                onClick={() => setIdeasOpen(false)}
                aria-hidden="true"
              />
              <div
                role="menu"
                aria-label="Quick ideas"
                style={
                  ideasPos.isMobile
                    ? { top: ideasPos.top }
                    : { top: ideasPos.top, right: ideasPos.right }
                }
                className={`fixed z-[60] space-y-1 rounded-2xl border border-white/15 bg-[#0B0D13]/96 p-2 shadow-2xl shadow-black/90 backdrop-blur-2xl ${
                  ideasPos.isMobile ? "left-4 right-4" : "w-80"
                }`}
              >
                {quickIdeas.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    role="menuitem"
                    disabled={streaming}
                    onClick={() => {
                      setIdeasOpen(false);
                      onSend(idea);
                    }}
                    className="block w-full cursor-pointer rounded-xl px-3 py-2 text-left text-xs text-white/85 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
                  >
                    {idea}
                  </button>
                ))}
              </div>
            </>,
            document.body,
          )
        : null}

      {/* Portal History switcher above ALL message bubbles */}
      {historyOpen && typeof document !== "undefined"
        ? createPortal(
            <>
              <div
                className="fixed inset-0 z-[50] bg-black/30"
                onClick={() => setHistoryOpen(false)}
                aria-hidden="true"
              />
              <div
                role="dialog"
                aria-label="Chat history"
                style={
                  historyPos.isMobile
                    ? { top: historyPos.top }
                    : { top: historyPos.top, left: historyPos.left }
                }
                className={`fixed z-[60] max-h-[60dvh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0B0D13]/96 p-2.5 shadow-2xl shadow-black/90 backdrop-blur-2xl ${
                  historyPos.isMobile ? "left-4 right-4" : "w-80"
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
                    {t.savedChats}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(false)}
                    aria-label="Close history"
                    className="cursor-pointer rounded-full p-1 text-white/50 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {sessions.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-[var(--text-muted)]">
                    {t.noSavedChats}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {sessions.map((s) => {
                      const active = s.id === activeSessionId;
                      return (
                        <li
                          key={s.id}
                          className={`group flex items-center gap-1 rounded-xl border px-2 py-1.5 transition ${
                            active
                              ? "border-[#FC8019]/40 bg-[#FC8019]/12"
                              : "border-transparent hover:bg-white/[0.06]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setHistoryOpen(false);
                              onSelectSession?.(s.id);
                            }}
                            className="min-w-0 flex-1 cursor-pointer text-left"
                          >
                            <p className="truncate text-xs font-medium text-white/90">{s.title}</p>
                            <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                              {s.message_count} msg{s.message_count === 1 ? "" : "s"} ·{" "}
                              {formatRelativeTime(s.updated_at)}
                            </p>
                          </button>
                          {onDeleteSession ? (
                            <button
                              type="button"
                              onClick={() => onDeleteSession(s.id)}
                              aria-label={`Delete chat ${s.title}`}
                              className="cursor-pointer rounded-lg p-1.5 text-white/40 transition hover:bg-red-500/15 hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>,
            document.body,
          )
        : null}

      <div
        className={`relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-1 pt-2 sm:px-2 sm:pt-4 ${
          selectedContext ? "pb-48 sm:pb-44" : "pb-32 sm:pb-28"
        }`}
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-3 sm:gap-4">
          {messages.length === 0 ? (
            <div className="my-auto flex flex-col items-center justify-center px-1 text-center">
              <div className="mb-3.5 sm:mb-5">
                <HeroDotMatrixIcon />
              </div>

              <h1 className="text-[26px] font-extrabold leading-[1.15] tracking-tight text-white sm:text-5xl">
                {langOpt.greetingBefore}{" "}
                <span className="bg-gradient-to-r from-[#FFD1B3] via-[#FC8019] to-[#FF5200] bg-clip-text text-transparent">
                  {firstName}
                </span>
                {langOpt.greetingAfter}
              </h1>

              <div className="mt-5 flex w-full max-w-2xl flex-col gap-2 overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)] sm:mt-7 sm:gap-2.5">
                <div className="marquee-track-row1 flex w-max gap-2 sm:gap-2.5">
                  {[...activeRow1, ...activeRow1].map((prompt, idx) => (
                    <button
                      key={`r1-${userCity}-${idx}`}
                      type="button"
                      onClick={() => onSend(prompt)}
                      className="shrink-0 cursor-pointer whitespace-nowrap rounded-full border border-white/[0.07] bg-white/[0.06] px-3 py-1.5 text-xs text-white/80 transition hover:border-[#FC8019]/40 hover:bg-white/[0.11] hover:text-white sm:px-4 sm:py-2 sm:text-sm"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
                <div className="marquee-track-row2 flex w-max gap-2 sm:gap-2.5">
                  {[...activeRow2, ...activeRow2].map((prompt, idx) => (
                    <button
                      key={`r2-${userCity}-${idx}`}
                      type="button"
                      onClick={() => onSend(prompt)}
                      className="shrink-0 cursor-pointer whitespace-nowrap rounded-full border border-white/[0.07] bg-white/[0.06] px-3 py-1.5 text-xs text-white/80 transition hover:border-[#FC8019]/40 hover:bg-white/[0.11] hover:text-white sm:px-4 sm:py-2 sm:text-sm"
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
            const displayContent =
              msg.role === "assistant" && !msg.isError && language !== "en"
                ? trMsg(msg.content)
                : msg.content;
            const isTranslating = Boolean(
              msg.role === "assistant" &&
                !msg.isError &&
                language !== "en" &&
                messagesTranslating &&
                displayContent === msg.content,
            );
            const hasCards = Boolean(msg.searchResults && msg.searchResults.length > 0);
            const isLoadingBubble =
              msg.role === "assistant" && streaming && !msg.content && !hasCards;
            const bubbleOrderId =
              msg.orderId ?? msg.content.match(/\bord_[a-f0-9]{6,}\b/i)?.[0] ?? null;
            const isCancelledConfirmationBubble =
              msg.role === "assistant" &&
              Boolean(
                bubbleOrderId &&
                  orders.some(
                    (o) =>
                      o.order_id.toLowerCase() === bubbleOrderId.toLowerCase() &&
                      o.status === "CANCELLED",
                  ),
              ) &&
              !/\b(cancelled|canceled)\b|रद्द|ரத்து|ರದ್ದಾಗಿದೆ|రద్దు/i.test(msg.content);
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm sm:max-w-[85%] ${
                    msg.role === "user"
                      ? "bg-[#FC8019]/15 text-[var(--text-primary)] ring-1 ring-[#FC8019]/30 backdrop-blur-md"
                      : isCancelledConfirmationBubble
                        ? "border border-red-400/25 bg-white/[0.03] text-[var(--text-primary)] opacity-75 backdrop-blur-xl"
                        : "border border-white/[0.08] bg-white/[0.04] text-[var(--text-primary)] backdrop-blur-xl"
                  }`}
                >
                  {isCancelledConfirmationBubble ? (
                    <span className="mb-1.5 inline-flex items-center gap-1 rounded-full border border-red-400/35 bg-red-500/12 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-red-200">
                      <XCircle className="h-3 w-3" />
                      {trOrderStatus("CANCELLED", language)}
                    </span>
                  ) : null}
                  {isTranslating ? (
                    <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-[#FC8019]/15 px-2 py-0.5 text-[10px] font-medium text-[#FFD1B3]">
                      {t.translating}
                    </span>
                  ) : null}
                  {displayContent ? (
                    <FormattedMessage content={displayContent} />
                  ) : isLoadingBubble ? (
                    <LoadingSkeleton stageLabel={loadingStage} agentState={agentState} />
                  ) : null}

                  {msg.role === "assistant" && msg.isError && msg.retryText && onRetry ? (
                    <div className="mt-2 flex items-center justify-end gap-2 border-t border-red-400/20 pt-1.5">
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() => onRetry(msg.retryText!)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#FC8019]/40 bg-[#FC8019]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#FFD1B3] transition hover:bg-[#FC8019]/25 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {t.retry}
                      </button>
                    </div>
                  ) : null}

                  {msg.role === "assistant" && displayContent && !msg.isError && ttsSupported ? (
                    <div className="mt-2 flex justify-end border-t border-white/8 pt-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleSpeak(msg.id, displayContent)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                          isSpeaking
                            ? "border-red-400/50 bg-red-500/20 text-red-200 hover:bg-red-500/30"
                            : "border-white/10 bg-black/25 text-[var(--text-muted)] hover:text-amber-300"
                        }`}
                        aria-label={isSpeaking ? t.stop : t.listen}
                        title={isSpeaking ? t.stop : t.listen}
                      >
                        {isSpeaking ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            {t.stop}
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3 w-3" />
                            {t.listen}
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
                      authToken={authToken}
                      suggestedQuantity={suggestedQuantity}
                      cartQtyByDish={cartQtyByDish}
                      onAskMoreDish={onAskMoreDish}
                      onAddToCart={onAddCardToCart}
                      onPreviewOrder={() =>
                        onSend("Preview Trust Receipt", { type: "preview_order" })
                      }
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
                    {(() => {
                      const receiptCnf = msg.trustReceipt.confirmation_id;
                      const matchedOrder =
                        orders.find((o) => o.confirmation_id === receiptCnf) ?? null;
                      const isCancelled = matchedOrder?.status === "CANCELLED";
                      const isPlaced =
                        Boolean(matchedOrder) || placedConfirmationIds.includes(receiptCnf);
                      return (
                        <TrustReceiptCard
                          receipt={msg.trustReceipt}
                          highValueStep={pendingHighValueStep}
                          isActive={pendingConfirmationId === receiptCnf}
                          receiptState={
                            isCancelled
                              ? "CANCELLED"
                              : isPlaced
                                ? "PLACED"
                                : pendingConfirmationId === receiptCnf
                                  ? "ACTIVE"
                                  : "SUPERSEDED"
                          }
                          matchedOrder={matchedOrder}
                          busy={confirmBusy || streaming}
                          authToken={authToken}
                          onConfirm={onConfirm}
                          onCancel={onCancelPreview}
                          onFocusOrderTracker={onFocusOrderTracker}
                        />
                      );
                    })()}
                  </div>
                ) : null}

                {/* Single in-place centered live order pill updating strictly via SSE */}
                {activeOrder && latestOrderBubbleId === msg.id ? (
                  <div className="mt-3 flex w-full justify-center">
                    <button
                      type="button"
                      onClick={() => onFocusOrderTracker?.()}
                      className={`inline-flex cursor-pointer items-center gap-2.5 rounded-full border px-4 py-1.5 backdrop-blur-xl transition-colors duration-300 ${
                        activeOrder.status === "DELIVERED"
                          ? "border-emerald-400/45 bg-emerald-500/12 shadow-[0_0_20px_-6px_rgba(34,197,94,0.45)] hover:border-emerald-400/70"
                          : activeOrder.status === "CANCELLED"
                            ? "border-red-400/35 bg-red-500/10"
                            : "border-[#FF6B00]/45 bg-[#08090C]/90 shadow-[0_0_22px_-6px_rgba(255,107,0,0.45)] hover:border-[#FF6B00]/75"
                      }`}
                      aria-label={`${t.liveOrderTracker}: ${trOrderStatus(activeOrder.status, language)}`}
                    >
                      <OrderStageDotMatrix
                        status={activeOrder.status}
                        state={
                          activeOrder.status === "DELIVERED"
                            ? "completed"
                            : activeOrder.status === "CANCELLED"
                              ? "upcoming"
                              : "active"
                        }
                        size="md"
                        orderId={activeOrder.order_id}
                      />
                      <AnimatePresence mode="wait">
                        <motion.span
                          key={activeOrder.status}
                          initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
                          transition={{ duration: 0.22, ease: "easeOut" }}
                          className={`text-xs font-semibold tracking-wide ${
                            activeOrder.status === "DELIVERED"
                              ? "text-emerald-200"
                              : activeOrder.status === "CANCELLED"
                                ? "text-red-200"
                                : "text-white"
                          }`}
                        >
                          {trOrderStatus(activeOrder.status, language)}
                        </motion.span>
                      </AnimatePresence>
                    </button>
                  </div>
                ) : null}

                {/* Strict ui_phase-driven quick-reply chips (never illogical!) */}
                {msg.role === "assistant" &&
                !streaming &&
                !msg.isError &&
                !msg.trustReceipt &&
                !(msg.quickReplies && msg.quickReplies.length > 0) &&
                msg.content &&
                msg.id === messages[messages.length - 1]?.id &&
                uiPhase !== "AWAITING_CONFIRM" ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(() => {
                      const chipClass =
                        "cursor-pointer rounded-full border border-white/[0.09] bg-white/[0.04] px-3 py-1 text-xs text-white/80 transition hover:border-[#FC8019]/45 hover:bg-[#FC8019]/12 hover:text-white";
                      if (uiPhase === "CONFLICT" && conflictDish && onResolveConflict) {
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() => onResolveConflict(true)}
                              className="cursor-pointer rounded-full border border-[#FC8019]/50 bg-[#FC8019]/18 px-3 py-1 text-xs font-semibold text-[#FFD1B3] transition hover:bg-[#FC8019]/28"
                            >
                              Replace cart ({conflictDish.dish_name})
                            </button>
                            <button
                              type="button"
                              onClick={() => onResolveConflict(false)}
                              className={chipClass}
                            >
                              Keep current cart
                            </button>
                          </>
                        );
                      }
                      if (uiPhase === "ORDER_ACTIVE" && activeOrder) {
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onSend("Track order", {
                                  type: "track_order",
                                  order_id: activeOrder.order_id,
                                })
                              }
                              className={chipClass}
                            >
                              {t.liveOrderTracker}
                            </button>
                            {activeOrder.can_cancel ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onSend("Cancel order", {
                                    type: "cancel_order",
                                    order_id: activeOrder.order_id,
                                  })
                                }
                                className={chipClass}
                              >
                                {t.cancelOrder}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => onResetChat?.()}
                              className={chipClass}
                            >
                              {t.newChat}
                            </button>
                          </>
                        );
                      }
                      if (uiPhase === "CART_READY") {
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onSend("Preview Trust Receipt", { type: "preview_order" })
                              }
                              className="cursor-pointer rounded-full border border-[#FC8019]/45 bg-[#FC8019]/15 px-3 py-1 text-xs font-semibold text-[#FFD1B3] transition hover:bg-[#FC8019]/25"
                            >
                              {t.previewTrustReceipt}
                            </button>
                            {cartItemCount === 1 ? (
                              <button
                                type="button"
                                onClick={() => onSend("Make it two")}
                                className={chipClass}
                              >
                                {t.followUpNormal[0] ?? "Make it two"}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => onSend("Clear cart", { type: "clear_cart" })}
                              className={chipClass}
                            >
                              Clear cart
                            </button>
                          </>
                        );
                      }
                      if (uiPhase === "BROWSING") {
                        return ["Something less spicy", "Cheaper options", "Faster delivery"].map(
                          (chip) => (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => onSend(chip)}
                              className={chipClass}
                            >
                              {chip}
                            </button>
                          ),
                        );
                      }
                      const pack = LOCALIZED_FOLLOW_UPS[language] ?? LOCALIZED_FOLLOW_UPS.en;
                      const isEmptyReply =
                        /no\s+(?:matching|open|safe|dishes|restaurants)|couldn'?t\s+find|0\s+matches|none\s+matched|not\s+available|adjust|try\s+a\s+higher/i.test(
                          msg.content,
                        );
                      if (!isEmptyReply) return null;
                      return pack.empty(userCity).map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => {
                            if (chip === pack.startFreshLabel) {
                              onResetChat?.();
                            } else {
                              onSend(chip);
                            }
                          }}
                          className={chipClass}
                        >
                          {chip}
                        </button>
                      ));
                    })()}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
          <div ref={endRef} />
        </div>
      </div>

      {/* Floating Swiggy-style frosted composer with seamless bottom fade (no hard black band) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[#06070A] via-[#06070A]/75 to-transparent px-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-8 sm:px-2 lg:pb-1">
        {selectedContext ? (
          <div className="pointer-events-auto mx-auto mb-2 w-full max-w-3xl">
            <div className="rounded-2xl border border-white/[0.08] bg-[#14151b]/75 px-3 py-2 backdrop-blur-2xl">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="truncate text-[11px] font-medium text-[#FFB088] sm:text-xs">
                  Asking about <strong className="text-white">{selectedContext.restaurant_name}</strong>
                  {selectedContext.dish_name ? ` · ${selectedContext.dish_name}` : ""}
                </span>
                <button
                  type="button"
                  onClick={onClearContext}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/5 px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:text-white"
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

        <div className="pointer-events-auto mx-auto w-full max-w-3xl">
          {mobileMiniCartBar}

          <div className="flex items-center gap-2">
            {onLanguageChange ? (
              <LanguageWheelPicker
                value={language}
                onChange={(picked) => onLanguageChange(picked.id)}
              />
            ) : null}

            <form
              onSubmit={handleSubmit}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-white/[0.11] bg-[#16171d]/72 py-1.5 pl-4 pr-1.5 shadow-[0_12px_36px_rgba(0,0,0,0.65)] backdrop-blur-2xl transition focus-within:border-[#FC8019]/45 sm:gap-2 sm:py-2 sm:pl-5 sm:pr-2"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (voiceHint) setVoiceHint(null);
                }}
                placeholder={listening ? `${t.listening}...` : langOpt.placeholder}
                className="min-w-0 flex-1 bg-transparent py-1 text-[13.5px] text-[var(--text-primary)] placeholder:text-[#8b92a0] focus:outline-none sm:py-1.5 sm:text-sm"
              />

            <button
              type="button"
              onClick={toggleVoice}
              className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition ${
                listening
                  ? "animate-pulse bg-[#FC8019]/20 text-[#FC8019] ring-1 ring-[#FC8019]/40"
                  : speechSupported
                    ? "text-[#9ca3af] hover:bg-white/[0.06] hover:text-white"
                    : "text-[#6b7280] opacity-70 hover:text-white"
              }`}
              aria-label={listening ? "Stop voice input" : "Start voice input"}
              title={
                listening
                  ? "Stop listening"
                  : speechSupported
                    ? `Voice input (${langOpt.label})`
                    : "Voice input unsupported in this browser"
              }
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            {streaming && onStop ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop generating"
                title="Stop generating"
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-red-400/40 bg-red-500/20 text-red-200 transition hover:bg-red-500/30"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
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
            )}
          </form>
        </div>

        {listening || voiceHint ? (
          <p className="mt-1.5 px-14 text-[11px] text-[#FFB088]">
            {listening ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FC8019]" />
                {t.listening} ({langOpt.speechLang}) — speak now...
              </span>
            ) : (
              voiceHint
            )}
          </p>
        ) : null}
        </div>
      </div>
    </section>
  );
}
