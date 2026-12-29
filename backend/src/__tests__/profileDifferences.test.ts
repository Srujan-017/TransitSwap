process.env.WEATHER_SOURCE = "clear"
import { compareProfiles, planTrip } from "../services/tripPlanner"
import {
  ACCESSIBLE_CAB_FARE, CAB_FARE, PROFILE_POLICIES, applyProfileTiming, describePolicy, seatLikelihood, stationNeedVerdict,
} from "../services/profilePolicy"
import { accessibilityService } from "../services/accessibilityService"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import type { MultimodalRoute, RouteSegment } from "../types/multimodal"
import type { CheckedAccessibilityStation } from "../types/intelligence"
import type { NormalizedRoute } from "../types/routing"

/**
 * Judge-demo plan, phase 3 — the accessibility profiles really differ (the no-bus rule for wheelchair, pregnant and
 * stroller riders is kept): own walking pace, extra minutes at every change, lift / step-free / no-stairs station needs,
 * packed trains never for pregnant and stroller riders, seats, changes, and the first/last mile by
 * auto, app cab or wheelchair-accessible cab. And one trip can be compared across all ten profiles.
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
const seg = (mode: RouteSegment["mode"], from: string, to: string, distanceMeters: number, durationSeconds: number, estimatedFare: number, extra: Partial<RouteSegment> = {}): RouteSegment => ({
  id: `${mode}-${from}`, mode, from: { name: from, latitude: 12.9, longitude: 77.5 }, to: { name: to, latitude: 12.9, longitude: 77.5 },
  distanceMeters, durationSeconds, estimatedFare, instruction: mode === "auto" ? `Take Auto from ${from} to ${to}` : `${mode} ${from} -> ${to}`,
  geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.5, 12.9]] }, ...extra,
})
const routeOf = (segments: RouteSegment[]): MultimodalRoute => ({
  id: "r", label: "BALANCED", labelDisplay: "", labelColor: "", segments, modes: [...new Set(segments.map((s) => s.mode))], summary: "Walk > Auto > Metro",
  totalDistanceMeters: segments.reduce((n, s) => n + s.distanceMeters, 0), totalDurationSeconds: segments.reduce((n, s) => n + s.durationSeconds, 0),
  totalWalkingMeters: segments.filter((s) => s.mode === "walking").reduce((n, s) => n + s.distanceMeters, 0), totalFare: segments.reduce((n, s) => n + s.estimatedFare, 0),
  transferCount: 1, isDemoData: true,
})
const station = (stationId: string, stationName: string, f: Partial<CheckedAccessibilityStation>): CheckedAccessibilityStation =>
  ({ stationId, stationName, status: "accessible", warnings: [], ...f })
const P = (name: string, latitude: number, longitude: number) => ({ name, latitude, longitude })
const DBIT = P("Don Bosco Institute of Technology", 12.88226, 77.44494)
const MAJESTIC = P("Majestic", 12.9767, 77.5713)
const MG_ROAD = P("MG Road", 12.9757, 77.6079)
const SILK_BOARD = P("Silk Board", 12.9172, 77.6232)
const WHEN = "2026-12-07T08:45"

async function run() {
  console.log("🧪 Running profile-difference tests (phase 3)...\n")

  console.log("1️⃣ Each rider travels the same route differently (pace, change buffer, vehicle)...")
  const base = routeOf([
    seg("walking", "Home", "Stop", 650, 500, 0),
    seg("auto", "Stop", "Challaghatta Metro", 3200, 460, 78),
    seg("metro", "Challaghatta Metro", "Majestic Metro", 18000, 1500, 70, { transitDetails: { lineName: "Purple Line", lineColor: "#7c3aed", stopCount: 16, stops: ["Challaghatta Metro", "Kengeri Metro"], waitMinutes: 5 } }),
    seg("walking", "Majestic Metro", "Office", 300, 230, 0),
  ])
  const senior = applyProfileTiming(base, PROFILE_POLICIES.senior)
  assert(senior.segments[0].durationSeconds === Math.round(500 * 1.3 / 0.9), `senior walks at 0.9 m/s (${senior.segments[0].durationSeconds} s for 650 m)`)
  assert(senior.segments[2].durationSeconds === 1500 + 3 * 60, "senior gets 3 extra minutes at the change to the metro")
  assert(senior.totalDurationSeconds === senior.segments.reduce((n, s) => n + s.durationSeconds, 0), "totals are recomputed")
  assert(senior.segments[1].vehicle === "auto" && senior.segments[1].estimatedFare === 78, "senior's first mile stays an auto")
  const wheelchair = applyProfileTiming(base, PROFILE_POLICIES.wheelchair)
  const cab = wheelchair.segments[1]
  assert(cab.vehicle === "accessible_cab" && cab.instruction.startsWith("Take an accessible cab"), "wheelchair: the first mile is a wheelchair-accessible cab")
  assert(cab.estimatedFare === Math.round(ACCESSIBLE_CAB_FARE.base + 3.2 * ACCESSIBLE_CAB_FARE.perKm), `accessible cab fare is the assumed tariff (Rs ${cab.estimatedFare})`)
  assert(cab.durationSeconds === 460 + ACCESSIBLE_CAB_FARE.bookingWaitMin * 60, "the accessible cab includes its booking wait")
  const pregnant = applyProfileTiming(base, PROFILE_POLICIES.pregnant)
  assert(pregnant.segments[1].vehicle === "cab" && pregnant.segments[1].estimatedFare === Math.round(CAB_FARE.base + 3.2 * CAB_FARE.perKm), "pregnant: a 3.2 km first mile is an app cab")
  const shortAuto = applyProfileTiming(routeOf([seg("auto", "A", "B", 1200, 200, 40)]), PROFILE_POLICIES.pregnant)
  assert(shortAuto.segments[0].vehicle === "auto", "pregnant: a 1.2 km leg stays an auto (cab only over 3 km)")
  assert(base.segments[1].vehicle === undefined && base.totalFare === 148, "the original route is not modified")
  console.log("   ✅ timing\n")

  console.log("2️⃣ Station needs: step-free, lift, no stairs-only...")
  const noLift = [station("pl-12", "Majestic Metro", { hasLift: false, hasEscalator: true, stepFreeEntrance: true, stepFreePlatform: true })]
  const stroller = stationNeedVerdict(noLift, PROFILE_POLICIES.stroller)
  assert(stroller.blocked && /lift/.test(stroller.reason ?? ""), "stroller: a station without a lift is ruled out (escalators are unsafe with strollers)")
  assert(!stationNeedVerdict(noLift, PROFILE_POLICIES.senior).blocked, "senior: an escalator is enough")
  assert(stationNeedVerdict(noLift, PROFILE_POLICIES.wheelchair).blocked, "wheelchair: no lift means not step-free")
  assert(stationNeedVerdict(noLift, PROFILE_POLICIES.reduced_mobility).penalty === 1, "reduced mobility: escalator-only ranks lower but is not ruled out")
  const stairsOnly = [station("pl-12", "Majestic Metro", { hasLift: false, hasEscalator: false })]
  assert(stationNeedVerdict(stairsOnly, PROFILE_POLICIES.luggage).blocked, "luggage: a stairs-only station is ruled out")
  const unknown = [station("pl-12", "Majestic Metro", { hasLift: null, hasEscalator: null, stepFreeEntrance: null, stepFreePlatform: null })]
  assert(!stationNeedVerdict(unknown, PROFILE_POLICIES.wheelchair).blocked && stationNeedVerdict(unknown, PROFILE_POLICIES.wheelchair).penalty === 1, "unknown facilities rank lower instead of being ruled out (OpenTripPlanner approach)")
  assert(stationNeedVerdict([station("b-03", "Bus stop", { hasLift: false })], PROFILE_POLICIES.stroller).blocked === false, "bus stops have no lifts to check")
  const withLifts = stationNeedVerdict([station("pl-23", "Challaghatta Metro", { hasLift: true, stepFreeEntrance: true, stepFreePlatform: true })], PROFILE_POLICIES.wheelchair)
  assert(withLifts.facts[0] === "lift at Challaghatta", "facts name the stations with lifts")
  console.log("   ✅ stations\n")

  console.log("3️⃣ Seats: boarding where a line starts...")
  const seat = seatLikelihood(base, new Date(2026, 11, 7, 8, 45))
  assert(seat.likely && /Challaghatta/.test(seat.reason ?? "") && /starts/.test(seat.reason ?? ""), "boarding at Challaghatta (Purple Line start) makes a seat likely")
  assert(describePolicy(PROFILE_POLICIES.senior).some((r) => /seat/.test(r)) && !describePolicy(PROFILE_POLICIES.luggage).some((r) => /seat/.test(r)), "only seat-preferring profiles list the seat rule")
  console.log("   ✅ seats\n")

  setMultimodalRoadLegProviderForTesting(offline)
  console.log("4️⃣ The rules shape real plans (Don Bosco Institute of Technology -> Majestic, 08:45)...")
  const wc = await planTrip({ origin: DBIT, destination: MAJESTIC, profile: "wheelchair", departureTime: WHEN })
  const autoLegs = wc.rankedRoutes.flatMap((r) => r.segments.filter((s) => s.mode === "auto"))
  assert(autoLegs.length > 0 && autoLegs.every((s) => s.vehicle === "accessible_cab"), "wheelchair: every first/last-mile leg is an accessible cab")
  assert(wc.profileRules.some((r) => /step-free/.test(r)) && wc.profileRules.length >= 6, "wheelchair: the plan lists its rules")
  assert(wc.rankedRoutes.every((r) => !r.segments.some((s) => s.mode === "bus")), "wheelchair: no bus (rule kept)")
  const lug = await planTrip({ origin: DBIT, destination: MAJESTIC, profile: "luggage", departureTime: WHEN })
  const byRoad = lug.rankedRoutes.filter((r) => r.segments.every((s) => s.mode === "auto")).map((r) => r.segments[0].vehicle)
  assert(byRoad.join() === "auto,cab", `luggage: the ride by road is offered by auto and by cab (${byRoad.join()})`)
  for (const profile of ["pregnant", "stroller"] as const) {
    const plan = await planTrip({ origin: DBIT, destination: MAJESTIC, profile, departureTime: WHEN })
    assert(plan.rankedRoutes.every((r) => !r.crowd?.legs?.some((l) => l.mode === "metro" && l.level === "HIGH")), `${profile}: no packed train`)
  }
  const senior2 = await planTrip({ origin: DBIT, destination: MAJESTIC, profile: "senior", departureTime: WHEN })
  assert(Boolean(senior2.rankedRoutes[0].profileInsights) && senior2.rankedRoutes[0].profileInsights!.walkSpeedMps === 0.9, "senior: the chosen route carries its profile insights")
  assert((senior2.rankedRoutes[0].profileFit?.reasons ?? []).some((r) => /Seat likely/.test(r)), "senior: the explanation says a seat is likely (boards where the Purple Line starts)")
  const general = await planTrip({ origin: DBIT, destination: MAJESTIC, profile: "fastest", departureTime: WHEN })
  assert(general.profileRules.length >= 1 && /quickest/i.test(general.profileRules[0]), "general profiles list their rules too")

  // An admin records Majestic's lift as out of order: a stroller route must avoid Majestic.
  const realList = accessibilityService.listStations
  accessibilityService.listStations = async () => DEMO_ACCESSIBILITY_DATA.map((r) => (r.stationId === "pl-12" ? { ...r, hasLift: false } : r))
  try {
    const st = await planTrip({ origin: DBIT, destination: MAJESTIC, profile: "stroller", departureTime: WHEN })
    assert(st.rankedRoutes.every((r) => r.segments.every((s) => s.from.name !== "Majestic Metro" && s.to.name !== "Majestic Metro")), "stroller: no route uses Majestic Metro when its lift is out")
    assert(st.excludedRoutes.some((e) => e.reasonType === "station" && /lift/.test(e.reason)), "stroller: the ruled-out routes say why (no lift)")
  } finally {
    accessibilityService.listStations = realList
  }
  console.log("   ✅ plans\n")

  console.log("5️⃣ Same trip, every profile...")
  const t0 = Date.now()
  const cmp = await compareProfiles({ origin: DBIT, destination: MAJESTIC, departureTime: WHEN })
  assert(cmp.rows.length === 10 && cmp.rows.every((r) => r.best && !r.error), "ten profiles, each with a best route")
  assert(cmp.distinctBestRoutes >= 4, `at least 4 different best routes (got ${cmp.distinctBestRoutes})`)
  assert(cmp.rows[0].profile === "standard" && cmp.rows[0].differsFromStandard.length === 0, "Standard is the reference")
  assert(cmp.rows.slice(1).every((r) => r.differsFromStandard.length >= 1), "every other profile says how it differs from Standard (or why it is the same)")
  assert(cmp.rows.every((r) => r.rules.length >= 1), "every row lists the rules it was planned with")
  assert(cmp.rows.find((r) => r.profile === "wheelchair")!.differsFromStandard.some((d) => /No bus/.test(d)), "wheelchair explains the missing bus")
  assert(cmp.rows.find((r) => r.profile === "wheelchair")!.best!.legs.some((l) => l.startsWith("Accessible cab")), "wheelchair's legs name the accessible cab")
  assert(Date.now() - t0 < 20000, `comparison runs in reasonable time (${Date.now() - t0} ms)`)
  console.log(`   ✅ ${cmp.distinctBestRoutes} different best routes across 10 profiles\n`)

  console.log("6️⃣ The differences are explained by the rules that made them...")
  const linesOf = (comparison: typeof cmp, profile: string) => comparison.rows.find((r) => r.profile === profile)!.differsFromStandard
  const morning = await compareProfiles({ origin: DBIT, destination: MAJESTIC, departureTime: "2026-12-28T08:45", weather: "clear" })
  const evening = await compareProfiles({ origin: MG_ROAD, destination: MAJESTIC, departureTime: "2026-12-28T18:30", weather: "clear" })
  const afternoon = await compareProfiles({ origin: SILK_BOARD, destination: MAJESTIC, departureTime: "2026-12-28T14:30", weather: "clear" })
  for (const [name, comparison] of Object.entries({ morning, evening, afternoon })) {
    for (const row of comparison.rows.slice(1)) {
      const lines = row.differsFromStandard
      const byRoad = row.best!.legs.every((leg) => /^(Auto|Cab|Accessible cab|Walk) /.test(leg))
      assert(lines.length >= 1 && lines.length <= 5 && new Set(lines).size === lines.length, `${name}, ${row.label}: one to five lines (${lines.length})`)
      assert(lines.some((l) => /^Listed first because |^The only option/.test(l)), `${name}, ${row.label}: says why its first route is first`)
      assert(!byRoad || lines.every((l) => !/first\/last mile/.test(l)), `${name}, ${row.label}: a ride all the way is not called a first or last mile (${lines.join(" / ")})`)
      assert(!byRoad || (lines.every((l) => !/crowd instead of/.test(l)) && row.best!.crowdLevel === undefined), `${name}, ${row.label}: a ride by road has no crowd to compare`)
    }
  }
  assert(linesOf(morning, "fastest").includes("Listed first because it is the quickest option."), "fastest: because it is the quickest")
  assert(linesOf(morning, "cheapest").includes("Listed first because it has the lowest fare."), "cheapest: because it has the lowest fare")
  const seniorBus = linesOf(morning, "senior").find((l) => /^No bus: /.test(l)) ?? ""
  assert(/bus 226-NA is HIGH crowd/.test(seniorBus), `senior, morning: names the bus and what is wrong with it ("${seniorBus}")`)
  assert(linesOf(evening, "senior").some((l) => /^An auto all the way \([\d.]+ km\)\.$/.test(l)) && linesOf(evening, "wheelchair").some((l) => /^A wheelchair-accessible cab all the way \(/.test(l)), `evening: a ride all the way (${linesOf(evening, "senior").join(" / ")})`)
  assert(linesOf(evening, "senior").some((l) => /the metro is very crowded at that time: \d+% full/.test(l)), "evening: the senior's auto is first because the train is packed")
  assert(linesOf(afternoon, "reduced_mobility").includes("No bus: the bus stop at Kempegowda Bus Station(Majestic/KBS) is marked not accessible."), `afternoon, reduced mobility: the bus is quiet, it is the stop that is the problem (${linesOf(afternoon, "reduced_mobility").join(" / ")})`)
  const shortTrip = { origin: P("Koramangala", 12.9352, 77.6245), destination: P("Indiranagar", 12.9719, 77.6412), departureTime: "2026-12-28T14:30", weather: "clear" as const }
  const listed = await planTrip({ ...shortTrip, profile: "senior" })
  const short = await compareProfiles(shortTrip)
  if (assert(short.rows[0].best!.legs.some((l) => l.startsWith("Bus")) && !listed.rankedRoutes[0].modes.includes("bus") && listed.rankedRoutes.some((r) => r.modes.includes("bus")), "(sanity) Standard takes a bus here, and the senior has one on the list, but not first")) {
    const lines = linesOf(short, "senior")
    assert(lines.every((l) => !/^No bus/.test(l)) && lines.some((l) => /^Listed first because the bus /.test(l)), `a bus that is on the list is not called missing: the reason says why it is not first (${lines.join(" / ")})`)
  }
  assert(linesOf(afternoon, "stroller").includes("No bus: buses are never suggested for a rider with a stroller."), "stroller: never a bus")
  console.log("   ✅ reasons\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} PROFILE-DIFFERENCE TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
