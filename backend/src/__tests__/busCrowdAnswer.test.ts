process.env.WEATHER_SOURCE = process.env.WEATHER_SOURCE || "clear"
import request from "supertest"
import app from "../app"
import { busRouteCrowdLevel, metroOnboardCrowd } from "../data/crowdData"
import { BUS_ROUTES, METRO_STATIONS } from "../data/transitData"
import { crowdService } from "../services/crowdService"
import { checkFailSafe } from "../services/failSafeService"
import { multimodalService, setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { planSwap } from "../services/swapService"
import { compareProfiles, planTrip } from "../services/tripPlanner"
import type { CrowdLevel } from "../types/intelligence"
import type { MultimodalRequest, MultimodalRoute, RouteSegment } from "../types/multimodal"

type Place = { name: string; latitude: number; longitude: number }
const { offlineRoads, testTrips } = require("../../scripts/profile-options") as { offlineRoads: RoadLegProvider; testTrips: () => Array<[Place, Place]> } // eslint-disable-line @typescript-eslint/no-require-imports

/**
 * "Are the buses crowded?" (profile rules plan, task 5). BMTC publishes no crowd numbers, so the app either predicts from
 * sample data (busy mornings and evenings, quiet afternoons) or takes the rider's own answer. The answer is about buses
 * only: the metro keeps BMRCL's real numbers.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const SILK_BOARD = { name: "Silk Board Junction", latitude: 12.9172, longitude: 77.6232 }
const MAJESTIC = { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }
const TRIP = { origin: SILK_BOARD, destination: MAJESTIC, weather: "clear" as const }
const at = (time: string) => `2026-12-28T${time}:00` // a Monday
const monday = (hour: number, minute = 0) => new Date(2026, 11, 28, hour, minute)
const sunday = (hour: number, minute = 0) => new Date(2026, 11, 27, hour, minute)

const busesOf = (routes: MultimodalRoute[]) => routes.flatMap((r) => r.segments).filter((s) => s.mode === "bus")
const plan = (more: Partial<MultimodalRequest>) => planTrip({ ...TRIP, ...more }, { skipWeatherEffect: true, skipPaths: true })
/** Why this bus was left out by the crowd rule, if it was. */
const refused = (p: { excludedRoutes: Array<{ reasonType: string; reason: string }> }, number: string) =>
  p.excludedRoutes.find((e) => e.reasonType === "crowd" && e.reason.includes(`Bus ${number} `))?.reason

const oneLeg = (segment: RouteSegment) => ({ id: "r", segments: [segment] }) as unknown as MultimodalRoute
const leg = (mode: "metro" | "bus", from: string, to: string, number?: string) => ({
  id: `${mode}-${from}`, mode, from: { name: from, latitude: 0, longitude: 0 }, to: { name: to, latitude: 0, longitude: 0 },
  distanceMeters: 5000, durationSeconds: 900, estimatedFare: 20, instruction: "", geometry: { type: "LineString", coordinates: [] },
  transitDetails: { lineName: mode === "bus" ? `Bus ${number}` : "Purple Line", lineColor: "#000", stopCount: 4, stops: [], waitMinutes: 5, ...(number ? { routeNumber: number } : {}) },
}) as unknown as RouteSegment

async function run() {
  console.log("🧪 Running bus-crowd answer tests...\n")
  setMultimodalRoadLegProviderForTesting(offlineRoads)
  try {
    console.log("1️⃣ Without an answer: sample data, quiet from 11 AM to 4 PM and never quiet in the rush hours...")
    const legs = new Map<string, RouteSegment>()
    for (const [origin, destination] of testTrips()) {
      const pool = await multimodalService.generateRoutes({ origin, destination, profile: "senior", departureTime: at("14:30") }, { pool: true })
      for (const s of busesOf(pool)) legs.set(`${s.transitDetails?.routeNumber}|${s.from.name}|${s.to.name}`, s)
    }
    assert(legs.size >= 100, `(sanity) the 30 test trips have many different bus rides (${legs.size})`)
    const rides = [...legs.values()]
    const levels = async (when: Date, some = rides) => Promise.all(some.map(async (s) => (await crowdService.routeSummary(oneLeg(s), when)).legs![0].level))
    const quietShare = (list: Array<CrowdLevel | undefined>) => Math.round((100 * list.filter((l) => l === "LOW").length) / list.length)
    for (const hour of [11, 12, 13, 14, 15]) {
      // The rides that are over by 3:59 PM. A longer one ends when the evening rush builds up.
      const inTime = rides.filter((s) => hour * 60 + s.durationSeconds / 60 < 16 * 60)
      const weekday = quietShare(await levels(monday(hour), inTime)), weekend = quietShare(await levels(sunday(hour), inTime))
      assert(weekday >= 90, `weekday ${hour}:00: at least 90% of ${inTime.length} bus rides are quiet (${weekday}%)`)
      assert(weekend >= 90, `Sunday ${hour}:00: at least 90% of ${inTime.length} bus rides are quiet (${weekend}%)`)
    }
    for (const hour of [8, 9, 18, 19]) {
      const share = quietShare(await levels(monday(hour)))
      assert(share === 0, `weekday ${hour}:00: no bus ride is quiet (${share}%)`)
    }
    // The metro keeps its own numbers: a station BMRCL gave no figures for still follows the old curve.
    const noData = METRO_STATIONS.find((s) => s.name.startsWith("Hulimavu"))!
    assert((await crowdService.stationEstimate(noData.id, noData.name, sunday(13))).crowdLevel === "MEDIUM", "a metro station without BMRCL figures is untouched by the bus values")
    console.log("   ✅ sample data\n")

    console.log("2️⃣ The rider's answer decides for bus rides, and only for them...")
    const number = BUS_ROUTES.find((r) => busRouteCrowdLevel(r.id, "weekday", 8) === "HIGH")!.number
    const mixed = { id: "r", segments: [leg("metro", "MG Road Metro", "Majestic Metro"), leg("bus", "Kempegowda Bus Station", "Jayanagar 4th Block Bus Stop", number)] } as unknown as MultimodalRoute
    const predicted = await crowdService.routeSummary(mixed, monday(8, 30))
    const quiet = await crowdService.routeSummary(mixed, monday(8, 30), { busCrowd: "quiet" })
    const crowded = await crowdService.routeSummary(mixed, monday(8, 30), { busCrowd: "crowded" })
    assert(predicted.legs![1].source === "DEMO_DATA" && predicted.legs![1].level !== "LOW", `(sanity) predicted: sample data, busy at 8:30 (${predicted.legs![1].level})`)
    assert(quiet.legs![1].level === "LOW" && quiet.legs![1].source === "RIDER_ANSWER", `"not crowded": the bus counts as quiet, by the rider's own answer (${quiet.legs![1].level}, ${quiet.legs![1].source})`)
    assert(crowded.legs![1].level === "HIGH" && crowded.legs![1].source === "RIDER_ANSWER", `"crowded": the bus counts as packed (${crowded.legs![1].level}, ${crowded.legs![1].source})`)
    assert(quiet.legs![1].boardLevel === undefined && quiet.legs![1].onboardLevel === undefined, "no sample reading is shown beside the rider's answer")
    assert(JSON.stringify(quiet.legs![0]) === JSON.stringify(predicted.legs![0]), "the metro ride is the same with or without the answer")
    const busOnly = oneLeg(leg("bus", "Kempegowda Bus Station", "Jayanagar 4th Block Bus Stop", number))
    const quietBus = await crowdService.routeSummary(busOnly, monday(8, 30), { busCrowd: "quiet" })
    assert(quietBus.source === "RIDER_ANSWER" && quietBus.level === "LOW" && quietBus.summary.includes("You said the buses are not crowded"), `the route says whose word it is ("${quietBus.summary}")`)
    const crowdedBus = await crowdService.routeSummary(busOnly, monday(14), { busCrowd: "crowded" })
    assert(crowdedBus.summary.includes("You said the buses are crowded"), `and for crowded too ("${crowdedBus.summary}")`)
    assert(quiet.source === "HISTORICAL_DATA", `a route with a metro ride is still led by the real data (${quiet.source})`)
    console.log("   ✅ the answer\n")

    console.log("3️⃣ How full the train is, as a number...")
    const ids = ["MG Road Metro", "Majestic Metro"].map((n) => METRO_STATIONS.find((s) => s.name === n)!.id)
    const real = metroOnboardCrowd(ids[0], ids[1], "weekday", 8)!
    assert(predicted.legs![0].fullPercent === Math.round(real.load * 100), `the ride says how full its fullest stretch is (${predicted.legs![0].fullPercent}%)`)
    assert(predicted.legs![1].fullPercent === undefined, "a bus has no such number: nobody counted")
    console.log("   ✅ train load\n")

    console.log("4️⃣ Senior, Silk Board → Majestic: bus 360-K...")
    const afternoon = await plan({ profile: "senior", departureTime: at("14:30") })
    const morning = await plan({ profile: "senior", departureTime: at("08:45") })
    assert(!refused(afternoon, "360-K"), `14:30: passes the crowd rule (${refused(afternoon, "360-K")})`)
    assert(Boolean(refused(morning, "360-K")), "08:45: does not")
    const saidQuiet = await plan({ profile: "senior", departureTime: at("08:45"), busCrowd: "quiet" })
    assert(!refused(saidQuiet, "360-K"), `08:45 and "not crowded": passes (${refused(saidQuiet, "360-K")})`)
    const saidCrowded = await plan({ profile: "senior", departureTime: at("14:30"), busCrowd: "crowded" })
    assert(busesOf(saidCrowded.rankedRoutes).length === 0, "14:30 and \"crowded\": no bus on the list")
    assert(/^You said the buses are crowded/.test(refused(saidCrowded, "360-K") ?? ""), `and the reason is the rider's own answer ("${refused(saidCrowded, "360-K")}")`)
    console.log("   ✅ senior\n")

    console.log("5️⃣ Whoever never takes a bus still does not...")
    for (const profile of ["wheelchair", "pregnant", "stroller"] as const) {
      for (const time of ["08:45", "14:30"]) {
        const p = await plan({ profile, departureTime: at(time), busCrowd: "quiet" })
        assert(p.rankedRoutes.length > 0 && busesOf(p.rankedRoutes).length === 0, `${profile} at ${time}: no bus, even when the buses are said to be quiet`)
      }
    }
    console.log("   ✅ never a bus\n")

    console.log("6️⃣ The answer is kept when the plan is made again...")
    const swap = await planSwap({ ...TRIP, profile: "senior", departureTime: at("14:30"), busCrowd: "crowded", reason: "missed_stop" })
    assert(busesOf(swap.plan.rankedRoutes).length === 0 && Boolean(refused(swap.plan, "360-K")), "Swap Now: still no bus after \"crowded\"")
    const ride = (await multimodalService.generateRoutes({ ...TRIP, profile: "senior", departureTime: at("14:30") }, { pool: true })).find((r) => r.segments.some((s) => s.transitDetails?.routeNumber === "360-K"))!
    const legsOf = ride.segments.map((s) => ({ mode: s.mode, from: s.from, to: s.to, durationSeconds: s.durationSeconds, estimatedFare: s.estimatedFare, routeId: s.transitDetails?.routeId, routeNumber: s.transitDetails?.routeNumber }))
    const planB = async (busCrowd?: "quiet" | "crowded") => (await checkFailSafe({ ...TRIP, profile: "senior", departureTime: at("14:30"), busCrowd, legs: legsOf })).plans.flatMap((p) => (p.route ? [p.route] : []))
    assert(busesOf(await planB("crowded")).length === 0, "Plan B: no bus after \"crowded\"")
    const rows = (await compareProfiles({ ...TRIP, departureTime: at("14:30"), busCrowd: "crowded" })).rows
    const senior = rows.find((r) => r.profile === "senior")!
    assert(!senior.best!.legs.some((l) => l.startsWith("Bus")) && (senior.excludedByReason.crowd ?? 0) > 0, "Compare all profiles: the senior row follows the answer")
    console.log("   ✅ kept\n")

    console.log("7️⃣ The web address accepts only the known answers...")
    const post = (body: object) => request(app).post("/api/routes/multimodal").send({ ...TRIP, departureTime: at("14:30"), profile: "senior", ...body })
    assert((await post({ busCrowd: "maybe" })).status === 400, "busCrowd: \"maybe\" is refused")
    assert((await post({ wheelchairFolds: "yes" })).status === 400, "wheelchairFolds: \"yes\" is refused")
    const good = await post({ busCrowd: "crowded", wheelchairFolds: true })
    assert(good.status === 200 && busesOf(good.body.data).length === 0, `both together work (${good.status})`)
    console.log("   ✅ checked\n")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }

  if (failed > 0) {
    console.error(`\n❌ ${failed} BUS-CROWD CHECK(S) FAILED (${passed} passed)`)
    process.exit(1)
  }
  console.log(`🎉 ALL ${passed} BUS-CROWD CHECKS PASSED!`)
  process.exit(0)
}

run().catch((error) => { console.error(error); process.exit(1) })
