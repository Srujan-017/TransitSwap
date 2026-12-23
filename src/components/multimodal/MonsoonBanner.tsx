import { useState } from "react"
import { Droplets, Waves } from "lucide-react"
import Button from "../ui/Button"
import { useT } from "../../i18n/I18nProvider"
import type { MonsoonInfo } from "../../types/multimodal"

interface Props {
  monsoon?: MonsoonInfo
  /** Reports flooding (or that the water has gone) at a place on this trip; absent for a guest. */
  onReport?: (status: "flooded" | "cleared") => Promise<string>
  /** A guest is offered a sign-in instead (reports change routes for everyone). */
  onSignIn?: () => void
  /** Where a report would be made, in words ("Silk Board Junction"). */
  placeLabel?: string
}

/**
 * Monsoon mode, in one calm box: what the rain (or riders' reports) changed — the flooding spots avoided, the ones still
 * near the route — and a way to tell other riders "this road is flooded" or "the water has gone". Shown only when it
 * matters: in rain, or when someone has reported flooding.
 */
export default function MonsoonBanner({ monsoon, onReport, onSignIn, placeLabel }: Props) {
  const { t } = useT()
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  if (!monsoon?.active) return null

  const report = async (status: "flooded" | "cleared") => {
    if (!onReport) return
    setBusy(true)
    try {
      setMessage(await onReport(status))
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not send the report.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Monsoon mode" className="space-y-2 rounded-panel border border-sky-200 bg-sky-50 px-4 py-3">
      <p className="flex items-start gap-2 text-sm font-semibold text-sky-950">
        <Waves className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky-700" aria-hidden="true" />
        <span>{monsoon.summary}</span>
      </p>
      {monsoon.avoided.length > 0 && (
        <ul className="space-y-0.5 pl-6 text-sm text-sky-900">
          {monsoon.avoided.map((a) => (
            <li key={a.name}>
              <span className="font-medium">{a.name}</span> <span className="text-sky-800">— {a.source}</span>
            </li>
          ))}
        </ul>
      )}
      {monsoon.note && <p className="pl-6 text-sm font-medium text-amber-900">{monsoon.note}</p>}
      <p className="pl-6 text-xs text-sky-800">
        {t("monsoon.known")}
      </p>
      <div className="flex flex-wrap items-center gap-2 pl-6">
        {onReport ? (
          <>
            <Button size="sm" variant="outline" loading={busy} onClick={() => void report("flooded")} icon={<Droplets className="h-3.5 w-3.5" />}>
              {placeLabel ? t("monsoon.reportAt", { place: placeLabel }) : t("monsoon.report")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void report("cleared")}>
              {t("monsoon.gone")}
            </Button>
          </>
        ) : onSignIn ? (
          <button type="button" onClick={onSignIn} className="text-sm font-semibold text-sky-800 underline underline-offset-2">
            {t("monsoon.signIn")}
          </button>
        ) : null}
      </div>
      {message && <p role="status" className="pl-6 text-sm font-medium text-go-800">{message}</p>}
    </section>
  )
}
