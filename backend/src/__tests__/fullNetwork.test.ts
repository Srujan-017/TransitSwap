import { BUS_STOPS } from "../data/transitData"
import { loadFullNetwork } from "../services/busNetworkFull"
import { crowdService } from "../services/crowdService"
import { accessibilityService } from "../services/accessibilityService"
import { busesFrom } from "../services/failSafeService"
import { fullBusCandidates, isFullBus, nextFullBuses } from "../services/fullBus"
import { multimodalService, setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import { planTrip } from "../services/tripPlanner"
import type { MultimodalRoute, RouteSegment } from "../types/multimodal"

/** Upgrade plan, task 19: BMTC's whole network behind BUS_NETWORK=full. Off, nothing changes (goldenTrips.test.ts checks that). */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const P = (name: string, latitude: number, longitude: number) => ({ name, latitude, longitude })
const MONDAY = "2026-12-28T08:45:00"
// Anekal, Jigani and Hesaraghatta are far from the stops today's 250 routes keep.
const trips = [
  [P("Anekal", 12.7111, 77.6957), P("Bannerghatta", 12.8006, 77.5773)],
  [P("Silk Board", 12.9172, 77.6232), P("Hebbal", 13.0405, 77.5925)],
  [P("Jigani", 12.7851, 77.6382), P("Electronic City", 12.8452, 77.6602)],
  [P("Yelahanka", 13.1007, 77.5963), P("Hesaraghatta", 13.139, 77.4783)],
] as const
const fullLegs = (routes: MultimodalRoute[]): RouteSegment[] => routes.flatMap((r) => r.segments).filter((s) => isFullBus(s.transitDetails?.routeId))

async function run() {
  console.log("🧪 Running the full bus network in the planner...\n")
  const saved = process.env.BUS_NETWORK
  setMultimodalRoadLegProviderForTesting({ getRoute: async () => [] })
  try {
    console.log("1️⃣ Off (the default): none of it is used...")
    delete process.env.BUS_NETWORK
    const off = await Promise.all(trips.map(([origin, destination]) => multimodalService.generateRoutes({ origin, destination, departureTime: MONDAY }, { pool: true, withAccessOptions: true })))
    assert(off.every((routes) => fullLegs(routes).length === 0), "no leg comes from the full network")
    const sampleId = "bmtc-0"
    assert(busesFrom({ mode: "bus", from: trips[0][0], to: trips[0][1], durationSeconds: 600, estimatedFare: 10, routeId: sampleId }, Date.now()).length === 0, "a made-up full-network leg is not looked up")

    console.log("2️⃣ On: extra options join today's, which all stay...")
    process.env.BUS_NETWORK = "full"
    const on = await Promise.all(trips.map(([origin, destination]) => multimodalService.generateRoutes({ origin, destination, departureTime: MONDAY }, { pool: true, withAccessOptions: true })))
    const key = (r: MultimodalRoute) => r.segments.map((s) => `${s.mode}:${s.from.name}>${s.to.name}:${s.transitDetails?.routeNumber ?? ""}`).join("|")
    off.forEach((routes, i) => {
      const now = new Set(on[i].map(key))
      assert(routes.every((r) => now.has(key(r))), `${trips[i][0].name} → ${trips[i][1].name}: every option of today is still there`)
    })
    const legs = on.flatMap(fullLegs)
    assert(on.filter((routes) => fullLegs(routes).length > 0).length >= 3, "most of these trips get new bus options")
    const network = loadFullNetwork()
    const numbers = new Set(network.routes.map((r) => r.number))
    assert(legs.every((s) => numbers.has(s.transitDetails!.routeNumber!) || [...numbers].some((n) => n.startsWith(s.transitDetails!.routeNumber!))), "each with a real bus number")
    assert(legs.every((s) => s.estimatedFare > 0 && s.durationSeconds > s.transitDetails!.waitMinutes * 60 && s.transitDetails!.waitMinutes <= 30), "a fare, a ride, and no wait over half an hour")
    assert(legs.every((s) => s.transitDetails!.stops.length === s.transitDetails!.stopCount + 1 && s.transitDetails!.stopPoints!.length === s.transitDetails!.stops.length), "and every stop on the way")
    assert(legs.every((s) => s.transitDetails!.boardingAtIso && s.transitDetails!.arrivalAtIso && s.transitDetails!.arrivalAtIso > s.transitDetails!.boardingAtIso), "with the time of a bus in the timetable")

    console.log("3️⃣ The next buses...")
    const leg = legs[0]
    const buses = nextFullBuses(leg.transitDetails!.routeId!, leg.from, leg.to, new Date(MONDAY), 5)
    assert(buses.length > 0 && buses.every((b, i) => b.board >= new Date(MONDAY) && b.arrive > b.board && (i === 0 || b.board >= buses[i - 1].board)), "in order, and never one that has gone")
    assert(nextFullBuses(leg.transitDetails!.routeId!, leg.to, leg.from, new Date(MONDAY), 5).length === 0, "none the wrong way round")
    assert(nextFullBuses("bmtc-999999", leg.from, leg.to, new Date(MONDAY), 5).length === 0 && nextFullBuses("bmtc-x", leg.from, leg.to, new Date(MONDAY), 5).length === 0, "none for a pattern that does not exist")
    assert(busesFrom({ mode: "bus", from: leg.from, to: leg.to, durationSeconds: 600, estimatedFare: 10, routeId: leg.transitDetails!.routeId }, new Date(MONDAY).getTime()).length === 1, "Fail-Safe Routes finds them too")

    console.log("4️⃣ What must not be claimed...")
    const known = new Set(BUS_STOPS.map((s) => s.name.toLowerCase()))
    const unknown = legs.find((s) => !known.has(s.from.name.toLowerCase()) && !known.has(s.to.name.toLowerCase()))
    assert(Boolean(unknown), "(some leg uses stops outside today's 217)")
    const route = on.flat().find((r) => r.segments.includes(unknown!))!
    const crowd = await crowdService.routeSummary(route, new Date(MONDAY))
    const at = crowd.legs!.find((l) => l.from === unknown!.from.name) ?? crowd.legs![route.segments.filter((s) => s.mode === "bus" || s.mode === "metro").indexOf(unknown!)]
    assert(at.level === undefined || at.level !== "LOW" , `a new stop is never called quiet (${at.level})`)
    const { feasible, excluded } = await accessibilityService.partitionRoutes([route], "wheelchair")
    const checked = (feasible[0]?.accessibility ?? excluded[0].evaluation).checkedStations.filter((s) => s.stationName === unknown!.from.name || s.stationName === unknown!.to.name)
    assert(checked.length === 2 && checked.every((s) => s.status === "unknown"), `nor accessible: there is no record of it (${checked.map((s) => s.status).join(", ")})`)
    for (const s of legs) for (const end of [s.from, s.to]) {
      const same = BUS_STOPS.find((b) => b.name.toLowerCase() === end.name.toLowerCase())
      if (same) assert(Math.abs(same.latitude - end.latitude) < 0.003 && Math.abs(same.longitude - end.longitude) < 0.003, `${end.name} shares a name with a stop only when it is that stop`)
    }

    console.log("5️⃣ Swap Now, profiles and nights...")
    const number = leg.transitDetails!.routeNumber!
    const where = on.findIndex((routes) => fullLegs(routes).includes(leg))
    const [origin, destination] = trips[where]
    const without = await multimodalService.generateRoutes({ origin, destination, departureTime: MONDAY, avoid: { busRoutes: [number] } }, { pool: true })
    assert(without.every((r) => r.segments.every((s) => s.transitDetails?.routeNumber !== number)), `a bus that did not come (${number}) is not offered again`)
    const wheelchair = await planTrip({ origin, destination, departureTime: MONDAY, profile: "wheelchair" })
    assert(wheelchair.rankedRoutes.every((r) => r.segments.every((s) => s.mode !== "bus")), "wheelchair: still no bus")
    const night = await fullBusCandidates(origin, destination, new Date("2026-12-28T02:30:00"), { avoided: () => false, excluded: new Set() })
    assert(night.length === 0, "at 2:30 am there are none")
    const same = await planTrip({ origin, destination, departureTime: MONDAY, profile: "standard" })
    assert(same.rankedRoutes.length > 0, "a whole plan works")
  } finally {
    if (saved === undefined) delete process.env.BUS_NETWORK
    else process.env.BUS_NETWORK = saved
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log(failed === 0 ? `\n🎉 ALL ${passed} FULL NETWORK PLANNER CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
void run()
