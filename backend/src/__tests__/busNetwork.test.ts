import { BUS_ROUTES, BUS_STOPS, METRO_STATIONS, getStop } from "../data/transitData"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { DEMO_CROWD_DATA, busRouteCrowdLevel } from "../data/crowdData"
import {
  headwayAt, nextBuses, minutesFromFirstStop, peakHeadway, offPeakHeadway, serviceWindow, routeByNumber,
} from "../services/busTimetable"
import { setMultimodalRoadLegProviderForTesting, multimodalService, type RoadLegProvider } from "../services/multimodalService"
import type { NormalizedRoute } from "../types/routing"

/**
 * Feature-upgrade phase 4 — the larger bus network and its timetable.
 * Part A: the data is internally consistent (every stop reachable, every stop has accessibility and
 * crowd data, unique route numbers). Part B: the timetable behaves (first/last bus, peak headways,
 * next buses, arrival at the stop where the rider gets off). Part C: real route generation puts the
 * timetable on bus legs and drops buses that have stopped running.
 */

let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

// 16 Nov 2026 is a Monday; 14 Nov a Saturday.
const weekday = (h: number, m = 0) => new Date(2026, 10, 16, h, m)
const weekend = (h: number, m = 0) => new Date(2026, 10, 14, h, m)
const clock = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}
const offline: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const d = haversine(origin.latitude, origin.longitude, destination.latitude, destination.longitude) * 1.2
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 8), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
  },
}

async function run() {
  console.log("🧪 Running Bus Network Tests...\n")

  console.log("1️⃣ The real BMTC network is complete and consistent...")
  assert(BUS_STOPS.length >= 150, `at least 150 real bus stops (got ${BUS_STOPS.length})`)
  assert(BUS_ROUTES.length >= 100, `at least 100 real bus routes (got ${BUS_ROUTES.length})`)
  assert(new Set(BUS_STOPS.map((s) => s.id)).size === BUS_STOPS.length, "stop ids are unique")
  assert(new Set(BUS_STOPS.map((s) => s.name)).size === BUS_STOPS.length, "stop names are unique (routes are matched by name)")
  assert(new Set(BUS_ROUTES.map((r) => r.id)).size === BUS_ROUTES.length, "route ids are unique")
  assert(new Set(BUS_ROUTES.map((r) => r.number)).size === BUS_ROUTES.length, "bus numbers are unique")
  assert(BUS_ROUTES.every((r) => /^[A-Z0-9][A-Z0-9 ()-]*$/.test(r.number) && /\d/.test(r.number)), "bus numbers look like BMTC numbers (e.g. 500-D, 226-NA, KIA-8, V-500D)")
  assert(BUS_ROUTES.every((r) => r.stops.length >= 2 && r.stops.every((id) => getStop(id))), "every route has at least 2 stops and every stop exists")
  assert(BUS_ROUTES.every((r) => new Set(r.stops).size === r.stops.length), "no route visits a stop twice")
  assert(BUS_STOPS.every((s) => s.routes.length >= 1), "every stop is served by at least one route")
  assert(BUS_STOPS.every((s) => s.routes.every((id) => BUS_ROUTES.find((r) => r.id === id)?.stops.includes(s.id))), "each stop's route list matches the routes")
  assert(BUS_STOPS.every((s) => typeof s.gtfsStopId === "string" && s.gtfsStopId.length > 0), "every stop is a real BMTC stop (has its GTFS stop id)")
  assert(BUS_ROUTES.every((r) => Boolean(r.gtfsRouteId) && (r.weekdayTrips ?? 0) > 0 && Boolean(r.headsigns?.forward) && Boolean(r.headsigns?.backward)), "every route is a real BMTC route with trips and both destination boards")
  assert(BUS_ROUTES.every((r) => /^\d\d:\d\d$/.test(r.firstBus ?? "") && /^\d\d:\d\d$/.test(r.lastBus ?? "")), "every route has a real first and last bus")
  assert(BUS_ROUTES.every((r) => !r.stopMinutes || r.stopMinutes.every((m, i, a) => i === 0 || m >= a[i - 1])), "scheduled minutes never go backwards along a route")
  assert(BUS_ROUTES.every((r) => Object.values(r.fares ?? {}).every((f) => f > 0 && f <= 400)), "BMTC fares are positive and plausible")
  for (const r of BUS_ROUTES) {
    for (let i = 0; i < r.stops.length - 1; i++) {
      const a = getStop(r.stops[i])!, b = getStop(r.stops[i + 1])!
      assert(haversine(a.latitude, a.longitude, b.latitude, b.longitude) < 40000, `${r.number}: ${a.name} -> ${b.name} is under 40 km`)
    }
  }
  const named = (n: string) => BUS_ROUTES.some((r) => r.number === n)
  assert(["500-D", "226-NA", "KIA-8", "201"].every(named), "real routes 500-D (Outer Ring Road), 226-NA (Kumbalagodu), KIA-8 (airport) and 201 exist")
  const kumbalagodu = BUS_STOPS.find((s) => s.name.startsWith("Kumbalagodu"))
  assert(Boolean(kumbalagodu) && routeByNumber("226-NA")!.stops.includes(kumbalagodu!.id), "226-NA stops at Kumbalagodu")
  assert(BUS_STOPS.every((s) => DEMO_ACCESSIBILITY_DATA.some((a) => a.stationId === s.id)), "every bus stop has an accessibility record")
  assert(DEMO_ACCESSIBILITY_DATA.length === METRO_STATIONS.length + BUS_STOPS.length, "one accessibility record per station and stop")
  assert(BUS_STOPS.every((s) => DEMO_CROWD_DATA.filter((c) => c.stationId === s.id).length === 48), "every bus stop has 48 crowd readings (2 day types x 24 h)")
  assert(BUS_ROUTES.every((r) => busRouteCrowdLevel(r.id, "weekday", 8) !== undefined), "every route has a modelled crowd")
  assert(BUS_STOPS.some((s) => s.name.includes("Airport")) && BUS_STOPS.some((s) => s.name.includes("Electronic City")) && BUS_STOPS.some((s) => s.name.includes("Kadugodi")), "airport, Electronic City and Kadugodi are connected")
  console.log("   ✅ network\n")

  console.log("2️⃣ Headways and service hours come from BMTC's timetable...")
  const r500d = routeByNumber("500-D")!
  assert(peakHeadway(r500d) <= offPeakHeadway(r500d), "500-D runs at least as often in the peak as off-peak")
  const varying = BUS_ROUTES.find((r) => peakHeadway(r) < offPeakHeadway(r))!
  assert(Boolean(varying), "some routes run more often in the peak")
  assert(headwayAt(varying, weekday(8, 30)) === peakHeadway(varying), "weekday 08:30 is peak")
  assert(headwayAt(varying, weekday(18, 0)) === peakHeadway(varying), "weekday 18:00 is peak")
  assert(headwayAt(varying, weekday(13, 0)) === offPeakHeadway(varying), "weekday 13:00 is off-peak")
  assert(headwayAt(varying, weekend(8, 30)) === offPeakHeadway(varying), "Saturday 08:30 is off-peak (no weekend peak)")
  assert(BUS_ROUTES.every((r) => peakHeadway(r) <= offPeakHeadway(r)), "the peak headway is never longer than the off-peak headway")
  const kia = routeByNumber("KIA-8")!
  assert(serviceWindow(kia).first === kia.firstBus && serviceWindow(kia).last === kia.lastBus, "service hours are BMTC's first and last bus")
  assert(serviceWindow(kia).first <= "01:00" && serviceWindow(kia).last >= "23:00", "the airport bus runs late at night and early in the morning")
  console.log("   ✅ headways\n")

  console.log("3️⃣ nextBuses: the next three buses and when they arrive (BMTC's scheduled times)...")
  // A route whose first kept stop is its starting point (so "the headway at 08:30" is the headway where the rider boards).
  const r = BUS_ROUTES.find((x) => x.stopMinutes && x.stopMinutes[0] <= 1 && x.stops.length >= 5 && peakHeadway(x) < offPeakHeadway(x) && (x.firstBus ?? "99") <= "06:30" && (x.lastBus ?? "") <= "22:30")!
  const m = r.stopMinutes!
  const from = r.stops[0], to = r.stops[r.stops.length - 1]
  const three = nextBuses(r.id, from, to, weekday(8, 30), 3)
  assert(three.length === 3, "three buses are returned")
  assert(three.every((b) => b.board.getTime() >= weekday(8, 30).getTime()), "none leaves before the rider is there")
  assert(three.every((b) => b.arrive.getTime() > b.board.getTime()), "each arrives after it boards")
  assert(three[0].board < three[1].board && three[1].board < three[2].board, "in order")
  const gaps = [three[1].board.getTime() - three[0].board.getTime(), three[2].board.getTime() - three[1].board.getTime()].map((ms) => ms / 60000)
  assert(gaps.every((g) => g === peakHeadway(r)), `consecutive buses are one peak headway apart (${gaps.join(", ")} min vs ${peakHeadway(r)})`)
  const rideMin = (three[0].arrive.getTime() - three[0].board.getTime()) / 60000
  assert(Math.abs(rideMin - (m[m.length - 1] - m[0])) < 0.01, `end-to-end ride time is BMTC's scheduled time (${rideMin.toFixed(1)} min)`)
  const off = nextBuses(r.id, from, to, weekday(13, 0), 3)
  assert((off[1].board.getTime() - off[0].board.getTime()) / 60000 === offPeakHeadway(r), "off-peak buses are one off-peak headway apart")
  const back = nextBuses(r.id, to, from, weekday(8, 30), 1)
  assert(back.length === 1 && Math.abs((back[0].arrive.getTime() - back[0].board.getTime()) / 60000 - rideMin) < 0.01, "the return trip takes the same time")
  const mid = r.stops[2]
  const midBus = nextBuses(r.id, mid, to, weekday(8, 30), 1)[0]
  assert(midBus.arrive.getTime() === nextBuses(r.id, mid, to, midBus.board, 1)[0].arrive.getTime(), "asking again from the boarding time gives the same bus")
  assert(midBus.arrive.getTime() - midBus.board.getTime() < three[0].arrive.getTime() - three[0].board.getTime(), "a shorter ride from a mid-route stop takes less time")
  console.log("   ✅ next buses\n")

  console.log("4️⃣ Before the first bus and after the last bus...")
  const early = nextBuses(r.id, from, to, weekday(3, 0), 1)
  const [fh, fm] = r.firstBus!.split(":").map(Number)
  const expectedFirst = new Date(weekday(0, 0).getTime() + (fh * 60 + fm + m[0]) * 60000)
  assert(early.length === 1 && Math.abs(early[0].board.getTime() - expectedFirst.getTime()) < 60000, `at 03:00 the next bus is the first one (${clock(expectedFirst)}; got ${early[0] ? clock(early[0].board) : "none"})`)
  assert(nextBuses(r.id, from, to, weekday(23, 30), 3).length === 0, `after the last bus (${r.lastBus} from its terminus) there are none`)
  assert(nextBuses(kia.id, kia.stops[0], kia.stops[kia.stops.length - 1], weekday(23, 0), 1).length === 1, "the airport bus still runs at 23:00")
  assert(nextBuses("nope", from, to, weekday(8, 0)).length === 0, "unknown route -> none")
  const notOnRoute = BUS_STOPS.find((s) => !r.stops.includes(s.id))!.id
  assert(nextBuses(r.id, from, notOnRoute, weekday(8, 0)).length === 0, "a stop not on the route -> none")
  assert(nextBuses(r.id, from, from, weekday(8, 0)).length === 0, "same stop -> none")
  console.log("   ✅ service hours\n")

  console.log("5️⃣ Route generation puts the timetable on bus legs...")
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    const kbs = getStop("b-03")!, ec = getStop("b-20")!
    const routes = await multimodalService.generateRoutes({
      origin: { name: "Origin", latitude: kbs.latitude + 0.0008, longitude: kbs.longitude },
      destination: { name: "Destination", latitude: ec.latitude + 0.0008, longitude: ec.longitude },
      profile: "standard",
      departureTime: "2026-11-16T08:30",
    })
    const withBus = routes.filter((r) => r.segments.some((s) => s.mode === "bus"))
    assert(withBus.length >= 1, "a trip along the Hosur Road corridor is offered a bus")
    for (const route of withBus) {
      for (const seg of route.segments.filter((s) => s.mode === "bus")) {
        const d = seg.transitDetails!
        assert(Boolean(d.routeId) && Boolean(d.routeNumber) && Boolean(d.towards), "a bus leg carries its route id, number and direction")
        assert(Boolean(d.estimatedBoardingTime) && Boolean(d.estimatedArrivalTime) && (d.upcomingBoardingTimes?.length ?? 0) === 2, "boarding time, two further buses and the arrival time are set")
        assert(d.headwayMinutes === peakHeadway(BUS_ROUTES.find((r) => r.id === d.routeId)!), "08:30 uses the peak headway")
        assert(d.stopCount >= 1 && d.stops.length === d.stopCount + 1, "get-off stop count matches the stop list")
      }
    }
    const best = withBus[0].segments.find((s) => s.mode === "bus")!.transitDetails!
    assert(best.estimatedBoardingTime !== best.estimatedArrivalTime, "arrival is after boarding")

    // Without a departure time nothing is invented.
    const undated = await multimodalService.generateRoutes({
      origin: { name: "Origin", latitude: kbs.latitude + 0.0008, longitude: kbs.longitude },
      destination: { name: "Destination", latitude: ec.latitude + 0.0008, longitude: ec.longitude },
      profile: "standard",
    })
    const undatedBus = undated.flatMap((r) => r.segments).find((s) => s.mode === "bus")
    assert(Boolean(undatedBus) && undatedBus!.transitDetails!.estimatedBoardingTime === undefined, "no departure time -> no boarding estimate (and buses are still offered)")

    // After the last bus no bus option is offered when a departure time is given.
    const lateNight = await multimodalService.generateRoutes({
      origin: { name: "Origin", latitude: kbs.latitude + 0.0008, longitude: kbs.longitude },
      destination: { name: "Destination", latitude: ec.latitude + 0.0008, longitude: ec.longitude },
      profile: "standard",
      departureTime: "2026-11-16T23:10",
    })
    // Only a bus that still runs after 23:10 at that stop (by BMTC's timetable) may be offered.
    const stopIdByName = (name: string) => BUS_STOPS.find((stop) => stop.name === name)?.id ?? ""
    const stillRunning = (seg: { from: { name: string }; to: { name: string }; transitDetails?: { routeId?: string } }) =>
      nextBuses(seg.transitDetails?.routeId ?? "", stopIdByName(seg.from.name), stopIdByName(seg.to.name), new Date(2026, 10, 16, 23, 10), 1).length === 1
    assert(lateNight.every((route) => route.segments.every((s) => s.mode !== "bus" || stillRunning(s))), "at 23:10 only buses that still run are offered (the others' last bus has gone)")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ generation\n")

  console.log("═══════════════════════════════════════════════════════")
  if (failed === 0) console.log(`🎉 ALL ${passed} BUS NETWORK TESTS PASSED!`)
  else console.log(`⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((err) => { console.error("❌ Bus network test failure:", err); process.exit(1) })
