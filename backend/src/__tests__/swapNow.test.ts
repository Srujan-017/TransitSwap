process.env.WEATHER_SOURCE = process.env.WEATHER_SOURCE || "clear"
import request from "supertest"
import app from "../app"
import { planTrip } from "../services/tripPlanner"
import { planSwap, applySwapReason, type SwapRequest } from "../services/swapService"
import { OPTION_RULES } from "../services/optionRules"
import { multimodalService, setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import type { RoadLegProvider } from "../services/multimodalService"
import type { MultimodalRoute } from "../types/multimodal"
import type { EnrichedRoute } from "../types/intelligence"

/**
 * Swap Now (5-day plan, phase 3): when the plan breaks, one tap plans again from where the rider is, avoiding exactly
 * that problem. Each reason must really change the plan in the way it says, and nothing may leak between searches.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

// No network: every road leg is a straight-line estimate, so the plans are repeatable.
const offline = { async getRoute() { throw new Error("offline") } } as unknown as RoadLegProvider
const DBIT = { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 }
const MAJESTIC = { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }
const JAYANAGAR = { name: "Jayanagar", latitude: 12.9293, longitude: 77.583 }
const MG_ROAD = { name: "MG Road", latitude: 12.9757, longitude: 77.6079 }
const WHEN = "2026-12-23T08:45"

const busLegs = (route: MultimodalRoute) => route.segments.filter((s) => s.mode === "bus")
const usesBus = (routes: MultimodalRoute[], id: string, number?: string) =>
  routes.some((r) => busLegs(r).some((s) => s.transitDetails?.routeId === id || (number !== undefined && s.transitDetails?.routeNumber === number)))
const touches = (routes: MultimodalRoute[], name: string) => routes.some((r) => r.segments.some((s) => s.from.name === name || s.to.name === name))

async function run() {
  console.log("🧪 Running Swap Now tests...\n")
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    const trip = { origin: DBIT, destination: MAJESTIC, departureTime: WHEN, weather: "clear" as const }

    console.log("1️⃣ My bus didn't come: that bus is never used again in the Plan B...")
    const pool = await multimodalService.generateRoutes({ ...trip, profile: "standard" }, { pool: true })
    const bus = pool.flatMap(busLegs)[0]
    assert(Boolean(bus?.transitDetails?.routeId), "(sanity) the trip has a bus option")
    const busId = bus!.transitDetails!.routeId!
    const busNumber = bus!.transitDetails!.routeNumber
    const avoidedPool = await multimodalService.generateRoutes({ ...trip, profile: "standard", avoid: { busRoutes: [busId] } }, { pool: true })
    assert(avoidedPool.length > 0, "there is still a way to go")
    assert(!usesBus(avoidedPool, busId, busNumber), `no candidate uses bus ${busNumber} once it is avoided`)
    const swap = await planSwap({ ...trip, profile: "standard", reason: "bus_no_show", context: { busRouteId: busId, busNumber } })
    assert(!usesBus(swap.plan.rankedRoutes, busId, busNumber), "the Plan B avoids it")
    assert(new RegExp(`bus ${busNumber}`).test(swap.swap.applied), `the reply names the bus ("${swap.swap.applied}")`)
    assert(/^Plan B: /.test(swap.swap.summary), `and says what the Plan B is ("${swap.swap.summary}")`)
    console.log("   ✅ bus no-show\n")

    console.log("2️⃣ Searches never see each other's exclusions...")
    const [withAvoid, without] = await Promise.all([
      multimodalService.generateRoutes({ ...trip, profile: "standard", avoid: { busRoutes: [busId] } }, { pool: true }),
      multimodalService.generateRoutes({ ...trip, profile: "standard" }, { pool: true }),
    ])
    assert(!usesBus(withAvoid, busId, busNumber), "the search that avoids the bus does not use it")
    assert(usesBus(without, busId, busNumber), "the search running at the same time still can")
    console.log("   ✅ isolation\n")

    console.log("3️⃣ Too crowded to board: that station is not boarded at...")
    const firstMetro = pool.flatMap((r) => r.segments).find((s) => s.mode === "metro")
    assert(Boolean(firstMetro), "(sanity) the trip has a metro option")
    const stationName = firstMetro!.from.name
    const { METRO_STATIONS } = await import("../data/transitData")
    const stationId = METRO_STATIONS.find((s) => s.name === stationName)!.id
    const crowded = await planSwap({ ...trip, profile: "standard", reason: "too_crowded", context: { stationId } })
    assert(!touches(crowded.plan.rankedRoutes, stationName), `no route boards or leaves at ${stationName}`)
    assert(crowded.swap.applied.includes(stationName.replace(/ Metro$/, "")), `the reply names the station ("${crowded.swap.applied}")`)
    console.log("   ✅ too crowded\n")

    console.log("4️⃣ It started raining: planned with the rain rules...")
    const rain = await planSwap({ ...trip, profile: "standard", reason: "raining" })
    assert(rain.plan.weather.bad === true && /rain/i.test(rain.plan.weather.kind ?? ""), `the plan is for rain (${rain.plan.weather.kind})`)
    assert(rain.plan.rankedRoutes.every((r) => r.segments.every((s) => s.mode !== "walking" || s.distanceMeters <= 300)) || Boolean(rain.plan.weather.note), "no walk over 300 m (or it says why)")
    assert(/an auto or cab for the first and last mile/.test(rain.swap.applied), `an auto or cab, whichever suits the rider ("${rain.swap.applied}")`)
    console.log("   ✅ rain\n")

    console.log("5️⃣ Running late: the quickest option...")
    const normal = await planTrip({ ...trip, profile: "standard" })
    const late = await planSwap({ ...trip, profile: "standard", reason: "running_late" })
    const quickest = (routes: MultimodalRoute[]) => Math.min(...routes.map((r) => r.totalDurationSeconds))
    assert(late.plan.rankedRoutes[0].totalDurationSeconds <= quickest(normal.rankedRoutes), "the Plan B is at least as quick as anything the normal plan offered")
    const wheelchairLate = applySwapReason({ ...trip, profile: "wheelchair", reason: "running_late" })
    assert(wheelchairLate.request.profile === "wheelchair", "an accessibility profile keeps its rules when late")

    console.log("   With rules of your own: the quickest option that keeps them, for every profile...")
    let looked = 0
    for (const profile of ["wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility", "comfort"] as const) {
      const rule = OPTION_RULES[profile]
      for (const place of [trip, { ...trip, origin: JAYANAGAR, destination: MG_ROAD }, { ...trip, origin: MG_ROAD, departureTime: "2026-12-23T18:30" }]) {
        const { plan, swap } = await planSwap({ ...place, profile, reason: "running_late" })
        const [first, ...others] = plan.rankedRoutes
        const name = `${profile}, ${place.origin.name} → ${place.destination.name}`
        // A train that is too full to go first on a normal day does not go first now.
        const tooFull = (route: EnrichedRoute) => route.crowd?.legs?.some((leg) => leg.level === "HIGH" || (leg.mode === "metro" && (leg.fullPercent ?? 0) >= rule.leadBelowFull)) ?? false
        const quicker = others.filter((route) => !tooFull(route) && Math.round(route.totalDurationSeconds / 60) < Math.round(first.totalDurationSeconds / 60))
        assert(quicker.length === 0, `${name}: the first is the quickest (${Math.round(first.totalDurationSeconds / 60)} min, but also ${quicker.map((route) => Math.round(route.totalDurationSeconds / 60)).join(", ")})`)
        assert(!tooFull(first) || others.every(tooFull), `${name}: and not on a train that is too full`)
        if (rule !== OPTION_RULES.senior && rule !== OPTION_RULES.reduced_mobility && rule !== OPTION_RULES.comfort) assert(plan.rankedRoutes.every((route) => busLegs(route).length === 0), `${name}: still no bus`)
        if (rule.packedTrain === "never") assert(plan.rankedRoutes.every((route) => !route.crowd?.legs?.some((leg) => leg.level === "HIGH")), `${name}: still no packed train`)
        assert(swap.applied === "Planned the quickest option that still keeps your profile's rules.", `${name}: "${swap.applied}"`)
        looked += others.length
      }
    }
    assert(looked >= 21, `(sanity) there was a choice: ${looked} other options`)
    const cheapestLate = applySwapReason({ ...trip, profile: "cheapest", reason: "running_late" })
    assert(cheapestLate.request.profile === "fastest" && /autos allowed/.test(cheapestLate.applied), "standard and cheapest have no limits, so for them it is simply the fastest")

    console.log("   Travelling together...")
    const together = { ...trip, profile: "standard" as const, travellers: [{ profile: "standard", count: 2 }, { profile: "stroller", count: 1 }] }
    const familyLate = await planSwap({ ...together, reason: "running_late" })
    assert(familyLate.swap.applied === "Planned the quickest option that still keeps everyone's rules.", `the sentence is about the group ("${familyLate.swap.applied}")`)
    const [familyFirst, ...familyOthers] = familyLate.plan.rankedRoutes
    assert(familyOthers.every((route) => Math.round(route.totalDurationSeconds / 60) >= Math.round(familyFirst.totalDurationSeconds / 60)), "and the group's first route is the quickest of its list")
    assert(familyLate.plan.rankedRoutes.every((route) => busLegs(route).length === 0), "without a bus, because of the stroller")
    const adultsLate = applySwapReason({ ...trip, profile: "standard", travellers: [{ profile: "standard", count: 3 }], reason: "running_late" })
    assert(adultsLate.request.profile === "fastest" && /autos allowed/.test(adultsLate.applied), "three adults have no limits")
    console.log("   ✅ running late\n")

    console.log("6️⃣ A lift is out: a wheelchair Plan B avoids that station...")
    const wc = await planTrip({ ...trip, profile: "wheelchair" })
    const wcMetro = wc.rankedRoutes.flatMap((r) => r.segments).find((s) => s.mode === "metro")
    if (assert(Boolean(wcMetro), "(sanity) the wheelchair plan uses the metro")) {
      const id = METRO_STATIONS.find((s) => s.name === wcMetro!.to.name)!.id
      const lift = await planSwap({ ...trip, profile: "wheelchair", reason: "lift_broken", context: { stationId: id } })
      assert(!touches(lift.plan.rankedRoutes, wcMetro!.to.name), `no wheelchair route uses ${wcMetro!.to.name} while its lift is out`)
      assert(/lift/.test(lift.swap.applied), `the reply says so ("${lift.swap.applied}")`)
    }
    const broken = (more: Partial<SwapRequest>) => applySwapReason({ ...trip, profile: "standard", reason: "lift_broken", context: { stationId: "pl-12" }, ...more }).applied
    assert(/stairs and escalators still work for you/.test(broken({})), "somebody without a need can take the stairs")
    assert(/routes that need it are avoided/.test(broken({ travellers: [{ profile: "standard" }, { profile: "stroller" }] })), "but not when a stroller comes along")
    console.log("   ✅ lift out\n")

    console.log("7️⃣ What changed, compared with the plan the rider was on...")
    const current = { durationMinutes: 60, fare: 30, walkingMeters: 500, transfers: 0, legs: ["Bus X 12.0 km"] }
    const compared = await planSwap({ ...trip, profile: "standard", reason: "missed_stop", context: { current } })
    assert(/Compared with your plan: /.test(compared.swap.summary), `the summary compares with the old plan ("${compared.swap.summary}")`)
    console.log("   ✅ comparison\n")

    console.log("8️⃣ The API: open to guests, validated...")
    const ok = await request(app).post("/api/routes/swap").send({ ...trip, profile: "standard", reason: "bus_no_show", context: { busRouteId: busId, busNumber } })
    assert(ok.status === 200 && Array.isArray(ok.body.data) && typeof ok.body.swap?.summary === "string", `200 with a Plan B for a guest (got ${ok.status})`)
    assert(!usesBus(ok.body.data, busId, busNumber), "and it avoids the bus")
    const bad = await request(app).post("/api/routes/swap").send({ ...trip, reason: "teleport" })
    assert(bad.status === 400, `400 for an unknown reason (got ${bad.status})`)
    const tooMany = await request(app).post("/api/routes/multimodal").send({ ...trip, avoid: { busRoutes: ["a", "b", "c", "d", "e", "f"] } })
    assert(tooMany.status === 400, `400 when avoiding more than five buses (got ${tooMany.status})`)
    console.log("   ✅ API\n")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} SWAP NOW TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
