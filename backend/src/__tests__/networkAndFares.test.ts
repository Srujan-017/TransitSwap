import { BUS_STOPS, kannadaNameFor, METRO_LINES, METRO_STATIONS, getStation, stationsOnPath, autoMeterFare, busFareEstimate, isAutoNightTime, BUS_MAX_ORDINARY_FARE } from "../data/transitData"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { hasRealMetroData } from "../data/crowdData"
import { isImplausibleWalk, multimodalService, setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import type { RoadLegProvider } from "../services/multimodalService"

/**
 * 5-day plan, phase 1: fixes found by auditing the app on real Bengaluru trips.
 *  - The metro network had 55 of the 88 operational stations (OpenStreetMap), so Whitefield ITPL -> Koramangala said
 *    "walk 2.9 km to Hoodi" with Pattandur Agrahara and Sri Sathya Sai Hospital stations next door; the Pink Line's
 *    first section (opened Nov 2026) was missing.
 *  - Autos were priced on the old tariff (Rs 30 + Rs 15/km for every km); the meter now reads Rs 36 for the first
 *    2 km, Rs 18/km after, and half again from 10 pm to 5 am.
 *  - The walking router's path from Silk Board Junction to Silk Board metro (372 m away) was a 4.2 km detour round the
 *    flyover, and that route was ranked first.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const at = (hhmm: string) => new Date(`2026-12-23T${hhmm}:00`)

// A walking router that goes the long way round (like the real one at Silk Board): ten times the straight line on foot.
const detourRouter = {
  async getRoute({ origin, destination, mode }: { origin: { latitude: number; longitude: number }; destination: { latitude: number; longitude: number }; mode: string }) {
    const dLat = ((destination.latitude - origin.latitude) * Math.PI) / 180
    const dLng = ((destination.longitude - origin.longitude) * Math.PI) / 180
    const h = Math.sin(dLat / 2) ** 2 + Math.cos((origin.latitude * Math.PI) / 180) * Math.cos((destination.latitude * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
    const straight = 2 * 6371000 * Math.asin(Math.sqrt(h))
    const distanceMeters = mode === "walking" ? straight * 10 + 900 : straight * 1.3
    const speed = mode === "walking" ? 1.3 : 30 / 3.6
    return [{ id: "detour", provider: "test", legs: [], distanceMeters, durationSeconds: distanceMeters / speed, geometry: { type: "LineString" as const, coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] }, mode }]
  },
} as unknown as RoadLegProvider

async function run() {
  console.log("🧪 Running network-and-fares tests...\n")

  console.log("1️⃣ The complete metro network (88 stations, four lines)...")
  assert(METRO_STATIONS.length === 88, `88 stations (got ${METRO_STATIONS.length})`)
  assert(new Set(METRO_STATIONS.map((s) => s.id)).size === METRO_STATIONS.length, "unique station ids")
  const lineLengths = Object.fromEntries(METRO_LINES.map((l) => [l.id, l.stations.length]))
  assert(lineLengths.PURPLE === 37 && lineLengths.GREEN === 32 && lineLengths.YELLOW === 16 && lineLengths.PINK === 6, `line lengths ${JSON.stringify(lineLengths)}`)
  assert(METRO_LINES.every((l) => l.stations.every((id) => getStation(id))), "every line station exists")
  for (const id of ["pl-01", "pl-12", "gl-14", "yl-02", "yl-10", "pl-23", "gl-22"]) assert(Boolean(getStation(id)), `the old id ${id} still exists`)
  const byName = (name: string) => METRO_STATIONS.find((s) => s.name === name)
  for (const name of ["KR Puram Metro", "Kundalahalli Metro", "Pattandur Agrahara Metro", "BTM Layout Metro", "National College Metro", "Kalena Agrahara Metro"]) {
    assert(Boolean(byName(name)), `${name} is in the network`)
  }
  assert(METRO_STATIONS.every((s) => typeof s.nameKn === "string" && s.nameKn.length > 0), "every station has a Kannada name")
  const pinkPath = stationsOnPath("pk-01", "yl-02")
  assert(Array.isArray(pinkPath) && pinkPath.includes("yl-01"), "Kalena Agrahara -> Silk Board changes at Jayadeva Hospital (Pink -> Yellow)")
  assert(hasRealMetroData("pl-33") && hasRealMetroData("gl-30") && hasRealMetroData("yl-12"), "new Purple/Green/Yellow stations use BMRCL's real ridership")
  assert(!hasRealMetroData("pk-01"), "the Pink Line (opened after the RTI data) keeps a labelled estimate")
  assert(DEMO_ACCESSIBILITY_DATA.some((r) => r.stationId === "pk-03") && DEMO_ACCESSIBILITY_DATA.some((r) => r.stationId === "pl-33"), "new stations have accessibility records")
  assert(BUS_STOPS.every((s) => typeof s.nameKn === "string" && /[\u0C80-\u0CFF]/.test(s.nameKn)), "every BMTC stop has its official Kannada name")
  assert(kannadaNameFor("Majestic Metro") === getStation("pl-12")!.nameKn && Boolean(kannadaNameFor(BUS_STOPS[0].name)), "a place is found by the name the app shows")
  assert(kannadaNameFor("Silk Board Junction") === undefined, "a place that is neither station nor stop has none")
  console.log("   ✅ network\n")

  console.log("2️⃣ Whitefield ITPL now starts at a station next door...")
  setMultimodalRoadLegProviderForTesting({
    async getRoute() { throw new Error("offline") },
  } as unknown as RoadLegProvider)
  try {
    const routes = await multimodalService.generateRoutes({
      origin: { name: "Whitefield ITPL", latitude: 12.9857, longitude: 77.7287 },
      destination: { name: "Indiranagar", latitude: 12.9784, longitude: 77.6408 },
      profile: "standard",
      departureTime: "2026-12-23T08:45",
    }, { pool: true })
    const firstStations = routes.flatMap((r) => r.segments.filter((s) => s.mode === "metro").slice(0, 1).map((s) => s.from.name))
    assert(firstStations.some((n) => /Pattandur Agrahara|Sri Sathya Sai Hospital|Kadugodi Tree Park/.test(n)), `boards at a nearby Purple Line station (got ${[...new Set(firstStations)].join(", ")})`)
    assert(!firstStations.includes("Hoodi Metro") || firstStations.some((n) => n !== "Hoodi Metro"), "not only Hoodi")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ nearby station\n")

  console.log("3️⃣ The auto meter fare (official tariff from 1 Aug 2025)...")
  assert(autoMeterFare(1500, at("14:00")) === 36, "under 2 km: the Rs 36 minimum")
  assert(autoMeterFare(2000, at("14:00")) === 36, "exactly 2 km: Rs 36")
  assert(autoMeterFare(5000, at("14:00")) === 36 + 3 * 18, "5 km by day: 36 + 3 x 18 = Rs 90")
  assert(autoMeterFare(5000, at("23:30")) === Math.round(90 * 1.5), "5 km at 23:30: half again, Rs 135")
  assert(autoMeterFare(5000, at("04:59")) === 135 && autoMeterFare(5000, at("05:00")) === 90, "night runs 10 pm to 5 am")
  assert(isAutoNightTime(at("22:00")) && !isAutoNightTime(at("21:59")), "night starts at 10 pm")
  assert(busFareEstimate(100) === 10, "a bus with no fare in the feed costs at least the Rs 10 minimum")
  assert(busFareEstimate(80000) === BUS_MAX_ORDINARY_FARE, "and at most the Rs 45 ordinary maximum")
  console.log("   ✅ fares\n")

  console.log("4️⃣ An implausible walking detour is not used...")
  assert(isImplausibleWalk(4197, 372), "4.2 km for a station 372 m away is implausible")
  assert(!isImplausibleWalk(600, 372), "600 m for 372 m is a normal city walk")
  assert(!isImplausibleWalk(1000, 300), "a short walk round a block (3.3x, but only 700 m extra) is kept")
  setMultimodalRoadLegProviderForTesting(detourRouter)
  try {
    const routes = await multimodalService.generateRoutes({
      origin: { name: "Silk Board Junction", latitude: 12.9177, longitude: 77.6238 },
      destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
      profile: "standard",
      departureTime: "2026-12-23T08:45",
    }, { pool: true })
    const walks = routes.flatMap((r) => r.segments).filter((s) => s.mode === "walking")
    assert(walks.length > 0, "the pool has walking legs")
    const firstWalks = routes.map((r) => r.segments[0]).filter((s) => s.mode === "walking")
    assert(firstWalks.every((s) => s.distanceMeters < 1500), `no first walk is the router's detour (longest ${Math.max(...firstWalks.map((s) => s.distanceMeters))} m)`)
    assert(firstWalks.some((s) => typeof s.pathNote === "string" && /estimated/.test(s.pathNote)), "the estimated walk says so")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ detour guard\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} NETWORK-AND-FARES TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
