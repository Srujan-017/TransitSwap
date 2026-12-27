import { lazy, Suspense, useEffect, useState } from "react"
import { Check, FlaskConical } from "lucide-react"
import { Link, useParams } from "react-router-dom"
import ModeIcon from "../components/ui/ModeIcon"
import SkipLink from "../components/ui/SkipLink"
import { useT } from "../i18n/I18nProvider"
import type { TextKey } from "../i18n/en"
import { formatClock } from "../navigation/clock"
import { shareService, type FollowedTrip } from "../services/shareService"

const FollowMap = lazy(() => import("../components/map/FollowMap"))
const ASK_EVERY_MS = 15_000
const QUIET_AFTER_MIN = 5

/**
 * What the family sees at a shared link: the steps, where the traveller is, when they should arrive and how old that is. It
 * asks again every 15 seconds. When the link has ended, everything about the journey leaves the screen.
 */
export default function FollowTripPage() {
  const { token = "" } = useParams()
  const { t } = useT()
  const [trip, setTrip] = useState<FollowedTrip | null>(null)
  const [state, setState] = useState<"loading" | "ok" | "offline" | "ended">("loading")
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let left = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      try {
        const next = await shareService.follow(token)
        if (left) return
        setTrip(next)
        setState("ok")
      } catch (err) {
        if (left) return
        if ((err as { status?: number }).status === 404) {
          setTrip(null)
          setState("ended")
          return
        }
        setState("offline")
      }
      setNow(new Date())
      timer = setTimeout(() => void ask(), ASK_EVERY_MS)
    }
    void ask()
    return () => {
      left = true
      clearTimeout(timer)
    }
  }, [token])

  const minutesOld = trip?.position ? Math.max(0, Math.floor((now.getTime() - new Date(trip.position.at).getTime()) / 60_000)) : 0
  const heading = state === "ended" ? t("follow.endedTitle") : trip ? t("follow.title", { place: trip.to }) : t("follow.loading")

  return (
    <div className="flex min-h-dvh flex-col bg-navy-50">
      <SkipLink />
      <header className="border-b border-navy-100 bg-white">
        <div className="mx-auto flex h-14 max-w-3xl items-center px-4 sm:px-6">
          <Link to="/" className="flex min-h-11 items-center font-display text-lg font-bold tracking-tight text-navy-900">TransitSwap</Link>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-5 outline-none sm:px-6">
        <h1 className="font-display text-2xl font-bold text-navy-900">{heading}</h1>
        {state === "ended" && <p className="text-navy-700">{t("follow.endedText")}</p>}
        <p role="status" className="text-sm font-medium text-amber-900 empty:hidden">{state !== "offline" ? "" : trip ? t("follow.stale") : t("follow.offline")}</p>
        {trip && (
          <>
            {trip.simulated && (
              <p className="flex items-center gap-2 rounded-control bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">
                <FlaskConical className="h-4 w-4 flex-shrink-0" aria-hidden="true" /> {t("follow.practice")}
              </p>
            )}
            <div>
              <p className="font-display text-xl font-bold tabular-nums text-navy-900">
                {trip.done ? t("follow.arrived", { place: trip.to }) : t("follow.arrives", { time: formatClock(new Date(trip.arriveAt)) })}
              </p>
              <p className="text-sm text-navy-700">
                {!trip.position ? t("follow.waiting") : minutesOld < 1 ? t("follow.justNow") : t("follow.minutesAgo", { n: minutesOld })}
                {trip.position && !trip.done && minutesOld >= QUIET_AFTER_MIN ? `. ${t("follow.old")}` : ""}
              </p>
            </div>
            <div role="region" aria-label={t("follow.map")} className="isolate h-[45vh] min-h-64 overflow-hidden rounded-panel border border-navy-200 bg-navy-100">
              <Suspense fallback={null}><FollowMap trip={trip} /></Suspense>
            </div>
            <section className="rounded-panel border border-navy-200 bg-white p-4">
              <h2 id="follow-steps" className="font-semibold text-navy-900">{t("follow.steps")}</h2>
              <ol aria-labelledby="follow-steps" className="mt-2 space-y-1">
                {trip.steps.map((step, i) => {
                  const done = trip.done || i < trip.legIndex
                  const current = !trip.done && i === trip.legIndex
                  return (
                    <li key={i} aria-current={current ? "step" : undefined} className={`flex min-h-11 items-center gap-3 rounded-control px-2 py-1.5 text-sm ${current ? "bg-brand-50 font-semibold text-navy-900" : "text-navy-700"}`}>
                      {done ? <Check className="h-5 w-5 flex-shrink-0 text-go-700" aria-hidden="true" /> : <ModeIcon mode={step.mode} className="h-5 w-5 flex-shrink-0" />}
                      <span className="min-w-0 flex-1">{t("follow.step", { mode: t(`mode.${step.mode === "walking" ? "walk" : step.mode}` as TextKey), place: step.to })}</span>
                      <span className="flex-shrink-0 text-xs text-navy-600">{done ? t("follow.done") : current ? t("follow.now") : t("follow.minutes", { n: step.minutes })}</span>
                    </li>
                  )
                })}
              </ol>
            </section>
            <p className="text-xs text-navy-600">{t("follow.about")}</p>
          </>
        )}
      </main>
    </div>
  )
}
