process.env.WEATHER_SOURCE = "clear"
import { FLOOD_AVOID_MAX_EXTRA_MIN, FLOOD_DELAY_MIN, FLOOD_SPOTS, floodCost, floodHitsForRoute, preferFloodFree } from "../services/floodService"
import { multimodalService, setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { PREWARM_TRIPS } from "../services/prewarm"
import { EVALUATION_SCENARIOS } from "../services/evaluationService"
import { planTrip } from "../services/tripPlanner"
import type { MultimodalRoute, RouteSegment } from "../types/multimodal"
import type { NormalizedRoute } from "../types/routing"

/**
 * Upgrade plan, task 4: in rain, flooding counts while the options are being chosen. It used to be added only after the
 * metro option had been thrown away for being one minute slower than a bus that then lost ten minutes in the water.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const RAIN = { raining: true, reports: [] }
const minutes = (route: MultimodalRoute) => route.totalDurationSeconds / 60
const has = (route: MultimodalRoute, mode: string) => route.segments.some((s) => s.mode === mode)
const show = (route: MultimodalRoute) => `${route.segments.map((s) => `${s.mode} ${s.transitDetails?.routeNumber ?? `${s.distanceMeters} m`}`).join(" > ")} (${Math.round(minutes(route))} min)`

const spot = FLOOD_SPOTS.filter((s) => s.severity === "severe")[0]
const leg = (mode: string, dLng: number, minutesLong = 10): RouteSegment => ({
  id: `${mode}${dLng}`, mode, distanceMeters: 200, durationSeconds: minutesLong * 60, estimatedFare: 0, instruction: "",
  from: { name: "A", latitude: spot.latitude, longitude: spot.longitude + dLng }, to: { name: "B", latitude: spot.latitude, longitude: spot.longitude + dLng + 0.001 },
  geometry: { type: "LineString", coordinates: [[spot.longitude + dLng, spot.latitude], [spot.longitude + dLng + 0.001, spot.latitude]] },
}) as unknown as RouteSegment
const option = (id: string, totalMinutes: number, spots: string[]) => ({
  id, segments: [], totalDurationSeconds: totalMinutes * 60, totalFare: 0, totalWalkingMeters: 0,
  floodWarnings: spots.map((spotId) => ({ spotId, name: spotId, kind: "known_spot", severity: "severe", segmentIndex: 0, mode: "bus", source: "" })),
}) as unknown as MultimodalRoute

/** The road distances measured on the live site for this trip; every other leg is the straight line x 1.3. */
const measured: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const rad = (d: number) => (d * Math.PI) / 180
    const h = Math.sin(rad(destination.latitude - origin.latitude) / 2) ** 2 + Math.cos(rad(origin.latitude)) * Math.cos(rad(destination.latitude)) * Math.sin(rad(destination.longitude - origin.longitude) / 2) ** 2
    let metres = 2 * 6371000 * Math.asin(Math.sqrt(h)) * 1.3
    const near = (p: { latitude: number; longitude: number }, lat: number, lng: number) => Math.abs(p.latitude - lat) < 0.0035 && Math.abs(p.longitude - lng) < 0.0045
    const silkBoard = [origin, destination].every((p) => near(p, 12.9172, 77.6232)), majestic = [origin, destination].every((p) => near(p, 12.9767, 77.5713))
    if (mode === "walking" && silkBoard && metres > 200) metres = 447
    if (mode === "driving" && majestic && metres > 200) metres = 1249
    return [{ distanceMeters: metres, durationSeconds: metres / (mode === "walking" ? 1.3 : 8), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
  },
}
const straight: RoadLegProvider = { async getRoute() { throw new Error("offline") } }

async function run() {
  console.log("🧪 Running monsoon ranking tests...\n")

  console.log("1️⃣ What flooding costs a set of legs...")
  const bus = floodCost([leg("bus", 0)], RAIN)
  assert(bus.delaySeconds === FLOOD_DELAY_MIN * 60 && bus.severeSpotIds.includes(spot.id), `a bus through a severe spot in rain loses ${FLOOD_DELAY_MIN} min (${JSON.stringify(bus)})`)
  const walk = floodCost([leg("walking", 0)], RAIN)
  assert(walk.delaySeconds === 0 && walk.severeSpotIds.includes(spot.id), "a walk through it has no delay but still counts as wet")
  assert(floodCost([leg("metro", 0)], RAIN).severeSpotIds.length === 0, "a metro leg is never flooded")
  const dry = floodCost([leg("bus", 0)], { raining: false, reports: [] })
  assert(dry.delaySeconds === 0 && dry.severeSpotIds.length === 0, "no rain and no reports: no cost")
  const reported = floodCost([leg("bus", 5)], { raining: false, reports: [{ id: "fr", name: "x", latitude: spot.latitude, longitude: spot.longitude + 5, radiusM: 200, state: "active", reporters: 2, lastReportAt: "" }] })
  assert(reported.severeSpotIds.join() === "fr", "a confirmed rider report counts whatever the forecast says")

  console.log("2️⃣ The dry route goes first when it is not much slower...")
  const order = (routes: MultimodalRoute[]) => preferFloodFree(routes).map((r) => r.id).join()
  assert(FLOOD_AVOID_MAX_EXTRA_MIN === 15, "at most 15 minutes longer")
  assert(order([option("wet", 40, ["a"]), option("dry", 55, [])]) === "dry,wet", "15 minutes longer: the dry one first")
  assert(order([option("wet", 40, ["a"]), option("dry", 56, [])]) === "wet,dry", "16 minutes longer: the order stays")
  assert(order([option("wet", 40, ["a", "b"]), option("damp", 41, ["a"]), option("dry", 50, [])]) === "dry,wet,damp", "the fewest severe spots win, the rest keep their order")
  assert(order([option("one", 40, ["shared"]), option("two", 30, ["shared"])]) === "one,two", "a spot every option passes changes nothing")
  assert(order([option("one", 40, []), option("two", 30, ["a"])]) === "one,two" && preferFloodFree([]).length === 0, "nothing to do: nothing changes")

  console.log("3️⃣ Silk Board -> Majestic in heavy rain, with the road distances measured on the live site...")
  setMultimodalRoadLegProviderForTesting(measured)
  try {
    const trip = { origin: { name: "Silk Board Junction", latitude: 12.9172, longitude: 77.6232 }, destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }, departureTime: "2026-12-28T08:45" }
    const plan = await planTrip({ ...trip, profile: "standard", weather: "heavy_rain" }, { skipWeatherEffect: true })
    const list = plan.rankedRoutes.map(show).join("; ")
    assert(has(plan.rankedRoutes[0], "metro"), `the metro is first (${list})`)
    const wetBus = plan.rankedRoutes.find((r) => r.segments.some((s) => s.transitDetails?.routeNumber === "360-K"))
    assert(Boolean(wetBus?.floodWarnings?.some((w) => w.severity === "severe" && w.mode === "bus")), `the 360-K stays listed, with its warning (${list})`)
    const rideAlone = (await multimodalService.generateRoutes({ ...trip, profile: "standard" }, { withAccessOptions: true, pool: true })).flatMap((r) => r.segments).find((s) => s.transitDetails?.routeNumber === "360-K")
    const ride = wetBus?.segments.find((s) => s.transitDetails?.routeNumber === "360-K")
    assert(ride?.durationSeconds === (rideAlone?.durationSeconds ?? 0) + FLOOD_DELAY_MIN * 60, `its ride is exactly ${FLOOD_DELAY_MIN} min longer, not 20 (${ride?.durationSeconds} against ${rideAlone?.durationSeconds} s)`)
    assert(/flood/i.test(plan.rankedRoutes[0].whyFirst?.join(" ") ?? "") || !wetBus || plan.rankedRoutes[0].totalDurationSeconds <= wetBus.totalDurationSeconds, "a route moved up for the water says so")
    assert(/^Monsoon mode: avoided 2 flooding spots \(Silk Board; /.test(plan.monsoon!.summary), `the banner names places, not drains ("${plan.monsoon!.summary}")`)
    const wheelchair = await planTrip({ ...trip, profile: "wheelchair", weather: "heavy_rain" }, { skipWeatherEffect: true })
    assert(wheelchair.rankedRoutes.every((r) => r.segments.every((s, i) => s.mode !== "auto" || s.durationSeconds < 3 * 3600) && r.totalDurationSeconds === r.segments.reduce((n, s) => n + s.durationSeconds, 0)), "a wheelchair user's totals still add up")

    // The wheelchair rules prefer the metro here anyway, rain or not: the water must not get the credit.
    const wheelchairDry = await planTrip({ ...trip, profile: "wheelchair", weather: "clear" })
    assert(has(wheelchairDry.rankedRoutes[0], "metro") && has(wheelchair.rankedRoutes[0], "metro"), "the wheelchair rules put the metro first in both")
    assert(!/flood/i.test(wheelchair.rankedRoutes[0].whyFirst?.join(" ") ?? ""), `flooding is not named as the reason when the rules decided (${wheelchair.rankedRoutes[0].whyFirst})`)

    console.log("4️⃣ Every trip and profile in heavy rain...")
    setMultimodalRoadLegProviderForTesting(straight)
    let movedForWater = 0
    for (const place of [...PREWARM_TRIPS, ...EVALUATION_SCENARIOS]) {
      const pool = await multimodalService.generateRoutes({ ...place, departureTime: trip.departureTime }, { pool: true, badWeather: true, withAccessOptions: true })
      for (const profile of ["standard", "comfort", "fastest", "cheapest", "wheelchair", "senior", "stroller"] as const) {
        const name = `${place.origin.name} > ${place.destination.name}, ${profile}`
        const { rankedRoutes: routes } = await planTrip({ ...place, profile, departureTime: trip.departureTime, weather: "heavy_rain" }, { skipWeatherEffect: true })
        assert(routes.length > 0, `${name}: has an answer`)
        const quickest = Math.min(...routes.map(minutes))
        if (/flood/i.test(routes[0].whyFirst?.join(" ") ?? "")) movedForWater++
        for (const r of routes) {
          assert(r.totalDurationSeconds === r.segments.reduce((n, s) => n + s.durationSeconds, 0), `${name}: totals add up`)
          assert(new Set(routes.map((x) => x.id)).size === routes.length, `${name}: no route twice`)
        }
        const level = (r: (typeof routes)[number]) => ["LOW", "MEDIUM", "HIGH"].indexOf(r.crowd?.level ?? "LOW")
        const better = routes.find((r) => minutes(routes[0]) > minutes(r) + FLOOD_AVOID_MAX_EXTRA_MIN && r.totalFare <= routes[0].totalFare && r.totalWalkingMeters <= routes[0].totalWalkingMeters && level(r) <= level(routes[0]))
        assert(!better, `${name}: the first is over 15 min slower and no cheaper, less crowded or less walking than another (${routes.map(show).join("; ")})`)
        if (profile === "fastest") assert(minutes(routes[0]) - quickest <= 1, `${name}: the quickest is first, delays counted`)
        else if (profile !== "cheapest") {
          const severe = (r: MultimodalRoute) => new Set(r.floodWarnings?.filter((w) => w.severity === "severe").map((w) => w.spotId)).size
          const drier = routes.find((r) => minutes(r) <= quickest + FLOOD_AVOID_MAX_EXTRA_MIN && severe(r) < severe(routes[0]))
          assert(!drier, `${name}: no option within 15 min passes fewer severe spots than the first (${routes.map((r) => `${show(r)} ${severe(r)}`).join("; ")})`)
        }
        if (["standard", "comfort", "fastest"].includes(profile) && !routes.some((r) => has(r, "metro"))) {
          const missed = pool.filter((r) => has(r, "metro") && r.segments.every((s) => s.mode !== "walking" || s.distanceMeters <= 300))
            .filter((r) => !floodHitsForRoute(r, true).some((h) => h.severity === "severe" && h.mode === "walking"))
            .find((r) => minutes(r) + floodCost(r.segments, RAIN).delaySeconds / 60 <= quickest * 1.5)
          assert(!missed, `${name}: a metro option exists but is not listed (${missed && show(missed)}; quickest ${Math.round(quickest)})`)
        }
      }
    }
    assert(movedForWater > 0, "a route that was moved up for the water says so somewhere")
    console.log(`   (${movedForWater} first choices were moved up to avoid flooding)`)
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log(failed === 0 ? `\n🎉 ALL ${passed} MONSOON RANKING CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
