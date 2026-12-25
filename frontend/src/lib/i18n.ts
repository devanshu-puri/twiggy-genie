export type LanguageCode = "en" | "hinglish" | "hi" | "ta" | "te" | "kn" | "mr";

export interface LanguageOption {
  code: LanguageCode;
  shortLabel: string;
  label: string;
  nativeLabel: string;
  speechLang: string;
  placeholder: string;
  greetingBefore: string;
  greetingAfter: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    code: "en",
    shortLabel: "EN",
    label: "English",
    nativeLabel: "English",
    speechLang: "en-IN",
    placeholder: "Ask in English...",
    greetingBefore: "Hey",
    greetingAfter: ", what are we eating?",
  },
  {
    code: "hinglish",
    shortLabel: "HGL",
    label: "Hinglish",
    nativeLabel: "Hinglish",
    speechLang: "hi-IN",
    placeholder: "Ask in Hinglish...",
    greetingBefore: "Hey",
    greetingAfter: ", aaj kya khayein?",
  },
  {
    code: "hi",
    shortLabel: "हिं",
    label: "Hindi",
    nativeLabel: "हिंदी",
    speechLang: "hi-IN",
    placeholder: "हिंदी में पूछें...",
    greetingBefore: "नमस्ते",
    greetingAfter: ", आज क्या खाएं?",
  },
  {
    code: "ta",
    shortLabel: "த",
    label: "Tamil",
    nativeLabel: "தமிழ்",
    speechLang: "ta-IN",
    placeholder: "தமிழில் கேளுங்கள்...",
    greetingBefore: "வணக்கம்",
    greetingAfter: ", இன்று என்ன சாப்பிடலாம்?",
  },
  {
    code: "te",
    shortLabel: "తె",
    label: "Telugu",
    nativeLabel: "తెలుగు",
    speechLang: "te-IN",
    placeholder: "తెలుగులో అడగండి...",
    greetingBefore: "నమస్కారం",
    greetingAfter: ", ఈరోజు ఏమి తిందాం?",
  },
  {
    code: "kn",
    shortLabel: "ಕ",
    label: "Kannada",
    nativeLabel: "ಕನ್ನಡ",
    speechLang: "kn-IN",
    placeholder: "ಕನ್ನಡದಲ್ಲಿ ಕೇಳಿ...",
    greetingBefore: "ನಮಸ್ಕಾರ",
    greetingAfter: ", ಇಂದು ಏನು ತಿನ್ನೋಣ?",
  },
  {
    code: "mr",
    shortLabel: "म",
    label: "Marathi",
    nativeLabel: "मराठी",
    speechLang: "mr-IN",
    placeholder: "मराठीत विचारा...",
    greetingBefore: "नमस्कार",
    greetingAfter: ", आज काय खायचे?",
  },
];

const LANG_STORAGE_KEY = "twiggy_genie_lang_v1";

export function getLanguageOption(code: LanguageCode): LanguageOption {
  return LANGUAGE_OPTIONS.find((opt) => opt.code === code) ?? LANGUAGE_OPTIONS[0];
}

export function loadStoredLanguage(): LanguageCode {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY) as LanguageCode | null;
    if (raw && LANGUAGE_OPTIONS.some((opt) => opt.code === raw)) {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return "en";
}

export function saveStoredLanguage(code: LanguageCode): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, code);
  } catch {
    // Ignore storage errors
  }
}

export function shortMealLabel(slot?: string, fallback?: string): string {
  switch (slot) {
    case "breakfast":
      return "Breakfast";
    case "lunch":
      return "Lunch";
    case "evening_snack":
    case "evening":
      return "Evening chai";
    case "dinner":
      return "Dinner";
    case "late_night":
      return "Late night";
    default:
      return (fallback ?? "Live").split("(")[0].trim();
  }
}
