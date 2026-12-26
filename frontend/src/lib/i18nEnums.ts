import type { LanguageCode } from "./i18n";

type LangMap = Record<LanguageCode, string>;

export const CITY_NAMES: Record<string, LangMap> = {
  Bengaluru: { en: "Bengaluru", hi: "बेंगलुरु", ta: "பெங்களூரு", kn: "ಬೆಂಗಳೂರು", te: "బెంగళూరు" },
  Mumbai: { en: "Mumbai", hi: "मुंबई", ta: "மும்பை", kn: "ಮುಂಬೈ", te: "ముంబై" },
  Delhi: { en: "Delhi", hi: "दिल्ली", ta: "டெல்லி", kn: "ದೆಹಲಿ", te: "ఢిల్లీ" },
  Hyderabad: { en: "Hyderabad", hi: "हैदराबाद", ta: "ஹைதராபாத்", kn: "ಹೈದರಾಬಾದ್", te: "హైదరాబాద్" },
  Pune: { en: "Pune", hi: "पुणे", ta: "புனே", kn: "ಪುಣೆ", te: "పుణె" },
  Chennai: { en: "Chennai", hi: "चेन्नई", ta: "சென்னை", kn: "ಚೆನ್ನೈ", te: "చెన్నై" },
};

export const ALLERGEN_NAMES: Record<string, LangMap> = {
  peanut: { en: "Peanut", hi: "मूंगफली", ta: "வேர்க்கடலை", kn: "ಶೇಂಗಾ", te: "వేరుశనగ" },
  tree_nut: { en: "Tree nut", hi: "ड्राई फ्रूट्स", ta: "மரக் கொட்டை", kn: "ಡ್ರೈ ಫ್ರೂಟ್ಸ್", te: "డ్రై ఫ్రూట్స్" },
  dairy: { en: "Dairy", hi: "डेयरी", ta: "பால் பொருட்கள்", kn: "ಡೈರಿ", te: "డైరీ" },
  gluten: { en: "Gluten", hi: "ग्लूटेन", ta: "குளுட்டன்", kn: "ಗ್ಲುಟೆನ್", te: "గ్లూటెన్" },
  soy: { en: "Soy", hi: "सोया", ta: "சோயா", kn: "ಸೋಯಾ", te: "సోయా" },
  egg: { en: "Egg", hi: "अंडा", ta: "முட்டை", kn: "ಮೊಟ್ಟೆ", te: "గుడ్డు" },
  shellfish: { en: "Shellfish", hi: "शेलफिश", ta: "சிப்பி மீன்", kn: "ಶೆಲ್‌ಫಿಶ್", te: "షెల్‌ఫిష్" },
  sesame: { en: "Sesame", hi: "तिल", ta: "எள்", kn: "ಎಳ್ಳು", te: "నువ్వులు" },
  mustard: { en: "Mustard", hi: "सरसों", ta: "கடுகு", kn: "ಸಾಸಿವೆ", te: "ఆవాలు" },
  fish: { en: "Fish", hi: "मछली", ta: "மீன்", kn: "ಮೀನು", te: "చేప" },
};

export const CUISINE_NAMES: Record<string, LangMap> = {
  All: { en: "All", hi: "सभी", ta: "அனைத்தும்", kn: "ಎಲ್ಲಾ", te: "అన్నీ" },
  "South Indian": { en: "South Indian", hi: "साउथ इंडियन", ta: "தென்னிந்திய", kn: "ದಕ್ಷಿಣ ಭಾರತೀಯ", te: "దక్షిణ భారతీయ" },
  "North Indian": { en: "North Indian", hi: "नॉर्थ इंडियन", ta: "வட இந்திய", kn: "ಉತ್ತರ ಭಾರತೀಯ", te: "ఉత్తర భారతీయ" },
  Biryani: { en: "Biryani", hi: "बिरयानी", ta: "பிரியாணி", kn: "ಬಿರಿಯಾನಿ", te: "బిర్యానీ" },
  "Street Food": { en: "Street Food", hi: "स्ट्रीट फूड", ta: "தெரு உணவு", kn: "ಸ್ಟ್ರೀಟ್ ಫುಡ್", te: "స్ట్రీట్ ఫుడ్" },
  Chinese: { en: "Chinese", hi: "चाइनीज़", ta: "சீன உணவு", kn: "ಚೈನೀಸ್", te: "చైనీస్" },
  Seafood: { en: "Seafood", hi: "सीफूड", ta: "கடல் உணவு", kn: "ಸೀಫುಡ್", te: "సీఫుడ్" },
  Desserts: { en: "Desserts", hi: "मिठाई", ta: "இனிப்புகள்", kn: "ಸಿಹಿತಿಂಡಿ", te: "స్వీట్లు" },
  Beverages: { en: "Beverages", hi: "पेय", ta: "பானங்கள்", kn: "ಪಾನೀಯಗಳು", te: "పానీయాలు" },
  "Fast Food": { en: "Fast Food", hi: "फास्ट फूड", ta: "துரித உணவு", kn: "ಫಾಸ್ಟ್ ಫುಡ್", te: "ఫాస్ట్ ఫుడ్" },
  Mughlai: { en: "Mughlai", hi: "मुग़लई", ta: "முகலாய", kn: "ಮುಘಲಾಯಿ", te: "మొగలాయి" },
  Continental: { en: "Continental", hi: "कॉन्टिनेंटल", ta: "கான்டினென்டல்", kn: "ಕಾಂಟಿನೆಂಟಲ್", te: "కాంటినెంటల్" },
  Healthy: { en: "Healthy", hi: "हेल्दी", ta: "ஆரோக்கியம்", kn: "ಆರೋಗ್ಯಕರ", te: "ఆరోగ్యకరమైన" },
  Cafe: { en: "Cafe", hi: "कैफ़े", ta: "கஃபே", kn: "ಕೆಫೆ", te: "కేఫ్" },
  Bakery: { en: "Bakery", hi: "बेकरी", ta: "பேக்கரி", kn: "ಬೇಕರಿ", te: "బేకరీ" },
  Punjabi: { en: "Punjabi", hi: "पंजाबी", ta: "பஞ்சாபி", kn: "ಪಂಜಾಬಿ", te: "పంజాబీ" },
  Rajasthani: { en: "Rajasthani", hi: "राजस्थानी", ta: "ராஜஸ்தானி", kn: "ರಾಜಸ್ಥಾನಿ", te: "రాజస్థానీ" },
  Gujarati: { en: "Gujarati", hi: "गुजराती", ta: "குஜராத்தி", kn: "ಗುಜರಾತಿ", te: "గుజరాతీ" },
  Bengali: { en: "Bengali", hi: "बंगाली", ta: "வங்காள", kn: "ಬಂಗಾಳಿ", te: "బెంగాలీ" },
  Kerala: { en: "Kerala", hi: "केरल", ta: "கேரள", kn: "ಕೇರಳ", te: "కేరళ" },
  Hyderabadi: { en: "Hyderabadi", hi: "हैदराबादी", ta: "ஹைதராபாதி", kn: "ಹೈದರಾಬಾದಿ", te: "హైదరాబాదీ" },
  Thai: { en: "Thai", hi: "थाई", ta: "தாய்", kn: "ಥಾಯ್", te: "థాయ్" },
  Italian: { en: "Italian", hi: "इटैलियन", ta: "இத்தாலிய", kn: "ಇಟಾಲಿಯನ್", te: "ఇటాలియన్" },
};

export const ORDER_STATUS_NAMES: Record<string, LangMap> = {
  PLACED: { en: "PLACED", hi: "ऑर्डर किया", ta: "பதிவு செய்யப்பட்டது", kn: "ಆರ್ಡರ್ ಆಗಿದೆ", te: "ప్లేస్ అయింది" },
  ACCEPTED: { en: "ACCEPTED", hi: "स्वीकृत", ta: "ஏற்றுக்கொள்ளப்பட்டது", kn: "ಸ್ವೀಕರಿಸಲಾಗಿದೆ", te: "ఆమోదించబడింది" },
  PREPARING: { en: "PREPARING", hi: "बन रहा है", ta: "தயாராகிறது", kn: "ತಯಾರಾಗುತ್ತಿದೆ", te: "తయారవుతోంది" },
  OUT_FOR_DELIVERY: { en: "OUT FOR DELIVERY", hi: "रास्ते में", ta: "டெலிவரிக்குப் புறப்பட்டது", kn: "ಡೆಲಿವರಿಗೆ ಹೊರಟಿದೆ", te: "డెలివరీకి బయలుదేరింది" },
  DELIVERED: { en: "DELIVERED", hi: "डिलीवर हुआ", ta: "டெலிவரி செய்யப்பட்டது", kn: "ತಲುಪಿಸಲಾಗಿದೆ", te: "డెలివరీ అయింది" },
  CANCELLED: { en: "CANCELLED", hi: "रद्द", ta: "ரத்து செய்யப்பட்டது", kn: "ರದ್ದಾಗಿದೆ", te: "రద్దు చేయబడింది" },
};

export const MEAL_SLOT_NAMES: Record<string, LangMap> = {
  breakfast: { en: "Morning", hi: "सुबह", ta: "காலை", kn: "ಬೆಳಿಗ್ಗೆ", te: "ఉదయం" },
  lunch: { en: "Afternoon", hi: "दोपहर", ta: "மதியம்", kn: "ಮಧ್ಯಾಹ್ನ", te: "మధ్యాహ్నం" },
  evening_snack: { en: "Evening", hi: "शाम", ta: "மாலை", kn: "ಸಂಜೆ", te: "సాయంత్రం" },
  evening: { en: "Evening", hi: "शाम", ta: "மாலை", kn: "ಸಂಜೆ", te: "సాయంత్రం" },
  dinner: { en: "Dinner", hi: "रात का खाना", ta: "இரவு உணவு", kn: "ರಾತ್ರಿ ಊಟ", te: "రాత్రి భోజనం" },
  late_night: { en: "Late night", hi: "देर रात", ta: "நள்ளிரவு", kn: "ತಡ ರಾತ್ರಿ", te: "అర్ధరాత్రి" },
};

export const RECEIPT_LABELS: Record<string, LangMap> = {
  REF: { en: "REF", hi: "संदर्भ", ta: "எண்", kn: "ಉಲ್ಲೇಖ", te: "రిఫరెన్స్" },
  ADDR: { en: "ADDR", hi: "पता", ta: "முகவரி", kn: "ವಿಳಾಸ", te: "చిరునామా" },
  ETA: { en: "ETA", hi: "समय", ta: "நேரம்", kn: "ಸಮಯ", te: "సమయం" },
  QTY: { en: "QTY", hi: "मात्रा", ta: "அளவு", kn: "ಪ್ರಮಾಣ", te: "పరిమాణం" },
  ITEM: { en: "ITEM", hi: "आइटम", ta: "உணவு", kn: "ಭಕ್ಷ್ಯ", te: "వంటకం" },
  AMT: { en: "AMT", hi: "रकम", ta: "தொகை", kn: "ಮೊತ್ತ", te: "మొత్తం" },
  SUBTOTAL: { en: "SUBTOTAL", hi: "उप-कुल", ta: "கூட்டுத்தொகை", kn: "ಉಪ-ಒಟ್ಟು", te: "ఉప మొత్తం" },
  DELIVERY: { en: "DELIVERY", hi: "डिलीवरी", ta: "டெலிவரி", kn: "ಡೆಲಿವರಿ", te: "డెలివరీ" },
  TOTAL: { en: "TOTAL", hi: "कुल", ta: "மொத்தம்", kn: "ಒಟ್ಟು", te: "మొత్తం" },
  CHECKS: { en: "SAFETY CHECKS", hi: "सुरक्षा जाँच", ta: "பாதுகாப்பு சோதனை", kn: "ಸುರಕ್ಷತಾ ಪರಿಶೀಲನೆ", te: "భద్రతా తనిఖీలు" },
  VERIFIED: { en: "Verified Trust Receipt", hi: "सत्यापित Trust Receipt", ta: "சரிபார்க்கப்பட்ட Trust Receipt", kn: "ಪರಿಶೀಲಿಸಿದ Trust Receipt", te: "ధృవీకరించిన Trust Receipt" },
  FREE: { en: "FREE", hi: "मुफ़्त", ta: "இலவசம்", kn: "ಉಚಿತ", te: "ఉచితం" },
};

const CHECK_NAME_MAP: Record<string, LangMap> = {
  "Diet check": { en: "Diet check", hi: "डाइट जाँच", ta: "உணவு சோதனை", kn: "ಆಹಾರ ಪರಿಶೀಲನೆ", te: "ఆహార తనిఖీ" },
  "Allergen check": { en: "Allergen check", hi: "एलर्जन जाँच", ta: "ஒவ்வாமை சோதனை", kn: "ಅಲರ್ಜಿ ಪರಿಶೀಲನೆ", te: "అలెర్జీ తనిఖీ" },
  "Restaurant status": { en: "Restaurant status", hi: "रेस्टोरेंट स्थिति", ta: "உணவக நிலை", kn: "ರೆಸ್ಟೋರೆಂಟ್ ಸ್ಥಿತಿ", te: "రెస్టారెంట్ స్థితి" },
  "Delivery address lock": { en: "Delivery address lock", hi: "डिलीवरी पता लॉक", ta: "முகவரி பூட்டு", kn: "ವಿಳಾಸ ಲಾಕ್", te: "చిరునామా లాక్" },
  "Budget check": { en: "Budget check", hi: "बजट जाँच", ta: "பட்ஜெட் சோதனை", kn: "ಬಜೆಟ್ ಪರಿಶೀಲನೆ", te: "బడ్జెట్ తనిఖీ" },
  "High-value confirmation": { en: "High-value confirmation", hi: "उच्च-मूल्य पुष्टि", ta: "உயர்-மதிப்பு உறுதி", kn: "ಹೆಚ್ಚು-ಮೌಲ್ಯ ದೃಢೀಕರಣ", te: "అధిక-విలువ నిర్ధారణ" },
  "Prompt-injection shield": { en: "Prompt-injection shield", hi: "इंजेक्शन सुरक्षा", ta: "பாதுகாப்பு கவசம்", kn: "ಇಂಜೆಕ್ಷನ್ ರಕ್ಷಣೆ", te: "ఇంజెక్షన్ రక్షణ" },
  "Single-use confirmation lock": { en: "Single-use confirmation lock", hi: "सिंगल-यूज़ लॉक", ta: "ஒருமுறை உறுதிப் பூட்டு", kn: "ಏಕ-ಬಳಕೆ ಲಾಕ್", te: "సింగిల్-యూజ్ లాక్" },
  "Single-use confirmation lock (10 min TTL)": {
    en: "Single-use confirmation lock (10 min TTL)",
    hi: "सिंगल-यूज़ लॉक (10 मिनट)",
    ta: "ஒருமுறை உறுதிப் பூட்டு (10 நிமி)",
    kn: "ಏಕ-ಬಳಕೆ ಲಾಕ್ (10 ನಿಮಿ)",
    te: "సింగిల్-యూజ్ లాక్ (10 నిమి)",
  },
};

export function trCity(city: string, lang: LanguageCode): string {
  return CITY_NAMES[city]?.[lang] ?? city;
}

export function trAllergen(allergen: string, lang: LanguageCode): string {
  return ALLERGEN_NAMES[allergen]?.[lang] ?? allergen.replace("_", " ");
}

export function trCuisine(cuisine: string, lang: LanguageCode): string {
  return CUISINE_NAMES[cuisine]?.[lang] ?? cuisine;
}

export function trOrderStatus(status: string, lang: LanguageCode): string {
  return ORDER_STATUS_NAMES[status]?.[lang] ?? status.replace(/_/g, " ");
}

export function trMealSlot(slot: string | undefined, lang: LanguageCode, fallback?: string): string {
  if (slot && MEAL_SLOT_NAMES[slot]) return MEAL_SLOT_NAMES[slot][lang];
  return (fallback ?? "Live").split("(")[0].trim();
}

export function trReceiptLabel(key: string, lang: LanguageCode): string {
  return RECEIPT_LABELS[key]?.[lang] ?? key;
}

export function trCheckName(name: string, lang: LanguageCode): string {
  return CHECK_NAME_MAP[name]?.[lang] ?? name;
}

export function trSpiceDetailed(spice: number, lang: LanguageCode): string {
  const map: Record<string, LangMap> = {
    mild: { en: "Mild", hi: "हल्का", ta: "மிதமான", kn: "ಸೌಮ್ಯ", te: "తక్కువ కారం" },
    medium: { en: "Medium", hi: "मध्यम", ta: "நடுத்தர", kn: "ಮಧ್ಯಮ", te: "మధ్యస్థం" },
    spicy: { en: "Spicy", hi: "तीखा", ta: "காரமான", kn: "ಖಾರ", te: "కారం" },
    very: { en: "Very Spicy", hi: "बहुत तीखा", ta: "மிகக் காரம்", kn: "ತುಂಬಾ ಖಾರ", te: "చాలా కారం" },
  };
  if (spice <= 1) return map.mild[lang];
  if (spice === 2) return map.medium[lang];
  if (spice === 3) return map.spicy[lang];
  return map.very[lang];
}

export const PAGE_STRINGS: Record<
  LanguageCode,
  {
    authTagline: string;
    guestBtn: string;
    startingGuest: string;
    orUseAccount: string;
    createAccount: string;
    signIn: string;
    startOrdering: string;
    browseTitle: string;
    browseSubtitle: string;
    searchPlaceholder: string;
    anyPrice: string;
    anyEta: string;
    anySpice: string;
    viewMenu: string;
    connectTitle: string;
    connectSubtitle: string;
    mintToken: string;
    testConnection: string;
    recentActivity: string;
    whatAiCantDo: string;
    groupTitle: string;
    groupSubtitle: string;
    createGroupBtn: string;
    profileTitle: string;
    allergensToBlock: string;
    cityLabel: string;
    defaultBudget: string;
    lockedAddress: string;
    saveChanges: string;
    kmUnit: string;
    fastest: string;
    added: string;
    noPrefix: string;
  }
> = {
  en: {
    authTagline: "Genie you can trust with your wallet.",
    guestBtn: "Try as Guest (No Sign-Up)",
    startingGuest: "Starting guest session...",
    orUseAccount: "or use your account",
    createAccount: "Create account",
    signIn: "Sign in",
    startOrdering: "Start ordering safely",
    browseTitle: "Browse safe menus",
    browseSubtitle: "Filtered live in code against your diet, allergens, and open kitchens.",
    searchPlaceholder: "Search dishes or restaurants...",
    anyPrice: "Any ₹",
    anyEta: "Any ETA",
    anySpice: "Any spice",
    viewMenu: "View menu",
    connectTitle: "Connect any AI to Twiggy Genie",
    connectSubtitle: "Give Cursor, Claude, or VS Code your personal Bearer token over remote /mcp.",
    mintToken: "Generate fresh token",
    testConnection: "Test /mcp connection",
    recentActivity: "Recent tool activity",
    whatAiCantDo: "What your AI can't do",
    groupTitle: "Group orders",
    groupSubtitle: "Every dish is checked against each member's diet and allergen rules with split bill.",
    createGroupBtn: "Create group table",
    profileTitle: "Safety profile & address",
    allergensToBlock: "Allergens to block",
    cityLabel: "City",
    defaultBudget: "Default budget (₹)",
    lockedAddress: "Server-locked delivery address",
    saveChanges: "Save",
    kmUnit: "km",
    fastest: "Fastest",
    added: "Added",
    noPrefix: "no",
  },
  hi: {
    authTagline: "ऐसा जीनी जिस पर आप अपने वॉलेट के लिए भरोसा कर सकें।",
    guestBtn: "अतिथि के रूप में आज़माएँ (बिना साइन-अप)",
    startingGuest: "अतिथि सत्र शुरू हो रहा है...",
    orUseAccount: "या अपना खाता इस्तेमाल करें",
    createAccount: "खाता बनाएँ",
    signIn: "साइन इन",
    startOrdering: "सुरक्षित ऑर्डर शुरू करें",
    browseTitle: "सुरक्षित मेन्यू देखें",
    browseSubtitle: "आपकी डाइट, एलर्जन और खुले रेस्टोरेंट के हिसाब से लाइव फ़िल्टर किया गया।",
    searchPlaceholder: "डिश या रेस्टोरेंट खोजें...",
    anyPrice: "कोई भी ₹",
    anyEta: "कोई भी समय",
    anySpice: "कोई भी तीखापन",
    viewMenu: "मेन्यू देखें",
    connectTitle: "किसी भी AI को Twiggy Genie से जोड़ें",
    connectSubtitle: "Cursor, Claude या VS Code को रिमोट /mcp पर अपना टोकन दें।",
    mintToken: "नया टोकन बनाएँ",
    testConnection: "/mcp कनेक्शन जाँचें",
    recentActivity: "हाल की टूल गतिविधि",
    whatAiCantDo: "आपका AI क्या नहीं कर सकता",
    groupTitle: "ग्रुप ऑर्डर",
    groupSubtitle: "हर डिश हर सदस्य की डाइट और एलर्जन नियमों से जाँची जाती है।",
    createGroupBtn: "ग्रुप टेबल बनाएँ",
    profileTitle: "सुरक्षा प्रोफ़ाइल और पता",
    allergensToBlock: "रोकने वाले एलर्जन",
    cityLabel: "शहर",
    defaultBudget: "डिफ़ॉल्ट बजट (₹)",
    lockedAddress: "सर्वर-लॉक्ड डिलीवरी पता",
    saveChanges: "सेव करें",
    kmUnit: "किमी",
    fastest: "सबसे तेज़",
    added: "जोड़ा गया",
    noPrefix: "बिना",
  },
  ta: {
    authTagline: "உங்கள் பணப்பைக்கு நம்பகமான ஜீனி.",
    guestBtn: "விருந்தினராக முயற்சி செய் (பதிவின்றி)",
    startingGuest: "விருந்தினர் அமர்வு தொடங்குகிறது...",
    orUseAccount: "அல்லது கணக்கைப் பயன்படுத்துக",
    createAccount: "கணக்கு உருவாக்கு",
    signIn: "உள்நுழை",
    startOrdering: "பாதுகாப்பாக ஆர்டர் செய்",
    browseTitle: "பாதுகாப்பான மெனுக்கள்",
    browseSubtitle: "உங்கள் உணவு வகை, ஒவ்வாமை மற்றும் திறந்த உணவகங்களுக்கு ஏற்ப நேரலை வடிகட்டல்.",
    searchPlaceholder: "உணவு அல்லது உணவகத்தைத் தேடு...",
    anyPrice: "எந்த ₹",
    anyEta: "எந்த நேரமும்",
    anySpice: "எந்த காரமும்",
    viewMenu: "மெனுவை பார்",
    connectTitle: "எந்த AI-யையும் Twiggy Genie உடன் இணை",
    connectSubtitle: "Cursor, Claude அல்லது VS Code-க்கு உங்கள் /mcp டோக்கனை அளிக்கவும்.",
    mintToken: "புதிய டோக்கன் உருவாக்கு",
    testConnection: "/mcp இணைப்பைச் சோதி",
    recentActivity: "சமீபத்திய டூல் செயல்பாடு",
    whatAiCantDo: "உங்கள் AI செய்ய முடியாதவை",
    groupTitle: "குழு ஆர்டர்கள்",
    groupSubtitle: "ஒவ்வொரு உணவும் உறுப்பினரின் உணவு மற்றும் ஒவ்வாமை விதிகளுக்கு ஏற்ப சரிபார்க்கப்படும்.",
    createGroupBtn: "குழு அறை உருவாக்கு",
    profileTitle: "பாதுகாப்பு சுயவிவரம் & முகவரி",
    allergensToBlock: "தடுக்க வேண்டிய ஒவ்வாமைகள்",
    cityLabel: "நகரம்",
    defaultBudget: "இயல்புநிலை பட்ஜெட் (₹)",
    lockedAddress: "பூட்டப்பட்ட டெலிவரி முகவரி",
    saveChanges: "சேமி",
    kmUnit: "கி.மீ",
    fastest: "வேகமானது",
    added: "சேர்க்கப்பட்டது",
    noPrefix: "இன்றி",
  },
  kn: {
    authTagline: "ನಿಮ್ಮ ವ್ಯಾಲೆಟ್‌ಗೆ ನಂಬಿಕಾರ್ಹ ಜೀನಿ.",
    guestBtn: "ಅತಿಥಿಯಾಗಿ ಪ್ರಯತ್ನಿಸಿ (ಸೈನ್-ಅಪ್ ಇಲ್ಲ)",
    startingGuest: "ಅತಿಥಿ ಸೆಷನ್ ಪ್ರಾರಂಭವಾಗುತ್ತಿದೆ...",
    orUseAccount: "ಅಥವಾ ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಬಳಸಿ",
    createAccount: "ಖಾತೆ ರಚಿಸಿ",
    signIn: "ಸೈನ್ ಇನ್",
    startOrdering: "ಸುರಕ್ಷಿತವಾಗಿ ಆರ್ಡರ್ ಮಾಡಿ",
    browseTitle: "ಸುರಕ್ಷಿತ ಮೆನುಗಳು",
    browseSubtitle: "ನಿಮ್ಮ ಆಹಾರ, ಅಲರ್ಜಿ ಮತ್ತು ತೆರೆದ ರೆಸ್ಟೋರೆಂಟ್‌ಗಳ ಪ್ರಕಾರ ಲೈವ್ ಫಿಲ್ಟರ್.",
    searchPlaceholder: "ಭಕ್ಷ್ಯ ಅಥವಾ ರೆಸ್ಟೋರೆಂಟ್ ಹುಡುಕಿ...",
    anyPrice: "ಯಾವುದೇ ₹",
    anyEta: "ಯಾವುದೇ ಸಮಯ",
    anySpice: "ಯಾವುದೇ ಖಾರ",
    viewMenu: "ಮೆನು ನೋಡಿ",
    connectTitle: "ಯಾವುದೇ AI ಅನ್ನು Twiggy Genie ಗೆ ಸಂಪರ್ಕಿಸಿ",
    connectSubtitle: "Cursor, Claude ಅಥವಾ VS Code ಗೆ ನಿಮ್ಮ /mcp ಟೋಕನ್ ನೀಡಿ.",
    mintToken: "ಹೊಸ ಟೋಕನ್ ರಚಿಸಿ",
    testConnection: "/mcp ಸಂಪರ್ಕ ಪರೀಕ್ಷಿಸಿ",
    recentActivity: "ಇತ್ತೀಚಿನ ಟೂಲ್ ಚಟುವಟಿಕೆ",
    whatAiCantDo: "ನಿಮ್ಮ AI ಮಾಡಲಾಗದ ಕೆಲಸಗಳು",
    groupTitle: "ಗುಂಪು ಆರ್ಡರ್‌ಗಳು",
    groupSubtitle: "ಪ್ರತಿ ಭಕ್ಷ್ಯವೂ ಸದಸ್ಯರ ಆಹಾರ ಮತ್ತು ಅಲರ್ಜಿ ನಿಯಮಗಳ ಪ್ರಕಾರ ಪರಿಶೀಲಿಸಲ್ಪಡುತ್ತದೆ.",
    createGroupBtn: "ಗುಂಪು ಟೇಬಲ್ ರಚಿಸಿ",
    profileTitle: "ಸುರಕ್ಷತಾ ಪ್ರೊಫೈಲ್ & ವಿಳಾಸ",
    allergensToBlock: "ನಿರ್ಬಂಧಿಸಬೇಕಾದ ಅಲರ್ಜಿಗಳು",
    cityLabel: "ನಗರ",
    defaultBudget: "ಬಜೆಟ್ (₹)",
    lockedAddress: "ಲಾಕ್ ಮಾಡಿದ ವಿಳಾಸ",
    saveChanges: "ಉಳಿಸಿ",
    kmUnit: "ಕಿ.ಮೀ",
    fastest: "ಅತ್ಯಂತ ವೇಗ",
    added: "ಸೇರಿಸಲಾಗಿದೆ",
    noPrefix: "ಇಲ್ಲದೆ",
  },
  te: {
    authTagline: "మీ వాలెట్‌కు నమ్మకమైన జీనీ.",
    guestBtn: "అతిథిగా ప్రయత్నించండి (సైన్-అప్ లేదు)",
    startingGuest: "అతిథి సెషన్ ప్రారంభమవుతోంది...",
    orUseAccount: "లేదా మీ ఖాతాను వాడండి",
    createAccount: "ఖాతా సృష్టించు",
    signIn: "సైన్ ఇన్",
    startOrdering: "సురక్షితంగా ఆర్డర్ చేయి",
    browseTitle: "సురక్షిత మెనూలు",
    browseSubtitle: "మీ ఆహారం, అలెర్జీ మరియు ఓపెన్ రెస్టారెంట్ల ప్రకారం లైవ్ ఫిల్టర్.",
    searchPlaceholder: "వంటకం లేదా రెస్టారెంట్ వెతకండి...",
    anyPrice: "ఏదైనా ₹",
    anyEta: "ఏదైనా సమయం",
    anySpice: "ఏదైనా కారం",
    viewMenu: "మెనూ చూడు",
    connectTitle: "ఏ AI నైనా Twiggy Genie కి కనెక్ట్ చేయండి",
    connectSubtitle: "Cursor, Claude లేదా VS Code కి మీ /mcp టోకెన్ ఇవ్వండి.",
    mintToken: "కొత్త టోకెన్ సృష్టించు",
    testConnection: "/mcp కనెక్షన్ పరీక్షించు",
    recentActivity: "ఇటీవలి టూల్ కార్యకలాపాలు",
    whatAiCantDo: "మీ AI చేయలేని పనులు",
    groupTitle: "గ్రూప్ ఆర్డర్లు",
    groupSubtitle: "ప్రతి వంటకం సభ్యుల ఆహారం మరియు అలెర్జీ నియమాల ప్రకారం తనిఖీ చేయబడుతుంది.",
    createGroupBtn: "గ్రూప్ టేబుల్ సృష్టించు",
    profileTitle: "భద్రతా ప్రొఫైల్ & చిరునామా",
    allergensToBlock: "బ్లాక్ చేయాల్సిన అలెర్జీలు",
    cityLabel: "నగరం",
    defaultBudget: "డిఫాల్ట్ బడ్జెట్ (₹)",
    lockedAddress: "లాక్ చేసిన చిరునామా",
    saveChanges: "సేవ్ చేయి",
    kmUnit: "కి.మీ",
    fastest: "వేగవంతమైనది",
    added: "చేర్చబడింది",
    noPrefix: "లేకుండా",
  },
};
