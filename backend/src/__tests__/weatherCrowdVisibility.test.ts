process.env.WEATHER_SOURCE = "clear"
import { planTrip } from "../services/tripPlanner"
import { levelFromLoad } from "../data/crowdData"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import type { NormalizedRoute } from "../types/routing"

/**
 * Judge-demo plan, phase 5 — weather and crowd made visible. "What the weather changed" compares the plan with the same
 * trip in clear weather (and says which rule was checked when nothing changed); every metro leg carries the day's
 * train-crowding curve from BMRCL ridership, so a different departure time visibly changes the crowd.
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
const TRIP = {
  origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 },
  destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
}

async function run() {
  console.log("🧪 Running weather and crowd visibility tests (phase 5)...\n")
  setMultimodalRoadLegProviderForTesting(offline)

  console.log("1️⃣ What the weather changed...")
  const clear = await planTrip({ ...TRIP, profile: "standard", departureTime: "2026-12-07T08:45", weather: "clear" })
  assert(!clear.weatherEffect.changed && /no weather rule applies/.test(clear.weatherEffect.summary), "clear: nothing changed, and it says no rule applied")
  assert(/300 m/.test(clear.weatherEffect.checked), "the rule that was checked is stated")
  const longestClearWalk = Math.max(...clear.rankedRoutes[0].segments.filter((s) => s.mode === "walking").map((s) => s.distanceMeters), 0)
  assert(longestClearWalk > 300, `(baseline) the clear-weather best route has a walk over 300 m (${Math.round(longestClearWalk)} m)`)
  const rain = await planTrip({ ...TRIP, profile: "standard", departureTime: "2026-12-07T08:45", weather: "rain" })
  const effect = rain.weatherEffect
  assert(effect.changed && Boolean(effect.withoutWeather) && Boolean(effect.withWeather), "rain: the best route changed, with both versions shown")
  assert(effect.withWeather!.walkingMeters < effect.withoutWeather!.walkingMeters, `rain: less walking (${effect.withWeather!.walkingMeters} m vs ${effect.withoutWeather!.walkingMeters} m)`)
  assert(/instead of .* m in clear weather/.test(effect.summary), "rain: the summary compares the walking with clear weather")
  assert(effect.withoutWeather!.walkingMeters === Math.round(clear.rankedRoutes[0].totalWalkingMeters), "the clear-weather version is the clear plan's best route")
  console.log("   ✅ weather\n")

  console.log("2️⃣ The day's crowd curve on every metro leg...")
  // (In the afternoon a quiet bus may be first for a senior, so this looks at the first route with a train.)
  const byMetro = (p: Awaited<ReturnType<typeof planTrip>>) => p.rankedRoutes.find((r) => r.segments.some((s) => s.mode === "metro"))
  for (const time of ["2026-12-07T08:45", "2026-12-07T09:15", "2026-12-07T14:30"]) {
    const plan = await planTrip({ ...TRIP, profile: "senior", departureTime: time, weather: "clear" })
    const route = byMetro(plan)
    const leg = route?.crowd?.legs?.find((l) => l.mode === "metro")
    assert(Boolean(leg) && leg!.hourlyLoads?.length === 24, `${time.slice(11)}: the metro leg has a 24-hour curve`)
    if (route && leg?.hourlyLoads) {
      let seconds = 0
      for (const s of route.segments) { if (s.id === leg.segmentId) break; seconds += s.durationSeconds }
      const hour = new Date(new Date(route.departureAt!).getTime() + seconds * 1000).getHours()
      assert(levelFromLoad(leg.hourlyLoads[hour]) === leg.level, `${time.slice(11)}: the leg's level is the curve's value at the boarding hour (${leg.level})`)
    }
  }
  const morning = await planTrip({ ...TRIP, profile: "senior", departureTime: "2026-12-07T09:15", weather: "clear" })
  const afternoon = await planTrip({ ...TRIP, profile: "senior", departureTime: "2026-12-07T14:30", weather: "clear" })
  const levelOf = (p: typeof morning) => byMetro(p)?.crowd?.legs?.find((l) => l.mode === "metro")?.level
  assert(levelOf(morning) !== "LOW" && levelOf(afternoon) === "LOW", `leaving later changes the crowd (09:15 ${levelOf(morning)}, 14:30 ${levelOf(afternoon)})`)
  console.log("   ✅ crowd\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} WEATHER/CROWD VISIBILITY TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
