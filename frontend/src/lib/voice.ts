/** Zero-API-key Browser Web Speech API helpers (speech-in & speech-out for English/Hinglish). */

interface BrowserSpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export type SpeechRecognitionCtor = new () => BrowserSpeechRecognitionLike;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const HINGLISH_CUE_RE =
  /\b(?:kya|hai|hain|nahi|karo|kar\s+do|kardo|mangao|mein|aur|ke\s+andar|teekha|accha|acha|bhi|haan|rupaye|khana|dikhao|chahiye|batao|badiya|bilkul|theek)\b/i;

export function detectSpeechLang(text: string, preferredLang = "en-IN"): string {
  if (DEVANAGARI_RE.test(text) || HINGLISH_CUE_RE.test(text)) {
    return "hi-IN";
  }
  return preferredLang || "en-IN";
}

export function sanitizeTextForSpeech(raw: string): string {
  return raw
    // Drop fenced code blocks completely
    .replace(/```[\s\S]*?```/g, " ")
    // Replace markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
    // Strip raw URLs
    .replace(/https?:\/\/\S+/g, "")
    // Strip markdown formatting symbols
    .replace(/[`*_#]+/g, "")
    .replace(/^\s*[-•*]\s+/gm, "")
    // Strip raw internal identifiers (D0001, R007, cnf_..., ord_..., twg_...)
    .replace(/\b(?:cnf|ord|twg)_[a-zA-Z0-9_-]+\b/g, "")
    .replace(/\b[DR]\d{3,4}\b/g, "")
    .replace(/\(\s*\)/g, "")
    // Human-friendly currency phrasing
    .replace(/\bINR\s+/gi, "rupees ")
    .replace(/₹\s*/g, "rupees ")
    // Collapse whitespace & stray punctuation
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function pickBestVoice(
  voices: SpeechSynthesisVoice[],
  targetLang: string,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const lowerTarget = targetLang.toLowerCase();

  if (lowerTarget.startsWith("hi")) {
    const hiVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("hi"));
    const preferredHi = hiVoices.find((v) =>
      /(google|swara|madhur|hemant|kalpana|natural)/i.test(v.name),
    );
    return preferredHi ?? hiVoices[0] ?? null;
  }

  if (
    lowerTarget.startsWith("kn") ||
    lowerTarget.startsWith("te") ||
    lowerTarget.startsWith("ta")
  ) {
    const prefix = lowerTarget.slice(0, 2);
    return (
      voices.find((v) => v.lang.toLowerCase() === lowerTarget) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ??
      null
    );
  }

  // Default: Indian English first, then UK/generic natural English.
  const enInVoices = voices.filter((v) => v.lang.toLowerCase() === "en-in");
  const preferredEnIn = enInVoices.find((v) =>
    /(neerja|heera|prabhat|rishi|google|natural)/i.test(v.name),
  );
  if (preferredEnIn) return preferredEnIn;
  if (enInVoices[0]) return enInVoices[0];

  const enGb = voices.find(
    (v) =>
      v.lang.toLowerCase() === "en-gb" && /(google|libby|sonia|natural)/i.test(v.name),
  );
  if (enGb) return enGb;

  const anyEn = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  return anyEn ?? voices[0];
}

export function describeSpeechError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission blocked — allow mic access in your browser address bar.";
    case "no-speech":
      return "No speech detected — tap the mic and speak clearly near your microphone.";
    case "network":
      return "Voice service unreachable (common in some Incognito windows) — type your message instead.";
    case "audio-capture":
      return "No microphone found — check your audio input device.";
    default:
      return "Voice input couldn't start — please type your message or try again.";
  }
}

export function stopSpeech(): void {
  if (isSpeechSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }
}

function getVoicesReady(timeoutMs = 700): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const initial = window.speechSynthesis.getVoices();
    if (initial.length > 0) {
      resolve(initial);
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener("voiceschanged", finish);
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.addEventListener("voiceschanged", finish);
    window.setTimeout(finish, timeoutMs);
  });
}

export async function speakText(
  rawText: string,
  options?: {
    preferredLang?: string;
    onEnd?: () => void;
    onError?: (reason?: string) => void;
  },
): Promise<boolean> {
  if (!isSpeechSynthesisSupported()) return false;
  const cleaned = sanitizeTextForSpeech(rawText);
  if (!cleaned) return false;

  const synth = window.speechSynthesis;
  // Cancel any prior utterance and resume if Chrome paused the speech queue.
  synth.cancel();
  if (synth.paused) {
    synth.resume();
  }

  const targetLang = detectSpeechLang(cleaned, options?.preferredLang ?? "en-IN");
  const utterance = new SpeechSynthesisUtterance(cleaned);
  utterance.lang = targetLang;
  utterance.rate = 0.98;
  utterance.pitch = 1.0;

  const voices = await getVoicesReady();
  const chosen = pickBestVoice(voices, targetLang);
  if (chosen) {
    utterance.voice = chosen;
  }

  utterance.onend = () => options?.onEnd?.();
  utterance.onerror = (ev) => options?.onError?.(ev.error);
  try {
    if (synth.paused) {
      synth.resume();
    }
    synth.speak(utterance);
    return true;
  } catch {
    options?.onError?.("synthesis-failed");
    return false;
  }
}
