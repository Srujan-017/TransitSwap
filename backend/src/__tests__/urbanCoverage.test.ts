process.env.WEATHER_SOURCE = "clear"
import places from "../data/bengaluruUrbanPlaces.json"
import { BUS_ROUTES, BUS_STOPS, METRO_STATIONS, METRO_LINES } from "../data/transitData"
import { BMTC_LOCALITIES_WITHOUT_STOP } from "../data/transitDataBmtc"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { DEMO_CROWD_DATA } from "../data/crowdData"
import { planTrip } from "../services/tripPlanner"
import { searchLocalities, LOCALITIES } from "../services/localityService"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import type { NormalizedRoute } from "../types/routing"
import { extractRouteFeatures } from "../services/ml/featureExtractor"
import { PairwiseLogisticRegression } from "../services/ml/logisticRegression"
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { partOf } = require("../../scripts/test-shards.js")

/**
 * Bengaluru Urban coverage. Part A: the gazetteer (221 real localities incl. Kumbalagodu) is complete and well formed.
 * Part B: every locality is within 1.2 km of a seeded stop/station. Part C: the extension is consistent (ids, routes,
 * accessibility and crowd records). Part D: every locality is searchable offline. Part E: a trip to and from EVERY
 * locality, for every rider profile, returns ranked routes — and Kumbalagodu uses the new Challaghatta metro.
 * The network, accessibility and crowd data are synthetic (see transitDataUrban.ts); the place names/centres are OSM.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}
const offline: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const d = haversine(origin.latitude, origin.longitude, destination.latitude, destination.longitude) * 1.2
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 8), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
  },
}
const PROFILES = ["standard", "fastest", "cheapest", "comfort", "wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"] as const
const HUB = { name: "MG Road", latitude: 12.9756, longitude: 77.6068 }

async function run() {
  console.log("🧪 Running Bengaluru Urban coverage tests...\n")
  const list = places.places

  console.log("1️⃣ The gazetteer is complete and well formed...")
  assert(list.length >= 200, `at least 200 localities (got ${list.length})`)
  assert(places.count === list.length, "count field matches")
  assert(new Set(list.map((p) => p.name)).size === list.length, "locality names are unique")
  assert(list.every((p) => p.latitude > 12.6 && p.latitude < 13.25 && p.longitude > 77.3 && p.longitude < 77.95), "every locality lies inside the service area")
  const kumbalagodu = list.find((p) => p.name === "Kumbalagodu")
  assert(!!kumbalagodu, "Kumbalagodu is in the gazetteer")
  for (const must of ["Yelahanka", "Whitefield", "Kengeri", "Electronic City", "Jayanagar", "Hebbal", "Bagalur", "Anekal", "Attibele", "Jigani", "Chandapura", "Bannerghatta", "Sarjapur", "Kadugodi", "Dommasandra", "Rajanukunte"]) {
    assert(list.some((p) => p.name === must), `${must} is in the gazetteer`)
  }
  console.log("   ✅ gazetteer\n")

  console.log("2️⃣ Every locality is within 1.2 km of a seeded stop or station...")
  const points = [...METRO_STATIONS, ...BUS_STOPS]
  // Honest gaps: localities with no BMTC stop at all within 1.2 km in BMTC's own data (riders reach transit by auto).
  const noStopInBmtcData = new Set(BMTC_LOCALITIES_WITHOUT_STOP.map((l) => l.name))
  const uncovered = list.filter((p) => !noStopInBmtcData.has(p.name) && Math.min(...points.map((s) => haversine(p.latitude, p.longitude, s.latitude, s.longitude))) > 1200)
  assert(uncovered.length === 0, `uncovered localities: ${uncovered.map((p) => p.name).join(", ")}`)
  assert(noStopInBmtcData.size <= 3 && BMTC_LOCALITIES_WITHOUT_STOP.every((l) => l.nearestBmtcStopM > 1200), `few honest gaps (${[...noStopInBmtcData].join(", ")})`)
  console.log("   ✅ coverage\n")

  console.log("3️⃣ The extension is consistent...")
  assert(METRO_STATIONS.length >= 55, "metro extension present")
  assert(new Set(METRO_STATIONS.map((s) => s.id)).size === METRO_STATIONS.length, "unique station ids")
  assert(new Set(BUS_STOPS.map((s) => s.id)).size === BUS_STOPS.length && new Set(BUS_STOPS.map((s) => s.name)).size === BUS_STOPS.length, "unique stop ids and names")
  assert(new Set(BUS_ROUTES.map((r) => r.id)).size === BUS_ROUTES.length && new Set(BUS_ROUTES.map((r) => r.number)).size === BUS_ROUTES.length && new Set(BUS_ROUTES.map((r) => r.name)).size === BUS_ROUTES.length, "unique route ids, numbers and names")
  assert(BUS_STOPS.every((s) => s.routes.length > 0), "every bus stop is served by at least one route")
  const ids = new Set(points.map((s) => s.id))
  assert(BUS_ROUTES.every((r) => r.stops.length >= 2 && r.stops.every((id) => ids.has(id))), "every route has ≥2 known stops")
  const lineIds = METRO_LINES.flatMap((l) => l.stations)
  assert(METRO_STATIONS.every((s) => lineIds.includes(s.id)), "every metro station is on a line")
  const purple = METRO_LINES.find((l) => l.id === "PURPLE")!, green = METRO_LINES.find((l) => l.id === "GREEN")!
  assert(purple.stations[purple.stations.length - 1] === "pl-23" && green.stations[green.stations.length - 1] === "gl-22", "Purple ends at Challaghatta, Green at Silk Institute")
  assert(METRO_STATIONS.find((s) => s.id === "pl-23")?.name === "Challaghatta Metro" && METRO_STATIONS.find((s) => s.id === "gl-22")?.name === "Silk Institute Metro", "terminus names")
  assert(DEMO_ACCESSIBILITY_DATA.length === points.length && new Set(DEMO_ACCESSIBILITY_DATA.map((r) => r.stationId)).size === points.length, "one accessibility record per station/stop")
  const statuses = new Set(DEMO_ACCESSIBILITY_DATA.filter((r) => /^b-(5[1-9]|[6-9]\d|[12]\d\d)$/.test(r.stationId)).map((r) => r.status))
  assert(["accessible", "partially_accessible", "not_accessible", "unknown"].every((s) => statuses.has(s as never)), "new bus stops cover all four accessibility statuses")
  const crowdIds = new Set(DEMO_CROWD_DATA.map((r) => r.stationId))
  assert(points.every((s) => crowdIds.has(s.id)), "crowd data exists for every station/stop")
  console.log("   ✅ consistency\n")

  console.log("4️⃣ Every locality can be found by name, offline...")
  const missing = list.filter((p) => !searchLocalities(p.name, 5).some((r) => r.latitude === p.latitude && r.longitude === p.longitude))
  assert(missing.length === 0, `not searchable: ${missing.map((p) => p.name).join(", ")}`)
  assert(searchLocalities("kumbal")[0]?.name === "Kumbalagodu", "prefix search finds Kumbalagodu first")
  assert(searchLocalities("Challaghatta Metro").some((r) => r.kind === "metro"), "stations are searchable")
  assert(searchLocalities("x").length === 0, "one-letter queries return nothing")
  assert(LOCALITIES.filter((e) => e.kind !== "landmark").length === list.length + points.length, "index = localities + stations + stops (+ named landmarks)")
  assert(searchLocalities("Don Bosco")[0]?.name === "Don Bosco Institute of Technology", "a landmark OpenStreetMap search misses is found offline")
  console.log("   ✅ search\n")

  console.log("5️⃣ A trip to and from every locality works for every profile...")
  setMultimodalRoadLegProviderForTesting(offline)
  // "--shard i/n" runs this file in every part, each on its own share of the places (scripts/test-shards.js).
  const swept: typeof list = partOf(list, process.env.COVERAGE_PART)
  const failures: string[] = []
  let plans = 0
  let slowest = 0
  for (const profile of PROFILES) {
    for (const p of swept) {
      const loc = { name: p.name, latitude: p.latitude, longitude: p.longitude }
      for (const dir of [0, 1]) {
        const t0 = Date.now()
        try {
          const plan = await planTrip({ origin: dir ? HUB : loc, destination: dir ? loc : HUB, profile, departureTime: "14:30" })
          plans++
          if (plan.rankedRoutes.length === 0) failures.push(`${profile} ${dir ? "from" : "to"} ${p.name}: no routes`)
        } catch (e) {
          failures.push(`${profile} ${dir ? "from" : "to"} ${p.name}: ${(e as Error).message.slice(0, 60)}`)
        }
        slowest = Math.max(slowest, Date.now() - t0)
      }
    }
  }
  assert(failures.length === 0, `${failures.length} failed of ${plans + failures.length}: ${failures.slice(0, 8).join(" | ")}`)
  assert(slowest < 3000, `slowest single plan ${slowest} ms (< 3000)`)
  console.log(`   ✅ ${plans} plans (${swept.length} of ${list.length} localities × 2 directions × ${PROFILES.length} profiles), slowest ${slowest} ms\n`)

  console.log("5b Locality-to-locality trips (not only via the centre)...")
  {
    let seed = 20261202
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000 }
    const pairFailures: string[] = []
    let pairPlans = 0
    const mine = new Set<number>(partOf(Array.from({ length: 160 }, (_, i) => i), process.env.COVERAGE_PART))
    for (let i = 0; i < 160; i++) {
      const a = list[Math.floor(rnd() * list.length)], b = list[Math.floor(rnd() * list.length)]
      if (a === b || !mine.has(i)) continue
      const profile = PROFILES[i % PROFILES.length]
      try {
        const plan = await planTrip({ origin: { name: a.name, latitude: a.latitude, longitude: a.longitude }, destination: { name: b.name, latitude: b.latitude, longitude: b.longitude }, profile, departureTime: i % 2 ? "08:30" : "21:00" })
        pairPlans++
        if (plan.rankedRoutes.length === 0) pairFailures.push(`${profile} ${a.name} -> ${b.name}: no routes`)
      } catch (e) { pairFailures.push(`${profile} ${a.name} -> ${b.name}: ${(e as Error).message.slice(0, 60)}`) }
    }
    assert(pairFailures.length === 0, `${pairFailures.length} locality pairs failed: ${pairFailures.slice(0, 6).join(" | ")}`)
    console.log(`   ✅ ${pairPlans} random locality pairs
`)
  }

  console.log("6️⃣ Kumbalagodu uses the new Challaghatta metro...")
  const k = { name: "Kumbalagodu", latitude: kumbalagodu!.latitude, longitude: kumbalagodu!.longitude }
  const plan = await planTrip({ origin: k, destination: HUB, profile: "wheelchair", departureTime: "14:30" })
  const first = plan.rankedRoutes[0]
  const modes = first.segments.map((s) => s.mode)
  assert(modes.includes("metro") && first.segments.some((s) => s.from?.name === "Challaghatta Metro" || s.to?.name === "Challaghatta Metro"), "wheelchair: auto to Challaghatta Metro, then metro")
  const standard = await planTrip({ origin: k, destination: HUB, profile: "standard", departureTime: "14:30" })
  assert(standard.rankedRoutes[0].segments.some((s) => s.mode === "bus" && s.from.name.startsWith("Kumbalagodu")), "standard: a real BMTC bus from the Kumbalagodu stop")
  const fast = await planTrip({ origin: k, destination: HUB, profile: "fastest", departureTime: "14:30" })
  assert(fast.rankedRoutes[0].segments.some((s) => s.mode === "metro" && s.from.name === "Challaghatta Metro"), "fastest: to Challaghatta Metro (by auto), then metro")
  console.log("   ✅ Kumbalagodu\n")

  console.log("7️⃣ TransitDNA learns from trips in the new areas (features are place-independent)...")
  {
    const samples: { deltaX: number[]; label: number }[] = []
    const areas = ["Kumbalagodu", "Bagalur", "Attibele", "Anekal", "Jigani", "Rajanukunte", "Kengeri", "Chandapura", "Sarjapur", "Hennur"]
    for (const name of areas) {
      const p = list.find((x) => x.name === name)
      if (!p) continue
      const plan = await planTrip({ origin: { name: p.name, latitude: p.latitude, longitude: p.longitude }, destination: HUB, profile: "fastest", departureTime: "09:00" })
      const routes = plan.rankedRoutes
      if (routes.length < 2) continue
      const chosen = [...routes].sort((a, b) => a.totalFare - b.totalFare)[0]   // a rider who always takes the cheapest
      const fc = extractRouteFeatures(chosen, routes).featureArray
      for (const other of routes) {
        if (other.id === chosen.id || other.totalFare === chosen.totalFare) continue
        const fo = extractRouteFeatures(other, routes).featureArray
        samples.push({ deltaX: fc.map((v, i) => v - fo[i]), label: 1 })
      }
    }
    assert(samples.length >= 5, `enough preference pairs from the new areas (got ${samples.length})`)
    const model = new PairwiseLogisticRegression()
    const before = model.getWeightsObject().cost
    const result = model.train(samples)
    assert(result.weights.cost > before, `cost weight rises after learning a cheapest-route rider (${before} -> ${result.weights.cost})`)
    assert(model.evaluateAccuracy(samples) >= 80, `pairwise accuracy on the new-area pairs ≥ 80% (got ${model.evaluateAccuracy(samples)}%)`)
    console.log(`   ✅ ${samples.length} pairs, cost weight ${before} -> ${result.weights.cost}, accuracy ${model.evaluateAccuracy(samples)}%
`)
  }

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} URBAN COVERAGE CHECKS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
