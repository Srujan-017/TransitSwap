process.env.WEATHER_SOURCE = "clear"
import { BUS_ROUTES, METRO_STATIONS, getStop } from "../data/transitData"
import { nextBuses } from "../services/busTimetable"
import { crowdService } from "../services/crowdService"
import { BUS_GRACE_MIN, SURVIVE_WITHIN_MIN, checkFailSafe, type FailSafeLeg, type FailSafeReport, type PlanB } from "../services/failSafeService"
import { multimodalService, setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { planTrip } from "../services/tripPlanner"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"
import { currentTime } from "../utils/clock"

/**
 * Fail-Safe Routes (upgrade plan, task 10): each route is tested against what could go wrong, before the rider leaves. A
 * Plan B must never use the thing that failed, and must be honest about when it starts and when it arrives.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

const offline = { async getRoute() { throw new Error("offline") } } as unknown as RoadLegProvider
const DBIT = { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 }
const MAJESTIC = { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }
const SILK_BOARD = { name: "Silk Board", latitude: 12.9172, longitude: 77.6232 }
const WHEN = "2026-12-28T08:45"
const MIN = 60_000

export const legsOf = (route: MultimodalRoute): FailSafeLeg[] => route.segments.map((s) => ({
  mode: s.mode, from: s.from, to: s.to, durationSeconds: s.durationSeconds, estimatedFare: s.estimatedFare,
  ...(s.transitDetails?.routeId ? { routeId: s.transitDetails.routeId } : {}), ...(s.transitDetails?.routeNumber ? { routeNumber: s.transitDetails.routeNumber } : {}),
  ...(s.transitDetails?.boardingAtIso ? { boardingAtIso: s.transitDetails.boardingAtIso } : {}),
}))
const only = (report: FailSafeReport, kind: PlanB["kind"]) => report.plans.filter((p) => p.kind === kind)
const busy = async (request: MultimodalRequest) => {
  const pool = await multimodalService.generateRoutes({ ...request, profile: "standard" }, { pool: true })
  return pool.find((r) => r.segments.filter((s) => s.mode === "bus").length === 1)!
}
function consistent(report: FailSafeReport, name: string) {
  assert(report.tested === report.plans.length && report.survived === report.plans.filter((p) => p.survives).length, `${name}: the counts match the list`)
  assert(report.withinMinutes === SURVIVE_WITHIN_MIN && report.tested <= 6, `${name}: at most six checks`)
  for (const p of report.plans) {
    assert(p.action === "none" ? !p.survives && !p.arriveAtIso : Boolean(p.arriveAtIso) && p.survives === (p.extraMinutes! <= SURVIVE_WITHIN_MIN), `${name}: ${p.kind} survives only within ${SURVIVE_WITHIN_MIN} minutes`)
  }
}

async function run() {
  console.log("🧪 Running Fail-Safe tests...\n")
  setMultimodalRoadLegProviderForTesting(offline)
  const trip = { origin: DBIT, destination: MAJESTIC, departureTime: WHEN, weather: "clear" as const, profile: "standard" as const }

  console.log("1️⃣ The bus does not come...")
  const route = await busy(trip)
  const legs = legsOf(route)
  const busAt = legs.findIndex((l) => l.mode === "bus")
  const bus = legs[busAt]
  const report = await checkFailSafe({ ...trip, legs })
  consistent(report, "bus trip")
  const [noShow] = only(report, "bus_no_show")
  assert(noShow?.legIndex === busAt && noShow.routeNumber === bus.routeNumber, "the check names the bus")
  assert(noShow.decideAtIso === new Date(new Date(bus.boardingAtIso!).getTime() + BUS_GRACE_MIN * MIN).toISOString(), "decide five minutes after the bus was due")
  const uses = (r: MultimodalRoute | undefined) => r?.segments.some((s) => s.transitDetails?.routeId === bus.routeId || (s.mode === "bus" && s.transitDetails?.routeNumber === bus.routeNumber)) ?? false
  assert(!uses(noShow.route), "Plan B never uses the bus that did not come")
  assert(noShow.action !== "none", `there is a way on (${noShow.action})`)
  if (noShow.action === "switch") assert(new Date(noShow.route!.departureAt!).getTime() >= new Date(noShow.decideAtIso!).getTime() - MIN, "Plan B starts when the rider decides, not before")

  console.log("2️⃣ Waiting or switching: whichever arrives first...")
  // A frequent bus: the next one is minutes away. A rare one: it is not worth waiting.
  const pick = (test: (minutes: number) => boolean) => {
    for (const r of BUS_ROUTES) {
      const [from, to] = [r.stops[0], r.stops[Math.min(r.stops.length - 1, 12)]]
      const [first, second] = nextBuses(r.id, from, to, new Date("2026-12-28T11:00:00"), 2)
      if (first && second && test((second.board.getTime() - first.board.getTime()) / MIN)) return { route: r, from: getStop(from)!, to: getStop(to)!, first, second }
    }
    throw new Error("no such bus")
  }
  const outcome = async (c: ReturnType<typeof pick>) => {
    const leg: FailSafeLeg = { mode: "bus", from: c.from, to: c.to, durationSeconds: (c.first.arrive.getTime() - c.first.board.getTime()) / 1000, estimatedFare: 20, routeId: c.route.id, routeNumber: c.route.number, boardingAtIso: c.first.board.toISOString() }
    const r = await checkFailSafe({ origin: c.from, destination: c.to, profile: "standard", weather: "clear", departureTime: "2026-12-28T11:00", legs: [leg] })
    consistent(r, `bus ${c.route.number}`)
    return only(r, "bus_no_show")[0]
  }
  const frequent = pick((m) => m <= 8), rare = pick((m) => m >= 60)
  const wait = await outcome(frequent)
  assert(wait.action === "wait_next" && wait.nextBusAtIso === frequent.second.board.toISOString(), `a bus every few minutes: wait for the next one (got ${wait.action})`)
  assert(wait.route === undefined && wait.survives, "waiting needs no new route, and still arrives in time")
  const change = await outcome(rare)
  assert(change.action === "switch" && change.route !== undefined, `a bus every hour or more: switch (got ${change.action})`)

  console.log("3️⃣ Lifts matter only to riders who need them...")
  assert(only(report, "lift_broken").length === 0, "a standard rider gets no lift check")
  const wheel = { ...trip, origin: SILK_BOARD, profile: "wheelchair" as const }
  const metro = (await planTrip(wheel, { skipWeatherEffect: true })).rankedRoutes.find((r) => r.segments.some((s) => s.mode === "metro"))!
  const lift = await checkFailSafe({ ...wheel, legs: legsOf(metro) })
  consistent(lift, "wheelchair trip")
  const ends = metro.segments.filter((s) => s.mode === "metro").flatMap((s) => [s.from.name, ...(s.transitDetails?.lineChanges ?? []).map((c) => c.station), s.to.name])
  assert(only(lift, "lift_broken").length === new Set(ends).size, `one check for each station used, to get on, off or change (${ends.join(", ")})`)
  for (const p of only(lift, "lift_broken")) {
    assert(!p.route?.segments.some((s) => s.mode === "metro" && (s.from.name === p.stationName || s.to.name === p.stationName)), `Plan B keeps away from ${p.stationName}, whose lift is out`)
  }
  const senior = await checkFailSafe({ ...wheel, profile: "senior", legs: legsOf(metro) })
  assert(only(senior, "lift_broken").every((p) => p.stationName !== undefined), "a senior's checks name their station")

  console.log("4️⃣ Rain, and a trip with nothing to fail...")
  assert(only(report, "heavy_rain").length === 1, "heavy rain is one check")
  const near = { name: "Near Majestic", latitude: 12.9785, longitude: 77.5716 }
  const walk: FailSafeLeg = { mode: "walking", from: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }, to: near, durationSeconds: 200, estimatedFare: 0 }
  const walking = await checkFailSafe({ origin: walk.from, destination: near, weather: "clear", departureTime: WHEN, legs: [walk] })
  assert(walking.tested === 1 && walking.plans[0].kind === "heavy_rain", `a walk gets one check (got ${walking.tested})`)
  const wet = await checkFailSafe({ ...trip, weather: "heavy_rain", legs })
  assert(only(wet, "heavy_rain").length === 0, "a trip planned in rain is not tested for rain again")

  console.log("   A Plan B keeps to the rider's own rules...")
  let switched = 0
  for (const who of [{ profile: "stroller" }, { profile: "wheelchair" }, { profile: "pregnant" }, { profile: "luggage" }, { travellers: [{ profile: "standard", count: 1 }, { profile: "stroller", count: 1 }] }] as Array<Partial<MultimodalRequest>>) {
    for (const leave of ["2026-12-28T08:45", "2026-12-28T18:30"]) {
      const mine = { ...trip, origin: SILK_BOARD, departureTime: leave, ...who }
      const plan = await planTrip(mine, { skipWeatherEffect: true, skipPaths: true })
      const byMetro = plan.rankedRoutes.find((r) => r.modes.includes("metro"))
      if (!byMetro) continue
      const name = `${who.profile ?? "with a stroller"}, ${leave.slice(11)}`
      for (const p of (await checkFailSafe({ ...mine, legs: legsOf(byMetro) })).plans) {
        if (!p.route) continue
        switched++
        assert(p.route.segments.every((s) => s.mode !== "bus"), `${name}: Plan B for ${p.kind} has no bus`)
        const crowd = await crowdService.routeSummary(p.route, new Date(p.route.departureAt ?? leave))
        assert(who.profile === "wheelchair" || !crowd.legs?.some((l) => l.level === "HIGH"), `${name}: Plan B for ${p.kind} has no packed train`)
      }
    }
  }
  assert(switched >= 12, `(sanity) many Plan Bs were looked at: ${switched}`)

  console.log("5️⃣ No Plan B is an answer, not an error...")
  const far = { name: "Nowhere", latitude: 20, longitude: 80 }
  const stuck = await checkFailSafe({ origin: DBIT, destination: far, weather: "clear", departureTime: WHEN, legs: [{ ...bus, to: far, routeId: "no-such-bus", routeNumber: "0-X" }] })
  assert(stuck.plans.every((p) => p.action === "none" && !p.survives), "nowhere to go: 'none', without an error")

  console.log("6️⃣ The clock...")
  const { departureTime: _none, ...untimed } = trip
  const before = currentTime().getTime()
  const now = await checkFailSafe({ ...untimed, legs: legs.map(({ boardingAtIso: _b, ...leg }) => leg) })
  const decide = only(now, "bus_no_show")[0]?.decideAtIso
  assert(decide !== undefined && new Date(decide).getTime() >= before + BUS_GRACE_MIN * MIN, `without a departure time the decision counts from now (got ${decide})`)
  const late = { ...bus, boardingAtIso: new Date("2026-12-28T23:58:00").toISOString() }
  const night = await checkFailSafe({ ...trip, departureTime: "2026-12-28T23:50", legs: [...legs.slice(0, busAt), late, ...legs.slice(busAt + 1)] })
  const afterMidnight = only(night, "bus_no_show")[0]
  assert(new Date(afterMidnight.decideAtIso!).getTime() === new Date("2026-12-29T00:03:00").getTime(), `11:58 PM plus five minutes is the next day (got ${afterMidnight.decideAtIso})`)
  assert(night.plans.every((p) => !p.route?.segments.some((s) => s.mode === "metro")), "the closed metro is never a Plan B")
  const closed = await planTrip({ ...trip, origin: SILK_BOARD, departureTime: "2026-12-28T23:50" }, { skipWeatherEffect: true })
  assert(closed.rankedRoutes.length > 0 && closed.rankedRoutes.every((r) => !r.modes.includes("metro")), "and the planner itself does not offer it at 11:50 PM")
  const early = await planTrip({ ...trip, origin: SILK_BOARD, departureTime: WHEN }, { skipWeatherEffect: true })
  assert(early.rankedRoutes.some((r) => r.modes.includes("metro")), "while in the morning it still does")
  assert(METRO_STATIONS.length === 88, "(sanity) the network is unchanged")

  setMultimodalRoadLegProviderForTesting(null)
  console.log(failed === 0 ? `\n🎉 ALL ${passed} FAIL-SAFE CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
