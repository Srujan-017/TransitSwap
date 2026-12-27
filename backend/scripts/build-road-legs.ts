/**
 * Saves road legs in the repo, so the common ones never wait for the free road router (services/roadLegStore.ts):
 *   src/data/roadLegs.json            the walks between stops and stations within 600 m of each other, and every walking and
 *                                     auto leg the demo trips ask for (all profiles, two groups, clear weather and rain);
 *   scripts/data/locality-legs.json   each Bengaluru locality's drive to its 4 nearest metro stations and to Majestic
 *                                     (distance and time only), for the accessibility map.
 *
 * One request a second, to the community routers the app uses (routing.openstreetmap.de; map data © OpenStreetMap
 * contributors, ODbL). It skips what is already saved, so it can be stopped and run again.
 *
 *   npx ts-node scripts/build-road-legs.ts [walks] [demo] [localities]     (all three when none is named)
 */
process.env.WEATHER_SOURCE = "clear"
import fs from "node:fs"
import path from "node:path"
import places from "../src/data/bengaluruUrbanPlaces.json"
import { METRO_STATIONS } from "../src/data/transitData"
import { fetchRoadLeg, setMultimodalRoadLegProviderForTesting, setRoadBudgetForTesting, transferWalks, type RoadLegProvider } from "../src/services/multimodalService"
import { PREWARM_TRIPS } from "../src/services/prewarm"
import { legKey, packLeg, type SavedLeg } from "../src/services/roadLegStore"
import { normalizeOsrmRoute, osrmBaseFor } from "../src/services/routingService"
import { planTrip } from "../src/services/tripPlanner"
import type { NormalizedRoute, OsrmResponse, TransportMode } from "../src/types/routing"

const LEGS_FILE = path.join(__dirname, "../src/data/roadLegs.json")
const LOCALITIES_FILE = path.join(__dirname, "data/locality-legs.json")
const SOURCE = "Walking and driving routes: routing.openstreetmap.de (OSRM), map data © OpenStreetMap contributors (ODbL)"
const USER_AGENT = "transit-research-script/1.0"
type Place = { name: string; latitude: number; longitude: number }

const read = <T>(file: string, empty: T): T => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : empty)
/** One entry per line, sorted, so a later run changes only the lines it adds. */
function write(file: string, entries: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const lines = Object.keys(entries).sort().map((key) => `${JSON.stringify(key)}:${JSON.stringify(entries[key])}`)
  fs.writeFileSync(file, `{"source":${JSON.stringify(SOURCE)},"legs":{\n${lines.join(",\n")}\n}}\n`)
}

let nextAt = 0
let requests = 0
async function ask(mode: TransportMode, from: Place | { latitude: number; longitude: number }, to: Place | { latitude: number; longitude: number }, full: boolean): Promise<NormalizedRoute[]> {
  const url = `${osrmBaseFor(mode, "")}/route/v1/${mode === "walking" ? "foot" : "driving"}/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?${full ? "overview=full&geometries=geojson&steps=true" : "overview=false"}`
  for (let attempt = 1; ; attempt++) {
    const slot = Math.max(Date.now(), nextAt)
    nextAt = slot + 1000
    await new Promise((resolve) => setTimeout(resolve, slot - Date.now()))
    requests++
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) }).catch(() => null)
    if (response?.ok || response?.status === 400) {
      const data = (await response.json()) as OsrmResponse
      if (data.code !== "Ok") return []
      return full ? data.routes!.map((r) => normalizeOsrmRoute(r, mode)) : ([{ distanceMeters: Math.round(data.routes![0].distance), durationSeconds: Math.round(data.routes![0].duration) }] as NormalizedRoute[])
    }
    if (attempt === 8) throw new Error(`the router did not answer eight times (${response?.status ?? "no connection"}): run this again later`)
    await new Promise((resolve) => setTimeout(resolve, 10_000 * attempt))
  }
}

async function main() {
  const wanted = process.argv.slice(2)
  const doing = (part: string) => wanted.length === 0 || wanted.includes(part)
  const legs = read<{ legs: Record<string, SavedLeg> }>(LEGS_FILE, { legs: {} }).legs

  const answers = new Map<string, Promise<NormalizedRoute[]>>()
  const remembering: RoadLegProvider = {
    getRoute({ origin, destination, mode }) {
      const key = legKey(mode, origin, destination)
      if (!answers.has(key)) answers.set(key, ask(mode, origin, destination, true))
      return answers.get(key)!
    },
  }
  const save = async (mode: TransportMode, from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }) => {
    const leg = await fetchRoadLeg(remembering, mode, from, to)
    if (leg) legs[legKey(mode, from, to)] = packLeg(leg)
    else console.log(`no route: ${legKey(mode, from, to)}`)
  }

  if (doing("walks")) {
    const missing = transferWalks().filter(({ from, to }) => !legs[legKey("walking", from, to)])
    console.log(`${missing.length} walks between stops and stations to fetch`)
    for (const { from, to } of missing) await save("walking", from, to)
    write(LEGS_FILE, legs)
    console.log(`walks done, ${requests} requests`)
  }

  if (doing("demo")) {
    // The planner itself says which legs it needs. The app's own shared store is not used while a provider is installed.
    setMultimodalRoadLegProviderForTesting(remembering)
    setRoadBudgetForTesting(3_600_000)
    const profiles = ["standard", "fastest", "cheapest", "comfort", "wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"] as const
    const groups = [[{ profile: "standard", count: 1 }, { profile: "senior", count: 1 }], [{ profile: "standard", count: 2 }, { profile: "stroller", count: 1 }, { profile: "senior", count: 1 }]] as never[]
    for (const trip of PREWARM_TRIPS) {
      for (const weather of ["clear", "heavy_rain"] as const) {
        for (const departureTime of ["2026-12-28T08:45", "2026-12-28T11:00", "2026-12-28T21:30"]) {
          for (const profile of profiles) await planTrip({ ...trip, profile, weather, departureTime }, { skipWeatherEffect: true }).catch(() => null)
          for (const travellers of groups) await planTrip({ ...trip, profile: "standard", travellers, weather, departureTime }, { skipWeatherEffect: true }).catch(() => null)
        }
      }
      for (const key of answers.keys()) {
        if (legs[key]) continue
        const [mode, ends] = key.split(":") as [TransportMode, string]
        const [from, to] = ends.split(">").map((end) => { const [latitude, longitude] = end.split(",").map(Number); return { latitude, longitude } })
        const leg = await fetchRoadLeg({ getRoute: () => answers.get(key)! }, mode, from, to)
        if (leg) legs[key] = packLeg(leg)
      }
      write(LEGS_FILE, legs)
      console.log(`${trip.origin.name} > ${trip.destination.name} done, ${Object.keys(legs).length} legs saved, ${requests} requests`)
    }
    setMultimodalRoadLegProviderForTesting(null)
  }

  if (doing("localities")) {
    const saved = read<{ legs: Record<string, [number, number]> }>(LOCALITIES_FILE, { legs: {} }).legs
    const square = (a: Place, b: Place) => (a.latitude - b.latitude) ** 2 + ((a.longitude - b.longitude) * Math.cos((a.latitude * Math.PI) / 180)) ** 2
    const majestic: Place = { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }
    const list = (places as unknown as { places: Place[] }).places
    let done = 0
    try { for (const place of list) {
      const near = [...METRO_STATIONS].sort((a, b) => square(place, a) - square(place, b)).slice(0, 4)
      for (const to of [...near, majestic]) {
        const key = legKey("driving", place, to)
        if (saved[key]) continue
        const [route] = await ask("driving", place, to, false)
        if (route) saved[key] = [route.distanceMeters, route.durationSeconds]
      }
      if (++done % 20 === 0 || done === list.length) {
        write(LOCALITIES_FILE, saved)
        console.log(`localities ${done}/${list.length}, ${requests} requests`)
      }
    } } finally {
      write(LOCALITIES_FILE, saved) // also when the router stops answering, so the next run carries on from here
    }
  }
  console.log(`finished, ${requests} requests`)
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
