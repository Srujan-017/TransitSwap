process.env.WEATHER_SOURCE = "clear"
import { aggregateReports, applyLiveStatus, type ReportLike } from "../services/accessibilityService"
import { planTrip } from "../services/tripPlanner"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import type { NormalizedRoute } from "../types/routing"

/**
 * Judge-demo plan, phase 4 — rider reports change routes. Pure rules (no database): one report is unverified, two
 * different riders within 6 h (or an admin confirmation) make it active, reports expire after 24 h, "working again"
 * clears; an active issue switches the facility off for routing; a what-if outage does the same for one search only.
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
    const d = haversine(origin.latitude, origin.longitude, destination.latitude, destination.longitude) * 1.3
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 7), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
  },
}
const NOW = new Date(2026, 11, 7, 9, 0)
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60000)
const report = (userId: string, issueType: string, minutesAgo: number, status = "pending"): ReportLike =>
  ({ userId, stationId: "pl-12", stationName: "Majestic Metro", issueType, status, createdAt: ago(minutesAgo), updatedAt: ago(minutesAgo) })
const issueOf = (reports: ReportLike[]) => aggregateReports(reports, NOW).get("pl-12")?.issues.find((i) => i.issueType === "lift_unavailable")

async function run() {
  console.log("🧪 Running live accessibility tests (phase 4)...\n")

  console.log("1️⃣ How reports become a live status...")
  assert(issueOf([report("a", "lift_unavailable", 20)])?.state === "unverified", "one rider: unverified")
  assert(issueOf([report("a", "lift_unavailable", 20), report("a", "lift_unavailable", 10)])?.state === "unverified", "the same rider twice: still unverified")
  const two = issueOf([report("a", "lift_unavailable", 50), report("b", "lift_unavailable", 20)])
  assert(two?.state === "active" && two.reporters === 2 && two.minutesAgo === 20, "two different riders within 6 h: active (2 riders, latest 20 min ago)")
  assert(issueOf([report("a", "lift_unavailable", 600, "confirmed")])?.state === "active", "an admin-confirmed report is active on its own")
  assert(issueOf([report("a", "lift_unavailable", 7 * 60)]) === undefined, "a single report older than 6 h is dropped")
  assert(issueOf([report("a", "lift_unavailable", 25 * 60), report("b", "lift_unavailable", 25 * 60)]) === undefined, "reports older than 24 h expire")
  assert(issueOf([report("a", "lift_unavailable", 50), report("b", "lift_unavailable", 40), report("c", "working_again", 10)]) === undefined, "a later 'working again' report clears the station")
  assert(issueOf([report("c", "working_again", 60), report("a", "lift_unavailable", 30), report("b", "lift_unavailable", 20)])?.state === "active", "reports after a 'working again' count again")
  assert(issueOf([report("a", "lift_unavailable", 20, "resolved"), report("b", "lift_unavailable", 10, "rejected")]) === undefined, "resolved or rejected reports do not count")
  console.log("   ✅ rules\n")

  console.log("2️⃣ An active issue switches the facility off; unverified only warns...")
  const majestic = DEMO_ACCESSIBILITY_DATA.find((r) => r.stationId === "pl-12")!
  const active = aggregateReports([report("a", "lift_unavailable", 50), report("b", "lift_unavailable", 20)], NOW)
  const applied = applyLiveStatus(DEMO_ACCESSIBILITY_DATA, active).find((r) => r.stationId === "pl-12")!
  assert(applied.hasLift === false && /Live report: lift out of service at Majestic Metro \(2 riders, 20 min ago\)/.test(applied.liveWarnings?.[0] ?? ""), "active: hasLift = false, with a warning naming the riders and time")
  assert(majestic.hasLift !== false, "the stored dataset is not changed")
  const unverified = applyLiveStatus(DEMO_ACCESSIBILITY_DATA, aggregateReports([report("a", "lift_unavailable", 20)], NOW)).find((r) => r.stationId === "pl-12")!
  assert(unverified.hasLift === majestic.hasLift && /Unverified report/.test(unverified.liveWarnings?.[0] ?? ""), "unverified: the facility stays, a warning is added")
  const simulated = applyLiveStatus(DEMO_ACCESSIBILITY_DATA, new Map(), [{ stationId: "pl-12", issue: "lift_unavailable" }]).find((r) => r.stationId === "pl-12")!
  assert(simulated.hasLift === false && /Simulated/.test(simulated.liveWarnings?.[0] ?? ""), "a what-if outage switches the lift off and says it is simulated")
  console.log("   ✅ records\n")

  console.log("3️⃣ A what-if lift outage at Majestic reroutes stroller and wheelchair riders (no database)...")
  setMultimodalRoadLegProviderForTesting(offline)
  const trip = {
    origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 },
    destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
    departureTime: "2026-12-07T11:00",
  }
  const usesMajestic = (plan: Awaited<ReturnType<typeof planTrip>>) => plan.rankedRoutes.some((r) => r.segments.some((s) => s.from.name === "Majestic Metro" || s.to.name === "Majestic Metro"))
  const normal = await planTrip({ ...trip, profile: "stroller" })
  assert(usesMajestic(normal), "(baseline) the stroller route normally uses Majestic Metro")
  const outage = { simulate: { outages: [{ stationId: "pl-12", issue: "lift_unavailable" }] } }
  for (const profile of ["stroller", "wheelchair"] as const) {
    const plan = await planTrip({ ...trip, profile, ...outage })
    assert(!usesMajestic(plan), `${profile}: no route uses Majestic Metro while its lift is out`)
    assert(plan.excludedRoutes.some((e) => e.reasonType === "station" && /simulated/i.test(e.reason)), `${profile}: ruled-out routes say the outage is simulated`)
  }
  const senior = await planTrip({ ...trip, profile: "senior", ...outage })
  assert(senior.rankedRoutes.length >= 1, "senior: still gets a route (an escalator is enough)")
  console.log("   ✅ what-if\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} LIVE ACCESSIBILITY TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
