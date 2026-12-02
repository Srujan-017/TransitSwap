import { ROAD_SPEED_KMH_BY_HOUR, roadSpeedMps, trafficAdjustedSeconds } from "../services/roadTraffic"
import { multimodalService, setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import type { RoadLegProvider } from "../services/multimodalService"

/**
 * Autos and cabs at Bengaluru's real road speeds. Bug found on the live site: the road router's empty-road times made
 * Don Bosco Institute of Technology → Majestic (20.9 km) a 23-minute auto ride at 08:45, so a door-to-door auto beat
 * every bus and metro option and all six accessibility profiles showed the same auto. Offline tests never saw it
 * because without the router autos already used a city speed.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00`)
const R = 6371000
const haversine = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180
  const dLng = ((b.longitude - a.longitude) * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.latitude * Math.PI) / 180) * Math.cos((b.latitude * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// A road router that answers like OSRM does: road distance about 1.3 x straight line, cars at an empty-road 55 km/h.
const freeFlowRouter = {
  async getRoute({ origin, destination, mode }: { origin: { latitude: number; longitude: number }; destination: { latitude: number; longitude: number }; mode: string }) {
    const distanceMeters = haversine(origin, destination) * 1.3
    const speed = mode === "driving" ? 55 / 3.6 : 1.4
    return [{ id: "free-flow", provider: "test", legs: [], distanceMeters, durationSeconds: distanceMeters / speed, geometry: { type: "LineString" as const, coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] }, mode }]
  },
} as unknown as RoadLegProvider

async function run() {
  console.log("🧪 Running road-traffic tests...\n")

  console.log("1️⃣ The hourly speed table (TomTom Traffic Index 2025 for the rushes)...")
  assert(ROAD_SPEED_KMH_BY_HOUR.length === 24, "24 hours")
  assert(Math.abs(roadSpeedMps(at("08:45")) * 3.6 - 14.6) < 1e-9, "morning rush 14.6 km/h")
  assert(Math.abs(roadSpeedMps(at("18:30")) * 3.6 - 13.2) < 1e-9, "evening rush 13.2 km/h")
  assert(Math.abs(roadSpeedMps(at("14:30")) * 3.6 - 16.6) < 1e-9, "daytime 16.6 km/h (yearly average)")
  assert(roadSpeedMps(at("03:00")) > roadSpeedMps(at("21:00")) && roadSpeedMps(at("21:00")) > roadSpeedMps(at("18:30")), "nights are freer than evenings, evenings than the rush")
  console.log("   ✅ table\n")

  console.log("2️⃣ A leg takes the longer of the router's time and the distance at the hour's speed...")
  // 20.9 km: the router said 23 min; at 14.6 km/h that is about 86 min.
  const rush = trafficAdjustedSeconds(23 * 60, 20900, at("08:45"))
  assert(Math.abs(rush - 20900 / (14.6 / 3.6)) < 1, `DBIT → Majestic at 08:45 ≈ 86 min (got ${Math.round(rush / 60)} min)`)
  assert(trafficAdjustedSeconds(60 * 60, 5000, at("08:45")) === 3600, "a router time already slower than traffic is kept")
  console.log("   ✅ adjustment\n")

  console.log("3️⃣ Through the planner, with a router that answers at empty-road speed...")
  setMultimodalRoadLegProviderForTesting(freeFlowRouter)
  try {
    const trip = {
      origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 },
      destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
    }
    for (const [time, kmh] of [["08:45", 14.6], ["14:30", 16.6], ["18:30", 13.2]] as const) {
      const pool = await multimodalService.generateRoutes({ ...trip, profile: "wheelchair", departureTime: `2026-12-07T${time}` }, { pool: true })
      const autoLegs = pool.flatMap((r) => r.segments).filter((s) => s.mode === "auto")
      assert(autoLegs.length > 0, `${time}: the pool has auto legs`)
      const fastest = Math.max(...autoLegs.map((s) => s.distanceMeters / s.durationSeconds)) * 3.6
      // Times are whole seconds, so a short leg can read a hair over the speed.
      assert(fastest <= kmh * 1.01, `${time}: no auto leg is faster than ${kmh} km/h (fastest ${fastest.toFixed(1)} km/h)`)
    }
    const routes = await multimodalService.generateRoutes({ ...trip, profile: "wheelchair", departureTime: "2026-12-07T08:45" }, { pool: true })
    const doorToDoor = routes.find((r) => r.segments.length === 1 && r.segments[0].mode === "auto")
    if (doorToDoor) assert(doorToDoor.totalDurationSeconds >= 75 * 60, `door-to-door auto at 08:45 takes over 75 min, not 23 (got ${Math.round(doorToDoor.totalDurationSeconds / 60)})`)
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ planner\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} ROAD-TRAFFIC TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
