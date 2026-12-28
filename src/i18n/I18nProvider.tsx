import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { en, type TextKey } from "./en"
import { kn } from "./kn"

export type Language = "en" | "kn"
export const LANGUAGES: Array<{ code: Language; label: string; name: string }> = [
  { code: "en", label: "EN", name: "English" },
  { code: "kn", label: "ಕನ್ನಡ", name: "Kannada" },
]

const STORAGE_KEY = "ts_lang"
const DICTIONARIES: Record<Language, Partial<Record<TextKey, string>>> = { en, kn }

type Vars = Record<string, string | number>

/** The text for a key in a language, with `{name}` values filled in; a key Kannada lacks falls back to English. */
export function translate(language: Language, key: TextKey, vars?: Vars): string {
  const text = DICTIONARIES[language][key] ?? en[key]
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole))
}

interface I18nValue {
  language: Language
  setLanguage: (next: Language) => void
  t: (key: TextKey, vars?: Vars) => string
}

// Without a provider (a component tested alone) everything is English and the switch does nothing.
const I18nContext = createContext<I18nValue>({ language: "en", setLanguage: () => {}, t: (key, vars) => translate("en", key, vars) })

/** The language chosen on this device, for code outside React too (the texts for a server that does not answer). */
export function readStoredLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === "kn" || stored === "en") return stored
  } catch {
    // Private windows and blocked storage can throw: the language then lasts for this visit only.
  }
  return "en"
}

/**
 * The app's language (English or Kannada), remembered on this device. Sets <html lang> so screen readers pick the right
 * voice and the browser the right font, and exposes t() to every component through useT().
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readStoredLanguage)

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // not remembered, still applied
    }
  }, [])

  const value = useMemo<I18nValue>(() => ({ language, setLanguage, t: (key, vars) => translate(language, key, vars) }), [language, setLanguage])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useT(): I18nValue {
  return useContext(I18nContext)
}

/** The text for a key built from server wording ("label.Balanced", "acc.accessible"); the server's own words when there is none. */
export function translateWord(t: I18nValue["t"], prefix: string, word: string): string {
  const key = `${prefix}.${word}` as TextKey
  return key in en ? t(key) : word
}

/** A place's name in the rider's language: the official Kannada name (metro stations, BMTC stops) when the app is in Kannada. */
export function usePlaceName(): (place: { name: string; nameKn?: string }) => string {
  const { language } = useContext(I18nContext)
  return (place) => (language === "kn" && place.nameKn ? place.nameKn : place.name)
}
