/**
 * Writes src/data/accessMap.json for the "Accessibility map" page: how a wheelchair user and a standard rider get from each
 * of the 221 Bengaluru Urban localities to Majestic on a Monday at 11:00, and what each metro station's lift is worth.
 *
 * The production planner answers every question. Drives to the 4 nearest stations and to Majestic were fetched once from the
 * road router (scripts/data/locality-legs.json, see build-road-legs.ts); other legs are estimated from the straight line.
 *
 *   npx ts-node --transpile-only scripts/build-access-map.ts
 */
process.env.WEATHER_SOURCE = "clear"
import fs from "fs"
import path from "path"
import places from "../src/data/bengaluruUrbanPlaces.json"
import { METRO_STATIONS } from "../src/data/transitData"
import { setMultimodalRoadLegProviderForTesting } from "../src/services/multimodalService"
import { legKey } from "../src/services/roadLegStore"
import { planTrip } from "../src/services/tripPlanner"
import type { MultimodalRoute } from "../src/types/multimodal"

/** Metres between two places in a straight line. */
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(a))
}

const OUT = path.join(__dirname, "../../src/data/accessMap.json")
const MAJESTIC = { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }
const MAJESTIC_STATION = METRO_STATIONS.find((s) => /majestic/i.test(s.name))!
const DEPART = "2026-12-28T11:00"
const NEAR_M = 1000

export type AreaKind = "at_destination" | "metro_on_foot" | "metro_and_cab" | "cab_only"
export function areaKind(segments: Array<{ mode: string }>, metresToMajestic: number): AreaKind {
  if (metresToMajestic <= NEAR_M) return "at_destination"
  const uses = (mode: string) => segments.some((s) => s.mode === mode)
  if (!uses("metro") && !uses("bus")) return "cab_only"
  return uses("auto") ? "metro_and_cab" : "metro_on_foot"
}

async function main() {
  const drives = (JSON.parse(fs.readFileSync(path.join(__dirname, "data/locality-legs.json"), "utf8")) as { legs: Record<string, [number, number]> }).legs
  const used = { saved: 0, estimated: 0 }
  setMultimodalRoadLegProviderForTesting({
    async getRoute({ origin, destination, mode }) {
      const saved = drives[legKey(mode, origin, destination)]
      if (!saved) { used.estimated++; return [] } // the planner then estimates the leg from the straight line
      used.saved++
      return [{ id: "saved", distanceMeters: saved[0], durationSeconds: saved[1], legs: [], provider: "osrm", mode, geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as never
    },
  })
  const plan = async (origin: typeof MAJESTIC, profile: "wheelchair" | "standard", without?: string): Promise<MultimodalRoute | undefined> =>
    (await planTrip(
      { origin, destination: MAJESTIC, profile, departureTime: DEPART, weather: "clear", ...(without ? { simulate: { outages: [{ stationId: without, issue: "lift_unavailable" }] } } : {}) },
      { skipWeatherEffect: true, skipPaths: true },
    ).catch(() => null))?.rankedRoutes[0]
  const stationsOf = (route: MultimodalRoute) => [...new Set(route.segments.filter((s) => s.mode === "metro").flatMap((s) => [s.from.name, s.to.name]))]
    .flatMap((name) => METRO_STATIONS.find((s) => s.name === name)?.id ?? [])
  const minutes = (route: MultimodalRoute | undefined) => (route ? Math.round(route.totalDurationSeconds / 60) : null)

  const areas = []
  for (const place of places.places) {
    const from = { name: place.name, latitude: place.latitude, longitude: place.longitude }
    const metres = haversine(from.latitude, from.longitude, MAJESTIC.latitude, MAJESTIC.longitude)
    const [wheelchair, standard] = [await plan(from, "wheelchair"), await plan(from, "standard")]
    const kind = wheelchair ? areaKind(wheelchair.segments, metres) : metres <= NEAR_M ? "at_destination" : "cab_only"
    areas.push({
      ...from, kind, minutes: minutes(wheelchair), fare: wheelchair?.totalFare ?? null, standardMinutes: minutes(standard), standardFare: standard?.totalFare ?? null,
      stations: kind === "metro_on_foot" || kind === "metro_and_cab" ? stationsOf(wheelchair!) : [],
    })
  }

  const lifts = []
  for (const stationId of new Set(areas.flatMap((a) => a.stations))) {
    const riders = areas.filter((a) => a.stations.includes(stationId))
    let loseMetro = 0
    const extra: Array<{ minutes: number; fare: number }> = []
    for (const area of riders) {
      const other = await plan({ name: area.name, latitude: area.latitude, longitude: area.longitude }, "wheelchair", stationId)
      if (!other || areaKind(other.segments, Infinity) === "cab_only") loseMetro++
      if (other) extra.push({ minutes: minutes(other)! - area.minutes!, fare: other.totalFare - area.fare! })
    }
    const mean = (key: "minutes" | "fare") => (extra.length ? Math.round(extra.reduce((n, e) => n + e[key], 0) / extra.length) : null)
    const station = METRO_STATIONS.find((s) => s.id === stationId)!
    lifts.push({ stationId, name: station.name, nameKn: station.nameKn, areas: riders.map((a) => a.name), loseMetro, extraMinutes: mean("minutes"), extraFare: mean("fare") })
  }
  lifts.sort((a, b) => b.areas.length - a.areas.length || b.loseMetro - a.loseMetro || a.name.localeCompare(b.name))

  const head = {
    note: "Written by backend/scripts/build-access-map.ts. Each area's best route to Majestic, Monday 11:00. Cab and auto fares are estimates.",
    builtOn: new Date().toISOString().slice(0, 10),
    destination: { stationId: MAJESTIC_STATION.id, ...MAJESTIC },
  }
  const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join(",\n")
  fs.writeFileSync(OUT, `${JSON.stringify(head).slice(0, -1)},"areas":[\n${lines(areas)}\n],"lifts":[\n${lines(lifts)}\n]}\n`)

  const middle = (values: Array<number | null>) => { const s = values.filter((v): v is number => v !== null).sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
  const far = areas.filter((a) => a.kind !== "at_destination")
  console.log(Object.entries(areas.reduce<Record<string, number>>((n, a) => ({ ...n, [a.kind]: (n[a.kind] ?? 0) + 1 }), {})), "legs", used)
  console.log(`middle: wheelchair ${middle(far.map((a) => a.minutes))} min Rs ${middle(far.map((a) => a.fare))}; standard ${middle(far.map((a) => a.standardMinutes))} min Rs ${middle(far.map((a) => a.standardFare))}`)
  console.log(lifts.slice(0, 6).map((l) => `${l.name}: ${l.areas.length} areas, ${l.loseMetro} lose the metro, +${l.extraMinutes} min, +Rs ${l.extraFare}`).join("\n"))
}
if (require.main === module) main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
