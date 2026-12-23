process.env.WEATHER_SOURCE = process.env.WEATHER_SOURCE || "clear"
import request from "supertest"
import app from "../app"
import { planTrip } from "../services/tripPlanner"
import { setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import type { RoadLegProvider } from "../services/multimodalService"
import { FLOOD_SPOTS, FLOOD_DELAY_MIN, applyMonsoon, floodHitsForRoute, pathPassesNear, type ReportedFlood } from "../services/floodService"
import { aggregateFloodReports, FLOOD_REPORT_LIFETIME_MS, type FloodReportLike } from "../services/floodReportService"
import type { MultimodalRoute } from "../types/multimodal"

/**
 * Monsoon mode (5-day plan, phase 5): BBMP's flood-vulnerable places, used in rain, and riders' live flood reports, used
 * always. Checks the data, the report trust rules (one rider = warning, two = active, 3 hours, "water has gone"), the
 * route rules (avoid when another route avoids; delay; never leave a trip without an answer) and the planner.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const offline = { async getRoute() { throw new Error("offline") } } as unknown as RoadLegProvider
const seg = (mode: string, from: [number, number], to: [number, number], extra: Record<string, unknown> = {}) => ({
  id: `${mode}-${from}-${to}`, mode, from: { name: "A", latitude: from[1], longitude: from[0] }, to: { name: "B", latitude: to[1], longitude: to[0] },
  distanceMeters: 1000, durationSeconds: 600, estimatedFare: 0, instruction: "", geometry: { type: "LineString", coordinates: [from, to] }, ...extra,
}) as unknown as MultimodalRoute["segments"][number]
const route = (id: string, segments: MultimodalRoute["segments"]) => ({ id, segments, totalDurationSeconds: segments.reduce((n, s) => n + s.durationSeconds, 0), totalFare: 0, totalWalkingMeters: 0 }) as unknown as MultimodalRoute

async function run() {
  console.log("🧪 Running Monsoon mode tests...\n")

  console.log("1️⃣ The data: BBMP's list of flood-vulnerable places...")
  const severe = FLOOD_SPOTS.filter((s) => s.severity === "severe")
  assert(FLOOD_SPOTS.length >= 150, `at least 150 spots (got ${FLOOD_SPOTS.length})`)
  assert(severe.length === 58, `58 severely vulnerable places, as Citizen Matters reported (got ${severe.length})`)
  assert(FLOOD_SPOTS.every((s) => s.latitude > 12.7 && s.latitude < 13.3 && s.longitude > 77.3 && s.longitude < 77.9), "every spot is inside Bengaluru")
  assert(FLOOD_SPOTS.every((s) => s.radiusM >= 50 && s.radiusM <= 500 && s.name.length > 2), "every spot has a name and a sane radius")
  assert(FLOOD_SPOTS.some((s) => /silk board/i.test(s.name)), "Silk Board junction is on the list")
  console.log("   ✅ data\n")

  console.log("2️⃣ Geometry: a path passes near a spot...")
  const line: Array<[number, number]> = [[77.60, 12.90], [77.62, 12.90]]
  assert(pathPassesNear(line, 12.9005, 77.61, 100), "50 m from the middle of the path: near")
  assert(!pathPassesNear(line, 12.91, 77.61, 100), "1.1 km away: not near")
  assert(pathPassesNear(line, 12.9, 77.6, 10), "at the path's own end: near")
  console.log("   ✅ geometry\n")

  console.log("3️⃣ Riders' reports: one rider warns, two make it active, 3 hours, and 'the water has gone'...")
  const now = new Date("2026-12-23T15:00:00")
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60000)
  const rep = (userId: string, minAgo: number, over: Partial<FloodReportLike> = {}): FloodReportLike => ({ userId, latitude: 12.95, longitude: 77.6, placeName: "Test underpass", status: "flooded", reportedAt: at(minAgo), ...over })
  const one = aggregateFloodReports([rep("a", 10)], now)
  assert(one.length === 1 && one[0].state === "unverified" && one[0].reporters === 1, "one rider: a warning (unverified)")
  const two = aggregateFloodReports([rep("a", 20), rep("b", 5, { latitude: 12.9505 })], now)
  assert(two.length === 1 && two[0].state === "active" && two[0].reporters === 2, "two different riders 50 m apart: one active flooded place")
  assert(aggregateFloodReports([rep("a", 20), rep("a", 5)], now)[0].state === "unverified", "the same rider twice is still one rider")
  assert(aggregateFloodReports([rep("a", 10, { byAdmin: true })], now)[0].state === "active", "an admin's report is active at once")
  assert(aggregateFloodReports([rep("a", FLOOD_REPORT_LIFETIME_MS / 60000 + 5)], now).length === 0, "a report older than 3 hours is ignored")
  assert(aggregateFloodReports([rep("a", 30), rep("b", 25), rep("c", 5, { status: "cleared" })], now).length === 0, "'the water has gone' clears it")
  assert(aggregateFloodReports([rep("a", 30), rep("c", 20, { status: "cleared" }), rep("d", 5)], now)[0].state === "unverified", "a report after the all-clear starts again")
  assert(aggregateFloodReports([rep("a", 10, { latitude: 12.99 }), rep("b", 5)], now).length === 2, "reports 4 km apart are two places")
  const nearKnown = FLOOD_SPOTS[0]
  assert(aggregateFloodReports([rep("a", 5, { latitude: nearKnown.latitude, longitude: nearKnown.longitude, placeName: "x" })], now)[0].name === nearKnown.name, "a report at a known spot is named after it")
  console.log("   ✅ reports\n")

  console.log("4️⃣ Route rules...")
  const spot = severe[0]
  const near: [number, number] = [spot.longitude, spot.latitude]
  const far: [number, number] = [spot.longitude + 0.2, spot.latitude + 0.2]
  const through = route("through", [seg("walking", [near[0] - 0.001, near[1]], [near[0] + 0.001, near[1]]), seg("metro", far, [far[0] + 0.05, far[1]])])
  const around = route("around", [seg("walking", far, [far[0] + 0.001, far[1]])])
  assert(floodHitsForRoute(through, false).length === 0, "known spots only matter when it is raining")
  assert(floodHitsForRoute(through, true).some((h) => h.spotId === spot.id && h.kind === "known_spot"), "in rain, the walk through the spot is flagged")
  assert(floodHitsForRoute(route("metro-only", [seg("metro", near, [near[0] + 0.01, near[1]])]), true).length === 0, "a metro leg is never flooded")
  const dry = applyMonsoon([through, around], false, [])
  assert(dry.report.active === false && dry.routes.length === 2, "dry weather, no reports: nothing changes")
  const wet = applyMonsoon([through, around], true, [])
  assert(wet.routes.length === 1 && wet.routes[0].id === "around", "rain: the walk through a severe spot is dropped when another route avoids it")
  assert(wet.report.avoided.some((a) => a.name === spot.name) && /avoided 1/.test(wet.report.summary), `the plan names what it avoided ("${wet.report.summary}")`)
  const only = applyMonsoon([through], true, [])
  assert(only.routes.length === 1 && Boolean(only.report.note), "never leaves a trip without an answer: it keeps the route and says so")
  const busThrough = route("bus", [seg("bus", [near[0] - 0.001, near[1]], [near[0] + 0.001, near[1]], { transitDetails: { routeNumber: "1" } })])
  const slowed = applyMonsoon([busThrough], true, [])
  assert(slowed.routes[0].totalDurationSeconds === busThrough.totalDurationSeconds + FLOOD_DELAY_MIN * 60, `a bus through a severe spot in rain loses ${FLOOD_DELAY_MIN} min`)
  const reports: ReportedFlood[] = [{ id: "fr-1", name: "Rider-reported underpass", latitude: far[1], longitude: far[0], radiusM: 200, state: "active", reporters: 2, lastReportAt: now.toISOString() }]
  const viaReport = route("via-report", [seg("bus", [far[0] - 0.001, far[1]], [far[0] + 0.001, far[1]], { transitDetails: { routeNumber: "2" } })])
  const reported = applyMonsoon([viaReport, route("other", [seg("walking", near, [near[0] + 0.0005, near[1]])])], false, reports)
  assert(reported.report.active && !reported.report.raining, "an active report switches Monsoon mode on even when it is not raining")
  assert(reported.routes.length === 1 && reported.routes[0].id === "other", "a confirmed flood is avoided whatever the forecast says")
  const unverified = applyMonsoon([viaReport], false, [{ ...reports[0], state: "unverified", reporters: 1 }])
  assert(unverified.routes.length === 1 && (unverified.routes[0] as { floodWarnings?: unknown[] }).floodWarnings?.length === 1, "an unconfirmed report only warns")
  console.log("   ✅ routes\n")

  console.log("5️⃣ The planner: Silk Board Junction -> Majestic in clear weather and in heavy rain...")
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    const trip = { origin: { name: "Silk Board Junction", latitude: 12.9172, longitude: 77.6232 }, destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }, profile: "standard" as const, departureTime: "2026-12-23T08:45" }
    const clear = await planTrip({ ...trip, weather: "clear" })
    assert(clear.monsoon === undefined && clear.rankedRoutes.every((r) => !r.floodWarnings?.length), "clear weather: no Monsoon mode")
    const rain = await planTrip({ ...trip, weather: "heavy_rain" })
    assert(Boolean(rain.monsoon?.active) && rain.monsoon!.raining, "heavy rain: Monsoon mode is on")
    assert(rain.rankedRoutes.some((r) => r.floodWarnings?.some((w) => /silk board/i.test(w.name))), "a route is flagged at the Silk Board flooding spot")
    assert(rain.monsoon!.markers.length > 0 && rain.monsoon!.markers.every((m) => typeof m.latitude === "number"), "flooding spots come back to draw on the map")
    assert(/Monsoon mode/.test(rain.monsoon!.summary), `one line for the banner ("${rain.monsoon!.summary}")`)
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ planner\n")

  console.log("6️⃣ The API: open status, signed-in reports...")
  const status = await request(app).get("/api/flood/status")
  assert(status.status === 200 && status.body.data.knownSpots.length === FLOOD_SPOTS.length && Array.isArray(status.body.data.reports), `guests can read the flood status (got ${status.status})`)
  assert(/BBMP/.test(status.body.data.source), "and it names its source")
  const noAuth = await request(app).post("/api/flood/report").send({ latitude: 12.95, longitude: 77.6 })
  assert(noAuth.status === 401, `reporting needs an account (got ${noAuth.status})`)
  console.log("   ✅ API\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} MONSOON MODE TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
