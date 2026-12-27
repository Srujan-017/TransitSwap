process.env.WEATHER_SOURCE = "clear"
import { FAILED_LEG_REST_MS, legKey, resetRoadLegStoreForTesting, roadLegStore, type RoadLegEstimate } from "../services/roadLegStore"
import { fetchRoadLeg, transferWalks } from "../services/multimodalService"
import { PREWARM_TRIPS } from "../services/prewarm"
import { routingService } from "../services/routingService"
import { compareProfiles, planTrip } from "../services/tripPlanner"
import type { NormalizedRoute, RouteRequest } from "../types/routing"
import type { MultimodalRequest } from "../types/multimodal"

/**
 * Upgrade plan, task 5: the free road router is asked as little as possible. One request serves everyone who needs the same
 * leg, a leg that failed rests for a minute, common legs are saved in the repo, and a leg that is still an estimate is asked
 * for once more before the routes are ranked.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const metres = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
const leg = (distanceMeters: number): RoadLegEstimate => ({ distanceMeters, durationSeconds: 60, geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.6, 12.9]] } })
const answer = ({ origin, destination, mode = "driving" }: RouteRequest, factor: number) => {
  const distanceMeters = Math.round(metres(origin, destination) * factor)
  return [{ distanceMeters, durationSeconds: Math.round(distanceMeters / (mode === "walking" ? 1.3 : 8)), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function run() {
  console.log("🧪 Running road-leg store tests...\n")
  const realNow = Date.now, realGetRoute = routingService.getRoute
  try {
    console.log("1️⃣ One request for everyone, and a rest after a failure...")
    let calls = 0
    const load = async () => { calls++; await wait(20); return leg(500) }
    const together = await Promise.all(Array.from({ length: 10 }, () => roadLegStore.share("test:a", load)))
    assert(calls === 1 && together.every((l) => l?.distanceMeters === 500), `10 requests for one leg make 1 router call (made ${calls})`)
    assert(roadLegStore.get("test:a")?.distanceMeters === 500 && (await roadLegStore.share("test:a", load))?.distanceMeters === 500 && calls === 1, "and it is remembered")
    calls = 0
    const fail = async () => { calls++; return null }
    const breaks = async (): Promise<null> => { calls++; throw new Error("router down") }
    assert((await roadLegStore.share("test:b", fail)) === null && (await roadLegStore.share("test:b", fail)) === null && calls === 1, `a leg that failed is asked once in ${FAILED_LEG_REST_MS / 1000} s`)
    assert((await roadLegStore.share("test:b", fail, { retry: true })) === null && calls === 2, "one retry is allowed in that time")
    await roadLegStore.share("test:b", fail, { retry: true })
    assert(calls === 2, "but only one")
    Date.now = () => realNow() + FAILED_LEG_REST_MS + 1
    await roadLegStore.share("test:b", load)
    assert(roadLegStore.get("test:b")?.distanceMeters === 500, "after the rest it is asked again")
    Date.now = realNow
    calls = 0
    assert((await roadLegStore.share("test:c", breaks)) === null && (await roadLegStore.share("test:c", breaks)) === null && calls === 1, "a thrown error counts as a failure, not a crash")

    // The router moves both ends to the nearest path it knows; for Nayandahalli's stop and station that is the same point.
    const stop = { latitude: 12.9417, longitude: 77.5251 }, station = { latitude: 12.9417, longitude: 77.5265 }
    const answering = (metresLong: number) => ({ getRoute: async (request: RouteRequest) => answer(request, metresLong / metres(stop, station)) })
    const impossible = await fetchRoadLeg(answering(0), "walking", stop, station)
    assert(impossible?.distanceMeters === Math.round(metres(stop, station) * 1.3) && impossible.estimated === true, `a walk shorter than the straight line is not believed (got ${impossible?.distanceMeters} m for 152 m)`)
    const slightly = await fetchRoadLeg(answering(140), "walking", stop, station)
    assert(slightly?.distanceMeters === 140 && !slightly.estimated, "a few metres short is normal and stays")

    console.log("2️⃣ Legs saved in the repo...")
    const walks = transferWalks()
    assert(walks.length === 182, `182 walks between stops and stations within 600 m (got ${walks.length})`)
    const unsaved = walks.filter(({ from, to }) => !roadLegStore.get(legKey("walking", from, to)))
    assert(unsaved.length === 0, `every one of them is saved (${unsaved.length} are not)`)
    assert(walks.every(({ from, to }) => { const d = roadLegStore.get(legKey("walking", from, to))?.distanceMeters ?? 0; return d >= metres(from, to) * 0.6 && d <= metres(from, to) * 3 + 900 }), "with sensible distances")

    let asked = 0
    routingService.getRoute = async () => { asked++; throw new Error("no internet") }
    for (const trip of PREWARM_TRIPS) {
      for (const profile of ["standard", "fastest", "comfort", "wheelchair", "senior"] as const) {
        for (const weather of ["clear", "heavy_rain"] as const) {
          const plan = await planTrip({ ...trip, profile, weather, departureTime: "2026-12-28T08:45" }, { skipWeatherEffect: true })
          assert(plan.rankedRoutes.every((r) => r.segments.every((s) => !s.estimated)), `${trip.origin.name}, ${profile}, ${weather}: real road legs with no internet`)
        }
      }
    }
    assert(asked === 0, `the demo trips never ask the router (asked ${asked})`)

    console.log("3️⃣ Estimates are asked for once more before ranking...")
    const trip: MultimodalRequest = { origin: { name: "Home", latitude: 12.9611, longitude: 77.6387 }, destination: { name: "Office", latitude: 13.0098, longitude: 77.5511 }, departureTime: "2026-12-28T08:45", weather: "clear" }
    const tries = new Map<string, number>()
    const secondTime = async (request: RouteRequest) => {
      const key = legKey(request.mode ?? "driving", request.origin, request.destination)
      tries.set(key, (tries.get(key) ?? 0) + 1)
      if (tries.get(key) === 1) throw new Error("busy")
      return answer(request, 2)
    }
    for (const profile of ["fastest", "standard", "wheelchair", "senior"] as const) {
      resetRoadLegStoreForTesting(); tries.clear()
      routingService.getRoute = secondTime
      const { rankedRoutes: routes } = await planTrip({ ...trip, profile })
      const road = routes.flatMap((r) => r.segments).filter((s) => s.mode === "walking" || s.mode === "auto")
      assert(road.length > 0 && road.every((s) => !s.estimated), `${profile}: no shown leg is still an estimate (${road.filter((s) => s.estimated).length} of ${road.length})`)
      assert(routes.every((r) => r.totalDurationSeconds === r.segments.reduce((n, s) => n + s.durationSeconds, 0) && Math.round(r.totalFare) === Math.round(r.segments.reduce((n, s) => n + s.estimatedFare, 0))), `${profile}: time and fare use the real legs`)
      if (profile === "fastest") assert(routes.every((r) => routes[0].totalDurationSeconds <= r.totalDurationSeconds + 60), "fastest: the quickest is first after the retry")
      if (profile === "wheelchair") assert(road.every((s) => s.mode !== "walking" || s.distanceMeters <= 150), "wheelchair: the walking limit is checked again on the real distance")
      assert([...tries.values()].every((n) => n <= 2), `${profile}: no leg was asked more than twice`)
    }

    console.log("4️⃣ Ten profiles, one set of requests...")
    resetRoadLegStoreForTesting(); tries.clear()
    routingService.getRoute = async (request) => { const key = legKey(request.mode ?? "driving", request.origin, request.destination); tries.set(key, (tries.get(key) ?? 0) + 1); return answer(request, 1.3) }
    const compared = await compareProfiles(trip)
    assert(compared.rows.length === 10 && compared.rows.every((r) => r.best), "all ten profiles have an answer")
    assert([...tries.values()].every((n) => n === 1), `no leg is asked twice (${[...tries.values()].filter((n) => n > 1).length} were)`)
    tries.clear(); resetRoadLegStoreForTesting()
    routingService.getRoute = async (request) => { const key = legKey(request.mode ?? "driving", request.origin, request.destination); tries.set(key, (tries.get(key) ?? 0) + 1); throw new Error("down") }
    await compareProfiles(trip)
    assert([...tries.values()].every((n) => n <= 2), `with the router down, each leg is asked at most twice by all ten together (most: ${Math.max(...tries.values())})`)
  } finally {
    Date.now = realNow
    routingService.getRoute = realGetRoute
  }
  console.log(failed === 0 ? `\n🎉 ALL ${passed} ROAD-LEG STORE CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
