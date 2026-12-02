import { useEffect, useState, type ReactNode } from "react"
import { FlaskConical, MapPinned, Users, CloudRain, Clock, Accessibility, Brain, Database, Loader2, AlertTriangle } from "lucide-react"
import PageHeader from "../components/ui/PageHeader"
import CompareProfiles from "../components/multimodal/CompareProfiles"
import WeatherEffect from "../components/multimodal/WeatherEffect"
import CrowdCurve from "../components/multimodal/CrowdCurve"
import { multimodalService } from "../services/multimodalService"
import { demoLabService, type CoverageData, type DemoPlan, type LearningLabResult, type Place } from "../services/demoLabService"
import type { MultimodalRoute, WeatherMode } from "../types/multimodal"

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
      className={`min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${active ? "bg-brand-600 text-white" : "bg-navy-100 text-navy-700 hover:bg-navy-200"}`}>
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

  useEffect(() => { void coverage.run(() => demoLabService.coverage()) }, []) // eslint-disable-line react-hooks/exhaustive-deps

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
      <PageHeader title="Demo Lab" subtitle="See every TransitSwap feature change a real result. Each experiment runs the production planner on real Bengaluru data; what is synthetic is labelled." />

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
        what="The ten profiles planned on the same trip at 08:45. Each row shows what it chose, the rules it used and how it differs from Standard.">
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
        what="A senior rider on the same trip at different times. Train crowding comes from BMRCL's hourly ridership (RTI, 2025); seniors avoid HIGH-crowd metro and prefer LOW.">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Departure time">
          {["08:45", "09:15", "14:30", "21:00"].map((t) => (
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
            {crowdLeg ? (
              <>
                <p className="text-xs text-navy-700">Metro crowd: <strong>{crowdLeg.level}</strong>{crowdLeg.onboardRidersPerHour !== undefined && <> · ~{crowdLeg.onboardRidersPerHour.toLocaleString("en-IN")} riders an hour on {crowdLeg.busiestStretch}</>}</p>
                {crowdLeg.hourlyLoads && <CrowdCurve loads={crowdLeg.hourlyLoads} hour={crowdHour} label={crowdLeg.label} />}
              </>
            ) : <p className="text-xs text-navy-600">No metro leg at this time (the metro was crowded or not running, so a door-to-door ride was chosen).</p>}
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
            <p className="text-xs text-navy-500">Probe trip: {learning.data.probe.trip}. {learning.data.note}</p>
            <details><summary className="cursor-pointer text-xs font-medium text-brand-700">The {learning.data.steps.length} choices</summary>
              <ol className="mt-1 space-y-0.5 text-xs text-navy-600">{learning.data.steps.map((s) => <li key={s.step}>{s.step}. {s.trip}: chose {s.chosen.join(" → ")} (over {s.alternatives} other{s.alternatives === 1 ? "" : "s"})</li>)}</ol>
            </details>
          </div>
        )}
      </Card>

      <Card icon={<Database className="h-5 w-5 text-brand-700" aria-hidden="true" />} title="Where the data comes from"
        what="What is real, what is assumed and what is synthetic — the same list as on the Credits page.">
        <ul className="space-y-1 text-xs text-navy-700">
          <li><strong>Real:</strong> BMTC bus numbers, stops, timetables and fares (community GTFS feed, ODbL); metro crowding (BMRCL hourly ridership, RTI 2025); metro fares (BMRCL chart); station positions, lifts and wheelchair access (OpenStreetMap); 221 locality names (OpenStreetMap); live weather (Open-Meteo); rush-hour road speeds for autos and cabs (TomTom Traffic Index 2025).</li>
          <li><strong>Assumed:</strong> walking paces per profile (from gait studies), change buffers, cab tariffs, train capacity for crowding, road speeds at night and either side of the rush hours.</li>
          <li><strong>Synthetic:</strong> bus-stop accessibility, bus crowding, station details OpenStreetMap does not map.</li>
        </ul>
      </Card>
    </div>
  )
}
