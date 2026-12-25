export type LanguageCode = "en" | "hi" | "kn" | "te" | "ta";

export interface LanguageOption {
  code: LanguageCode;
  shortLabel: string;
  label: string;
  nativeLabel: string;
  speechLang: string;
  placeholder: string;
  greetingBefore: string;
  greetingAfter: string;
  marqueeRow1: string[];
  marqueeRow2: string[];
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
    marqueeRow1: [
      "What to order at Royal Darbar 61",
      "Kadhai chicken under ₹400 nearby",
      "Spicy veg under ₹300 in 30 min, no peanuts",
      "Kuch teekha mangao ₹300 ke andar",
    ],
    marqueeRow2: [
      "Late-night open biryani under ₹350",
      "Something nice",
      "Light Jain lunch under ₹350",
      "Order 10 paneer biryanis for the office",
    ],
  },
  {
    code: "hi",
    shortLabel: "हिं",
    label: "Hindi / Hinglish",
    nativeLabel: "हिंदी / Hinglish",
    speechLang: "hi-IN",
    placeholder: "Hindi ya Hinglish mein poochein...",
    greetingBefore: "नमस्ते",
    greetingAfter: ", आज क्या खाएं?",
    marqueeRow1: [
      "Royal Darbar 61 से क्या ऑर्डर करें",
      "₹400 के अंदर कढ़ाई चिकन दिखाओ",
      "30 मिनट में तीखा वेज ₹300 के अंदर, बिना मूंगफली",
      "कुछ तीखा मंगाओ ₹300 के अंदर",
    ],
    marqueeRow2: [
      "रात में खुली बिरयानी ₹350 के अंदर",
      "कुछ अच्छा सुझाओ",
      "हल्का जैन लंच ₹350 के अंदर",
      "ऑफिस के लिए 10 पनीर बिरयानी ऑर्डर करो",
    ],
  },
  {
    code: "kn",
    shortLabel: "ಕನ್",
    label: "Kannada",
    nativeLabel: "ಕನ್ನಡ",
    speechLang: "kn-IN",
    placeholder: "ಕನ್ನಡದಲ್ಲಿ ಕೇಳಿ...",
    greetingBefore: "ನಮಸ್ಕಾರ",
    greetingAfter: ", ಇಂದು ಏನು ತಿನ್ನೋಣ?",
    marqueeRow1: [
      "Royal Darbar 61 ನಲ್ಲಿ ಏನು ಆರ್ಡರ್ ಮಾಡೋದು",
      "₹400 ಒಳಗೆ ಕಡಾಯಿ ಚಿಕನ್ ತೋರಿಸಿ",
      "30 ನಿಮಿಷದಲ್ಲಿ ಖಾರ ವೆಜ್ ₹300 ಒಳಗೆ, ಶೇಂಗಾ ಬೇಡ",
      "ಏನಾದರೂ ಖಾರವಾಗಿ ₹300 ಒಳಗೆ",
    ],
    marqueeRow2: [
      "ರಾತ್ರಿ ತೆರೆದಿರುವ ಬಿರಿಯಾನಿ ₹350 ಒಳಗೆ",
      "ಏನಾದರೂ ಒಳ್ಳೆಯದು ಸೂಚಿಸಿ",
      "ಹಗುರವಾದ ಜೈನ್ ಊಟ ₹350 ಒಳಗೆ",
      "ಆಫೀಸಿಗೆ 10 ಪನೀರ್ ಬಿರಿಯಾನಿ ಆರ್ಡರ್ ಮಾಡಿ",
    ],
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
    marqueeRow1: [
      "Royal Darbar 61 లో ఏమి ఆర్డర్ చేయాలి",
      "₹400 లోపు కడాయి చికెన్ చూపించు",
      "30 నిమిషాల్లో స్పైసీ వెజ్ ₹300 లోపు, వేరుశనగ లేకుండా",
      "ఏదైనా కారంగా ₹300 లోపు",
    ],
    marqueeRow2: [
      "రాత్రి ఓపెన్ బిర్యానీ ₹350 లోపు",
      "ఏదైనా మంచిది సూచించు",
      "తేలికపాటి జైన్ లంచ్ ₹350 లోపు",
      "ఆఫీస్ కోసం 10 పనీర్ బిర్యానీలు ఆర్డర్ చేయి",
    ],
  },
  {
    code: "ta",
    shortLabel: "தமி",
    label: "Tamil",
    nativeLabel: "தமிழ்",
    speechLang: "ta-IN",
    placeholder: "தமிழில் கேளுங்கள்...",
    greetingBefore: "வணக்கம்",
    greetingAfter: ", இன்று என்ன சாப்பிடலாம்?",
    marqueeRow1: [
      "Royal Darbar 61 இல் என்ன ஆர்டர் செய்யலாம்",
      "₹400க்குள் கடாய் சிக்கன் காட்டு",
      "30 நிமிடத்தில் கார வெஜ் ₹300க்குள், வேர்க்கடலை இல்லாமல்",
      "காரமாக ஏதாவது ₹300க்குள்",
    ],
    marqueeRow2: [
      "இரவு திறந்திருக்கும் பிரியாணி ₹350க்குள்",
      "நல்லதாக ஏதாவது பரிந்துரை செய்",
      "லேசான ஜெயின் மதிய உணவு ₹350க்குள்",
      "அலுவலகத்திற்கு 10 பனீர் பிரியாணி ஆர்டர் செய்",
    ],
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
