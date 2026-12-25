import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowUp,
  ChevronDown,
  Flame,
  Mic,
  MicOff,
  Moon,
  Sparkles,
  Square,
  Utensils,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import {
  synthesizeSpeech,
  type SearchResultCard,
  type SelectedContext,
  type ToolTraceEntry,
  type TrustReceiptPayload,
} from "../lib/api";
import AgentStatusPill, { type AgentPillState } from "./AgentStatusPill";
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

const QUICK_CHIPS = [
  "What to order at Royal Darbar 61",
  "Kadhai chicken under ₹400 nearby",
  "Healthy lunch under ₹350",
  "Something nice",
];

const CONTEXT_FOLLOW_UP_CHIPS = [
  "What's the best dishes to try?",
  "Give me details about this dish",
  "Order this for me",
];

function ToolTracePill({ toolTrace }: { toolTrace: ToolTraceEntry[] }) {
  const [expanded, setExpanded] = useState(false);
  const totalMs = toolTrace.reduce((sum, entry) => sum + (entry.latency_ms ?? 0), 0);
  const count = toolTrace.length;

  return (
    <div className="mb-1.5">
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-[var(--text-muted)] backdrop-blur-md transition hover:border-[#FC8019]/35 hover:text-[var(--text-primary)]"
      >
        <Zap className="h-3 w-3 text-[#FC8019]" />
        <span>
          {count} MCP tool{count === 1 ? "" : "s"}
          {totalMs > 0 ? ` · ${totalMs}ms` : ""}
        </span>
        <ChevronDown
          className={`h-3 w-3 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
        />
      </button>

      {expanded ? (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {toolTrace.map((t, i) => (
            <li
              key={`${t.tool}-${i}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#090A0E]/85 px-2.5 py-0.5 text-[10.5px] text-[var(--text-muted)]"
            >
              <code className="text-[#FFB088]">{t.tool}</code>
              {t.latency_ms ? <span className="font-mono">{t.latency_ms}ms</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const BENTO_ICONS = [Flame, Moon, Utensils, Sparkles] as const;

export default function ChatPanel({
  authToken,
  userName,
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
  contextChips,
  mobileMiniCartBar,
}: Props) {
  const firstName = (userName ?? "there").trim().split(/\s+/)[0] || "there";
  const [draft, setDraft] = useState("");
  const [showSuggestMenu, setShowSuggestMenu] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "hi-IN">("en-IN");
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
    rec.lang = voiceLang;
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
    utterance.lang = voiceLang;
    utterance.onend = () => setSpeakingId((prev) => (prev === messageId ? null : prev));
    utterance.onerror = () => setSpeakingId((prev) => (prev === messageId ? null : prev));
    setSpeakingId(messageId);
    window.speechSynthesis.speak(utterance);
  };

  const chipList = contextChips && contextChips.length > 0 ? contextChips : QUICK_CHIPS;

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
      <div className="flex-1 overflow-y-auto px-1 py-4 sm:px-2 sm:py-5">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">
          {messages.length === 0 ? (
            <div className="my-auto flex flex-col items-center justify-center gap-6 px-2 text-center">
              <AgentStatusPill state="thinking" label="Genie ready" />

              <div>
                <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
                  Hey{" "}
                  <span className="bg-gradient-to-r from-[#FFD1B3] via-[#FC8019] to-[#FF5200] bg-clip-text text-transparent">
                    {firstName}
                  </span>
                  , what are we eating?
                </h1>
                <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">
                  Diet, allergens, and address are enforced in code over <code>/mcp</code>. Compare
                  safely and approve the Trust Receipt before placing any order.
                </p>
              </div>

              <div className="grid w-full max-w-2xl grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 sm:gap-3">
                {chipList.slice(0, 4).map((chip, idx) => {
                  const Icon = BENTO_ICONS[idx % BENTO_ICONS.length];
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => onSend(chip)}
                      className="group glass-card-hover flex min-h-[96px] cursor-pointer flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.04] p-3.5 text-left backdrop-blur-xl sm:min-h-[108px] sm:p-4"
                    >
                      <span className="text-[13px] font-medium leading-snug text-[var(--text-primary)] group-hover:text-white sm:text-sm">
                        {chip}
                      </span>
                      <span className="mt-3 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-[#06070A]/90 text-[#FC8019] transition group-hover:border-[#FC8019]/40 group-hover:text-[#FFB088]">
                        <Icon className="h-4 w-4" />
                      </span>
                    </button>
                  );
                })}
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
                {msg.toolTrace && msg.toolTrace.length > 0 ? (
                  <ToolTracePill toolTrace={msg.toolTrace} />
                ) : null}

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

        {showSuggestMenu ? (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {chipList.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={streaming}
                onClick={() => {
                  setShowSuggestMenu(false);
                  onSend(chip);
                }}
                className="cursor-pointer rounded-full border border-white/[0.08] bg-[#090A0E]/90 px-3 py-1 text-[11px] text-[var(--text-primary)] transition hover:border-[#FC8019]/50 hover:text-white disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}

        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 rounded-full border border-white/[0.10] bg-[#090A0E]/85 px-2.5 py-2 shadow-2xl shadow-black/70 backdrop-blur-2xl transition focus-within:border-[#FC8019]/45"
        >
          {speechSupported ? (
            <>
              <button
                type="button"
                onClick={toggleVoice}
                className={`cursor-pointer rounded-full p-2 transition ${
                  listening
                    ? "animate-pulse bg-[#FC8019]/20 text-[#FC8019] ring-1 ring-[#FC8019]/40"
                    : "text-[#9ca3af] hover:bg-white/5 hover:text-white"
                }`}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                title={listening ? "Stop listening" : `Voice input (${voiceLang})`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setVoiceLang((l) => (l === "en-IN" ? "hi-IN" : "en-IN"))}
                className="cursor-pointer rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-[#9ca3af] transition hover:border-[#FC8019]/40 hover:text-white"
                title="Toggle voice language"
              >
                {voiceLang === "en-IN" ? "EN" : "HI"}
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={() => setShowSuggestMenu((open) => !open)}
            className={`cursor-pointer rounded-full p-2 transition ${
              showSuggestMenu
                ? "bg-white/10 text-[#FC8019]"
                : "text-[#9ca3af] hover:bg-white/5 hover:text-white"
            }`}
            aria-label="Toggle smart suggestions"
            title="Quick Hinglish & weather suggestions"
          >
            <Sparkles className="h-4 w-4" />
          </button>

          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask in English or Hinglish..."
            className="min-w-0 flex-1 bg-transparent px-1.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[#6b7280] focus:outline-none"
          />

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
    </section>
  );
}
