import { Suspense, lazy, useEffect, useMemo, useState } from "react"
import { Accessibility, Search, Wrench } from "lucide-react"
import Card from "../components/ui/Card"
import PageHeader from "../components/ui/PageHeader"
import Skeleton from "../components/ui/Skeleton"
import StatTile from "../components/ui/StatTile"
import accessMap from "../data/accessMap.json"
import { usePlaceName, useT } from "../i18n/I18nProvider"
import api from "../services/api"
import { AREA_KINDS, AREA_LOOK, repairOrder, summariseAccess, type AccessLift, type AccessMapData, type AreaKind, type LiveStation } from "../utils/accessMap"

const AccessMap = lazy(() => import("../components/map/AccessMap"))
const DATA = accessMap as AccessMapData
const SHOWN_LIFTS = 8

function Mark({ kind }: { kind: AreaKind }) {
  return <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" className="flex-shrink-0"><path d={AREA_LOOK[kind].shape} fill={AREA_LOOK[kind].color} /></svg>
}

/**
 * Bengaluru as a wheelchair user meets it: from every locality to Majestic, can they use the metro, what does it cost, and
 * which station lift matters most? Everything but the live lift reports ships with the page.
 */
export default function AccessMapPage() {
  const { t } = useT()
  const place = usePlaceName()
  const summary = useMemo(() => summariseAccess(DATA), [])
  const [liftId, setLiftId] = useState<string | null>(null)
  const [allLifts, setAllLifts] = useState(false)
  const [query, setQuery] = useState("")
  const [live, setLive] = useState<LiveStation[] | "loading" | "failed">("loading")

  useEffect(() => {
    let left = false
    api.get<{ data: LiveStation[] }>("/accessibility/live-status")
      .then(({ data }) => { if (!left) setLive(data.data) })
      .catch(() => { if (!left) setLive("failed") })
    return () => { left = true }
  }, [])

  const main = DATA.lifts.find((l) => l.stationId === DATA.destination.stationId)
  const others = DATA.lifts.filter((l) => l !== main)
  const chosen = DATA.lifts.find((l) => l.stationId === liftId)
  const highlighted = useMemo(() => (chosen ? new Set(chosen.areas) : null), [chosen])
  const wanted = query.trim().toLowerCase()
  const rows = DATA.areas.filter((a) => a.name.toLowerCase().includes(wanted))
  const broken = Array.isArray(live) ? repairOrder(DATA, live) : []

  const liftButton = (lift: AccessLift) => (
    <button
      type="button"
      aria-pressed={lift.stationId === liftId}
      onClick={() => setLiftId(lift.stationId === liftId ? null : lift.stationId)}
      className={`flex min-h-11 w-full flex-col rounded-control border px-3 py-2 text-left transition-colors ${lift.stationId === liftId ? "border-brand-600 bg-brand-50" : "border-navy-200 bg-white hover:bg-navy-50"}`}
    >
      <span className="text-sm font-semibold text-navy-900">{place(lift)}</span>
      <span className="text-xs text-navy-700">
        {t("am.liftAreas", { n: lift.areas.length })}
        {lift.loseMetro > 0 && ` · ${t("am.liftCabOnly", { n: lift.loseMetro })}`}
        {lift.extraFare !== null && lift.extraFare > 0 && ` · ${t("am.liftExtra", { fare: lift.extraFare })}`}
      </span>
    </button>
  )

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader title={t("am.title")} subtitle={t("am.subtitle", { n: DATA.areas.length })} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("am.metro_on_foot")} value={summary.counts.metro_on_foot} hint={t("am.ofAreas", { n: summary.areas })} />
        <StatTile label={t("am.metro_and_cab")} value={summary.counts.metro_and_cab} hint={t("am.ofAreas", { n: summary.areas })} />
        <StatTile label={t("am.cab_only")} value={summary.counts.cab_only} hint={t("am.ofAreas", { n: summary.areas })} />
        <StatTile label={t("am.middleTrip")} value={`₹${summary.wheelchair.fare}`} hint={t("am.middleHint", { minutes: summary.wheelchair.minutes, fare: summary.standard.fare, standard: summary.standard.minutes })} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section aria-label={t("am.map")} className="overflow-hidden rounded-panel border border-navy-100 bg-white shadow-card">
          <div className="relative isolate h-[24rem] sm:h-[32rem]">
            <Suspense fallback={<Skeleton className="h-full w-full" />}><AccessMap areas={DATA.areas} highlighted={highlighted} /></Suspense>
          </div>
          <ul aria-label={t("am.key")} className="grid gap-2 border-t border-navy-100 p-4 sm:grid-cols-2">
            {AREA_KINDS.map((kind) => (
              <li key={kind} className="flex items-center gap-2 text-sm text-navy-800">
                <Mark kind={kind} /> <span>{t(`am.${kind}`)}</span> <span className="ml-auto font-semibold tabular-nums">{summary.counts[kind]}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-navy-100 px-4 py-3 text-xs text-navy-600">{t("am.note")}</p>
        </section>

        <div className="space-y-4">
          <Card>
            <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900"><Wrench className="h-5 w-5 text-brand-600" aria-hidden="true" /> {t("am.repairs")}</h2>
            <div role="status" className="mt-2 text-sm text-navy-700">
              {live === "loading" && t("am.repairsChecking")}
              {live === "failed" && t("am.repairsFailed")}
              {Array.isArray(live) && broken.length === 0 && t("am.repairsNone")}
              {broken.length > 0 && <p className="font-semibold text-navy-900">{t("am.repairFirst", { name: place(broken[0]), n: broken[0].areas })}</p>}
              {broken.length > 1 && <ul className="mt-1 space-y-0.5">{broken.slice(1).map((b) => <li key={b.stationId}>{place(b)}: {t("am.liftAreas", { n: b.areas })}</li>)}</ul>}
            </div>
          </Card>
          <Card>
            <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900"><Accessibility className="h-5 w-5 text-brand-600" aria-hidden="true" /> {t("am.lifts")}</h2>
            <p className="mb-3 mt-1 text-xs text-navy-600">{t("am.liftsHow")}</p>
            {main && <div className="mb-3 border-b border-navy-100 pb-3">{liftButton(main)}<p className="mt-1 text-xs text-navy-600">{t("am.liftMain")}</p></div>}
            <ul aria-label={t("am.liftsList")} className="space-y-2">
              {(allLifts ? others : others.slice(0, SHOWN_LIFTS)).map((lift) => <li key={lift.stationId}>{liftButton(lift)}</li>)}
            </ul>
            <button type="button" aria-expanded={allLifts} onClick={() => setAllLifts((v) => !v)} className="mt-2 min-h-11 text-sm font-semibold text-brand-700 hover:underline">
              {allLifts ? t("am.liftsFewer") : t("am.liftsAll", { n: others.length })}
            </button>
          </Card>
        </div>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display font-semibold text-navy-900">{t("am.table")}</h2>
          <label className="relative block w-full sm:w-72">
            <span className="sr-only">{t("am.find")}</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-500" aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("am.find")} className="min-h-11 w-full rounded-control border border-navy-200 bg-white pl-9 pr-3 text-sm text-navy-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25" />
          </label>
        </div>
        <div className="max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-label={t("am.table")}>
          <table className="w-full min-w-[36rem] text-left text-sm" aria-label={t("am.table")}>
            <thead className="sticky top-0 bg-white text-xs text-navy-600">
              <tr>
                <th scope="col" className="py-2 pr-3 font-semibold">{t("am.area")}</th>
                <th scope="col" className="py-2 pr-3 font-semibold">{t("am.how")}</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">{t("am.wheelchair")}</th>
                <th scope="col" className="py-2 text-right font-semibold">{t("am.standard")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((area) => {
                const on = highlighted?.has(area.name)
                return (
                  <tr key={`${area.name} ${area.latitude}`} className={`border-t border-navy-100 text-navy-800 ${on ? "bg-brand-50" : ""}`}>
                    <th scope="row" className="py-2 pr-3 font-medium">{area.name}</th>
                    <td className="py-2 pr-3"><span className="flex items-center gap-2"><Mark kind={area.kind} /> {t(`am.${area.kind}`)}{on && <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-semibold text-white">{t("am.usesLift")}</span>}</span></td>
                    <td className="py-2 pr-3 text-right tabular-nums">{area.minutes === null ? t("am.noTrip") : t("am.trip", { minutes: area.minutes, fare: area.fare ?? 0 })}</td>
                    <td className="py-2 text-right tabular-nums">{area.standardMinutes === null ? t("am.noTrip") : t("am.trip", { minutes: area.standardMinutes, fare: area.standardFare ?? 0 })}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p role="status" className="mt-2 text-xs text-navy-600">{t("am.shown", { n: rows.length, total: DATA.areas.length })}</p>
      </Card>
    </div>
  )
}
