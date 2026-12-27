process.env.WEATHER_SOURCE = "clear"
import fs from "fs"
import path from "path"
import { BUS_ROUTES, getStop } from "../data/transitData"
import { nextBuses } from "../services/busTimetable"
import { FLOOD_DELAY_MIN, FLOOD_SPOTS } from "../services/floodService"
import type { MultimodalRoute, RouteSegment } from "../types/multimodal"

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stickToPlan, tally } = require("../../scripts/measure-fail-safe")

/** Upgrade plan, task 12: what "sticking to the plan" means, and that the published numbers add up. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const MIN = 60_000

console.log("🧪 Running Fail-Safe study tests...\n")
const start = new Date(2026, 11, 28, 8, 45)
const line = BUS_ROUTES.find((r) => r.stops.length > 1 && nextBuses(r.id, r.stops[0], r.stops.at(-1)!, start, 2).length === 2)!
const from = getStop(line.stops[0])!, to = getStop(line.stops.at(-1)!)!
const [first, second] = nextBuses(line.id, from.id, to.id, start, 2)
const at = (p: { name: string; latitude: number; longitude: number }) => ({ name: p.name, latitude: p.latitude, longitude: p.longitude })
const bus = {
  id: "b", mode: "bus", from: at(from), to: at(to), distanceMeters: 5000, durationSeconds: (first.arrive.getTime() - start.getTime()) / 1000, estimatedFare: 20, instruction: "",
  geometry: { type: "LineString", coordinates: [[from.longitude, from.latitude], [to.longitude, to.latitude]] }, transitDetails: { routeId: line.id, boardingAtIso: first.board.toISOString() },
} as unknown as RouteSegment
const walk = { ...bus, id: "w", mode: "walking", from: at(to), to: { ...at(to), name: "Home" }, durationSeconds: 300, transitDetails: undefined } as unknown as RouteSegment
const route = (...segments: RouteSegment[]) => ({ segments, departureAt: start.toISOString(), totalDurationSeconds: segments.reduce((n, s) => n + s.durationSeconds, 0) }) as unknown as MultimodalRoute

const waited = stickToPlan(route(bus, walk), { kind: "bus_no_show", legIndex: 0 })
assert(waited === Math.round((second.arrive.getTime() - first.arrive.getTime()) / MIN), `no Plan B for a missing bus means the next bus of that route (${waited} min later)`)
assert(stickToPlan(route(bus, walk), { kind: "lift_broken", legIndex: 0 }) === null, "a rider who needs the lift that is out does not get there")

const spot = FLOOD_SPOTS.find((s) => s.severity === "severe")!
const wet = { ...bus, geometry: { type: "LineString" as const, coordinates: [[spot.longitude - 0.01, spot.latitude], [spot.longitude + 0.01, spot.latitude]] as Array<[number, number]> } }
assert(stickToPlan(route(wet), { kind: "heavy_rain", legIndex: 0 }) === FLOOD_DELAY_MIN, "in heavy rain a bus through a severe spot loses the assumed 10 minutes")

const checks = [
  { kind: "bus_no_show", stick: false, planB: true }, { kind: "bus_no_show", stick: true, planB: true }, { kind: "heavy_rain", stick: true, planB: false },
]
assert(JSON.stringify(tally(checks)) === JSON.stringify({ tested: 3, stick: 2, planB: 2, byKind: { bus_no_show: { tested: 2, stick: 1, planB: 2 }, heavy_rain: { tested: 1, stick: 1, planB: 0 } } }), "every failure counts once")

console.log("The published numbers...")
const study = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../src/data/failSafeStudy.json"), "utf8"))
assert(/simulated/i.test(study.note) && /not how often/i.test(study.note), "the file says the failures are simulated and not how often they happen")
assert(study.riders.map((r: any) => r.profile).join() === "standard,senior,wheelchair", "standard, senior and wheelchair riders")
for (const rider of study.riders) {
  for (const [name, set] of [["any", rider.any], ["public transport", rider.publicTransport]]) {
    const kinds: any[] = Object.values(set.fastest.byKind)
    const sum = (key: string) => kinds.reduce((n, k) => n + k[key], 0)
    assert(["tested", "stick", "planB"].every((key) => sum(key) === set.fastest[key]), `${rider.profile}, ${name}: the problems add up to the total`)
    const missing = set.fastest.byKind.bus_no_show
    if (missing) assert(missing.planB >= missing.stick, `${rider.profile}, ${name}: a Plan B includes waiting, so it is never worse when a bus is missing`)
    assert(!(rider.profile === "standard" && set.fastest.byKind.lift_broken), "a standard rider is not tested for lifts")
  }
  assert(rider.any.trips > 150 && rider.any.trips <= study.sampledTrips && rider.publicTransport.trips <= rider.any.trips, `${rider.profile}: ${rider.any.trips} of ${study.sampledTrips} trips`)
}

console.log(failed === 0 ? `\n🎉 ALL ${passed} STUDY CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
