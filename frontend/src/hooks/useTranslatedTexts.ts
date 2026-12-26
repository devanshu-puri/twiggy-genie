import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { translateTextsBatch } from "../lib/api";
import type { LanguageCode } from "../lib/i18n";

const CACHE_STORAGE_KEY = "twiggy_genie_tr_cache_v1";
const MAX_PERSISTED_ENTRIES = 600;

// Shared process-wide memory cache keyed by `${lang}:${text}` (never loses translations on route swap).
const memoryCache = new Map<string, string>();
let hydrated = false;

function hydrateCache(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, string>;
    Object.entries(parsed).forEach(([k, v]) => {
      if (typeof v === "string" && v.trim()) memoryCache.set(k, v);
    });
  } catch {
    // Ignore storage read errors
  }
}

function persistCache(): void {
  try {
    const entries = Array.from(memoryCache.entries()).slice(-MAX_PERSISTED_ENTRIES);
    const obj: Record<string, string> = {};
    entries.forEach(([k, v]) => {
      obj[k] = v;
    });
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota/storage errors
  }
}

export function useTranslatedTexts(
  texts: Array<string | null | undefined>,
  language: LanguageCode,
  token?: string | null,
): { tr: (text: string) => string; translating: boolean } {
  hydrateCache();
  const [version, setVersion] = useState(0);
  const [translating, setTranslating] = useState(false);
  const inFlightRef = useRef<Set<string>>(new Set());

  const uniqueTexts = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of texts) {
      const cleaned = (item ?? "").trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
    }
    return out;
  }, [texts.join("\u0001")]);

  useEffect(() => {
    if (language === "en" || !token || uniqueTexts.length === 0) {
      setTranslating(false);
      return;
    }

    const missing = uniqueTexts.filter((txt) => {
      const key = `${language}:${txt}`;
      return !memoryCache.has(key) && !inFlightRef.current.has(key);
    });
    if (missing.length === 0) return;

    // Batch in clean chunks of 40 strings.
    const chunk = missing.slice(0, 40);
    chunk.forEach((txt) => inFlightRef.current.add(`${language}:${txt}`));
    setTranslating(true);
    let cancelled = false;

    void translateTextsBatch(token, chunk, language)
      .then((res) => {
        let changed = false;
        chunk.forEach((src, idx) => {
          const translated = res.translations[idx];
          if (translated && res.translated) {
            memoryCache.set(`${language}:${src}`, translated);
            changed = true;
          }
        });
        if (changed) {
          persistCache();
          if (!cancelled) setVersion((v) => v + 1);
        }
      })
      .catch(() => {
        // Keep original strings gracefully on network/LLM failure.
      })
      .finally(() => {
        chunk.forEach((txt) => inFlightRef.current.delete(`${language}:${txt}`));
        if (!cancelled) setTranslating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [language, token, uniqueTexts]);

  const tr = useCallback(
    (text: string): string => {
      void version;
      if (language === "en") return text;
      const key = `${language}:${text.trim()}`;
      return memoryCache.get(key) ?? text;
    },
    [language, version],
  );

  return { tr, translating };
}
