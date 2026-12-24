import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Mic, MicOff, Send, Sparkles, Square, Volume2, Wrench } from "lucide-react";
import { synthesizeSpeech, type ToolTraceEntry, type TrustReceiptPayload } from "../lib/api";
import TrustReceiptCard from "./TrustReceiptCard";

export interface ChatBubble {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceEntry[];
  trustReceipt?: TrustReceiptPayload | null;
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
  messages: ChatBubble[];
  streaming: boolean;
  pendingConfirmationId: string | null;
  pendingHighValueStep: number;
  confirmBusy: boolean;
  onSend: (text: string) => void;
  onConfirm: () => void;
  onCancelPreview: () => void;
  contextChips?: string[];
}

const QUICK_CHIPS = [
  "Order something spicy under ₹300, under 30 min",
  "Kuch teekha mangao 300 ke andar, peanut mat dalna",
  "Show me Chinese food",
  "Something nice",
];

export default function ChatPanel({
  authToken,
  messages,
  streaming,
  pendingConfirmationId,
  pendingHighValueStep,
  confirmBusy,
  onSend,
  onConfirm,
  onCancelPreview,
  contextChips,
}: Props) {
  const [draft, setDraft] = useState("");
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
    <section className="glass-panel flex h-[calc(100vh-7.5rem)] min-h-[520px] flex-col rounded-2xl">
      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col justify-center gap-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/30">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl font-semibold text-[var(--text-primary)]">
                What are you craving today?
              </h2>
              <p className="mt-1 max-w-md text-sm text-[var(--text-muted)]">
                Your diet, allergens, city, and address are already locked in code. Genie proposes
                via <code>/mcp</code>, and nothing is ordered until you approve the Trust Receipt.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {chipList.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => onSend(chip)}
                  className="cursor-pointer rounded-full border border-white/12 bg-white/5 px-3 py-1.5 text-xs text-[var(--text-primary)] transition hover:border-amber-400/40 hover:bg-amber-400/10"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isSpeaking = speakingId === msg.id;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                {msg.toolTrace && msg.toolTrace.length > 0 ? (
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    {msg.toolTrace.map((t, i) => (
                      <span
                        key={`${t.tool}-${i}`}
                        className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/30 px-2.5 py-0.5 text-[11px] text-[var(--text-muted)]"
                      >
                        <Wrench className="h-3 w-3 text-amber-300" />
                        <code>{t.tool}</code>
                      </span>
                    ))}
                  </div>
                ) : null}

                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-sm sm:max-w-[85%] ${
                    msg.role === "user"
                      ? "bg-amber-400/15 text-[var(--text-primary)] ring-1 ring-amber-300/25"
                      : "bg-white/6 text-[var(--text-primary)] ring-1 ring-white/10"
                  }`}
                >
                  {msg.content ? (
                    <FormattedMessage content={msg.content} />
                  ) : streaming ? (
                    <span className="text-[var(--text-muted)]">Thinking...</span>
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

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-white/10 p-3.5"
      >
        {speechSupported ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleVoice}
              className={`cursor-pointer rounded-xl border p-2.5 transition ${
                listening
                  ? "border-red-400/50 bg-red-500/20 text-red-200"
                  : "border-white/12 bg-black/30 text-[var(--text-muted)] hover:text-amber-300"
              }`}
              aria-label={listening ? "Stop voice input" : "Start voice input"}
              title={listening ? "Stop listening" : `Voice input (${voiceLang})`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setVoiceLang((l) => (l === "en-IN" ? "hi-IN" : "en-IN"))}
              className="cursor-pointer rounded-lg border border-white/10 bg-black/25 px-1.5 py-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              title="Toggle voice language"
            >
              {voiceLang === "en-IN" ? "EN" : "HI"}
            </button>
          </div>
        ) : null}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask in English or Hinglish — e.g. 'make it two' or 'spicy veg under 300'"
          className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/30 px-4 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber-400/50 focus:outline-none"
        />
        <button
          type="submit"
          disabled={streaming || !draft.trim()}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-semibold text-[#111318] transition hover:bg-amber-300 disabled:opacity-45"
        >
          <Send className="h-4 w-4" />
          Send
        </button>
      </form>
    </section>
  );
}
