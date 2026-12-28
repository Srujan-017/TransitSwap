import { trafficAdjustedSeconds } from "../services/roadTraffic"
import assert from "assert/strict"
import {
  multimodalService,
  setMultimodalRoadLegProviderForTesting,
  WALK_ESTIMATE_FACTOR,
  type RoadLegProvider,
} from "../services/multimodalService"
import { planTrip } from "../services/tripPlanner"
import type { MultimodalRoute, RouteSegment } from "../types/multimodal"
import { currentTime } from "../utils/clock"
import { BUS_ROUTES, BUS_STOPS, METRO_STATIONS, getStop } from "../data/transitData"

const offlineProvider: RoadLegProvider = {
  async getRoute() {
    throw new Error("offline test provider")
  },
}

const osrmLikeProvider: RoadLegProvider = {
  async getRoute(request) {
    const distance = request.mode === "driving" ? 777 : 333
    const duration = request.mode === "driving" ? 111 : 222
    return [
      {
        id: `stub-${request.mode}`,
        distanceMeters: distance,
        durationSeconds: duration,
        geometry: {
          type: "LineString",
          coordinates: [
            [request.origin.longitude, request.origin.latitude],
            [request.destination.longitude, request.destination.latitude],
          ],
        },
        legs: [{ distanceMeters: distance, durationSeconds: duration, steps: [] }],
        provider: "osrm",
        mode: request.mode,
      },
    ]
  },
}

// Phase 5 — migrated from the original Mumbai seed (Borivali/Goregaon bus
// stops) to Bengaluru. Kempegowda Bus Station <-> Shivajinagar Bus Stand is
// connected by exactly one bus route (R1) end-to-end AND both endpoints are
// within walking distance of Purple Line metro stations.
// Phase 6 — the graph search (multimodalService.ts) finds a walk+auto
// candidate the 4 fixed patterns never could (Majestic Metro, a hasAutoHub
// station, is only ~93m from Kempegowda Bus Station), and the new exact
// Pareto-dominance filter correctly drops the walk-metro-walk and
// bus-walk-metro-walk patterns the old 4-pattern-only engine used to return
// here — both are strictly worse on every one of (duration, fare, walking,
// transfers) than one of the 3 remaining candidates. 4 -> 3 is the CORRECT
// new count, not a regression: the old count included Pareto-dominated
// routes Phase 6 exists specifically to stop returning. Verified by direct
// probe against the compiled dataset before writing these assertions (see
// PHASE_6_VERIFICATION.md).
// Real BMTC stops (transitDataBmtc.ts): b-03 is Kempegowda Bus Station (Majestic/KBS), b-01 Shivajinagara Bus Station.
const stopPoint = (id: string) => { const stop = getStop(id)!; return { name: stop.name, latitude: stop.latitude, longitude: stop.longitude } }
const kempegowdaBusStation = stopPoint("b-03")
const shivajinagarBusStand = stopPoint("b-01")
// A real stop that no single bus route links to Kempegowda Bus Station (found from the data, not hard-coded).
const unconnectedBusStop = stopPoint(
  BUS_STOPS.find((stop) => stop.id !== "b-03" && !BUS_ROUTES.some((route) => route.stops.includes("b-03") && route.stops.includes(stop.id)) &&
    Math.hypot(stop.latitude - 12.9767, stop.longitude - 77.5713) > 0.05)!.id,
)
// Madavara (Green Line's northern end) <-> Whitefield (Purple Line's eastern
// end): no single line connects them, so this exercises the Phase 5
// generalized stationsOnPath() interchange (via Majestic, Green<->Purple).
const madavara = { name: "Madavara Metro", latitude: 13.0505, longitude: 77.4908 }
const whitefieldMetro = { name: "Whitefield Metro", latitude: 12.9698, longitude: 77.7500 }
// Beyond walking range of every station (4.6 km from the nearest), so the last mile must be an auto. It was 77.7560 until
// the complete metro network (5-day plan, phase 1) put Hopefarm Channasandra station 1.3 km away from that point.
const farEast = { name: "Far East", latitude: 12.9758, longitude: 77.7950 }
const outsideA = { name: "Outside A", latitude: 18.0, longitude: 72.0 }
const outsideB = { name: "Outside B", latitude: 18.1, longitude: 72.1 }

function modes(route: MultimodalRoute): string {
  return route.segments.map((segment) => segment.mode).join(">")
}

function findByModes(routes: MultimodalRoute[], pattern: string): MultimodalRoute {
  const match = routes.find((route) => modes(route) === pattern)
  assert.ok(match, `Expected route pattern ${pattern}`)
  return match
}

function assertGeoJson(segment: RouteSegment) {
  assert.equal(segment.geometry.type, "LineString")
  assert.ok(segment.geometry.coordinates.length >= 2)
  for (const [lng, lat] of segment.geometry.coordinates) {
    assert.ok(Number.isFinite(lng), "longitude must be finite")
    assert.ok(Number.isFinite(lat), "latitude must be finite")
    assert.ok(lng >= -180 && lng <= 180, "GeoJSON coordinate[0] must be longitude")
    assert.ok(lat >= -90 && lat <= 90, "GeoJSON coordinate[1] must be latitude")
  }
}

function assertCandidateIntegrity(route: MultimodalRoute) {
  assert.ok(route.segments.length > 0, "route must contain segments")
  assert.ok(route.totalDistanceMeters >= 0)
  assert.ok(route.totalWalkingMeters >= 0)
  assert.ok(route.totalDurationSeconds >= 0)
  assert.ok(route.totalFare >= 0)
  assert.equal(route.isDemoData, true)

  for (const segment of route.segments) {
    assert.ok(["walking", "metro", "bus", "auto"].includes(segment.mode))
    assert.ok(Number.isFinite(segment.from.latitude))
    assert.ok(Number.isFinite(segment.from.longitude))
    assert.ok(Number.isFinite(segment.to.latitude))
    assert.ok(Number.isFinite(segment.to.longitude))
    assert.ok(segment.distanceMeters >= 0)
    assert.ok(segment.durationSeconds >= 0)
    assert.ok(segment.estimatedFare >= 0)
    assertGeoJson(segment)

    if (segment.mode === "metro" || segment.mode === "bus") {
      assert.ok(segment.transitDetails, `${segment.mode} segment requires transitDetails`)
      assert.ok(segment.transitDetails!.stops.length >= 2)
      assert.notEqual(segment.transitDetails!.lineName, "BMTC Bus")
    } else {
      assert.equal(segment.transitDetails, undefined)
    }
  }

  assert.equal(route.totalDistanceMeters, route.segments.reduce((sum, segment) => sum + segment.distanceMeters, 0))
  assert.equal(
    route.totalWalkingMeters,
    route.segments.filter((segment) => segment.mode === "walking").reduce((sum, segment) => sum + segment.distanceMeters, 0),
  )
  assert.equal(route.totalFare, route.segments.reduce((sum, segment) => sum + segment.estimatedFare, 0))
  assert.equal(route.totalDurationSeconds, route.segments.reduce((sum, segment) => sum + segment.durationSeconds, 0))
}

const straightLine = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
const walksWithin = (metres: number): RoadLegProvider => ({
  async getRoute(request) {
    const route = (await osrmLikeProvider.getRoute(request))[0]
    return request.mode === "walking" ? [{ ...route, distanceMeters: metres, durationSeconds: metres / 1.3 }] : [route]
  },
})

/**
 * Upgrade plan, task 2: a leg the road router did not answer is an estimate and says so. A walk used to count as the
 * straight line, which is shorter than any real path — for a rider with a 150 m limit that is the unsafe direction.
 */
async function assertHonestEstimates() {
  const trip = { origin: kempegowdaBusStation, destination: farEast }
  setMultimodalRoadLegProviderForTesting(offlineProvider)
  const legs = (await multimodalService.generateRoutes(trip, { pool: true, withAccessOptions: true })).flatMap((route) => route.segments)
  const walks = legs.filter((leg) => leg.mode === "walking"), autos = legs.filter((leg) => leg.mode === "auto")
  assert.ok(walks.length > 0 && autos.length > 0, "the trip has walks and autos")
  for (const walk of walks) {
    assert.equal(walk.distanceMeters, Math.round(straightLine(walk.from, walk.to) * WALK_ESTIMATE_FACTOR), "an unanswered walk is 1.3 x the straight line")
    assert.equal(walk.estimated, true, "an unanswered walk says it is an estimate")
  }
  for (const auto of autos) assert.equal(auto.estimated, true, "an unanswered auto leg says it is an estimate")
  assert.ok(legs.every((leg) => leg.mode === "walking" || leg.mode === "auto" || leg.estimated === undefined), "metro and bus legs are not marked")

  setMultimodalRoadLegProviderForTesting(osrmLikeProvider)
  const answered = (await multimodalService.generateRoutes(trip, { pool: true, withAccessOptions: true })).flatMap((route) => route.segments)
  assert.ok(answered.every((leg) => leg.estimated === undefined), "a leg the router answered is not an estimate")

  // 130 m in a straight line from MG Road station, on the way to Majestic: about 169 m on foot, over a wheelchair's 150 m.
  const mgRoad = METRO_STATIONS.find((station) => station.name === "MG Road Metro")!
  const majestic = METRO_STATIONS.find((station) => station.name === "Majestic Metro")!
  const near = { name: "Near MG Road", latitude: mgRoad.latitude + 130 / 111195, longitude: mgRoad.longitude }
  assert.equal(Math.round(straightLine(near, mgRoad)), 130)
  const wheelchairWalks = async () => (await planTrip({ origin: near, destination: { name: "Majestic", latitude: majestic.latitude, longitude: majestic.longitude }, profile: "wheelchair", departureTime: "2026-12-28T11:00" }))
    .rankedRoutes.flatMap((route) => route.segments).filter((leg) => leg.mode === "walking" && leg.from.name === "Near MG Road")
  setMultimodalRoadLegProviderForTesting(offlineProvider)
  assert.equal((await wheelchairWalks()).length, 0, "a walk estimated at 169 m is not offered to a wheelchair user")
  setMultimodalRoadLegProviderForTesting(walksWithin(140))
  assert.ok((await wheelchairWalks()).length > 0, "the same walk is offered when the router says it is really 140 m")
}

function assertLabels(routes: MultimodalRoute[]) {
  const fastest = routes.find((route) => route.label === "FASTEST")
  const cheapest = routes.find((route) => route.label === "CHEAPEST")
  const minWalking = routes.find((route) => route.label === "MIN_WALKING")

  if (routes.length > 1) {
    assert.ok(fastest)
    assert.equal(fastest!.totalDurationSeconds, Math.min(...routes.map((route) => route.totalDurationSeconds)))
  }
  if (cheapest) {
    assert.equal(cheapest.totalFare, Math.min(...routes.map((route) => route.totalFare)))
  }
  if (minWalking) {
    assert.equal(minWalking.totalWalkingMeters, Math.min(...routes.map((route) => route.totalWalkingMeters)))
  }
}

/**
 * Phase 6 — direct regression test for the stated success criterion "0
 * Pareto-dominated routes returned": no route in a candidate set should be
 * strictly worse than another on every one of (duration, fare, walking,
 * transfers). This mirrors multimodalService.ts's own
 * filterParetoOptimalRouteCandidates() exactly, so this test catches a
 * regression there independently of any one hard-coded scenario.
 */
function assertNoDominatedRoute(routes: MultimodalRoute[]) {
  for (const route of routes) {
    const dominatedBy = routes.find((other) => (
      other !== route &&
      other.totalDurationSeconds <= route.totalDurationSeconds &&
      other.totalFare <= route.totalFare &&
      other.totalWalkingMeters <= route.totalWalkingMeters &&
      other.transferCount <= route.transferCount &&
      (other.totalDurationSeconds < route.totalDurationSeconds ||
        other.totalFare < route.totalFare ||
        other.totalWalkingMeters < route.totalWalkingMeters ||
        other.transferCount < route.transferCount)
    ))
    assert.ok(!dominatedBy, `Route ${modes(route)} is Pareto-dominated by ${dominatedBy ? modes(dominatedBy) : ""} — should have been filtered out`)
  }
}

function signatures(routes: MultimodalRoute[]) {
  return routes.map((route) =>
    route.segments.map((segment) => (
      `${segment.mode}:${segment.from.name}>${segment.to.name}:${segment.transitDetails?.lineName ?? ""}:${segment.transitDetails?.stops.join(">") ?? ""}`
    )).join("|"),
  )
}

async function run() {
  console.log("🧪 Running Phase 3/5 Multimodal Routing Hardening Tests...")

  setMultimodalRoadLegProviderForTesting(offlineProvider)
  try {
    const routes = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: shivajinagarBusStand })
    assert.ok(routes.length >= 2, "Kempegowda Bus Station -> Shivajinagara Bus Station: several Pareto-optimal candidates")

    findByModes(routes, "bus")

    routes.forEach(assertCandidateIntegrity)
    assertLabels(routes)
    assert.equal(new Set(signatures(routes)).size, routes.length, "duplicate candidates must be removed")

    // Phase 6 — the final Pareto filter is itself tested directly below
    // (assertNoDominatedRoute); this just confirms it ran on this scenario.
    assertNoDominatedRoute(routes)

    // A direct real BMTC bus: its route serves both stops, the leg names the number on the bus and its destination board.
    const directBus = findByModes(routes, "bus").segments.find((segment) => segment.mode === "bus")!
    const busRoute = BUS_ROUTES.find((route) => route.id === directBus.transitDetails?.routeId)!
    assert.ok(busRoute && busRoute.stops.includes("b-03") && busRoute.stops.includes("b-01"), "the bus route really serves both stops")
    assert.equal(directBus.transitDetails?.routeNumber, busRoute.number)
    assert.ok(Boolean(directBus.transitDetails?.towards), "the destination board is named")
    assert.equal(directBus.transitDetails?.stops[0], kempegowdaBusStation.name)
    assert.equal(directBus.transitDetails?.stops[directBus.transitDetails!.stops.length - 1], shivajinagarBusStand.name)

    const metroRoute = routes.find((route) => route.segments.some((segment) => segment.mode === "metro"))
    if (metroRoute) {
      const metro = metroRoute.segments.find((segment) => segment.mode === "metro")!
      assert.ok(/Line/.test(metro.transitDetails?.lineName ?? ""), "a metro leg names its line")
    }

    const unrelatedBusRoutes = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: unconnectedBusStop })
    assert.ok(
      !unrelatedBusRoutes.some((route) => modes(route) === "bus"),
      "unrelated bus stops must not create a direct generic bus route",
    )
    unrelatedBusRoutes.forEach((route) => {
      route.segments
        .filter((segment) => segment.mode === "bus")
        .forEach((segment) => assert.notEqual(segment.transitDetails?.lineName, "BMTC Bus"))
    })
    assertNoDominatedRoute(unrelatedBusRoutes)

    // Phase 5 — exercises the generalized stationsOnPath() interchange
    // (Madavara is Green-Line-only, Whitefield is Purple-Line-only; no
    // single line connects them, so this must route through the real
    // Green<->Purple interchange at Majestic).
    const interchangeRoutes = await multimodalService.generateRoutes({ origin: madavara, destination: whitefieldMetro })
    const interchangeMetro = interchangeRoutes
      .flatMap((route) => route.segments)
      .find((segment) => segment.mode === "metro" && segment.transitDetails?.stops.includes("Majestic Metro"))
    assert.ok(interchangeMetro, "metro interchange path should be generated")
    assert.equal(interchangeMetro!.transitDetails?.lineName, "Green Line + Purple Line")
    assertNoDominatedRoute(interchangeRoutes)

    const outside = await multimodalService.generateRoutes({ origin: outsideA, destination: outsideB })
    assert.deepEqual(outside, [], "outside demo network should return no routes")

    const same = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: kempegowdaBusStation })
    assert.deepEqual(same, [], "same origin/destination should return no routes")

    const autoRoutes = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: farEast })
    findByModes(autoRoutes, "walking>metro>auto")
    autoRoutes.forEach(assertCandidateIntegrity)
    assertNoDominatedRoute(autoRoutes)

    setMultimodalRoadLegProviderForTesting(osrmLikeProvider)
    const osrmRoutes = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: farEast })
    const osrmAuto = findByModes(osrmRoutes, "walking>metro>auto").segments.find((segment) => segment.mode === "auto")!
    assert.equal(osrmAuto.distanceMeters, 777, "auto road leg should use OSRM-derived driving metrics when available")
    // The router's time (111 s) is kept only when it is not faster than Bengaluru's typical road speed for the hour.
    assert.equal(osrmAuto.durationSeconds, trafficAdjustedSeconds(111, 777, currentTime()))

    const osrmWalk = osrmRoutes[0].segments.find((segment) => segment.mode === "walking")!
    assert.equal(osrmWalk.distanceMeters, 333, "walking road leg should use provider metrics when available")
    assert.equal(osrmWalk.durationSeconds, 222)

    setMultimodalRoadLegProviderForTesting({
      async getRoute() {
        return []
      },
    })
    const noRouteFallback = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: shivajinagarBusStand })
    assert.ok(noRouteFallback.length > 0, "OSRM NoRoute/empty provider result should fall back to deterministic estimates")
    noRouteFallback.forEach(assertCandidateIntegrity)

    setMultimodalRoadLegProviderForTesting({
      async getRoute() {
        const err = new Error("timeout")
        ;(err as Error & { code?: string }).code = "ECONNABORTED"
        throw err
      },
    })
    const timeoutFallback = await multimodalService.generateRoutes({ origin: kempegowdaBusStation, destination: shivajinagarBusStand })
    assert.ok(timeoutFallback.length > 0, "OSRM timeout should fall back to deterministic estimates")
    timeoutFallback.forEach(assertCandidateIntegrity)

    await assertHonestEstimates()
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }

  console.log("🎉 ALL PHASE 3/5 MULTIMODAL ROUTING HARDENING TESTS PASSED!")
}

run().catch((err) => {
  setMultimodalRoadLegProviderForTesting(null)
  console.error(err)
  process.exit(1)
})
