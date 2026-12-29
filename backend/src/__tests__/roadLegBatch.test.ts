process.env.WEATHER_SOURCE = "clear"
import axios from "axios"
import { EVALUATION_SCENARIOS } from "../services/evaluationService"
import { multimodalService, setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { resetOsrmHealthForTesting, routingService } from "../services/routingService"
import { checkFailSafe } from "../services/failSafeService"
import { compareProfiles, planTrip } from "../services/tripPlanner"
import type { MultimodalRequest } from "../types/multimodal"
import type { NormalizedRoute, TransportMode } from "../types/routing"

/**
 * Upgrade plan, task 5 (second part): one request measures every road leg a search considers, and only the legs that are
 * shown are then asked for their path. The answers must be the ones that asking leg by leg gives.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

type Place = { latitude: number; longitude: number }
const metres = (a: Place, b: Place) => {
  const rad = Math.PI / 180
  const x = Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2
  return 12_742_000 * Math.asin(Math.sqrt(x))
}
/** A made-up street network: every leg has its own detour, so options really differ, and its path bends. */
const road = (from: Place, to: Place, mode: TransportMode) => {
  const detour = 1.15 + ((Math.abs(Math.round(from.latitude * 1e5) * 7 + Math.round(to.longitude * 1e5) * 13) % 60) / 100)
  const distanceMeters = metres(from, to) * detour
  return { distanceMeters, durationSeconds: distanceMeters / (mode === "walking" ? 1.3 : 9) }
}
const path = (from: Place, to: Place, mode: TransportMode): NormalizedRoute => ({
  id: "r", provider: "osrm", mode, ...road(from, to, mode),
  geometry: { type: "LineString", coordinates: [[from.longitude, from.latitude], [(from.longitude + to.longitude) / 2 + 0.0004, (from.latitude + to.latitude) / 2], [to.longitude, to.latitude]] },
  legs: [{ distanceMeters: 1, durationSeconds: 1, steps: [{ instruction: "Head north", distanceMeters: 1, durationSeconds: 1, mode, maneuver: { type: "depart", location: [from.longitude, from.latitude] } }] }],
}) as unknown as NormalizedRoute

function router(options: { measure?: "works" | "fails"; paths?: "work" | "fail" } = {}) {
  const asked = { tables: 0, paths: 0 }
  const provider: RoadLegProvider = {
    async getRoute({ origin, destination, mode }) {
      asked.paths++
      if (options.paths === "fail") throw new Error("down")
      return [path(origin, destination, mode)]
    },
    ...(options.measure ? {
      async measure(mode: TransportMode, pairs: Array<{ from: Place; to: Place }>) {
        asked.tables++
        if (options.measure === "fails") throw new Error("down")
        return pairs.map(({ from, to }) => road(from, to, mode))
      },
    } : {}),
  }
  return { provider, asked }
}

const digest = (plan: Awaited<ReturnType<typeof planTrip>>) => plan.rankedRoutes.map((r) => ({
  legs: r.segments.map((s) => `${s.mode} ${s.from.name} > ${s.to.name} ${Math.round(s.distanceMeters)} m ${s.estimated ? "est" : ""}`),
  minutes: Math.round(r.totalDurationSeconds / 60), fare: r.totalFare, floods: (r.floodWarnings ?? []).map((f) => f.spotId).join(),
}))
const legsOf = (routes: Awaited<ReturnType<typeof planTrip>>["rankedRoutes"]) => routes.flatMap((r) => r.segments).filter((s) => s.mode === "walking" || s.mode === "auto")
/** The map draws the first four routes at once; the others get their paths when they are opened. */
const roadLegs = (plan: Awaited<ReturnType<typeof planTrip>>) => legsOf(plan.rankedRoutes.slice(0, 4))
const laterLegs = (plan: Awaited<ReturnType<typeof planTrip>>) => legsOf(plan.rankedRoutes.slice(4))

async function run() {
  console.log("🧪 Running road-leg batching tests...\n")
  const trips = EVALUATION_SCENARIOS.slice(0, 15).filter((_, i) => i % 3 === 0)
  const plan = (provider: RoadLegProvider, request: MultimodalRequest) => {
    setMultimodalRoadLegProviderForTesting(provider)
    return planTrip(request, { skipWeatherEffect: true })
  }

  console.log("1️⃣ The same answers, from far fewer requests...")
  let tables = 0, paths = 0, single = 0, later = 0
  for (const weather of ["clear", "heavy_rain"] as const) {
    for (const profile of ["standard", "fastest", "wheelchair", "senior"] as const) {
      for (const trip of trips) {
        const request = { origin: trip.origin, destination: trip.destination, departureTime: "2026-12-28T08:45", profile, weather }
        const one = router(), batch = router({ measure: "works" })
        const before = await plan(one.provider, request).catch(() => null)
        const after = await plan(batch.provider, request).catch(() => null)
        const name = `${trip.origin.name} > ${trip.destination.name}, ${profile}, ${weather}`
        assert(JSON.stringify(before && digest(before)) === JSON.stringify(after && digest(after)), `${name}: the same routes, times, fares and flood warnings`)
        if (!after) continue
        assert(roadLegs(after).every((s) => s.geometry.coordinates.length > 2 && (s.steps?.length ?? 0) > 0 && !s.undrawn), `${name}: every leg shown has its real path and directions`)
        assert(laterLegs(after).every((s) => s.undrawn || s.geometry.coordinates.length > 2), `${name}: a leg after the fourth route is marked as not drawn yet, or drawn`)
        later += laterLegs(after).filter((s) => s.undrawn).length
        if (weather === "clear") {
          assert(batch.asked.paths <= new Set(roadLegs(after).map((s) => `${s.mode}${s.from.latitude},${s.from.longitude},${s.to.latitude},${s.to.longitude}`)).size, `${name}: paths are asked only for legs that are shown (${batch.asked.paths})`)
          tables += batch.asked.tables; paths += batch.asked.paths; single += one.asked.paths
        }
      }
    }
  }
  const searches = trips.length * 4
  console.log(`   per search: ${(tables / searches).toFixed(1)} tables + ${(paths / searches).toFixed(1)} paths, instead of ${(single / searches).toFixed(1)} separate requests`)
  assert(later > 0, `some lists are longer than four routes, and those legs wait until they are opened (${later})`)
  assert((tables + paths) * 2 <= single, "at most half as many requests as before")
  assert(tables / searches <= 2.5, `the legs are asked for together, not in waves: about one table for walking and one for driving (${(tables / searches).toFixed(1)})`)

  console.log("2️⃣ Comparing all ten profiles needs no paths...")
  const compare = router({ measure: "works" })
  setMultimodalRoadLegProviderForTesting(compare.provider)
  await compareProfiles({ origin: trips[0].origin, destination: trips[0].destination, departureTime: "2026-12-28T08:45", weather: "clear" })
  assert(compare.asked.paths === 0, `no path is asked for a table of results (${compare.asked.paths})`)

  const safe = router({ measure: "works" })
  setMultimodalRoadLegProviderForTesting(safe.provider)
  // A bus that comes only every now and then: waiting for the next one is no answer, so there is another route to look at.
  const { origin: canara, destination: marathahalli } = EVALUATION_SCENARIOS.find((s) => s.origin.name.startsWith("Near Koramangala Canar"))!
  const far = { origin: canara, destination: marathahalli, departureTime: "2026-12-28T08:45", profile: "standard" as const, weather: "clear" as const }
  const byBus = (await multimodalService.generateRoutes(far, { pool: true })).find((r) => r.segments.filter((s) => s.mode === "bus").length === 1)!
  const report = await checkFailSafe({
    ...far,
    legs: byBus.segments.map((s) => ({
      mode: s.mode, from: s.from, to: s.to, durationSeconds: s.durationSeconds, estimatedFare: s.estimatedFare,
      ...(s.transitDetails?.routeId ? { routeId: s.transitDetails.routeId, routeNumber: s.transitDetails.routeNumber } : {}),
      ...(s.transitDetails?.boardingAtIso ? { boardingAtIso: s.transitDetails.boardingAtIso } : {}),
    })),
  })
  assert(report.plans.some((p) => p.kind === "bus_no_show" && p.route), "the missing bus has a Plan B route to look at")
  const planB = report.plans.flatMap((p) => p.route?.segments ?? []).filter((s) => s.mode === "walking" || s.mode === "auto")
  assert(planB.length > 0 && planB.every((s) => !s.undrawn && s.geometry.coordinates.length > 2 && (s.steps?.length ?? 0) > 0), `a Plan B the rider can switch to has its real path and directions (${planB.filter((s) => s.undrawn).length} of ${planB.length} without)`)

  console.log("3️⃣ When the router struggles...")
  const request = { origin: trips[0].origin, destination: trips[0].destination, departureTime: "2026-12-28T08:45", profile: "standard" as const, weather: "clear" as const }
  const noTable = await plan(router({ measure: "fails" }).provider, request)
  assert(roadLegs(noTable).every((s) => !s.estimated && s.geometry.coordinates.length > 2), "no table: the shown legs are asked one by one, as before")
  const noPaths = await plan(router({ measure: "works", paths: "fail" }).provider, request)
  assert(JSON.stringify(digest(noPaths)) === JSON.stringify(digest(await plan(router().provider, request))), "no paths: real distances and times all the same")
  const nothing = await plan(router({ measure: "fails", paths: "fail" }).provider, request)
  assert(nothing.rankedRoutes.length > 0 && roadLegs(nothing).every((s) => s.estimated), "nothing at all: estimates, and they say so")
  setMultimodalRoadLegProviderForTesting(null)

  console.log("4️⃣ What is sent to the router...")
  const realGet = axios.get
  const urls: string[] = []
  const answers: Array<() => unknown> = []
  ;(axios as { get: unknown }).get = async (url: string, config: { params: Record<string, string> }) => { urls.push(`${url}?${new URLSearchParams(config.params)}`); return answers.shift()!() }
  const A = { latitude: 12.9, longitude: 77.5 }, B = { latitude: 12.91, longitude: 77.51 }, C = { latitude: 12.92, longitude: 77.52 }
  const timeout = () => { throw Object.assign(new axios.AxiosError("timeout", "ECONNABORTED")) }
  try {
    resetOsrmHealthForTesting()
    answers.push(() => ({ data: { code: "Ok", distances: [[100, 200], [300, null]], durations: [[10, 20], [30, null]] } }))
    const measured = await routingService.measure("walking", [{ from: A, to: B }, { from: A, to: C }, { from: B, to: B }, { from: B, to: C }])
    assert(urls.length === 1 && urls[0].startsWith("https://routing.openstreetmap.de/routed-foot/table/v1/foot/77.5,12.9;77.51,12.91;77.52,12.92?"), `one request on the walking network (${urls[0]})`)
    assert(/sources=0(%3B|;)1&destinations=1(%3B|;)2/.test(urls[0]) && /annotations=duration(%2C|,)distance/.test(urls[0]), "each place is sent once")
    assert(measured[0]?.distanceMeters === 100 && measured[1]?.durationSeconds === 20 && measured[2]?.distanceMeters === 300 && measured[3] === null, "each pair gets its own answer, or none")
    urls.length = 0
    answers.push(timeout, () => ({ data: { code: "Ok", distances: [[500]], durations: [[50]] } }))
    const other = await routingService.measure("driving", [{ from: A, to: B }])
    assert(urls.length === 2 && urls[1].startsWith("https://router.project-osrm.org/table/") && other[0]?.distanceMeters === 500, "a router that does not answer is replaced by the other one")
  } finally {
    ;(axios as { get: unknown }).get = realGet
    resetOsrmHealthForTesting()
  }

  console.log(failed === 0 ? `\n🎉 ALL ${passed} BATCHING CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
