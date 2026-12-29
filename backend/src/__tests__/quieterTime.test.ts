process.env.WEATHER_SOURCE = "clear"
import { metroOnboardCrowd } from "../data/crowdData"
import { METRO_STATIONS } from "../data/transitData"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { OPTION_RULES, routeKind, type RoutingProfile } from "../services/optionRules"
import { metroOpenAt } from "../services/profilePolicy"
import { quieterTime } from "../services/quieterTime"
import { planTrip, type NoMetro } from "../services/tripPlanner"
import type { MultimodalRequest, MultimodalRoute, RouteSegment } from "../types/multimodal"
import { setTimeForTesting } from "../utils/clock"
import { parseLocalDateTime } from "../utils/dateTime"
interface Place { name: string; latitude: number; longitude: number }
const { offlineRoads, testTrips } = require("../../scripts/profile-options") as { offlineRoads: RoadLegProvider; testTrips: () => Array<[Place, Place]> } // eslint-disable-line @typescript-eslint/no-require-imports

/**
 * Profile rules plan, task 9: when the metro is too full for a rider, the page offers a real quieter time near the one asked
 * for, and a list with only autos says why the metro is not on it. Train loads are BMRCL's, by hour.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

const at = (time: string, day = "2026-12-28") => new Date(`${day}T${time}:00`) // a Monday
const station = (name: string) => METRO_STATIONS.find((s) => s.name.startsWith(name))!
const loadAt = (from: string, to: string, hour: number, day: "weekday" | "weekend" = "weekday") => Math.round(metroOnboardCrowd(station(from).id, station(to).id, day, hour)!.load * 100)
const leg = (mode: RouteSegment["mode"], minutes: number, from = "A", to = "B") => ({ mode, durationSeconds: minutes * 60, from: { name: from }, to: { name: to } }) as unknown as RouteSegment
const metro = (from: string, to: string, minutes = 10) => leg("metro", minutes, station(from).name, station(to).name)
const route = (...segments: RouteSegment[]) => ({ id: "r", segments }) as unknown as MultimodalRoute
const clock = (iso?: string) => iso?.slice(11, 16)

async function run() {
  console.log("🧪 Running quieter-time tests...\n")
  setMultimodalRoadLegProviderForTesting(offlineRoads)
  setTimeForTesting(at("08:00"))
  try {
    console.log("1️⃣ The nearest quarter hour when the train is emptier than the rider's limit...")
    const evening = route(leg("walking", 3), metro("MG Road", "Majestic"))
    const [now, before] = [loadAt("MG Road", "Majestic", 18), loadAt("MG Road", "Majestic", 17)]
    assert(now >= 74 && before < 74, `(the data: ${now}% at 6 PM, ${before}% at 5 PM)`)
    const tip = quieterTime(evening, at("18:30"), 74)
    assert(clock(tip?.leaveAtIso) === "17:45" && tip?.nowPercent === now && tip?.fullPercent === before, `6:30 PM is ${now}% full: 5:45 PM, ${before}% (${JSON.stringify(tip)})`)
    assert(/^2026-12-28T17:45:00$/.test(tip!.leaveAtIso) && parseLocalDateTime(tip!.leaveAtIso)!.getTime() === at("17:45").getTime(), "as a local date and time the planner takes")
    const late = route(leg("walking", 8), metro("MG Road", "Majestic"))
    assert(clock(quieterTime(late, at("18:30"), 74)?.leaveAtIso) === "17:30", "a rider who boards 8 minutes later leaves earlier: missing one train must not put them in the busy hour")

    console.log("2️⃣ Never a time that is gone, too far away or no better...")
    setTimeForTesting(at("18:10"))
    assert(quieterTime(evening, at("18:30"), 74) === undefined, "at 6:10 PM, a quarter to six is gone, and it stays full until 10 PM")
    const morning = route(metro("Majestic", "MG Road"))
    setTimeForTesting(at("11:30"))
    const noon = quieterTime(morning, at("11:30"), 74)
    assert(loadAt("Majestic", "MG Road", 11) >= 74 && clock(noon?.leaveAtIso) === "12:15" && noon!.fullPercent === loadAt("Majestic", "MG Road", 12), `leaving now at 11:30 AM: later, never earlier (${JSON.stringify(noon)})`)
    setTimeForTesting(at("08:00"))
    assert(quieterTime(evening, at("18:30"), 60) === undefined, "with a limit of 60% there is none within two hours")
    assert(quieterTime(evening, at("18:30"), 74, 30) === undefined, "nor within half an hour")
    assert(quieterTime(evening, at("14:30"), 74) === undefined, "a train that is not too full needs no other time")
    assert(quieterTime(route(leg("auto", 40)), at("18:30"), 74) === undefined, "a ride by auto has no train")
    assert(quieterTime(evening, at("23:30"), 0) === undefined && quieterTime(evening, at("04:00"), 0) === undefined, "nor has a time when the metro is closed")

    console.log("3️⃣ With two trains, both have to be emptier; weekends have their own numbers...")
    const two = route(metro("Yeshwanthpur", "Majestic", 15), leg("walking", 4), metro("Majestic", "MG Road"))
    const both = quieterTime(two, at("11:30"), 74)
    assert(both!.nowPercent === Math.max(loadAt("Yeshwanthpur", "Majestic", 11), loadAt("Majestic", "MG Road", 11)), `the fuller of the two is what counts (${JSON.stringify(both)})`)
    const boardsSecond = (iso: string, extra: number) => new Date(parseLocalDateTime(iso)!.getTime() + (19 + extra) * 60_000).getHours()
    assert([-10, 0, 10].every((extra) => loadAt("Majestic", "MG Road", boardsSecond(both!.leaveAtIso, extra)) < 74), "and the second train is emptier when the rider gets there")
    const sunday = quieterTime(evening, at("18:30", "2026-12-27"), 74)
    assert(loadAt("MG Road", "Majestic", 18, "weekend") >= 74 || sunday === undefined, "on a Sunday the weekend's loads decide")
    console.log("   ✅ quieter time\n")

    console.log("4️⃣ In a plan: only when a too full train is all that keeps the metro from first place, and true when planned again...")
    const ask = (origin: Place, destination: Place, time: string, profile: RoutingProfile, more: Partial<MultimodalRequest> = {}) =>
      planTrip({ origin, destination, profile, departureTime: `2026-12-28T${time}:00`, weather: "clear", ...more }, { skipWeatherEffect: true, skipPaths: true })
    const fullest = (r: { crowd?: { legs?: Array<{ mode: string; fullPercent?: number }> } }) => Math.max(...(r.crowd?.legs ?? []).filter((l) => l.mode === "metro").map((l) => l.fullPercent ?? 100))
    let tips = 0, metroFirstThen = 0
    const reasons = new Map<string, number>()
    const known: Array<NoMetro["reason"]> = ["closed", "closing", "crowd", "walking", "station", "no_station", "no_gain"]
    for (const [n, [origin, destination]] of testTrips().entries()) {
      const time = ["08:45", "18:30", "21:00", "11:00"][n % 4]
      for (const profile of ["wheelchair", "senior", "stroller", "luggage", "comfort", "standard"] as const) {
        const plan = await ask(origin, destination, time, profile)
        const tag = `${profile}, ${origin.name} → ${destination.name} at ${time}`
        const limit = OPTION_RULES[profile].leadBelowFull
        const metros = plan.rankedRoutes.filter((r) => r.segments.some((s) => s.mode === "metro"))
        const quieter = plan.quieterTime
        if (metros.includes(plan.rankedRoutes[0]) || metros.some((r) => fullest(r) < limit)) assert(!quieter, `${tag}: a metro ride within the limit needs no tip (${JSON.stringify(quieter)})`)
        if (quieter) {
          tips++
          assert(quieter.nowPercent >= limit && quieter.fullPercent < limit, `${tag}: from over the limit to under it (${JSON.stringify(quieter)})`)
          const then = await ask(origin, destination, clock(quieter.leaveAtIso)!, profile)
          const rides = then.rankedRoutes.map((r) => routeKind(r) === "metro" && fullest(r) < limit)
          assert(rides.includes(true), `${tag}: planned again for ${clock(quieter.leaveAtIso)}, there is a metro ride under ${limit}% (${then.rankedRoutes.map((r) => `${routeKind(r)} ${fullest(r)}`).join(" | ")})`)
          if (rides[0]) metroFirstThen++
        }
        const onlyByRoad = plan.rankedRoutes.every((r) => routeKind(r) === "road")
        assert(onlyByRoad === Boolean(plan.noMetro), `${tag}: a list with only autos says why the metro is missing, no other list does (${plan.rankedRoutes.map(routeKind).join()}: ${JSON.stringify(plan.noMetro)})`)
        if (plan.noMetro) {
          assert(known.includes(plan.noMetro.reason), `${tag}: ${plan.noMetro.reason}`)
          reasons.set(plan.noMetro.reason, (reasons.get(plan.noMetro.reason) ?? 0) + 1)
          if (plan.noMetro.reason === "crowd") assert(plan.excludedRoutes.some((r) => r.reasonType === "crowd"), `${tag}: and the packed train is in the list of removed routes`)
        }
      }
    }
    assert(tips >= 5, `the tip shows up on real trips (${tips})`)
    assert(metroFirstThen >= 0.95 * tips, `and at that time the metro is the first choice (${metroFirstThen} of ${tips})`)
    assert(reasons.size >= 2, `with more than one reason (${[...reasons].map(([reason, n]) => `${reason} ${n}`).join(", ")})`)
    console.log(`   (${tips} tips, the metro first in ${metroFirstThen} of them; metro missing: ${[...reasons].map(([reason, n]) => `${reason} ${n}`).join(", ")})`)

    // Hebbal > Shivajinagar: an auto takes 26 minutes, the metro far longer. An emptier train would not change that.
    const [hebbal, shivajinagar] = testTrips()[6]
    const slow = await ask(hebbal, shivajinagar, "11:00", "stroller")
    assert(slow.noMetro?.reason === "crowd" && !slow.quieterTime, `no tip for a metro ride that would still not be offered: ${JSON.stringify(slow.quieterTime)}`)

    const here = { name: "Here", latitude: 12.9293, longitude: 77.583 }
    const near = await ask(here, { name: "There", latitude: 12.9293, longitude: 77.5952 }, "14:30", "luggage")
    assert(near.rankedRoutes.every((r) => routeKind(r) === "road") && near.noMetro === undefined, `a ride of 1.3 km needs no word about the metro (${JSON.stringify(near.noMetro)})`)
    const night = await ask(here, { name: "There", latitude: 12.9293, longitude: 77.5952 }, "02:00", "luggage")
    assert(night.noMetro?.reason === "closed", "but at night it is told that the metro is closed")
    assert(!metroOpenAt(at("02:00")), "(it is)")
    console.log("   ✅ in a plan\n")
  } finally {
    setTimeForTesting(null)
    setMultimodalRoadLegProviderForTesting(null)
  }

  console.log(failed === 0 ? `🎉 ALL ${passed} QUIETER-TIME TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
void run().catch((error) => { console.error(error); process.exit(1) })
