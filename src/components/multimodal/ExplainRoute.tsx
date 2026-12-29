import { Info } from "lucide-react"
import { useT } from "../../i18n/I18nProvider"
import type { MultimodalRoute, RouteSegment } from "../../types/multimodal"

const FEATURE_WORDS: Record<string, string> = {
  time: "Travel time", cost: "Fare", walking: "Walking", reliability: "Reliability", accessibility: "Accessibility",
  crowd: "Crowding", weather: "Weather exposure", connectionRisk: "Connection risk", transfers: "Changes",
}

/** Where each fact on a leg comes from — real dataset, assumption, or synthetic — in one line. */
export function legSource(segment: RouteSegment): string {
  const estimate = (factor: string) => `Distance: an estimate (${factor} x the straight line), because the road service did not answer in time.`
  if (segment.mode === "bus") return `Bus ${segment.transitDetails?.routeNumber ?? ""}: route, stops, timetable and fare from BMTC's data (community GTFS feed, ODbL); times are approximate. Crowding on the bus is a synthetic model.`
  if (segment.mode === "metro") {
    const changing = segment.transitDetails?.lineChanges?.length ? ", with 3 minutes from platform to platform (assumed) and half the gap between trains at each change of line" : ""
    return `Metro: fare from BMRCL's distance chart; ride time from the published 82 minutes for the whole Purple Line (about 2.3 a station)${changing}; crowding from BMRCL's hourly ridership (RTI, 2025); station positions and lifts from OpenStreetMap.`
  }
  if (segment.mode === "auto") {
    const time = segment.estimated ? `${estimate("1.25")} Time: that distance at Bengaluru's typical traffic speed for that hour (TomTom Traffic Index 2025).` : "Time: the road distance (OpenStreetMap routing) at Bengaluru's typical traffic speed for that hour (TomTom Traffic Index 2025: 14.6 km/h in the morning rush, 13.2 km/h in the evening rush)."
    if (segment.vehicle === "accessible_cab") return `Wheelchair-accessible cab: assumed fare (Rs 100 + Rs 22/km) and a 15-minute booking wait — no official tariff exists. ${time}`
    if (segment.vehicle === "cab") return `App cab: assumed fare (Rs 60 + Rs 20/km). ${time}`
    return `Auto: the official Bengaluru meter fare (from 1 Aug 2025: Rs 36 for the first 2 km, Rs 18/km after, half again from 10 pm to 5 am). Drivers may ask for more. ${time}`
  }
  if (segment.pathNote) return `Walk: an estimate (1.3 x the straight-line distance), because the map's footpaths had no direct way here — the router's only path was a long detour round a flyover or main road. At the profile's walking pace.`
  if (segment.estimated) return `Walk: ${estimate("1.3")} Time: at the profile's walking pace.`
  return "Walk: path and time from OpenStreetMap walking routing (or a straight-line estimate when the router is unavailable), at the profile's walking pace."
}

/**
 * "Explain this route": the data behind every leg, how the ranking score was built, and the station facts and live
 * reports that were checked — so any number on the card can be traced to its source.
 */
export default function ExplainRoute({ route }: { route: MultimodalRoute }) {
  const { t } = useT()
  const stations = route.accessibility?.checkedStations ?? []
  const breakdown = [...(route.scoreBreakdown ?? [])].sort((a, b) => b.contribution - a.contribution)
  const maxContribution = Math.max(0.01, ...breakdown.map((b) => b.contribution))
  const legs = route.segments.filter((s) => s.mode !== "walking" || s.distanceMeters >= 30)
  return (
    <details className="rounded-panel border border-navy-100 bg-white px-4 py-3 text-xs text-navy-700">
      <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-navy-800">
        <Info className="h-4 w-4 text-brand-700" aria-hidden="true" /> {t("res.explain")}
      </summary>
      <div className="mt-2 space-y-3">
        <section aria-label="Where each fact comes from">
          <p className="font-semibold text-navy-900">Where each fact comes from</p>
          <ul className="mt-1 space-y-1">
            {legs.map((segment) => <li key={segment.id}>• {legSource(segment)}</li>)}
          </ul>
        </section>
        {breakdown.length > 0 && (
          <section aria-label="How the ranking score was built">
            <p className="font-semibold text-navy-900">How the ranking score was built (weight × how good this route is)</p>
            <ul className="mt-1 space-y-1">
              {breakdown.slice(0, 6).map((b) => (
                <li key={b.feature} className="flex items-center gap-2">
                  <span className="w-28 shrink-0">{FEATURE_WORDS[b.feature] ?? b.feature}</span>
                  <span className="h-1.5 flex-1 rounded bg-navy-100" aria-hidden="true">
                    <span className="block h-1.5 rounded bg-brand-500" style={{ width: `${Math.max(2, (b.contribution / maxContribution) * 100)}%` }} />
                  </span>
                  <span className="w-28 shrink-0 text-right tabular-nums">{b.weight.toFixed(2)} × {b.value.toFixed(2)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {stations.length > 0 && (
          <section aria-label="Stations checked">
            <p className="font-semibold text-navy-900">Stations checked</p>
            <ul className="mt-1 space-y-0.5">
              {stations.map((s) => (
                <li key={s.stationId}>
                  • {s.stationName}: {s.status.replace("_", " ")}{s.hasLift === true ? ", lift" : s.hasLift === false ? ", no working lift" : ""}
                  {" "}({s.verificationSource === "external_dataset" ? "OpenStreetMap" : s.verificationSource === "synthetic_demo" ? "synthetic" : s.verificationSource ?? "unknown"})
                  {s.liveIssues?.map((i) => <span key={i.issueType} className="ml-1 rounded bg-amber-100 px-1 text-amber-900">{i.simulated ? "simulated" : i.state}: {i.issueType.replace(/_/g, " ")}</span>)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </details>
  )
}
