export type LanguageCode = "en" | "hi" | "kn" | "te" | "ta";

export interface UIStrings {
  // Navigation & header
  navGenie: string;
  navBrowse: string;
  navConnect: string;
  navBreakIt: string;
  navGroup: string;
  navEvals: string;
  profile: string;
  safetyProfile: string;
  signOut: string;
  navigation: string;
  location: string;
  diet: string;
  editPrefs: string;
  // Chat chrome & hero
  newChat: string;
  history: string;
  quickIdeas: string;
  savedChats: string;
  noSavedChats: string;
  sendMessage: string;
  stopGenerating: string;
  listening: string;
  translating: string;
  retry: string;
  listen: string;
  stop: string;
  // Dish cards
  safeMatchesOne: string;
  safeMatchesMany: (n: number) => string;
  highestRated: string;
  lowestPrice: string;
  addToCart: string;
  askMorePlaceholder: string;
  mild: string;
  medium: string;
  spicy: string;
  minUnit: string;
  veg: string;
  jain: string;
  egg: string;
  nonveg: string;
  // Cart & Order drawer
  cartAndLive: string;
  orders: string;
  cartEmptyTitle: string;
  cartEmptyDesc: string;
  guardrailsActive: string;
  total: string;
  freeDelivery: string;
  previewTrustReceipt: string;
  confirmOrder: (total: number) => string;
  confirmAgain: (total: number) => string;
  cancel: string;
  placing: string;
  sealedAndVerified: string;
  orderPlaced: string;
  viewEBill: string;
  downloadEBill: string;
  printSavePdf: string;
  orderInvoice: string;
  copyText: string;
  copied: string;
  liveOrderTracker: string;
  cancelOrder: string;
  noOrdersTitle: string;
  noOrdersDesc: string;
  reorder: string;
  checking: string;
  viewCart: string;
  // Follow-up chips
  followUpEmpty: (city: string) => string[];
  followUpNormal: string[];
  startFreshLabel: string;
}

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
  ui: UIStrings;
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
    ui: {
      navGenie: "Genie",
      navBrowse: "Browse",
      navConnect: "Connect AI",
      navBreakIt: "Break-It",
      navGroup: "Group",
      navEvals: "Evals",
      profile: "Profile",
      safetyProfile: "Safety Profile",
      signOut: "Sign out",
      navigation: "Navigation",
      location: "Location",
      diet: "Diet",
      editPrefs: "Edit address, allergens & budget",
      newChat: "New chat",
      history: "History",
      quickIdeas: "Quick ideas",
      savedChats: "Saved chats",
      noSavedChats: "No saved chats yet.",
      sendMessage: "Send message",
      stopGenerating: "Stop generating",
      listening: "Listening",
      translating: "Translating...",
      retry: "Retry",
      listen: "Listen",
      stop: "Stop",
      safeMatchesOne: "1 safe match — swipe to compare",
      safeMatchesMany: (n) => `${n} safe matches — swipe to compare`,
      highestRated: "Highest Rated",
      lowestPrice: "Lowest Price",
      addToCart: "Add to Cart",
      askMorePlaceholder: "Ask More....",
      mild: "Mild",
      medium: "Medium",
      spicy: "Spicy",
      minUnit: "min",
      veg: "Veg",
      jain: "Jain",
      egg: "Egg",
      nonveg: "Non-veg",
      cartAndLive: "Cart & Live",
      orders: "Orders",
      cartEmptyTitle: "Your cart is empty",
      cartEmptyDesc: "Ask Genie to compare dishes, then pick one to build a verified Trust Receipt.",
      guardrailsActive: "Safety guardrails active",
      total: "Total",
      freeDelivery: "Free delivery",
      previewTrustReceipt: "Preview Trust Receipt",
      confirmOrder: (t) => `Confirm & Place Order (₹${t})`,
      confirmAgain: (t) => `Confirm again (₹${t})`,
      cancel: "Cancel",
      placing: "Placing...",
      sealedAndVerified: "Sealed & Verified",
      orderPlaced: "Order Placed",
      viewEBill: "View e-Bill",
      downloadEBill: "Download e-Bill",
      printSavePdf: "Print / Save PDF",
      orderInvoice: "Order Invoice",
      copyText: "Copy text",
      copied: "Copied!",
      liveOrderTracker: "Live order tracker",
      cancelOrder: "Cancel order",
      noOrdersTitle: "No orders yet",
      noOrdersDesc: "Past and live orders will appear here with itemized dishes and 1-click reorder.",
      reorder: "Reorder",
      checking: "Checking...",
      viewCart: "View Cart",
      followUpEmpty: (city) => ["Search up to ₹450", `Show top safe dishes in ${city}`, "Start fresh"],
      followUpNormal: ["Make it two", "Something less spicy", "Preview order"],
      startFreshLabel: "Start fresh",
    },
  },
  {
    code: "hi",
    shortLabel: "हिं",
    label: "Hindi / Hinglish",
    nativeLabel: "हिंदी / Hinglish",
    speechLang: "hi-IN",
    placeholder: "हिंदी या Hinglish में पूछें...",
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
    ui: {
      navGenie: "जीनी",
      navBrowse: "ब्राउज़",
      navConnect: "AI जोड़ें",
      navBreakIt: "ब्रेक-इट",
      navGroup: "ग्रुप",
      navEvals: "इवैल्स",
      profile: "प्रोफ़ाइल",
      safetyProfile: "सुरक्षा प्रोफ़ाइल",
      signOut: "साइन आउट",
      navigation: "नेविगेशन",
      location: "लोकेशन",
      diet: "डाइट",
      editPrefs: "पता, एलर्जन और बजट बदलें",
      newChat: "नई चैट",
      history: "इतिहास",
      quickIdeas: "त्वरित सुझाव",
      savedChats: "सहेजी गई चैट",
      noSavedChats: "अभी कोई चैट सहेजी नहीं गई है।",
      sendMessage: "संदेश भेजें",
      stopGenerating: "रोकें",
      listening: "सुन रहा हूँ",
      translating: "अनुवाद हो रहा है...",
      retry: "फिर से कोशिश करें",
      listen: "सुनें",
      stop: "रोकें",
      safeMatchesOne: "1 सुरक्षित विकल्प — तुलना के लिए स्वाइप करें",
      safeMatchesMany: (n) => `${n} सुरक्षित विकल्प — तुलना के लिए स्वाइप करें`,
      highestRated: "सर्वोच्च रेटिंग",
      lowestPrice: "सबसे कम दाम",
      addToCart: "कार्ट में जोड़ें",
      askMorePlaceholder: "और पूछें....",
      mild: "हल्का",
      medium: "मध्यम",
      spicy: "तीखा",
      minUnit: "मिनट",
      veg: "वेज",
      jain: "जैन",
      egg: "अंडा",
      nonveg: "नॉन-वेज",
      cartAndLive: "कार्ट और लाइव",
      orders: "ऑर्डर",
      cartEmptyTitle: "आपका कार्ट खाली है",
      cartEmptyDesc: "जीनी से डिश की तुलना करने को कहें और Trust Receipt तैयार करें।",
      guardrailsActive: "सुरक्षा नियम सक्रिय",
      total: "कुल",
      freeDelivery: "मुफ़्त डिलीवरी",
      previewTrustReceipt: "Trust Receipt देखें",
      confirmOrder: (t) => `ऑर्डर कन्फर्म करें (₹${t})`,
      confirmAgain: (t) => `दोबारा कन्फर्म करें (₹${t})`,
      cancel: "रद्द करें",
      placing: "ऑर्डर हो रहा है...",
      sealedAndVerified: "सीलबंद और सत्यापित",
      orderPlaced: "ऑर्डर प्लेस हो गया",
      viewEBill: "ई-बिल देखें",
      downloadEBill: "ई-बिल डाउनलोड करें",
      printSavePdf: "प्रिंट / PDF सेव करें",
      orderInvoice: "ऑर्डर इनवॉइस",
      copyText: "टेक्स्ट कॉपी करें",
      copied: "कॉपी हो गया!",
      liveOrderTracker: "लाइव ऑर्डर ट्रैकर",
      cancelOrder: "ऑर्डर रद्द करें",
      noOrdersTitle: "अभी कोई ऑर्डर नहीं",
      noOrdersDesc: "आपके पिछले और लाइव ऑर्डर यहाँ दिखाई देंगे।",
      reorder: "दोबारा ऑर्डर करें",
      checking: "जाँच रहा है...",
      viewCart: "कार्ट देखें",
      followUpEmpty: (city) => ["₹450 तक खोजें", `${city} में सबसे सुरक्षित डिश दिखाएं`, "नई शुरुआत करें"],
      followUpNormal: ["दो कर दो", "कम तीखा दिखाओ", "ऑर्डर प्रीव्यू करें"],
      startFreshLabel: "नई शुरुआत करें",
    },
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
    ui: {
      navGenie: "ஜீனி",
      navBrowse: "மெனு",
      navConnect: "AI இணை",
      navBreakIt: "பாதுகாப்பு",
      navGroup: "குழு",
      navEvals: "மதிப்பீடு",
      profile: "சுயவிவரம்",
      safetyProfile: "பாதுகாப்பு சுயவிவரம்",
      signOut: "வெளியேறு",
      navigation: "வழிசெலுத்தல்",
      location: "இடம்",
      diet: "உணவு வகை",
      editPrefs: "முகவரி, ஒவ்வாமை & பட்ஜெட் மாற்று",
      newChat: "புதிய உரையாடல்",
      history: "வரலாறு",
      quickIdeas: "உடனடி யோசனைகள்",
      savedChats: "சேமித்த உரையாடல்கள்",
      noSavedChats: "சேமித்த உரையாடல்கள் இல்லை.",
      sendMessage: "செய்தி அனுப்பு",
      stopGenerating: "நிறுத்து",
      listening: "கேட்கிறது",
      translating: "மொழிபெயர்க்கிறது...",
      retry: "மீண்டும் முயற்சி",
      listen: "கேள்",
      stop: "நிறுத்து",
      safeMatchesOne: "1 பாதுகாப்பான தேர்வு — ஒப்பிட ஸ்வைப் செய்யவும்",
      safeMatchesMany: (n) => `${n} பாதுகாப்பான தேர்வுகள் — ஒப்பிட ஸ்வைப் செய்யவும்`,
      highestRated: "அதிக மதிப்பீடு",
      lowestPrice: "குறைந்த விலை",
      addToCart: "கார்ட்டில் சேர்",
      askMorePlaceholder: "மேலும் கேளுங்கள்....",
      mild: "மிதமான",
      medium: "நடுத்தர",
      spicy: "காரமான",
      minUnit: "நிமி",
      veg: "சைவம்",
      jain: "ஜெயின்",
      egg: "முட்டை",
      nonveg: "அசைவம்",
      cartAndLive: "கார்ட் & நேரலை",
      orders: "ஆர்டர்கள்",
      cartEmptyTitle: "உங்கள் கார்ட் காலியாக உள்ளது",
      cartEmptyDesc: "உணவுகளை ஒப்பிட ஜீனியிடம் கேளுங்கள், பின் Trust Receipt பெறுங்கள்.",
      guardrailsActive: "பாதுகாப்பு விதிகள் செயல்பாட்டில்",
      total: "மொத்தம்",
      freeDelivery: "இலவச டெலிவரி",
      previewTrustReceipt: "Trust Receipt பார்",
      confirmOrder: (t) => `ஆர்டர் உறுதி செய் (₹${t})`,
      confirmAgain: (t) => `மீண்டும் உறுதி செய் (₹${t})`,
      cancel: "ரத்து செய்",
      placing: "ஆர்டர் செய்கிறது...",
      sealedAndVerified: "முத்திரையிட்டு சரிபார்க்கப்பட்டது",
      orderPlaced: "ஆர்டர் செய்யப்பட்டது",
      viewEBill: "இ-பில் பார்",
      downloadEBill: "இ-பில் பதிவிறக்கு",
      printSavePdf: "அச்சிடு / PDF சேமி",
      orderInvoice: "ஆர்டர் ரசீது",
      copyText: "நகலெடு",
      copied: "நகலெடுக்கப்பட்டது!",
      liveOrderTracker: "நேரலை ஆர்டர் கண்காணிப்பு",
      cancelOrder: "ஆர்டர் ரத்து செய்",
      noOrdersTitle: "இன்னும் ஆர்டர்கள் இல்லை",
      noOrdersDesc: "முந்தைய மற்றும் நேரலை ஆர்டர்கள் இங்கே தெரியும்.",
      reorder: "மீண்டும் ஆர்டர்",
      checking: "சரிபார்க்கிறது...",
      viewCart: "கார்ட் பார்",
      followUpEmpty: (city) => ["₹450 வரை தேடு", `${city} இல் பாதுகாப்பான உணவுகள்`, "புதிதாகத் தொடங்கு"],
      followUpNormal: ["இரண்டாக்கு", "காரம் குறைவாகக் காட்டு", "ஆர்டர் முன்னோட்டம்"],
      startFreshLabel: "புதிதாகத் தொடங்கு",
    },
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
    ui: {
      navGenie: "ಜೀನಿ",
      navBrowse: "ಮೆನು",
      navConnect: "AI ಸಂಪರ್ಕ",
      navBreakIt: "ಸುರಕ್ಷತೆ",
      navGroup: "ಗುಂಪು",
      navEvals: "ಮೌಲ್ಯಮಾಪನ",
      profile: "ಪ್ರೊಫೈಲ್",
      safetyProfile: "ಸುರಕ್ಷತಾ ಪ್ರೊಫೈಲ್",
      signOut: "ಸೈನ್ ಔಟ್",
      navigation: "ನ್ಯಾವಿಗೇಷನ್",
      location: "ಸ್ಥಳ",
      diet: "ಆಹಾರ",
      editPrefs: "ವಿಳಾಸ, ಅಲರ್ಜಿ & ಬಜೆಟ್ ಬದಲಿಸಿ",
      newChat: "ಹೊಸ ಚಾಟ್",
      history: "ಇತಿಹಾಸ",
      quickIdeas: "ತ್ವರಿತ ಸಲಹೆಗಳು",
      savedChats: "ಉಳಿಸಿದ ಚಾಟ್‌ಗಳು",
      noSavedChats: "ಉಳಿಸಿದ ಚಾಟ್‌ಗಳಿಲ್ಲ.",
      sendMessage: "ಸಂದೇಶ ಕಳುಹಿಸಿ",
      stopGenerating: "ನಿಲ್ಲಿಸಿ",
      listening: "ಆಲಿಸುತ್ತಿದೆ",
      translating: "ಅನುವಾದಿಸುತ್ತಿದೆ...",
      retry: "ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ",
      listen: "ಕೇಳಿ",
      stop: "ನಿಲ್ಲಿಸಿ",
      safeMatchesOne: "1 ಸುರಕ್ಷಿತ ಆಯ್ಕೆ — ಹೋಲಿಸಲು ಸ್ವೈಪ್ ಮಾಡಿ",
      safeMatchesMany: (n) => `${n} ಸುರಕ್ಷಿತ ಆಯ್ಕೆಗಳು — ಹೋಲಿಸಲು ಸ್ವೈಪ್ ಮಾಡಿ`,
      highestRated: "ಹೆಚ್ಚು ರೇಟಿಂಗ್",
      lowestPrice: "ಕಡಿಮೆ ಬೆಲೆ",
      addToCart: "ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ",
      askMorePlaceholder: "ಇನ್ನಷ್ಟು ಕೇಳಿ....",
      mild: "ಸೌಮ್ಯ",
      medium: "ಮಧ್ಯಮ",
      spicy: "ಖಾರ",
      minUnit: "ನಿಮಿ",
      veg: "ಸಸ್ಯಾಹಾರಿ",
      jain: "ಜೈನ್",
      egg: "ಮೊಟ್ಟೆ",
      nonveg: "ಮಾಂಸಾಹಾರಿ",
      cartAndLive: "ಕಾರ್ಟ್ & ಲೈವ್",
      orders: "ಆರ್ಡರ್‌ಗಳು",
      cartEmptyTitle: "ನಿಮ್ಮ ಕಾರ್ಟ್ ಖಾಲಿಯಾಗಿದೆ",
      cartEmptyDesc: "ಭಕ್ಷ್ಯಗಳನ್ನು ಹೋಲಿಸಲು ಜೀನಿಯನ್ನು ಕೇಳಿ ಮತ್ತು Trust Receipt ಪಡೆಯಿರಿ.",
      guardrailsActive: "ಸುರಕ್ಷತಾ ನಿಯಮಗಳು ಸಕ್ರಿಯ",
      total: "ಒಟ್ಟು",
      freeDelivery: "ಉಚಿತ ಡೆಲಿವರಿ",
      previewTrustReceipt: "Trust Receipt ನೋಡಿ",
      confirmOrder: (t) => `ಆರ್ಡರ್ ದೃಢಪಡಿಸಿ (₹${t})`,
      confirmAgain: (t) => `ಮತ್ತೊಮ್ಮೆ ದೃಢಪಡಿಸಿ (₹${t})`,
      cancel: "ರದ್ದುಮಾಡಿ",
      placing: "ಆರ್ಡರ್ ಆಗುತ್ತಿದೆ...",
      sealedAndVerified: "ಮುದ್ರಿತ & ಪರಿಶೀಲಿಸಲಾಗಿದೆ",
      orderPlaced: "ಆರ್ಡರ್ ಆಗಿದೆ",
      viewEBill: "ಇ-ಬಿಲ್ ನೋಡಿ",
      downloadEBill: "ಇ-ಬಿಲ್ ಡೌನ್‌ಲೋಡ್",
      printSavePdf: "ಪ್ರಿಂಟ್ / PDF ಉಳಿಸಿ",
      orderInvoice: "ಆರ್ಡರ್ ಇನ್‌ವಾಯ್ಸ್",
      copyText: "ಕಾಪಿ ಮಾಡಿ",
      copied: "ಕಾಪಿ ಆಯಿತು!",
      liveOrderTracker: "ಲೈವ್ ಆರ್ಡರ್ ಟ್ರ್ಯಾಕರ್",
      cancelOrder: "ಆರ್ಡರ್ ರದ್ದುಮಾಡಿ",
      noOrdersTitle: "ಇನ್ನೂ ಯಾವುದೇ ಆರ್ಡರ್‌ಗಳಿಲ್ಲ",
      noOrdersDesc: "ನಿಮ್ಮ ಹಿಂದಿನ ಮತ್ತು ಲೈವ್ ಆರ್ಡರ್‌ಗಳು ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತವೆ.",
      reorder: "ಮತ್ತೆ ಆರ್ಡರ್ ಮಾಡಿ",
      checking: "ಪರಿಶೀಲಿಸುತ್ತಿದೆ...",
      viewCart: "ಕಾರ್ಟ್ ನೋಡಿ",
      followUpEmpty: (city) => ["₹450 ವರೆಗೆ ಹುಡುಕಿ", `${city} ಸುರಕ್ಷಿತ ಆಹಾರ ತೋರಿಸಿ`, "ಹೊಸದಾಗಿ ಪ್ರಾರಂಭಿಸಿ"],
      followUpNormal: ["ಎರಡು ಮಾಡಿ", "ಖಾರ ಕಡಿಮೆ ತೋರಿಸಿ", "ಆರ್ಡರ್ ಪ್ರಿವ್ಯೂ"],
      startFreshLabel: "ಹೊಸದಾಗಿ ಪ್ರಾರಂಭಿಸಿ",
    },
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
    ui: {
      navGenie: "జీనీ",
      navBrowse: "మెనూ",
      navConnect: "AI కనెక్ట్",
      navBreakIt: "భద్రత",
      navGroup: "గ్రూప్",
      navEvals: "మూల్యాంకనం",
      profile: "ప్రొఫైల్",
      safetyProfile: "భద్రతా ప్రొఫైల్",
      signOut: "సైన్ అవుట్",
      navigation: "నావిగేషన్",
      location: "స్థానం",
      diet: "ఆహారం",
      editPrefs: "చిరునామా, అలెర్జీ & బడ్జెట్ మార్చు",
      newChat: "కొత్త చాట్",
      history: "చరిత్ర",
      quickIdeas: "త్వరిత సూచనలు",
      savedChats: "సేవ్ చేసిన చాట్‌లు",
      noSavedChats: "సేవ్ చేసిన చాట్‌లు లేవు.",
      sendMessage: "సందేశం పంపు",
      stopGenerating: "ఆపు",
      listening: "వింటోంది",
      translating: "అనువదిస్తోంది...",
      retry: "మళ్లీ ప్రయత్నించు",
      listen: "వినండి",
      stop: "ఆపు",
      safeMatchesOne: "1 సురక్షిత ఎంపిక — పోల్చడానికి స్వైప్ చేయండి",
      safeMatchesMany: (n) => `${n} సురక్షిత ఎంపికలు — పోల్చడానికి స్వైప్ చేయండి`,
      highestRated: "అధిక రేటింగ్",
      lowestPrice: "తక్కువ ధర",
      addToCart: "కార్ట్‌లో చేర్చు",
      askMorePlaceholder: "మరింత అడగండి....",
      mild: "తక్కువ కారం",
      medium: "మధ్యస్థం",
      spicy: "కారం",
      minUnit: "నిమి",
      veg: "శాకాహారం",
      jain: "జైన్",
      egg: "గుడ్డు",
      nonveg: "మాంసాహారం",
      cartAndLive: "కార్ట్ & లైవ్",
      orders: "ఆర్డర్లు",
      cartEmptyTitle: "మీ కార్ట్ ఖాళీగా ఉంది",
      cartEmptyDesc: "వంటకాలను పోల్చడానికి జీనీని అడగండి, తర్వాత Trust Receipt పొందండి.",
      guardrailsActive: "భద్రతా నియమాలు యాక్టివ్",
      total: "మొత్తం",
      freeDelivery: "ఉచిత డెలివరీ",
      previewTrustReceipt: "Trust Receipt చూడు",
      confirmOrder: (t) => `ఆర్డర్ నిర్ధారించు (₹${t})`,
      confirmAgain: (t) => `మళ్లీ నిర్ధారించు (₹${t})`,
      cancel: "రద్దు చేయి",
      placing: "ఆర్డర్ అవుతోంది...",
      sealedAndVerified: "సీల్ చేసి ధృవీకరించబడింది",
      orderPlaced: "ఆర్డర్ ప్లేస్ అయింది",
      viewEBill: "ఇ-బిల్ చూడు",
      downloadEBill: "ఇ-బిల్ డౌన్‌లోడ్",
      printSavePdf: "ప్రింట్ / PDF సేవ్",
      orderInvoice: "ఆర్డర్ ఇన్‌వాయిస్",
      copyText: "కాపీ చేయి",
      copied: "కాపీ అయింది!",
      liveOrderTracker: "లైవ్ ఆర్డర్ ట్రాకర్",
      cancelOrder: "ఆర్డర్ రద్దు చేయి",
      noOrdersTitle: "ఇంకా ఆర్డర్లు లేవు",
      noOrdersDesc: "మీ గత మరియు లైవ్ ఆర్డర్లు ఇక్కడ కనిపిస్తాయి.",
      reorder: "మళ్లీ ఆర్డర్ చేయి",
      checking: "తనిఖీ చేస్తోంది...",
      viewCart: "కార్ట్ చూడు",
      followUpEmpty: (city) => ["₹450 వరకు వెతకండి", `${city} సురక్షిత వంటకాలు చూపించు`, "కొత్తగా ప్రారంభించు"],
      followUpNormal: ["రెండు చేయి", "కారం తక్కువ చూపించు", "ఆర్డర్ ప్రివ్యూ"],
      startFreshLabel: "కొత్తగా ప్రారంభించు",
    },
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

export function translateBadgeLabel(badge: string, ui: UIStrings): string {
  if (badge === "Highest Rated") return ui.highestRated;
  if (badge === "Lowest Price") return ui.lowestPrice;
  return badge;
}

export function translateDietLabel(diet: string, ui: UIStrings): string {
  if (diet === "veg") return ui.veg;
  if (diet === "jain") return ui.jain;
  if (diet === "eggetarian" || diet === "egg") return ui.egg;
  if (diet === "nonveg") return ui.nonveg;
  return diet;
}

export function translateSpiceLabel(spice: number, ui: UIStrings): string {
  if (spice <= 1) return ui.mild;
  if (spice === 2) return ui.medium;
  return ui.spicy;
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
