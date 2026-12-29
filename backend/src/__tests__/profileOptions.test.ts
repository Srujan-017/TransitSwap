process.env.WEATHER_SOURCE = process.env.WEATHER_SOURCE || "clear"
import { OPTION_RULES } from "../services/optionRules"
import { ACCESSIBLE_CAB_FARE, CAB_FARE, COMFORT_LIMITS, POLICY_PROFILES, PROFILE_POLICIES, applyProfileTiming, packedText, withFoldingWheelchair, withSecondVehicle } from "../services/profilePolicy"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { keepPromises, planTrip } from "../services/tripPlanner"
import type { EnrichedRoute, LegCrowd } from "../types/intelligence"
import type { MultimodalRequest, MultimodalRoute, RouteSegment } from "../types/multimodal"

type Place = { name: string; latitude: number; longitude: number }
const { offlineRoads, testTrips } = require("../../scripts/profile-options") as { offlineRoads: RoadLegProvider; testTrips: () => Array<[Place, Place]> } // eslint-disable-line @typescript-eslint/no-require-imports

/**
 * What riders with special needs and riders who want comfort are offered (profile rules plan, tasks 6 and 7): a real choice,
 * not only an auto. Real planner, estimated roads, Monday 28 December 2026.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const P = (name: string, latitude: number, longitude: number): Place => ({ name, latitude, longitude })
const DBIT = P("Don Bosco Institute of Technology", 12.88226, 77.44494)
const MAJESTIC = P("Majestic", 12.9767, 77.5713)
const SILK_BOARD = P("Silk Board Junction", 12.9172, 77.6232)
const KORAMANGALA = P("Koramangala", 12.9352, 77.6245)
const INDIRANAGAR = P("Indiranagar", 12.9719, 77.6412)
const HEBBAL = P("Hebbal", 13.0355, 77.5971)
const SHIVAJINAGAR = P("Shivajinagar", 12.9868, 77.6047)
const FIVE = ["wheelchair", "senior", "pregnant", "stroller", "reduced_mobility"] as const

const ask = (origin: Place, destination: Place, time: string, profile: MultimodalRequest["profile"], more: Partial<MultimodalRequest> = {}) =>
  planTrip({ origin, destination, profile, departureTime: `2026-12-28T${time}:00`, weather: "clear", ...more }, { skipWeatherEffect: true, skipPaths: true })
const kindOf = (route: MultimodalRoute) => {
  const has = (mode: string) => route.segments.some((s) => s.mode === mode)
  return has("metro") ? "metro" : has("bus") ? "bus" : has("auto") ? "road" : "walk"
}
const kinds = (routes: MultimodalRoute[]) => routes.map(kindOf).join(", ")
const vehiclesOf = (route: MultimodalRoute) => route.segments.filter((s) => s.mode === "auto").map((s) => s.vehicle)
const minutes = (route: MultimodalRoute) => Math.round(route.totalDurationSeconds / 60)
const busNumbers = (route: MultimodalRoute) => route.segments.filter((s) => s.mode === "bus").map((s) => s.transitDetails?.routeNumber)

const seg = (mode: RouteSegment["mode"], from: string, to: string, distanceMeters: number, durationSeconds: number, estimatedFare: number): RouteSegment => ({
  id: `${mode}-${from}`, mode, from: P(from, 12.9, 77.5), to: P(to, 12.9, 77.5), distanceMeters, durationSeconds, estimatedFare,
  instruction: mode === "auto" ? `Take Auto from ${from} to ${to}` : "", geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.5, 12.9]] },
})
const routeOf = (id: string, segments: RouteSegment[]) => ({
  id, label: "BALANCED", labelDisplay: "", labelColor: "", segments, modes: [...new Set(segments.map((s) => s.mode))], summary: "", totalDistanceMeters: 0,
  totalDurationSeconds: segments.reduce((n, s) => n + s.durationSeconds, 0), totalWalkingMeters: 0, totalFare: segments.reduce((n, s) => n + s.estimatedFare, 0), transferCount: 0, isDemoData: true,
}) as unknown as MultimodalRoute
const AT_11 = new Date(2026, 11, 28, 11, 0)

async function run() {
  console.log("🧪 Running profile option tests...\n")

  console.log("1️⃣ The two rule tables agree...")
  for (const profile of POLICY_PROFILES) assert(PROFILE_POLICIES[profile].packedTrain === OPTION_RULES[profile].packedTrain, `${profile}: packed trains are "${PROFILE_POLICIES[profile].packedTrain}" in both tables`)
  assert(PROFILE_POLICIES.reduced_mobility.maxWalkLegM === 200 && PROFILE_POLICIES.reduced_mobility.maxWalkTotalM === 300, "reduced mobility walks at most 200 m at a time and 300 m in all")
  console.log("   ✅ tables\n")

  console.log("2️⃣ The same ride in a second vehicle...")
  const leave = [seg("auto", "Home", "Office", 5000, 1200, 95)]
  const cab = applyProfileTiming(routeOf("ride", leave), PROFILE_POLICIES.wheelchair)
  const [first, second, ...more] = withSecondVehicle([cab], PROFILE_POLICIES.wheelchair, AT_11)
  assert(first === cab && more.length === 0, "the accessible cab stays first, one ride is added")
  assert(second.sameRideBy === "auto" && second.id === "ride-auto" && second.segments[0].vehicle === "auto", "wheelchair: the same ride by auto")
  assert(second.totalDurationSeconds === 1200 && cab.totalDurationSeconds === 1200 + ACCESSIBLE_CAB_FARE.bookingWaitMin * 60, "an auto needs no booking time")
  assert(second.totalFare < cab.totalFare && second.segments[0].instruction === "Take Auto from Home to Office", `the auto costs the meter fare (Rs ${second.totalFare} against Rs ${cab.totalFare})`)
  const senior = withSecondVehicle([applyProfileTiming(routeOf("ride", leave), PROFILE_POLICIES.senior)], PROFILE_POLICIES.senior, AT_11)
  assert(senior.length === 2 && senior[1].sameRideBy === "cab" && senior[1].totalFare === CAB_FARE.base + 5 * CAB_FARE.perKm, `senior: the same ride by cab (Rs ${senior[1]?.totalFare})`)
  const metro = routeOf("metro", [seg("metro", "A Metro", "B Metro", 9000, 1500, 30)])
  assert(withSecondVehicle([metro, cab], PROFILE_POLICIES.wheelchair, AT_11).length === 2, "with a metro route on the list there is a choice already: no second vehicle")
  const bags = withSecondVehicle([applyProfileTiming(routeOf("ride", leave), PROFILE_POLICIES.luggage), metro], PROFILE_POLICIES.luggage, AT_11)
  assert(bags.map((r) => r.id).join(" ") === "ride ride-cab metro", `heavy luggage: always an auto and a cab, side by side (${bags.map((r) => r.id).join(" ")})`)
  assert(withSecondVehicle([metro], PROFILE_POLICIES.luggage, AT_11).length === 1, "no ride by road on the list: nothing to repeat")
  // Pregnant: a cab only from 3 km, so on a short ride the second vehicle is the cab.
  const short = withSecondVehicle([applyProfileTiming(routeOf("ride", [seg("auto", "Home", "Office", 2000, 500, 45)]), PROFILE_POLICIES.pregnant)], PROFILE_POLICIES.pregnant, AT_11)
  assert(short[0].segments[0].vehicle === "auto" && short[1].segments[0].vehicle === "cab", "pregnant, 2 km: an auto first, then a cab")
  console.log("   ✅ second vehicle\n")

  console.log("3️⃣ An accessible cab is booked once per trip...")
  const twice = applyProfileTiming(routeOf("two", [seg("auto", "Home", "A Metro", 3000, 600, 60), seg("metro", "A Metro", "B Metro", 9000, 1500, 30), seg("auto", "B Metro", "Office", 3000, 600, 60)]), PROFILE_POLICIES.wheelchair)
  const changes = 2 * PROFILE_POLICIES.wheelchair.transferBufferMin * 60
  assert(twice.totalDurationSeconds === 2700 + changes + ACCESSIBLE_CAB_FARE.bookingWaitMin * 60, `two cab rides, one booking (${twice.totalDurationSeconds} s)`)
  const folding = withFoldingWheelchair(PROFILE_POLICIES.wheelchair)
  assert(folding.firstLastMile === "auto" && folding.secondVehicle === "accessible_cab" && folding.stationNeed === "step_free" && folding.maxWalkTotalM === 300, "a folding wheelchair changes the vehicle and nothing else")
  assert(withFoldingWheelchair(PROFILE_POLICIES.senior) === PROFILE_POLICIES.senior, "and means nothing for the other riders")
  console.log("   ✅ booking\n")

  console.log("4️⃣ A learned order never puts a packed train first, and keeps the second vehicle behind its ride...")
  const leg = (level: LegCrowd["level"], mode: LegCrowd["mode"] = "metro"): LegCrowd => ({ segmentId: "s", mode, label: "Purple Line", from: "A", to: "B", level, source: "HISTORICAL_DATA", fullPercent: 81 })
  const option = (id: string, legs: LegCrowd[] = [], sameRideBy?: "auto") => ({ id, crowd: { level: "LOW", source: "HISTORICAL_DATA", summary: "", stations: [], legs }, ...(sameRideBy ? { sameRideBy } : {}) }) as unknown as EnrichedRoute
  const order = (routes: EnrichedRoute[]) => keepPromises(routes, OPTION_RULES.senior).map((r) => r.id).join(" ")
  assert(order([option("packed", [leg("HIGH")]), option("metro", [leg("MEDIUM")]), option("cab")]) === "metro cab packed", "the packed train goes last, the learned order stays for the rest")
  assert(order([option("cab-auto", [], "auto"), option("metro", [leg("LOW")]), option("cab")]) === "metro cab cab-auto", "the auto follows its cab")
  assert(packedText(leg("HIGH")) === "Very crowded at this time: 81% full", packedText(leg("HIGH")))
  assert(!/%/.test(packedText({ ...leg("HIGH"), source: "RECENT_USER_REPORT" })), "a crowd that riders just reported has no percentage")
  console.log("   ✅ order\n")

  setMultimodalRoadLegProviderForTesting(offlineRoads)
  try {
    console.log("5️⃣ Don Bosco Institute → Majestic, 6:30 PM: two options each, the metro first...")
    for (const profile of FIVE) {
      const { rankedRoutes } = await ask(DBIT, MAJESTIC, "18:30", profile)
      assert(kinds(rankedRoutes) === "metro, road", `${profile}: the metro, then a ride by road (${kinds(rankedRoutes)})`)
      assert(rankedRoutes.every((r) => !r.sameRideBy), `${profile}: two different ways to travel, so no second vehicle`)
      if (profile === "wheelchair") assert(minutes(rankedRoutes[0]) === 78 && vehiclesOf(rankedRoutes[0]).every((v) => v === "accessible_cab"), `wheelchair: cab and metro in 78 min (${minutes(rankedRoutes[0])})`)
      assert(rankedRoutes[0].profileFit?.isBest === true && rankedRoutes[1].profileFit?.rank === 2, `${profile}: ranked 1 and 2`)
    }
    console.log("   ✅ metro first\n")

    console.log("6️⃣ Silk Board → Majestic, 2:30 PM: a quiet bus for a senior, never one for a stroller...")
    const quiet = await ask(SILK_BOARD, MAJESTIC, "14:30", "senior")
    assert(kinds(quiet.rankedRoutes.slice(0, 3)) === "bus, metro, road", `senior: bus, then metro, then auto (${kinds(quiet.rankedRoutes)})`)
    assert(busNumbers(quiet.rankedRoutes[0]).join() === "360-K", `senior: bus 360-K (${busNumbers(quiet.rankedRoutes[0]).join()})`)
    assert(quiet.rankedRoutes[0].profileFit!.reasons.some((r) => /not crowded at that time \(sample data\)/.test(r)), "the reason says the bus crowd is sample data")
    const stroller = await ask(SILK_BOARD, MAJESTIC, "14:30", "stroller")
    assert(["metro", "road"].every((kind) => stroller.rankedRoutes.some((r) => kindOf(r) === kind)) && stroller.rankedRoutes.every((r) => busNumbers(r).length === 0), `stroller: metro and auto, no bus (${kinds(stroller.rankedRoutes)})`)
    console.log("   ✅ quiet bus\n")

    console.log("7️⃣ Where no metro is near: a real choice all the same...")
    const across = await ask(KORAMANGALA, INDIRANAGAR, "11:00", "senior")
    assert(kinds(across.rankedRoutes.slice(0, 2)) === "road, bus", `senior, Koramangala → Indiranagar: an auto, then a quiet bus (${kinds(across.rankedRoutes)})`)
    const wheel = await ask(KORAMANGALA, INDIRANAGAR, "11:00", "wheelchair")
    assert(wheel.rankedRoutes.length === 2 && vehiclesOf(wheel.rankedRoutes[0])[0] === "accessible_cab" && wheel.rankedRoutes[1].sameRideBy === "auto", "wheelchair: an accessible cab, then the same ride by auto")
    assert(wheel.rankedRoutes[1].profileFit!.reasons[0] === "The same ride by auto. Only if your wheelchair folds and you can move to a seat.", `with the condition (${wheel.rankedRoutes[1].profileFit!.reasons[0]})`)
    assert(!wheel.rankedRoutes[1].profileFit!.tips.some((tip) => /Book/.test(tip)) && wheel.rankedRoutes[0].profileFit!.tips.some((tip) => /Book/.test(tip)), "only the accessible cab has to be booked")
    assert(wheel.rankedRoutes[0].summary.includes("Accessible cab") && !wheel.rankedRoutes[1].summary.includes("cab"), `each summary names its own vehicle (${wheel.rankedRoutes.map((r) => r.summary).join(" | ")})`)
    const north = await ask(HEBBAL, SHIVAJINAGAR, "11:00", "stroller")
    assert(north.rankedRoutes.map((r) => vehiclesOf(r).join()).join(" ") === "auto cab", `stroller, Hebbal → Shivajinagar: an auto and a cab (${north.rankedRoutes.map((r) => vehiclesOf(r).join()).join(" ")})`)
    assert(north.rankedRoutes[1].profileFit!.reasons[0].includes("more room for bags"), "the cab says what it is good for")
    assert(north.excludedRoutes.some((e) => / \(metro\)/.test(e.summary) && e.reason.length > 0), "and the list of removed routes says why no metro route is offered")
    console.log("   ✅ no metro near\n")

    console.log("8️⃣ A wheelchair that folds: autos instead of accessible cabs, everything else the same...")
    for (const [origin, destination, time] of [[DBIT, MAJESTIC, "18:30"], [SILK_BOARD, MAJESTIC, "14:30"], [KORAMANGALA, INDIRANAGAR, "11:00"]] as Array<[Place, Place, string]>) {
      const { rankedRoutes } = await ask(origin, destination, time, "wheelchair", { wheelchairFolds: true })
      const own = rankedRoutes.filter((r) => !r.sameRideBy)
      assert(own.length > 0 && own.flatMap(vehiclesOf).every((v) => v === "auto"), `${origin.name} → ${destination.name}: every accessible cab became an auto`)
      assert(rankedRoutes.filter((r) => r.sameRideBy).every((r) => r.sameRideBy === "accessible_cab"), "the accessible cab is the second vehicle now")
      assert(rankedRoutes.every((r) => busNumbers(r).length === 0 && r.totalWalkingMeters <= 300), "still no bus and no long walk")
    }
    console.log("   ✅ folds\n")

    console.log("9️⃣ Heavy luggage: an auto and a cab from door to door, the metro first only when it is much quicker...")
    const bagsList = (routes: MultimodalRoute[]) => routes.map((r) => (kindOf(r) === "road" ? vehiclesOf(r)[0] : kindOf(r))).join(", ")
    const far = (await ask(DBIT, MAJESTIC, "18:30", "luggage")).rankedRoutes
    assert(bagsList(far) === "metro, auto, cab", `Don Bosco Institute → Majestic, 6:30 PM: the metro first (${bagsList(far)})`)
    assert(minutes(far[1]) - minutes(far[0]) >= 20 && vehiclesOf(far[0]).every((v) => v === "auto") && far[0].totalWalkingMeters <= 300, `because it saves ${minutes(far[1]) - minutes(far[0])} min, with an auto at both ends`)
    const near = (await ask(SILK_BOARD, MAJESTIC, "14:30", "luggage")).rankedRoutes
    assert(bagsList(near) === "auto, cab, metro", `Silk Board → Majestic, 2:30 PM: the auto, the cab, then the metro (${bagsList(near)})`)
    assert(near[0].totalFare < near[1].totalFare && near[0].totalDurationSeconds === near[1].totalDurationSeconds && near[1].profileFit!.reasons[0].includes("more room for bags"), "the cab costs more, takes as long and has more room for bags")
    assert(bagsList((await ask(KORAMANGALA, INDIRANAGAR, "11:00", "luggage")).rankedRoutes) === "auto, cab", "Koramangala → Indiranagar: an auto and a cab")
    const four = (await ask(SILK_BOARD, MAJESTIC, "14:30", "luggage", { travellers: [{ profile: "luggage", count: 4 }] })).rankedRoutes[0]
    assert(four.groupFare?.breakdown === "2 autos per ride" && four.groupFare.total === four.totalFare * 2, `four people with bags pay for two autos (${four.groupFare?.breakdown}, Rs ${four.groupFare?.total})`)
    console.log("   ✅ luggage\n")

    console.log("🔟 Bags on the metro: the metro card says what BMRCL allows...")
    assert(far[0].bagRule === true && far.slice(1).every((r) => r.bagRule === undefined), "the metro route carries the bag rule, the auto and the cab do not")
    const withBags = (await ask(DBIT, MAJESTIC, "18:30", "standard", { travellers: [{ profile: "standard", count: 1 }, { profile: "luggage", count: 1 }] })).rankedRoutes
    assert(withBags.every((r) => (r.bagRule === true) === (kindOf(r) === "metro")), "and so it does when one of a group has the bags")
    assert((await ask(DBIT, MAJESTIC, "18:30", "stroller")).rankedRoutes.every((r) => r.bagRule === undefined), "nobody else is told about bags")
    console.log("   ✅ bag rule\n")

    console.log("1️⃣1️⃣ Comfort: the metro when it is not packed, little walking, a cab instead of an auto...")
    const easy = await ask(SILK_BOARD, MAJESTIC, "14:30", "comfort")
    assert(kindOf(easy.rankedRoutes[0]) === "metro" && easy.rankedRoutes[0].totalWalkingMeters === 0, `Silk Board → Majestic, 2:30 PM: a metro route without walking first (${kinds(easy.rankedRoutes)}, ${easy.rankedRoutes[0].totalWalkingMeters} m)`)
    assert(easy.rankedRoutes.some((r) => kindOf(r) === "road"), "and the ride by road is there too")
    const nearby = (await ask(KORAMANGALA, INDIRANAGAR, "11:00", "comfort")).rankedRoutes
    assert(kindOf(nearby[0]) === "road" && vehiclesOf(nearby[0]).join() === "cab" && nearby[0].totalWalkingMeters === 0, `Koramangala → Indiranagar: no metro within comfort's limits, so a cab all the way first (${nearby.map((r) => `${kindOf(r)} ${vehiclesOf(r).join()}`).join(" | ")})`)
    assert(nearby.every((r) => kindOf(r) === "road") ? nearby[1]?.sameRideBy === "auto" : true, "with nothing else on the list, the same ride by auto follows it")
    for (const [origin, destination] of testTrips().slice(0, 10)) {
      for (const time of ["08:45", "14:30", "18:30"]) {
        const { rankedRoutes, excludedRoutes } = await ask(origin, destination, time, "comfort")
        const tag = `comfort, ${origin.name} → ${destination.name}, ${time}`
        assert(rankedRoutes.length >= 1 && rankedRoutes.length <= OPTION_RULES.comfort.maxOptions, `${tag}: at most ${OPTION_RULES.comfort.maxOptions} options (${rankedRoutes.length})`)
        assert(rankedRoutes.every((r) => r.segments.every((s) => s.mode !== "walking" || s.distanceMeters <= COMFORT_LIMITS.walkLegM) && r.totalWalkingMeters <= COMFORT_LIMITS.walkTotalM), `${tag}: no walk over ${COMFORT_LIMITS.walkLegM} m, ${COMFORT_LIMITS.walkTotalM} m in all`)
        assert(rankedRoutes.every((r) => r.segments.every((s) => s.mode !== "auto" || r.sameRideBy === "auto" || s.vehicle === (s.distanceMeters >= COMFORT_LIMITS.cabFromM ? "cab" : "auto"))), `${tag}: a cab from ${COMFORT_LIMITS.cabFromM} m`)
        assert(!kindOf(rankedRoutes[0]).includes("bus"), `${tag}: a bus is never first`)
        assert(rankedRoutes.every((r) => r.segments.every((s) => s.mode !== "bus" || r.crowd?.legs?.find((l) => l.segmentId === s.id)?.level === "LOW")), `${tag}: only quiet buses`)
        const packed = rankedRoutes.map((r) => r.crowd?.legs?.some((l) => l.mode === "metro" && l.level === "HIGH") ?? false)
        assert(!packed.includes(true) || packed.indexOf(true) > packed.lastIndexOf(false), `${tag}: packed trains last`)
        assert(excludedRoutes.length > 0 && excludedRoutes.every((e) => e.reason.length > 0), `${tag}: what was removed is listed with its reason`)
      }
    }
    const rules = easy.profileRules.join(" ")
    assert(/150 m at a time and 300 m in total/.test(rules) && /cab .*1 km/i.test(rules) && /A metro route is listed first when/.test(rules), `its rules are on the page (${rules})`)
    console.log("   ✅ comfort\n")

    console.log("1️⃣2️⃣ Comfort in heavy rain: hardly any walking, no auto, and round the flooded places...")
    for (const [origin, destination] of testTrips().slice(0, 10)) {
      const tag = `comfort in heavy rain, ${origin.name} → ${destination.name}`
      const { rankedRoutes } = await ask(origin, destination, "18:30", "comfort", { weather: "heavy_rain" })
      assert(rankedRoutes.every((r) => r.segments.every((s) => s.mode !== "walking" || s.distanceMeters <= COMFORT_LIMITS.rainWalkLegM) && r.totalWalkingMeters <= COMFORT_LIMITS.rainWalkTotalM), `${tag}: no walk over ${COMFORT_LIMITS.rainWalkLegM} m`)
      assert(rankedRoutes.flatMap(vehiclesOf).every((v) => v === "cab"), `${tag}: every ride by road is a cab (${rankedRoutes.flatMap(vehiclesOf).join()})`)
      const severe = (r: MultimodalRoute) => new Set((r.floodWarnings ?? []).filter((w) => w.severity === "severe").map((w) => w.spotId)).size
      const quickest = Math.min(...rankedRoutes.map((r) => r.totalDurationSeconds))
      const inTime = rankedRoutes.filter((r) => r.totalDurationSeconds <= quickest + 15 * 60)
      assert(severe(rankedRoutes[0]) <= Math.min(...inTime.map(severe)), `${tag}: no option within 15 min of the quickest passes fewer severe flooding spots than the first`)
    }
    console.log("   ✅ comfort in the rain\n")

    console.log("1️⃣3️⃣ Ten trips, three times of day: always a choice, packed trains last and only for those who may take them...")
    let packedSeen = 0
    for (const [origin, destination] of testTrips().slice(0, 10)) {
      for (const time of ["08:45", "14:30", "18:30"]) {
        for (const profile of POLICY_PROFILES) {
          const { rankedRoutes } = await ask(origin, destination, time, profile)
          const tag = `${profile}, ${origin.name} → ${destination.name}, ${time}`
          // For heavy luggage two are picked, and the cab is always added.
          const most = OPTION_RULES[profile].maxOptions + (PROFILE_POLICIES[profile].bothVehicles ? 1 : 0)
          assert(rankedRoutes.length >= 2 && rankedRoutes.length <= most, `${tag}: 2 to ${most} options (${rankedRoutes.length})`)
          const packed = rankedRoutes.map((r) => r.crowd?.legs?.some((l) => l.mode === "metro" && l.level === "HIGH") ?? false)
          if (PROFILE_POLICIES[profile].packedTrain === "never") { assert(!packed.includes(true), `${tag}: no packed train`); continue }
          assert(!packed.includes(true) || packed.indexOf(true) > packed.lastIndexOf(false), `${tag}: packed trains after everything else`)
          rankedRoutes.forEach((route, i) => {
            if (!packed[i]) return
            packedSeen++
            assert(route.accessibility!.warnings.some((w) => /^Very crowded at this time: \d+% full/.test(w)), `${tag}: the packed train carries its warning`)
          })
        }
      }
    }
    assert(packedSeen > 0, `(sanity) packed trains were offered with a warning: ${packedSeen}`)
    console.log(`   ✅ ${packedSeen} packed trains, all last and with a warning\n`)
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} PROFILE OPTION TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
