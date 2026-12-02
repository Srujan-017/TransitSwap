process.env.WEATHER_SOURCE = "clear"
import { planTrip, STANDARD_AUTO_MIN_SAVING_S, COMFORT_MAX_SLOWDOWN } from "../services/tripPlanner"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import type { NormalizedRoute } from "../types/routing"
import type { RouteSegment } from "../types/multimodal"

/**
 * Phase 1 of the judge-demo plan — each general profile keeps its promise, and transfers are counted honestly.
 *  - fastest really puts the quickest option first (it could not even see auto -> metro before);
 *  - cheapest puts the lowest fare first; comfort never picks something 1.5x slower than the quickest;
 *  - standard stays bus/metro-first and adds at most one clearly-labelled "faster with an auto" option;
 *  - changing to another bus route or metro line is a transfer, and no route rides one bus route in two legs;
 *  - a trip that ends exactly at a station ends there (it used to ride past and take an auto back).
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
const P = (name: string, latitude: number, longitude: number) => ({ name, latitude, longitude })
const DBIT = P("Don Bosco Institute of Technology", 12.88226, 77.44494)
const MAJESTIC = P("Majestic", 12.9767, 77.5713)
const TRIPS = [
  { id: "DBIT -> Majestic", from: DBIT, to: MAJESTIC },
  { id: "Indiranagar -> Jayanagar", from: P("Indiranagar", 12.9784, 77.6408), to: P("Jayanagar", 12.9293, 77.583) },
  { id: "Hebbal -> Electronic City", from: P("Hebbal", 13.0358, 77.597), to: P("Electronic City", 12.8452, 77.6602) },
  { id: "Yelahanka -> Koramangala", from: P("Yelahanka", 13.1007, 77.5963), to: P("Koramangala", 12.9352, 77.6245) },
  { id: "Kengeri -> Whitefield", from: P("Kengeri", 12.9077, 77.4826), to: P("Whitefield", 12.9698, 77.75) },
]
const WHEN = "2026-12-07T08:45"
const rides = (segments: RouteSegment[]) => segments.filter((s) => s.mode !== "walking")
const usesAuto = (segments: RouteSegment[]) => segments.some((s) => s.mode === "auto")
const signature = (segments: RouteSegment[]) => segments.map((s) => `${s.mode}:${s.from.name}>${s.to.name}`).join("|")

async function run() {
  console.log("🧪 Running profile-objective tests (Phase 1)...\n")
  setMultimodalRoadLegProviderForTesting(offline)

  console.log("1️⃣ Transfers are counted per vehicle; no route rides one bus route in two legs...")
  for (const trip of TRIPS) {
    for (const profile of ["standard", "fastest", "cheapest", "comfort"] as const) {
      const plan = await planTrip({ origin: trip.from, destination: trip.to, profile, departureTime: WHEN })
      for (const route of plan.rankedRoutes) {
        const legs = rides(route.segments)
        for (let i = 1; i < legs.length; i++) {
          const a = legs[i - 1], b = legs[i]
          if (a.mode === "bus" && b.mode === "bus") {
            assert(a.transitDetails?.routeId !== b.transitDetails?.routeId, `${trip.id}/${profile}: two legs on bus ${a.transitDetails?.routeNumber} in a row`)
          }
        }
        // At least one change between consecutive vehicles (bus route, metro line, or mode).
        let minChanges = 0
        for (let i = 1; i < legs.length; i++) {
          const key = (s: RouteSegment) => (s.mode === "bus" ? `bus:${s.transitDetails?.routeId}` : s.mode === "metro" ? `metro:${s.transitDetails?.lineName?.split(" + ")[0]}` : s.mode)
          if (key(legs[i]) !== key(legs[i - 1])) minChanges++
        }
        assert(route.transferCount >= minChanges, `${trip.id}/${profile}: transferCount ${route.transferCount} < ${minChanges} vehicle changes`)
      }
    }
  }
  console.log("   ✅ transfers\n")

  console.log("2️⃣ Each profile keeps its promise...")
  for (const trip of TRIPS) {
    const fastest = await planTrip({ origin: trip.from, destination: trip.to, profile: "fastest", departureTime: WHEN })
    const quickest = Math.min(...fastest.rankedRoutes.map((r) => r.totalDurationSeconds))
    assert(fastest.rankedRoutes[0].totalDurationSeconds - quickest <= 60, `${trip.id}: fastest's first option is the quickest (within a minute)`)

    const cheapest = await planTrip({ origin: trip.from, destination: trip.to, profile: "cheapest", departureTime: WHEN })
    const lowest = Math.min(...cheapest.rankedRoutes.map((r) => r.totalFare))
    assert(cheapest.rankedRoutes[0].totalFare - lowest <= 5, `${trip.id}: cheapest's first option has the lowest fare (within Rs 5)`)
    assert(cheapest.rankedRoutes.length <= 4, `${trip.id}: cheapest shows at most 4 options`)

    const comfort = await planTrip({ origin: trip.from, destination: trip.to, profile: "comfort", departureTime: WHEN })
    const comfortQuickest = Math.min(...comfort.rankedRoutes.map((r) => r.totalDurationSeconds))
    assert(comfort.rankedRoutes.every((r) => r.totalDurationSeconds <= comfortQuickest * COMFORT_MAX_SLOWDOWN), `${trip.id}: comfort never shows an option 1.5x slower than the quickest`)

    const standard = await planTrip({ origin: trip.from, destination: trip.to, profile: "standard", departureTime: WHEN })
    const autoIdx = standard.rankedRoutes.map((r) => usesAuto(r.segments))
    const firstAuto = autoIdx.indexOf(true)
    assert(autoIdx.filter(Boolean).length <= 1 || autoIdx.every(Boolean), `${trip.id}: standard shows at most one auto option`)
    if (firstAuto !== -1 && !autoIdx.every(Boolean)) {
      assert(autoIdx.slice(firstAuto).every(Boolean), `${trip.id}: standard lists bus/metro options before the auto option`)
      const auto = standard.rankedRoutes[firstAuto]
      const bestTransit = Math.min(...standard.rankedRoutes.filter((r) => !usesAuto(r.segments)).map((r) => r.totalDurationSeconds))
      assert(bestTransit - auto.totalDurationSeconds >= STANDARD_AUTO_MIN_SAVING_S, `${trip.id}: the auto option saves at least 10 minutes`)
      assert(/Faster with an auto: saves \d+ min for Rs \d+ more/.test(auto.whyRecommended?.[0] ?? ""), `${trip.id}: the auto option says what it saves and costs`)
    }
  }
  console.log("   ✅ promises\n")

  console.log("3️⃣ Profiles give different answers for the college trip (DBIT -> Majestic)...")
  const tops: Record<string, string> = {}
  for (const profile of ["standard", "fastest", "cheapest", "comfort"] as const) {
    const plan = await planTrip({ origin: DBIT, destination: MAJESTIC, profile, departureTime: WHEN })
    tops[profile] = signature(plan.rankedRoutes[0].segments)
  }
  assert(tops.standard !== tops.fastest, "standard and fastest differ")
  assert(tops.fastest !== tops.cheapest, "fastest and cheapest differ")
  assert(new Set(Object.values(tops)).size >= 3, `at least 3 different best routes across 4 profiles (got ${new Set(Object.values(tops)).size})`)
  const fastestDbit = await planTrip({ origin: DBIT, destination: MAJESTIC, profile: "fastest", departureTime: WHEN })
  assert(fastestDbit.rankedRoutes[0].segments.some((s) => s.mode === "auto") && fastestDbit.rankedRoutes[0].segments.some((s) => s.mode === "metro"), "fastest from the college is auto -> Challaghatta metro")
  console.log("   ✅ different answers\n")

  console.log("4️⃣ A trip that ends exactly at a station ends there...")
  const ec = await planTrip({ origin: P("Hebbal", 13.0358, 77.597), destination: P("Electronic City Metro", 12.8452, 77.6602), profile: "cheapest", departureTime: WHEN })
  assert(ec.rankedRoutes.every((r) => r.segments.every((s) => s.to.name !== "Bommasandra Metro")), "no route rides past Electronic City to Bommasandra and back")
  console.log("   ✅ station endpoints\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} PROFILE-OBJECTIVE TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
