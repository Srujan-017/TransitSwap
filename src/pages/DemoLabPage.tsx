import { useEffect, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { FlaskConical, MapPinned, Users, CloudRain, Clock, Accessibility, Brain, Database, Loader2, AlertTriangle, LifeBuoy, Shuffle, Waves } from "lucide-react"
import PageHeader from "../components/ui/PageHeader"
import CompareProfiles from "../components/multimodal/CompareProfiles"
import WeatherEffect from "../components/multimodal/WeatherEffect"
import CrowdCurve from "../components/multimodal/CrowdCurve"
import FailSafePanel from "../components/multimodal/FailSafePanel"
import { useT } from "../i18n/I18nProvider"
import { formatClock } from "../navigation/clock"
import { multimodalService } from "../services/multimodalService"
import { demoLabService, type CoverageData, type DemoPlan, type LearningLabResult, type Place } from "../services/demoLabService"
import type { FailSafeReport, MultimodalRoute, SwapInfo, WeatherMode } from "../types/multimodal"
import { contextFor } from "../components/multimodal/SwapSheet"

// ── Trips the experiments run on (real Bengaluru places) ─────────────────────
const P = (name: string, latitude: number, longitude: number): Place => ({ name, latitude, longitude })
const TRIPS: Array<{ id: string; label: string; origin: Place; destination: Place }> = [
  { id: "dbit", label: "Don Bosco Institute of Technology → Majestic", origin: P("Don Bosco Institute of Technology", 12.88226, 77.44494), destination: P("Majestic", 12.9767, 77.5713) },
  { id: "indiranagar", label: "Indiranagar → Jayanagar", origin: P("Indiranagar", 12.9784, 77.6408), destination: P("Jayanagar", 12.9293, 77.583) },
  { id: "hebbal", label: "Hebbal → Electronic City", origin: P("Hebbal", 13.0358, 77.597), destination: P("Electronic City", 12.8452, 77.6602) },
  { id: "kengeri", label: "Kengeri → Whitefield", origin: P("Kengeri", 12.9077, 77.4826), destination: P("Whitefield", 12.9698, 77.75) },
]

/** The next weekday (Mon–Fri) as YYYY-MM-DD, so the experiments use a normal working day. */
function nextWeekday(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
const DAY = nextWeekday()

function legsOf(route?: MultimodalRoute): string {
  if (!route) return "No route"
  return route.segments
    .filter((s) => s.mode !== "walking" || s.distanceMeters >= 30)
    .map((s) => {
      if (s.mode === "bus") return `Bus ${s.transitDetails?.routeNumber ?? ""}`
      if (s.mode === "metro") return `Metro ${s.from.name.replace(/ Metro$/, "")}→${s.to.name.replace(/ Metro$/, "")}`
      if (s.mode === "auto") return s.vehicle === "accessible_cab" ? "Accessible cab" : s.vehicle === "cab" ? "Cab" : "Auto"
      return `Walk ${Math.round(s.distanceMeters)} m`
    })
    .join(" → ")
}
const severeOnBus = (w: { severity: string; mode: string }) => w.severity === "severe" && w.mode === "bus"
const totals = (r?: MultimodalRoute) => (r ? `${Math.round(r.totalDurationSeconds / 60)} min · Rs ${Math.round(r.totalFare)} · ${Math.round(r.totalWalkingMeters)} m walk` : "")

// ── Small building blocks ─────────────────────────────────────────────────────
function Card({ icon, title, what, children }: { icon: ReactNode; title: string; what: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 rounded-panel border border-navy-100 bg-white p-5 shadow-card">
      <div className="flex items-center gap-2 font-display text-base font-bold text-navy-900">{icon}{title}</div>
      <p className="text-sm text-navy-600">{what}</p>
      {children}
    </section>
  )
}

function Chip({ active, onClick, children, disabled }: { active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={active}
      className={`min-h-11 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${active ? "bg-brand-600 text-white" : "bg-navy-100 text-navy-700 hover:bg-navy-200"}`}>
      {children}
    </button>
  )
}

function useRun<T>() {
  const [state, setState] = useState<{ loading: boolean; error: string; data?: T }>({ loading: false, error: "" })
  const run = async (fn: () => Promise<T>) => {
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      setState({ loading: false, error: "", data: await fn() })
    } catch {
      setState((s) => ({ ...s, loading: false, error: "That experiment could not run right now. Please try again." }))
    }
  }
  return { ...state, run }
}

function Status({ loading, error }: { loading: boolean; error: string }) {
  if (loading) return <p className="flex items-center gap-1.5 text-xs text-navy-500"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Running the real planner…</p>
  if (error) return <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-700"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />{error}</p>
  return null
}

const FEATURES = ["time", "cost", "walking", "crowd", "transfers", "reliability"] as const

/**
 * Demo Lab: one page where every feature is shown changing a real result — the same trip for all profiles, the
 * weather what-if, the time-of-day crowd what-if, a lift outage, and TransitDNA learning from a simulated rider — with
 * the data source of each experiment stated. Every experiment calls the production planner; nothing is mocked or stored.
 */
export default function DemoLabPage() {
  const { t: say } = useT()
  const [tripId, setTripId] = useState("dbit")
  const trip = TRIPS.find((t) => t.id === tripId)!

  const coverage = useRun<CoverageData>()
  const weather = useRun<DemoPlan>()
  const [weatherMode, setWeatherMode] = useState<WeatherMode>("rain")
  const crowd = useRun<DemoPlan>()
  const [crowdTime, setCrowdTime] = useState("09:15")
  const outage = useRun<{ before: DemoPlan; after: DemoPlan }>()
  const learning = useRun<LearningLabResult>()
  const [persona, setPersona] = useState("cost_saver")
  const swapLab = useRun<{ before: DemoPlan; reason: string; planB: { routes: MultimodalRoute[]; swap: SwapInfo } }>()
  const together = useRun<{ solo: DemoPlan; group: DemoPlan }>()
  const monsoon = useRun<{ clear: DemoPlan; rain: DemoPlan }>()
  const failSafe = useRun<{ route: MultimodalRoute; report: FailSafeReport }>()
  const wetBus = monsoon.data?.rain.routes.slice(1).find((r) => r.floodWarnings?.some(severeOnBus))

  useEffect(() => { void coverage.run(() => demoLabService.coverage()) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const quieter = crowd.data?.quieterTime
  const crowdLeg = crowd.data?.routes[0]?.crowd?.legs?.find((l) => l.mode === "metro")
  const crowdHour = (() => {
    const r = crowd.data?.routes[0]
    if (!r?.departureAt || !crowdLeg) return Number(crowdTime.slice(0, 2))
    let s = 0
    for (const seg of r.segments) { if (seg.id === crowdLeg.segmentId) break; s += seg.durationSeconds }
    return new Date(new Date(r.departureAt).getTime() + s * 1000).getHours()
  })()

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Demo Lab" subtitle="See every TransitSwap feature change a real result. Each experiment runs the production planner on real Bengaluru data; what is synthetic is labelled."
        actions={<Link to="/access-map" className="inline-flex min-h-11 items-center rounded-control border border-navy-200 bg-white px-4 text-sm font-semibold text-navy-700 hover:bg-navy-50">Accessibility map</Link>} />

      <div className="flex flex-wrap items-center gap-2 rounded-panel bg-navy-50 p-3" role="group" aria-label="Trip for the experiments">
        <FlaskConical className="h-4 w-4 text-brand-700" aria-hidden="true" />
        <span className="text-sm font-semibold text-navy-800">Trip:</span>
        {TRIPS.map((t) => <Chip key={t.id} active={t.id === tripId} onClick={() => setTripId(t.id)}>{t.label}</Chip>)}
      </div>

      <Card icon={<MapPinned className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="1. Coverage of Bengaluru Urban"
        what="How close every one of the 221 Bengaluru Urban localities is to a real metro station or BMTC stop.">
        <Status loading={coverage.loading} error={coverage.error} />
        {coverage.data && (
          <div className="space-y-2 text-sm text-navy-700">
            <p><strong>{coverage.data.within1200m} of {coverage.data.localities}</strong> localities are within 1.2 km of a stop or station (median {coverage.data.medianNearestM} m) — {coverage.data.metroStations} metro stations, {coverage.data.busStops} real BMTC stops, {coverage.data.busRoutes} real BMTC routes.</p>
            {coverage.data.gaps.length > 0 && <p className="text-xs text-navy-600">Honest gap{coverage.data.gaps.length === 1 ? "" : "s"}: {coverage.data.gaps.map((g) => `${g.name} (nearest BMTC stop ${g.nearestBmtcStopM.toLocaleString("en-IN")} m in BMTC's own data — reached by auto)`).join("; ")}.</p>}
            <ul className="grid gap-1 text-xs sm:grid-cols-2">
              {coverage.data.sample.map((s) => <li key={s.name}>{s.name} ({s.taluk}): nearest stop {s.nearestM} m</li>)}
            </ul>
          </div>
        )}
      </Card>

      <Card icon={<Users className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="2. Same trip, every profile"
        what="The ten profiles planned on the same trip at 08:45. Each row shows the route that comes first, the rule that put it there, and how it differs from Standard.">
        <CompareProfiles key={tripId} onCompare={() => multimodalService.compareProfiles({ ...trip.origin, address: trip.origin.name }, { ...trip.destination, address: trip.destination.name }, `${DAY}T08:45`, "clear")} />
      </Card>

      <Card icon={<CloudRain className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="3. Weather what-if"
        what="The same trip under clear skies, rain, heavy rain or heat (demo weather). In bad weather walks over 300 m become autos; the box compares with clear weather.">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weather">
          {(["clear", "rain", "heavy_rain", "heat"] as WeatherMode[]).map((w) => (
            <Chip key={w} active={weather.data !== undefined && weatherMode === w} disabled={weather.loading}
              onClick={() => { setWeatherMode(w); void weather.run(() => demoLabService.plan(trip.origin, trip.destination, { departureTime: `${DAY}T08:45`, weather: w })) }}>
              {w === "heavy_rain" ? "Heavy rain" : w[0].toUpperCase() + w.slice(1)}
            </Chip>
          ))}
        </div>
        <Status loading={weather.loading} error={weather.error} />
        {weather.data && (
          <div className="space-y-2">
            <p className="text-sm text-navy-800"><strong>Best route:</strong> {legsOf(weather.data.routes[0])} <span className="text-navy-500">({totals(weather.data.routes[0])})</span></p>
            <WeatherEffect effect={weather.data.weatherEffect} />
          </div>
        )}
      </Card>

      <Card icon={<Clock className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="4. Time of day and crowding"
        what="A senior rider on the same trip at different times. A packed train never goes first for a senior, and a bus is offered only when it is quiet. Train crowding comes from BMRCL's hourly ridership (RTI, 2025); bus crowding is sample data.">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Departure time">
          {["08:45", "09:15", "14:30", "18:30", "21:00"].map((t) => (
            <Chip key={t} active={crowd.data !== undefined && crowdTime === t} disabled={crowd.loading}
              onClick={() => { setCrowdTime(t); void crowd.run(() => demoLabService.plan(trip.origin, trip.destination, { profile: "senior", departureTime: `${DAY}T${t}`, weather: "clear" })) }}>
              {t}
            </Chip>
          ))}
        </div>
        <Status loading={crowd.loading} error={crowd.error} />
        {crowd.data && (
          <div className="space-y-1 text-sm text-navy-800">
            <p><strong>Best route at {crowdTime}:</strong> {legsOf(crowd.data.routes[0])} <span className="text-navy-500">({totals(crowd.data.routes[0])})</span></p>
            {crowd.data.routes[0]?.whyFirst?.map((why) => <p key={why}>{why}</p>)}
            {quieter && <p>{say("res.quieter", { now: quieter.nowPercent, time: formatClock(new Date(quieter.leaveAtIso)), full: quieter.fullPercent })}</p>}
            {crowdLeg ? (
              <>
                <p className="text-xs text-navy-700">Metro crowd: <strong>{crowdLeg.level}</strong>{crowdLeg.onboardRidersPerHour !== undefined && <> · ~{crowdLeg.onboardRidersPerHour.toLocaleString("en-IN")} riders an hour on {crowdLeg.busiestStretch}</>}</p>
                {crowdLeg.hourlyLoads && <CrowdCurve loads={crowdLeg.hourlyLoads} hour={crowdHour} label={crowdLeg.label} />}
              </>
            ) : <p className="text-xs text-navy-600">No metro on this route.</p>}
          </div>
        )}
      </Card>

      <Card icon={<Accessibility className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="5. A lift goes out of service"
        what="What-if: the lift at Majestic Metro is out of service (simulated for this search only — nothing is stored). A stroller rider needs a lift, so the route must change. Real rider reports do the same once two riders (or an admin) confirm.">
        <Chip disabled={outage.loading} onClick={() => void outage.run(async () => {
          const t = TRIPS[0]
          const opts = { profile: "stroller", departureTime: `${DAY}T11:00`, weather: "clear" as WeatherMode }
          const [before, after] = await Promise.all([
            demoLabService.plan(t.origin, t.destination, opts),
            demoLabService.plan(t.origin, t.destination, { ...opts, outages: [{ stationId: "pl-12", issue: "lift_unavailable" }] }),
          ])
          return { before, after }
        })}>Run: Don Bosco Institute of Technology → Majestic, stroller, 11:00</Chip>
        <Status loading={outage.loading} error={outage.error} />
        {outage.data && (
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="rounded-lg bg-navy-50 p-3"><dt className="font-semibold text-navy-900">Lift working</dt><dd className="mt-1 text-navy-700">{legsOf(outage.data.before.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(outage.data.before.routes[0])}</dd></div>
            <div className="rounded-lg bg-amber-50 p-3"><dt className="font-semibold text-navy-900">Lift out of service</dt><dd className="mt-1 text-navy-700">{legsOf(outage.data.after.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(outage.data.after.routes[0])}</dd>
              {outage.data.after.excludedRoutes.find((e) => /simulated/i.test(e.reason)) && <dd className="mt-1 text-xs text-amber-800">Ruled out: {outage.data.after.excludedRoutes.find((e) => /simulated/i.test(e.reason))!.reason}</dd>}</div>
          </dl>
        )}
      </Card>

      <Card icon={<Brain className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="6. TransitDNA learns a rider"
        what="A simulated rider makes 8 route choices on real plans; TransitDNA's pairwise logistic regression learns from them exactly as it does for a real rider (chosen route beats each skipped one). In memory only — nothing is stored.">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Simulated rider">
          {[["cost_saver", "Cost-saver"], ["time_saver", "Time-saver"], ["comfort_first", "Comfort-first"]].map(([id, label]) => (
            <Chip key={id} active={learning.data !== undefined && persona === id} disabled={learning.loading}
              onClick={() => { setPersona(id); void learning.run(() => demoLabService.learning(id, 8)) }}>{label}</Chip>
          ))}
        </div>
        <Status loading={learning.loading} error={learning.error} />
        {learning.data && (
          <div className="space-y-3 text-sm text-navy-800">
            <p>The {learning.data.label} {learning.data.description}. After {learning.data.steps.length} choices:</p>
            <table className="w-full text-xs">
              <caption className="sr-only">Learned weights compared with the default weights</caption>
              <thead><tr className="text-left text-navy-500"><th className="py-1">Feature</th><th>Default</th><th>Learned</th></tr></thead>
              <tbody>
                {FEATURES.map((f) => (
                  <tr key={f} className="border-t border-navy-100">
                    <td className="py-1 capitalize">{f}</td>
                    <td>{(learning.data!.defaultWeights[f] ?? 0).toFixed(2)}</td>
                    <td className={(learning.data!.learnedWeights[f] ?? 0) > (learning.data!.defaultWeights[f] ?? 0) ? "font-semibold text-go-800" : ""}>{(learning.data!.learnedWeights[f] ?? 0).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg bg-navy-50 p-3"><p className="font-semibold">Before learning (default weights)</p><p className="mt-1 text-xs">{learning.data.probe.before.legs.join(" → ")}</p></div>
              <div className="rounded-lg bg-go-50 p-3"><p className="font-semibold">After learning this rider</p><p className="mt-1 text-xs">{learning.data.probe.after.legs.join(" → ")}</p></div>
            </div>
            {learning.data.reordered && <p>{learning.data.reordered.trips} of the {learning.data.reordered.of} trips planned here are now in another order.</p>}
            {learning.data.check && (
              <p>
                {learning.data.check.usesLearned
                  ? `Tested on choices left out of training, the learned weights predicted ${learning.data.check.learnedCorrect} of ${learning.data.check.choices} and the rules ${learning.data.check.rulesCorrect}, so a real rider would get them.`
                  : `Tested on choices left out of training, the rules already predicted ${learning.data.check.rulesCorrect} of ${learning.data.check.choices} and the learned weights ${learning.data.check.learnedCorrect}, so a real rider would keep the rules.`}
              </p>
            )}
            <p className="text-xs text-navy-500">Probe trip: {learning.data.probe.trip}. {learning.data.note}</p>
            <details><summary className="cursor-pointer text-xs font-medium text-brand-700">The {learning.data.steps.length} choices</summary>
              <ol className="mt-1 space-y-0.5 text-xs text-navy-600">{learning.data.steps.map((s) => <li key={s.step}>{s.step}. {s.trip}: chose {s.chosen.join(" → ")} (over {s.alternatives} other{s.alternatives === 1 ? "" : "s"})</li>)}</ol>
            </details>
          </div>
        )}
      </Card>

      <Card icon={<Shuffle className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="7. Swap Now: the bus doesn't come"
        what="You are planning the trip below by bus. Tap 'My bus didn't come' and TransitSwap plans again avoiding exactly that bus, and says what changed. (The same one-tap Plan B is on every result and during live navigation. Nothing is stored.)">
        <Chip disabled={swapLab.loading} onClick={() => void swapLab.run(async () => {
          const opts = { profile: "standard", departureTime: `${DAY}T08:45`, weather: "clear" as WeatherMode }
          const before = await demoLabService.plan(trip.origin, trip.destination, opts)
          const withBus = before.routes.find((r) => r.segments.some((s) => s.mode === "bus"))
          const route = withBus ?? before.routes[0]
          const reason = withBus ? "bus_no_show" : "too_crowded"
          const context = contextFor(route, reason)
          const planB = await demoLabService.swap(trip.origin, trip.destination, opts, reason, context)
          return { before: { ...before, routes: [route] }, reason, planB }
        })}>Run: {trip.label}</Chip>
        <Status loading={swapLab.loading} error={swapLab.error} />
        {swapLab.data && (
          <div className="space-y-2 text-sm">
            <dl className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg bg-navy-50 p-3"><dt className="font-semibold text-navy-900">Your plan</dt><dd className="mt-1 text-navy-700">{legsOf(swapLab.data.before.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(swapLab.data.before.routes[0])}</dd></div>
              <div className="rounded-lg bg-go-50 p-3"><dt className="font-semibold text-navy-900">Plan B</dt><dd className="mt-1 text-navy-700">{legsOf(swapLab.data.planB.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(swapLab.data.planB.routes[0])}</dd></div>
            </dl>
            <p className="text-sm text-navy-800"><strong>{swapLab.data.reason === "bus_no_show" ? "My bus didn't come:" : "Too crowded to get on:"}</strong> {swapLab.data.planB.swap.applied}</p>
            <p className="text-xs text-navy-600">{swapLab.data.planB.swap.summary}</p>
          </div>
        )}
      </Card>

      <Card icon={<Users className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="8. Travel Together: you, a senior and a baby in a stroller"
        what="One route that suits everyone. The group's rules are the strictest of each person's (a lift at every station for the stroller, the senior's slower pace), every rule says who it is for, and the fare is worked out for the whole group: tickets each, an auto shared.">
        <Chip disabled={together.loading} onClick={() => void together.run(async () => {
          const opts = { departureTime: `${DAY}T10:30`, weather: "clear" as WeatherMode }
          const [solo, group] = await Promise.all([
            demoLabService.plan(trip.origin, trip.destination, opts),
            demoLabService.plan(trip.origin, trip.destination, { ...opts, travellers: [{ profile: "standard", count: 1 }, { profile: "senior", count: 1 }, { profile: "stroller", count: 1 }] }),
          ])
          return { solo, group }
        })}>Run: {trip.label}, 10:30</Chip>
        <Status loading={together.loading} error={together.error} />
        {together.data && (
          <div className="space-y-2 text-sm">
            <dl className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg bg-navy-50 p-3"><dt className="font-semibold text-navy-900">You alone</dt><dd className="mt-1 text-navy-700">{legsOf(together.data.solo.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(together.data.solo.routes[0])}</dd></div>
              <div className="rounded-lg bg-go-50 p-3"><dt className="font-semibold text-navy-900">Together (3 people)</dt><dd className="mt-1 text-navy-700">{legsOf(together.data.group.routes[0])}</dd>
                <dd className="text-xs text-navy-500">{totals(together.data.group.routes[0])}{together.data.group.routes[0]?.groupFare && <> · group fare Rs {together.data.group.routes[0].groupFare!.total} (Rs {together.data.group.routes[0].groupFare!.perPerson} each: {together.data.group.routes[0].groupFare!.breakdown})</>}</dd></div>
            </dl>
            {together.data.group.group && (
              <ul className="space-y-0.5 text-xs text-navy-700">
                {together.data.group.group.rules.map((r) => <li key={r.rule}>• {r.rule}{r.for.length > 0 && !r.for.includes("everyone") ? ` — for ${r.for.join(", ")}` : ""}</li>)}
              </ul>
            )}
          </div>
        )}
      </Card>

      <Card icon={<Waves className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="9. Monsoon mode: Silk Board in heavy rain"
        what="BBMP's own list of 191 flood-vulnerable places is checked in rain (Silk Board junction is on it). Walks through a severe spot are avoided when another route avoids it, and buses and autos through one lose 10 minutes (an assumption). The route that passes the fewest goes first when it takes at most 15 minutes longer. Riders' live flood reports work the same way, whatever the forecast.">
        <Chip disabled={monsoon.loading} onClick={() => void monsoon.run(async () => {
          const silk = P("Silk Board Junction", 12.9172, 77.6232)
          const majestic = P("Majestic", 12.9767, 77.5713)
          const opts = { departureTime: `${DAY}T08:45` }
          const [clear, rain] = await Promise.all([
            demoLabService.plan(silk, majestic, { ...opts, weather: "clear" }),
            demoLabService.plan(silk, majestic, { ...opts, weather: "heavy_rain" }),
          ])
          return { clear, rain }
        })}>Run: Silk Board Junction → Majestic</Chip>
        <Status loading={monsoon.loading} error={monsoon.error} />
        {monsoon.data && (
          <div className="space-y-2 text-sm">
            <dl className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg bg-navy-50 p-3"><dt className="font-semibold text-navy-900">Clear weather</dt><dd className="mt-1 text-navy-700">{legsOf(monsoon.data.clear.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(monsoon.data.clear.routes[0])}</dd></div>
              <div className="rounded-lg bg-sky-50 p-3"><dt className="font-semibold text-navy-900">Heavy rain</dt><dd className="mt-1 text-navy-700">{legsOf(monsoon.data.rain.routes[0])}</dd><dd className="text-xs text-navy-500">{totals(monsoon.data.rain.routes[0])}</dd></div>
            </dl>
            {monsoon.data.rain.monsoon && <p className="text-sm text-navy-800">{monsoon.data.rain.monsoon.summary}</p>}
            {wetBus && (
              <p className="text-sm text-navy-800">The bus stays on the list, with its warning: {legsOf(wetBus)} ({totals(wetBus)}) passes {[...new Set(wetBus.floodWarnings?.filter(severeOnBus).map((w) => w.name))].join(", ")}, so 10 minutes are added.</p>
            )}
            {monsoon.data.rain.routes.some((r) => r.floodWarnings?.length) && (
              <ul className="space-y-0.5 text-xs text-navy-700">
                {[...new Map(monsoon.data.rain.routes.flatMap((r) => r.floodWarnings ?? []).map((w) => [w.spotId, w])).values()].slice(0, 5).map((w) => <li key={w.spotId}>• {w.name}: {w.source}</li>)}
              </ul>
            )}
            <p className="text-xs text-navy-500">Source: BBMP Storm Water Drain department, list of vulnerable points 2020-21 (via Citizen Matters). It says where water collects, not where it is collecting now.</p>
          </div>
        )}
      </Card>

      <Card icon={<LifeBuoy className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="10. Fail-Safe Routes: a Plan B before you leave"
        what="Every route is tested before the rider sets out: what if the bus doesn't come, a lift the rider needs is broken, or heavy rain starts? For each one the planner says when to give up waiting, what to do instead and when that arrives. The failures are simulated; the plans are real ones.">
        <Chip disabled={failSafe.loading} onClick={() => void failSafe.run(async () => {
          const silk = P("Silk Board Junction", 12.9172, 77.6232), majestic = P("Majestic Kempegowda Bus Station", 12.9767, 77.5713)
          const opts = { profile: "standard", departureTime: `${DAY}T08:45`, weather: "clear" as WeatherMode }
          const { routes } = await demoLabService.plan(silk, majestic, opts)
          const route = routes.find((r) => r.segments.some((s) => s.mode === "bus")) ?? routes[0]
          return { route, report: await multimodalService.failSafe({ ...opts, origin: { ...silk, address: silk.name }, destination: { ...majestic, address: majestic.name } }, route) }
        })}>Run: Silk Board → Majestic, 8:45 AM</Chip>
        <Status loading={failSafe.loading} error={failSafe.error} />
        {failSafe.data && (
          <div className="space-y-3 text-sm">
            <div className="rounded-lg bg-navy-50 p-3"><p className="font-semibold text-navy-900">Your plan</p><p className="mt-1 text-navy-700">{legsOf(failSafe.data.route)}</p><p className="text-xs text-navy-500">{totals(failSafe.data.route)}</p></div>
            <FailSafePanel check={{ status: "done", report: failSafe.data.report }} />
          </div>
        )}
      </Card>

      <Card icon={<Database className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="Where the data comes from"
        what="What is real, what is assumed and what is synthetic — the same list as on the Credits page.">
        <ul className="space-y-1 text-xs text-navy-700">
          <li><strong>Real:</strong> BMTC bus numbers, stops, timetables, fares and Kannada stop names (community GTFS feed, ODbL); all 88 Namma Metro stations on four lines with Kannada names, positions, lifts and wheelchair access (OpenStreetMap); metro crowding (BMRCL hourly ridership, RTI 2025); metro fares (BMRCL chart); the auto meter tariff (from 1 Aug 2025); 221 locality names (OpenStreetMap); flood-vulnerable places (BBMP list, 2020-21); live weather (Open-Meteo); rush-hour road speeds for autos and cabs (TomTom Traffic Index 2025).</li>
          <li><strong>Assumed:</strong> walking paces per profile (from gait studies), change buffers, app-cab and accessible-cab tariffs, autos seat 3 and cabs 4, the 10-minute waterlogging delay, train capacity for crowding, road speeds at night and either side of the rush hours.</li>
          <li><strong>Synthetic:</strong> bus-stop accessibility, bus crowding, station details OpenStreetMap does not map.</li>
        </ul>
      </Card>
    </div>
  )
}
