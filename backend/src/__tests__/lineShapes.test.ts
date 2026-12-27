process.env.WEATHER_SOURCE = "clear"
import shapes from "../data/lineShapes.json"
import { BUS_ROUTES, METRO_LINES, getStation, getStop } from "../data/transitData"
import { busShape, metroShape } from "../services/lineShapes"
import { multimodalService, setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { PREWARM_TRIPS } from "../services/prewarm"
import type { NormalizedRoute } from "../types/routing"

/**
 * Upgrade plan, task 3: buses are drawn (and checked for flooding) along BMTC's own road shapes and metro lines along
 * OpenStreetMap's track, not along a straight line or whatever road a car would take.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
type Point = [number, number]
function metres(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
const length = (line: Point[]) => line.slice(1).reduce((sum, point, i) => sum + metres(line[i], point), 0)
const at = (place: { latitude: number; longitude: number }): Point => [place.longitude, place.latitude]
// The one leg where BMTC's published road passes 1.6 km from its own stop (Bheemanakuppe).
const NO_SHAPE = new Set(["227-T b-85>b-120"])

async function run() {
  console.log("🧪 Running line-shape tests...\n")

  console.log("1️⃣ Every bus route follows BMTC's road, stop by stop...")
  const stated = shapes.bus as unknown as Record<string, { metres: number[] }>
  assert(BUS_ROUTES.length === 250, `250 routes (got ${BUS_ROUTES.length})`)
  for (const route of BUS_ROUTES) {
    for (let i = 0; i + 1 < route.stops.length; i++) {
      const [from, to] = [route.stops[i], route.stops[i + 1]]
      const name = `${route.number} ${from}>${to}`
      const line = busShape(route.id, from, to)
      if (NO_SHAPE.has(name)) { assert(line === null, `${name} has no shape`); continue }
      if (!line) { assert(false, `${name} has a shape`); continue }
      assert(metres(line[0], at(getStop(from)!)) <= 150 && metres(line[line.length - 1], at(getStop(to)!)) <= 150, `${name} starts and ends at its stops`)
      const gtfs = stated[route.id].metres[i]
      assert(Math.abs(length(line) - gtfs) <= Math.max(30, gtfs * 0.1), `${name} is ${Math.round(length(line))} m, BMTC says ${gtfs} m`)
    }
  }
  const route = BUS_ROUTES.find((r) => r.stops.length >= 4 && !r.number.startsWith("227-T"))!
  const [a, b] = [route.stops[0], route.stops[3]]
  assert(JSON.stringify(busShape(route.id, b, a)) === JSON.stringify([...busShape(route.id, a, b)!].reverse()), "the way back is the same road, reversed")
  assert(busShape("no-such-route", a, b) === null && busShape(route.id, a, "b-9999") === null && busShape(route.id, a, a) === null, "unknown routes and stops have no shape")

  console.log("2️⃣ Every metro hop follows the track...")
  for (const lineDef of METRO_LINES) {
    const line = metroShape(lineDef.stations)
    assert(line !== null, `${lineDef.id} has a complete track`)
    for (let i = 0; line && i + 1 < lineDef.stations.length; i++) {
      const [from, to] = [lineDef.stations[i], lineDef.stations[i + 1]]
      const hop = metroShape([from, to])!
      assert(metres(hop[0], at(getStation(from)!)) <= 150 && metres(hop[hop.length - 1], at(getStation(to)!)) <= 150, `${from}>${to} starts and ends at its stations`)
      const direct = metres(at(getStation(from)!), at(getStation(to)!))
      assert(length(hop) >= direct * 0.8 && length(hop) <= direct * 1.6 + 200, `${from}>${to} is a sensible length (${Math.round(length(hop))} m, direct ${Math.round(direct)} m)`)
    }
  }
  assert(metroShape(["pl-01", "gl-01"]) === null && metroShape(["pl-01"]) === null, "stations that are not neighbours have no shape")

  console.log("3️⃣ Trips use the shapes and ask the driving router only for real drives...")
  const asked: string[] = []
  const provider: RoadLegProvider = {
    async getRoute({ origin, destination, mode }) {
      if (mode === "driving") asked.push(`${origin.latitude},${origin.longitude}>${destination.latitude},${destination.longitude}`)
      const d = metres(at(origin), at(destination)) * 1.2
      return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 8), geometry: { type: "LineString", coordinates: [at(origin), at(destination)] } }] as unknown as NormalizedRoute[]
    },
  }
  const isDoor = (point: string, trip: (typeof PREWARM_TRIPS)[number]) => [trip.origin, trip.destination].some((p) => point === `${p.latitude},${p.longitude}`)
  setMultimodalRoadLegProviderForTesting(provider)
  try {
    for (const trip of PREWARM_TRIPS) {
      asked.length = 0
      const routes = await multimodalService.generateRoutes({ ...trip, departureTime: "2026-12-28T08:45" }, { withAccessOptions: true })
      assert(routes.length > 0, `${trip.origin.name} has routes`)
      assert(asked.every((key) => key.split(">").some((point) => isDoor(point, trip))), `${trip.origin.name}: every driving request starts or ends at the rider's door (${asked.length} asked)`)
      if (trip.origin.name !== "Silk Board Junction") continue
      const bus = routes.flatMap((r) => r.segments).find((s) => s.transitDetails?.routeNumber === "360-K")
      assert((bus?.geometry.coordinates.length ?? 0) > 50, `the 360-K leg follows the road (${bus?.geometry.coordinates.length} points)`)
      const metro = routes.flatMap((r) => r.segments).find((s) => s.mode === "metro")
      assert(!metro || metro.geometry.coordinates.length > metro.transitDetails!.stops.length, "a metro leg follows the track, not only its stations")
    }
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }

  console.log(failed === 0 ? `\n🎉 ALL ${passed} LINE-SHAPE CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
