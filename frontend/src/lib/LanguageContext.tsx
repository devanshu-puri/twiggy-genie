import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import {
  getLanguageOption,
  loadStoredLanguage,
  saveStoredLanguage,
  type LanguageCode,
  type LanguageOption,
  type UIStrings,
} from "./i18n";

interface LanguageContextValue {
  language: LanguageCode;
  setLanguage: (next: LanguageCode) => void;
  langOpt: LanguageOption;
  t: UIStrings;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(() => loadStoredLanguage());

  const setLanguage = useCallback((next: LanguageCode) => {
    setLanguageState(next);
    saveStoredLanguage(next);
  }, []);

  const value = useMemo<LanguageContextValue>(() => {
    const langOpt = getLanguageOption(language);
    return { language, setLanguage, langOpt, t: langOpt.ui };
  }, [language, setLanguage]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    const fallback = getLanguageOption("en");
    return {
      language: "en",
      setLanguage: () => undefined,
      langOpt: fallback,
      t: fallback.ui,
    };
  }
  return ctx;
}
