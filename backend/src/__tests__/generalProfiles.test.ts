process.env.WEATHER_SOURCE = "clear"
import { DEARER_MUST_SAVE_MIN, OPTION_RULES, SLOWER_MUST_SAVE_RS, routeKind, type RoutingProfile } from "../services/optionRules"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { GENERAL_PROFILE_RULES, keepPromises, planTrip } from "../services/tripPlanner"
import type { EnrichedRoute, LegCrowd } from "../types/intelligence"
import type { MultimodalRequest, MultimodalRoute, RouteSegment } from "../types/multimodal"

type Place = { name: string; latitude: number; longitude: number }
const { offlineRoads, testTrips } = require("../../scripts/profile-options") as { offlineRoads: RoadLegProvider; testTrips: () => Array<[Place, Place]> } // eslint-disable-line @typescript-eslint/no-require-imports

/**
 * What riders without special needs are offered (profile rules plan, task 8): cheapest is really the lowest fare, fastest the
 * fewest minutes, and standard every sensible way to go. Real planner, estimated roads, Monday 28 December 2026.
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
const HEBBAL = P("Hebbal", 13.0355, 77.5971)
const SHIVAJINAGAR = P("Shivajinagar", 12.9868, 77.6047)
const BANASHANKARI = P("Banashankari", 12.9254, 77.5468)
const JAYANAGAR = P("Jayanagar", 12.9293, 77.583)
const UTTARAHALLI = P("Uttarahalli", 12.90557, 77.54554)
const PANATHUR = P("Panathur", 12.93515, 77.70475)
const CARMELARAM = P("Carmelaram", 12.9112, 77.70651)
const JAKKASANDRA = P("Jakkasandra", 12.92435, 77.6376)
const EVERYONE: RoutingProfile[] = ["standard", "fastest", "cheapest", "comfort", "wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"]

const ask = (origin: Place, destination: Place, time: string, profile: MultimodalRequest["profile"], more: Partial<MultimodalRequest> = {}) =>
  planTrip({ origin, destination, profile, departureTime: `2026-12-28T${time}:00`, weather: "clear", ...more }, { skipWeatherEffect: true, skipPaths: true })
const minutes = (route: MultimodalRoute) => Math.round(route.totalDurationSeconds / 60)
const fare = (route: MultimodalRoute) => Math.round(route.totalFare)
const uses = (route: MultimodalRoute, mode: string) => route.segments.some((s) => s.mode === mode)
const modes = (route: MultimodalRoute) => route.segments.filter((s) => s.mode !== "walking").map((s) => s.mode).join(" + ")
const list = (routes: MultimodalRoute[]) => routes.map((r) => `${modes(r) || "walk"} ${minutes(r)} min Rs ${fare(r)}`).join(" | ")

async function run() {
  console.log("🧪 Running general profile tests...\n")
  setMultimodalRoadLegProviderForTesting(offlineRoads)

  console.log("1️⃣ Cheapest: the lowest fare, whatever the vehicle...")
  const across = (await ask(UTTARAHALLI, PANATHUR, "18:30", "cheapest")).rankedRoutes
  assert(fare(across[0]) === 261 && modes(across[0]) === "auto + metro + auto", `Uttarahalli → Panathur: the metro with an auto at both ends, Rs 261 (${list(across)})`)
  const near = (await ask(BANASHANKARI, JAYANAGAR, "18:30", "cheapest")).rankedRoutes
  assert(fare(near[0]) === 30, `Banashankari → Jayanagar: Rs 30 first (${list(near)})`)
  assert(near[1]?.tradeOff?.extraFare === 5 && near[1]?.tradeOff?.savedMinutes === 52, `and the next one saves 52 min for Rs 5 more (${JSON.stringify(near[1]?.tradeOff)})`)
  for (const [origin, destination] of testTrips().slice(0, 8)) {
    const offers = await Promise.all(EVERYONE.map((profile) => ask(origin, destination, "18:30", profile).then((plan) => plan.rankedRoutes, () => [])))
    const [, , cheapest] = offers
    const lowest = Math.min(...offers.flat().map(fare))
    assert(fare(cheapest[0]) === lowest, `${origin.name} → ${destination.name}: nobody is offered a lower fare than cheapest's first (Rs ${fare(cheapest[0])}, lowest Rs ${lowest})`)
    assert(cheapest.slice(1).every((r) => minutes(r) <= minutes(cheapest[0]) - 5), `${origin.name} → ${destination.name}: a dearer option saves at least 5 min (${list(cheapest)})`)
  }
  console.log("   ✅ cheapest\n")

  console.log("2️⃣ Fastest: the fewest minutes, then the lower fare...")
  for (const [origin, destination] of testTrips().slice(0, 8)) {
    const { rankedRoutes } = await ask(origin, destination, "18:30", "fastest")
    const best = Math.min(...rankedRoutes.map(minutes))
    assert(minutes(rankedRoutes[0]) === best, `${origin.name} → ${destination.name}: the quickest is first (${list(rankedRoutes)})`)
    assert(fare(rankedRoutes[0]) === Math.min(...rankedRoutes.filter((r) => minutes(r) === best).map(fare)), `${origin.name} → ${destination.name}: the cheaper of two that take the same minutes`)
    const steps = rankedRoutes.filter((r) => routeKind(r) !== "road" || r === rankedRoutes[0])
    assert(steps.every((r, i) => i === 0 || fare(r) <= fare(steps[i - 1]) - 9), `${origin.name} → ${destination.name}: a slower option is cheaper, or the ride by road (${list(rankedRoutes)})`)
  }
  console.log("   ✅ fastest\n")

  console.log("3️⃣ Standard: every sensible way to go...")
  const college = (await ask(DBIT, MAJESTIC, "18:30", "standard")).rankedRoutes
  const fares = college.map(fare)
  assert(college.length >= 6 && Math.min(...fares) === 38 && Math.max(...fares) === 404, `DBIT → Majestic: at least six routes, from Rs 38 to Rs 404 (${list(college)})`)
  assert(["bus", "metro", "bus+metro", "road"].every((kind) => college.some((r) => routeKind(r) === kind)), `by bus, by metro, by both and by auto (${college.map(routeKind).join(", ")})`)
  const direct = (await ask(HEBBAL, SHIVAJINAGAR, "11:00", "standard")).rankedRoutes
  assert(modes(direct[0]) === "auto" && minutes(direct[0]) === 26, `Hebbal → Shivajinagar: the 26 min auto, not a trip more than twice as long (${list(direct)})`)
  const byRoadOnly = (await ask(CARMELARAM, JAKKASANDRA, "08:45", "standard")).rankedRoutes
  assert(byRoadOnly.map((r) => r.segments[0].vehicle ?? "auto").join() === "auto,cab" && byRoadOnly[1].sameRideBy === "cab", `Carmelaram → Jakkasandra has only the road: the auto, and the same ride by cab (${byRoadOnly.map((r) => r.summary).join(" | ")})`)
  for (const profile of ["fastest", "cheapest"] as const) {
    const { rankedRoutes } = await ask(CARMELARAM, JAKKASANDRA, "08:45", profile)
    assert(rankedRoutes.length === 1 && !rankedRoutes[0].sameRideBy, `${profile}: the cab is neither quicker nor cheaper than the auto, so it is not listed (${rankedRoutes.map((r) => r.summary).join(" | ")})`)
  }
  for (const [origin, destination] of testTrips().slice(0, 8)) {
    for (const time of ["08:45", "14:30"]) {
      const { rankedRoutes } = await ask(origin, destination, time, "standard")
      const tag = `${origin.name} → ${destination.name}, ${time}`
      const quickest = Math.min(...rankedRoutes.map((r) => r.totalDurationSeconds))
      const [fastest] = (await ask(origin, destination, time, "fastest")).rankedRoutes, [cheapest] = (await ask(origin, destination, time, "cheapest")).rankedRoutes
      assert(Math.round(quickest / 60) === minutes(fastest), `${tag}: the quickest way is on the list (${minutes(fastest)} min; ${list(rankedRoutes)})`)
      const inTime = minutes(cheapest) <= Math.max(minutes(fastest) * 2, minutes(fastest) + 45)
      assert(!inTime || Math.min(...rankedRoutes.map(fare)) === fare(cheapest), `${tag}: and so is the lowest fare (Rs ${fare(cheapest)}; ${list(rankedRoutes)})`)
      const withoutAuto = rankedRoutes.filter((r) => !uses(r, "auto") && r.totalDurationSeconds <= quickest + OPTION_RULES.standard.onFootFirstWithinMin! * 60)
      assert(rankedRoutes.length <= OPTION_RULES.standard.maxOptions, `${tag}: at most ${OPTION_RULES.standard.maxOptions} (${rankedRoutes.length})`)
      assert(withoutAuto.length === 0 || !uses(rankedRoutes[0], "auto"), `${tag}: a route without an auto is first when it is not much slower (${list(rankedRoutes)})`)
      const silly = rankedRoutes.filter((r) => uses(r, "auto") && routeKind(r) !== "road" && rankedRoutes.some((o) => o !== r && o.totalDurationSeconds < r.totalDurationSeconds && o.totalFare < r.totalFare && o.totalWalkingMeters <= r.totalWalkingMeters && (o.crowd?.legs ?? []).every((l) => l.level === "LOW")))
      assert(silly.length === 0, `${tag}: no bus or metro ride with an auto that another route beats in everything (${list(silly)})`)
      assert(new Set(rankedRoutes.map((r) => r.segments.map((s) => `${s.mode} ${s.from.name} ${s.to.name} ${s.transitDetails?.routeNumber ?? ""}`).join())).size === rankedRoutes.length, `${tag}: no route twice`)
    }
  }
  console.log("   ✅ standard\n")

  console.log("4️⃣ Every list explains itself...")
  for (const profile of EVERYONE) {
    const { rankedRoutes, profileRules } = await ask(DBIT, MAJESTIC, "18:30", profile)
    const [first, ...others] = rankedRoutes
    assert(first.whyFirst?.length === 1 && /^Listed first because .+\.$/.test(first.whyFirst[0]), `${profile}: the first route says why it is first (${first.whyFirst})`)
    assert(first.tradeOff === undefined && others.every((r) => r.whyFirst === undefined && r.tradeOff?.extraFare === fare(r) - fare(first) && r.tradeOff.savedMinutes === minutes(first) - minutes(r)), `${profile}: every other one says what it costs and saves, from the numbers on the cards`)
    assert(profileRules.length > 0 && profileRules.every((rule) => rule.length > 0), `${profile}: its rules are on the page`)
  }
  assert(/up to 10/.test(GENERAL_PROFILE_RULES.standard![0]) && OPTION_RULES.standard.maxOptions === 10, "standard's text names the number the rule uses")
  assert(GENERAL_PROFILE_RULES.standard!.join().includes(`${OPTION_RULES.standard.onFootFirstWithinMin} minutes`), "and the minutes it uses")
  assert(GENERAL_PROFILE_RULES.fastest!.join().includes(`Rs ${SLOWER_MUST_SAVE_RS} cheaper`) && GENERAL_PROFILE_RULES.cheapest!.join().includes(`${DEARER_MUST_SAVE_MIN} minutes quicker`), "and so do fastest's and cheapest's")
  console.log("   ✅ explained\n")

  console.log("5️⃣ An order that TransitDNA learned never breaks a profile's promise...")
  const leg = (mode: LegCrowd["mode"], level: LegCrowd["level"]): LegCrowd => ({ segmentId: "s", mode, label: "Purple Line", from: "A", to: "B", level, source: "HISTORICAL_DATA", fullPercent: 81 })
  const option = (id: string, usedModes: Array<RouteSegment["mode"]>, min: number, rs: number, legs: LegCrowd[] = []) =>
    ({ id, segments: usedModes.map((mode) => ({ mode })), totalDurationSeconds: min * 60, totalFare: rs, crowd: { level: "LOW", source: "HISTORICAL_DATA", summary: "", stations: [], legs } }) as unknown as EnrichedRoute
  const order = (profile: RoutingProfile, routes: EnrichedRoute[]) => keepPromises(routes, OPTION_RULES[profile]).map((r) => r.id).join(" ")
  const auto = option("auto", ["auto"], 30, 200), metro = option("metro", ["metro"], 45, 60), bus = option("bus", ["bus"], 50, 25)
  assert(order("fastest", [bus, metro, auto]) === "auto bus metro", `fastest: the quickest goes first, the learned order stays for the rest (${order("fastest", [bus, metro, auto])})`)
  assert(order("fastest", [option("nearly", ["bus"], 31, 25), auto]) === "nearly auto", "fastest: within a minute, the learned choice may lead")
  assert(order("cheapest", [auto, metro, bus]) === "bus auto metro", `cheapest: the lowest fare goes first (${order("cheapest", [auto, metro, bus])})`)
  assert(order("standard", [auto, bus, metro]) === "bus auto metro", `standard: the learned favourite among the routes without an auto goes first (${order("standard", [auto, bus, metro])})`)
  assert(order("standard", [auto, option("slow", ["bus"], 90, 25)]) === "auto slow", "standard: but not one that takes an hour longer")
  assert(order("comfort", [bus, auto, metro]) === "auto bus metro", `comfort: a bus is never first (${order("comfort", [bus, auto, metro])})`)
  assert(order("comfort", [option("packed", ["metro"], 45, 60, [leg("metro", "HIGH")]), auto]) === "auto packed", "comfort: nor a packed train")
  assert(order("standard", [option("packed", ["metro"], 45, 60, [leg("metro", "HIGH")]), auto]) === "packed auto", "standard has no rule about packed trains, so what was learned stands")
  console.log("   ✅ promises\n")

  console.log("6️⃣ Groups, closed hours and very short trips...")
  const five = (await ask(DBIT, MAJESTIC, "18:30", "cheapest", { travellers: [{ profile: "standard", count: 5 }] })).rankedRoutes
  assert(five.every((r) => r.groupFare !== undefined) && five[0].groupFare!.total === Math.min(...five.map((r) => r.groupFare!.total)), `five people: the lowest fare for all five is first (${five.map((r) => r.groupFare?.total).join(", ")})`)
  assert(five.slice(1).every((r) => r.tradeOff?.extraFare === Math.round(r.groupFare!.total) - Math.round(five[0].groupFare!.total)), "and the difference shown is the group's")
  const night = await ask(DBIT, MAJESTIC, "02:00", "standard")
  assert(night.rankedRoutes.length >= 1 && night.rankedRoutes.every((r) => !uses(r, "metro")) && night.noMetro?.reason === "closed", `2 AM: no metro, and the reason (${list(night.rankedRoutes)}, ${JSON.stringify(night.noMetro)})`)
  assert(night.excludedRoutes.length === 0, `without a list of every closed train (${night.excludedRoutes.length})`)
  const AROUND_THE_CORNER = P("Around the corner", 12.97751, 77.5713)
  for (const profile of ["standard", "fastest", "cheapest", "comfort"] as const) {
    const { rankedRoutes } = await ask(MAJESTIC, AROUND_THE_CORNER, "11:00", profile, { weather: "heavy_rain" })
    assert(rankedRoutes.length >= 1 && rankedRoutes[0].segments.every((s) => s.mode === "walking"), `${profile}: 90 m in heavy rain is still a walk (${list(rankedRoutes)})`)
    assert(rankedRoutes.every((r) => !uses(r, "auto") || routeKind(r) === "road"), `${profile}: and nobody is sent to a station by auto for it (${list(rankedRoutes)})`)
  }
  console.log("   ✅ edges\n")

  console.log("7️⃣ In bad weather nobody is sent on a long walk while another route avoids it...")
  for (const profile of ["standard", "fastest", "cheapest", "comfort"] as const) {
    for (const [origin, destination] of testTrips().slice(0, 6)) {
      const { rankedRoutes, weather } = await ask(origin, destination, "18:30", profile, { weather: "heavy_rain" })
      const long = rankedRoutes.filter((r) => r.segments.some((s) => s.mode === "walking" && s.distanceMeters > 300))
      assert(long.length === 0 || (long.length === rankedRoutes.length && Boolean(weather.note)), `${profile}, ${origin.name} → ${destination.name}: no walk over 300 m, or a note that none avoids it (${long.length} of ${rankedRoutes.length})`)
    }
  }
  console.log("   ✅ rain\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} GENERAL PROFILE TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
