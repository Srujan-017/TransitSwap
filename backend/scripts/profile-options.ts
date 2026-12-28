/**
 * What every profile is offered: 150 searches (30 trips at 5 times of a weekday) for all ten profiles, through the real
 * planner. Roads are estimated (straight line x 1.3), so it needs no internet and gives the same answer every time.
 *
 *   npx ts-node --transpile-only scripts/profile-options.ts                         everything (about a minute)
 *   npx ts-node --transpile-only scripts/profile-options.ts --part 1/3 --json a.json  one part (run the three side by side)
 *   npx ts-node --transpile-only scripts/profile-options.ts --from a.json b.json c.json [--check]
 *   npx ts-node --transpile-only scripts/profile-options.ts --show "Majestic@18:30"   the lists of matching searches
 *
 * --check ends with an error when a limit of the master plan (29 Dec 2026) is broken.
 */
process.env.WEATHER_SOURCE = process.env.WEATHER_SOURCE || "clear"
import fs from "node:fs"
import { createSeededRandom } from "../src/services/ml/seededRandom"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../src/services/multimodalService"
import { COMPARE_PROFILES, planTrip } from "../src/services/tripPlanner"
import places from "../src/data/bengaluruUrbanPlaces.json"
import type { MultimodalRequest, MultimodalRoute } from "../src/types/multimodal"
import type { NormalizedRoute } from "../src/types/routing"

export interface OfferedRoute { legs: string; kind: "metro" | "bus+metro" | "bus" | "road" | "walk"; minutes: number; fare: number; walk: number; vehicles: string[] }
export interface OfferedList { search: number; trip: string; time: string; profile: string; options: OfferedRoute[]; error?: string }

type Place = { name: string; latitude: number; longitude: number }
const P = (name: string, latitude: number, longitude: number): Place => ({ name, latitude, longitude })
const TIMES = ["08:45", "11:00", "14:30", "18:30", "21:30"]
const DAY = "2026-12-28" // a Monday
const ACCESSIBILITY = ["wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"]
const SIMILAR = ["senior", "stroller", "pregnant", "reduced_mobility"]

const FIXED: Array<[Place, Place]> = [
  [P("Don Bosco Institute of Technology", 12.88226, 77.44494), P("Majestic", 12.9767, 77.5713)],
  [P("Silk Board Junction", 12.9172, 77.6232), P("Majestic", 12.9767, 77.5713)],
  [P("Hoodi", 12.9897, 77.7126), P("MG Road", 12.9757, 77.6079)],
  [P("Whitefield", 12.9698, 77.75), P("Baiyappanahalli", 12.9906, 77.653)],
  [P("Jayanagar", 12.9308, 77.5838), P("MG Road", 12.9757, 77.6079)],
  [P("Yeshwanthpur", 13.028, 77.554), P("Electronic City", 12.8452, 77.6602)],
  [P("Hebbal", 13.0355, 77.5971), P("Shivajinagar", 12.9868, 77.6047)],
  [P("Koramangala", 12.9352, 77.6245), P("Indiranagar", 12.9719, 77.6412)],
  [P("Banashankari", 12.9254, 77.5468), P("Jayanagar", 12.9293, 77.583)],
  [P("Marathahalli", 12.9569, 77.7011), P("Whitefield", 12.9692, 77.7496)],
]

function straightLine(a: Place | { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}

export const offlineRoads: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const distanceMeters = straightLine(origin, destination) * 1.3
    return [{
      distanceMeters,
      durationSeconds: distanceMeters / (mode === "walking" ? 1.3 : 8),
      geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] },
    }] as unknown as NormalizedRoute[]
  },
}

/** Ten well-known trips and twenty between random areas 4 to 25 km apart (the same twenty every time). */
export function testTrips(): Array<[Place, Place]> {
  let seed = 20261229
  const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
  const list = (Array.isArray(places) ? places : (places as { places: Place[] }).places) as Place[]
  const areas = list.map((p) => P(p.name, p.latitude, p.longitude)).filter((p) => p.latitude)
  const random: Array<[Place, Place]> = []
  while (random.length < 20) {
    const a = areas[Math.floor(next() * areas.length)], b = areas[Math.floor(next() * areas.length)]
    const metres = straightLine(a, b)
    if (metres > 4000 && metres < 25000) random.push([a, b])
  }
  return [...FIXED, ...random]
}

function describe(route: MultimodalRoute): OfferedRoute {
  const modes = new Set(route.segments.map((s) => s.mode))
  return {
    kind: modes.has("metro") ? (modes.has("bus") ? "bus+metro" : "metro") : modes.has("bus") ? "bus" : modes.has("auto") ? "road" : "walk",
    legs: route.segments.map((s) => {
      const km = (s.distanceMeters / 1000).toFixed(1)
      if (s.mode === "metro") return `Metro ${s.from.name.replace(/ Metro.*$/, "")}-${s.to.name.replace(/ Metro.*$/, "")}`
      if (s.mode === "bus") return `Bus ${s.transitDetails?.routeNumber ?? ""}`
      return s.mode === "auto" ? `${s.vehicle ?? "auto"} ${km}` : `walk ${km}`
    }).join(" > "),
    vehicles: route.segments.filter((s) => s.mode === "auto").map((s) => s.vehicle ?? "auto"),
    minutes: Math.round(route.totalDurationSeconds / 60), fare: Math.round(route.totalFare), walk: Math.round(route.totalWalkingMeters),
  }
}

export async function offeredLists(part = 1, parts = 1, wanted?: (trip: string, time: string) => boolean): Promise<OfferedList[]> {
  setMultimodalRoadLegProviderForTesting(offlineRoads)
  const realRandom = Math.random
  const out: OfferedList[] = []
  let n = 0
  try {
    for (const [search, [origin, destination]] of testTrips().entries()) {
      for (const time of TIMES) {
        if (n++ % parts !== part - 1) continue
        const trip = `${origin.name} > ${destination.name}`
        if (wanted && !wanted(trip, time)) continue
        for (const profile of COMPARE_PROFILES) {
          Math.random = createSeededRandom(20261229)
          const request = { origin, destination, profile, departureTime: `${DAY}T${time}:00`, weather: "clear" } as MultimodalRequest
          try {
            const plan = await planTrip(request, { skipWeatherEffect: true, skipPaths: true })
            out.push({ search, trip, time, profile, options: plan.rankedRoutes.map(describe) })
          } catch (error) {
            out.push({ search, trip, time, profile, options: [], error: (error as Error).message })
          }
        }
      }
    }
  } finally {
    Math.random = realRandom
    setMultimodalRoadLegProviderForTesting(null)
  }
  return out
}

export interface ProfileSummary { onlyRoad: number; roadFirst: number; options: number; single: number; metro: number; bus: number; none: number }

export function summarise(lists: OfferedList[]) {
  const of = (profile: string) => lists.filter((l) => l.profile === profile)
  const percent = (list: OfferedList[], test: (l: OfferedList) => boolean) => (list.length ? (100 * list.filter(test).length) / list.length : 0)
  const profiles: Record<string, ProfileSummary> = {}
  for (const profile of COMPARE_PROFILES) {
    const answered = of(profile).filter((l) => l.options.length > 0)
    profiles[profile] = {
      onlyRoad: percent(answered, (l) => l.options.every((o) => o.kind === "road")),
      roadFirst: percent(answered, (l) => l.options[0].kind === "road"),
      options: answered.reduce((sum, l) => sum + l.options.length, 0) / Math.max(1, answered.length),
      single: percent(answered, (l) => l.options.length === 1),
      metro: percent(answered, (l) => l.options.some((o) => o.kind.includes("metro"))),
      bus: percent(answered, (l) => l.options.some((o) => o.kind.includes("bus"))),
      none: of(profile).length - answered.length,
    }
  }
  const searches = new Map<string, Map<string, OfferedList>>()
  for (const list of lists) {
    const key = `${list.search}@${list.time}`
    if (!searches.has(key)) searches.set(key, new Map())
    searches.get(key)!.set(list.profile, list)
  }
  const all = [...searches.values()]
  const different = (group: readonly string[], text: (l: OfferedList) => string) =>
    all.reduce((sum, s) => sum + new Set(group.map((p) => text(s.get(p)!))).size, 0) / Math.max(1, all.length)
  const whole = (l: OfferedList) => l.options.map((o) => o.legs).join(" / ")
  const first = (l: OfferedList) => l.options[0]?.legs ?? "-"
  const luggage = of("luggage").filter((l) => l.options.length > 0)
  const lowest = (s: Map<string, OfferedList>) => Math.min(...[...s.values()].flatMap((l) => l.options.map((o) => o.fare)))
  return {
    searches: all.length, profiles,
    differentLists: { ten: different(COMPARE_PROFILES, whole), six: different(ACCESSIBILITY, whole) },
    differentFirst: { ten: different(COMPARE_PROFILES, first), six: different(ACCESSIBILITY, first) },
    fourAlike: all.filter((s) => new Set(SIMILAR.map((p) => whole(s.get(p)!))).size === 1).length,
    twoOfFourAlike: all.filter((s) => new Set(SIMILAR.map((p) => whole(s.get(p)!))).size < 4).length,
    cheapestIsLowest: all.filter((s) => (s.get("cheapest")!.options[0]?.fare ?? Infinity) <= lowest(s)).length,
    luggageBothVehicles: luggage.filter((l) => ["auto", "cab"].every((v) => l.options.some((o) => o.kind === "road" && o.vehicles.every((x) => x === v)))).length,
    luggageMetroFirst: percent(luggage, (l) => l.options[0].kind.includes("metro")),
  }
}

/** The limits of the master plan, one line per limit that is broken. */
export function brokenLimits(s: ReturnType<typeof summarise>): string[] {
  const out: string[] = []
  const atMost = (what: string, value: number, limit: number) => { if (value > limit + 1e-9) out.push(`${what}: ${value.toFixed(1)}, at most ${limit}`) }
  for (const [profile, limit] of Object.entries({ wheelchair: 25, senior: 20, reduced_mobility: 25, pregnant: 40, stroller: 40, comfort: 20 })) atMost(`${profile}, lists with only autos or cabs (%)`, s.profiles[profile].onlyRoad, limit)
  atMost("comfort, an auto or cab all the way is first (%)", s.profiles.comfort.roadFirst, 55)
  for (const profile of ACCESSIBILITY) atMost(`${profile}, lists with a single option (%)`, s.profiles[profile].single, 0)
  for (const profile of COMPARE_PROFILES) atMost(`${profile}, searches without an answer`, s.profiles[profile].none, 0)
  atMost("searches where senior, stroller, pregnant and reduced mobility get the same list", s.fourAlike, 0)
  if (s.cheapestIsLowest < s.searches) out.push(`cheapest shows the lowest fare in ${s.cheapestIsLowest} of ${s.searches} searches`)
  if (s.luggageBothVehicles < s.searches) out.push(`luggage has an auto and a cab in ${s.luggageBothVehicles} of ${s.searches} lists`)
  if (s.luggageMetroFirst < 5 || s.luggageMetroFirst > 20) out.push(`luggage, metro first: ${s.luggageMetroFirst.toFixed(1)}%, expected 5 to 20%`)
  return out
}

function print(s: ReturnType<typeof summarise>): void {
  const cell = (n: number) => `${Math.round(n)}%`.padStart(7)
  console.log(`${s.searches} searches\nprofile            only road  road first  options   single   metro on     bus on  no answer`)
  for (const [profile, p] of Object.entries(s.profiles)) console.log(`${profile.padEnd(19)}${cell(p.onlyRoad)}${cell(p.roadFirst).padStart(12)}${p.options.toFixed(1).padStart(9)}${cell(p.single).padStart(9)}${cell(p.metro).padStart(11)}${cell(p.bus).padStart(11)}${String(p.none).padStart(11)}`)
  console.log(`different lists per search: ${s.differentLists.ten.toFixed(1)} of ten, ${s.differentLists.six.toFixed(1)} of the six accessibility profiles`)
  console.log(`different first routes:     ${s.differentFirst.ten.toFixed(1)} of ten, ${s.differentFirst.six.toFixed(1)} of the six accessibility profiles`)
  console.log(`senior, stroller, pregnant and reduced mobility: all four lists alike in ${s.fourAlike}, two or more alike in ${s.twoOfFourAlike}`)
  console.log(`cheapest starts with the lowest fare of all in ${s.cheapestIsLowest} of ${s.searches}`)
  console.log(`luggage: auto and cab on ${s.luggageBothVehicles} lists, metro first in ${s.luggageMetroFirst.toFixed(1)}%`)
}

async function main() {
  const args = process.argv.slice(2)
  const value = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const show = value("--show")
  if (show) {
    const [place, time] = show.split("@")
    let last = ""
    for (const list of await offeredLists(1, 1, (trip, at) => trip.toLowerCase().includes(place.toLowerCase()) && (!time || at === time))) {
      if (`${list.trip} ${list.time}` !== last) console.log(`\n== ${(last = `${list.trip} ${list.time}`)}`)
      list.options.forEach((o, i) => console.log(`  ${(i ? "" : list.profile).padEnd(17)}${i + 1}. ${String(o.minutes).padStart(3)} min  Rs ${String(o.fare).padStart(3)}  walk ${String(o.walk).padStart(4)}  ${o.legs}`))
      if (list.error) console.log(`  ${list.profile.padEnd(17)}${list.error}`)
    }
    return
  }
  const files = args.includes("--from") ? args.slice(args.indexOf("--from") + 1).filter((a) => a.endsWith(".json")) : []
  const [part, parts] = (value("--part") ?? "1/1").split("/").map(Number)
  const lists = files.length ? files.flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")) as OfferedList[]) : await offeredLists(part, parts)
  const json = value("--json")
  if (json) fs.writeFileSync(json, JSON.stringify(lists))
  if (parts > 1) { console.log(`Part ${part} of ${parts}: ${lists.length} lists.`); return }
  const summary = summarise(lists)
  print(summary)
  if (!args.includes("--check")) return
  const broken = brokenLimits(summary)
  console.log(broken.length ? `\n${broken.length} limits broken:\n  ${broken.join("\n  ")}` : "\nEvery limit holds.")
  process.exitCode = broken.length ? 1 : 0
}

if (require.main === module) main().then(() => process.exit(process.exitCode ?? 0)).catch((error) => { console.error(error); process.exit(1) })
