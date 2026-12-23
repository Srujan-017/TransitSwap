import { LANGUAGES, useT } from "../i18n/I18nProvider"

/**
 * English / ಕನ್ನಡ. Two buttons, the current one pressed; the choice is remembered on this device and sets <html lang>.
 * Each button is named in its own language, so a Kannada reader can find theirs whatever the page is showing.
 */
export default function LanguageSwitch({ className = "", tone = "light" }: { className?: string; tone?: "light" | "dark" }) {
  const { language, setLanguage, t } = useT()
  return (
    <div role="group" aria-label={t("nav.language")} className={`inline-flex items-center rounded-full p-0.5 ${tone === "dark" ? "bg-white/15" : "bg-navy-100"} ${className}`}>
      {LANGUAGES.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          aria-pressed={language === l.code}
          aria-label={l.name}
          onClick={() => setLanguage(l.code)}
          className={`min-h-9 min-w-10 rounded-full px-2.5 text-sm font-semibold transition-colors ${
            language === l.code
              ? tone === "dark" ? "bg-white text-navy-900" : "bg-white text-navy-900 shadow-card"
              : tone === "dark" ? "text-white/90 hover:text-white" : "text-navy-600 hover:text-navy-900"
          }`}
        >
          {l.label}
        </button>
      ))}
    </div>
  )
}
