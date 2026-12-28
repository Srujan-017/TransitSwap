process.env.WEATHER_SOURCE = "clear"
import request from "supertest"
import { app } from "./helpers/testApp"
import { legKey, resetRoadLegStoreForTesting, roadLegStore } from "../services/roadLegStore"
import { routingService } from "../services/routingService"
import type { NormalizedRoute, RouteRequest } from "../types/routing"

/**
 * Profile rules plan, task 3: a plan does not wait for a slow road service, so an auto leg could stay a straight line across
 * the map. The screen now asks for the real path of such legs: at once, then after 5, 20 and 60 seconds.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const at = (latitude: number, longitude: number) => ({ latitude, longitude })
const SILK = at(12.917, 77.6226), RV = at(12.9216, 77.5803), MAJESTIC = at(12.9767, 77.5713), NEAR_SILK = at(12.9187, 77.6246), GATE = at(12.9778, 77.5721)
const auto = { mode: "auto", from: SILK, to: RV }
const walk = { mode: "walking", from: SILK, to: NEAR_SILK }

let asked: Array<{ mode?: string; from: number }> = []
let answer: (r: RouteRequest) => NormalizedRoute[] = () => []
/** A road that goes round one corner, as long as the straight line times `factor`. */
const road = ({ origin, destination, mode }: RouteRequest, factor = 1.3) => {
  const metres = Math.hypot((destination.latitude - origin.latitude) * 111_000, (destination.longitude - origin.longitude) * 108_000) * factor
  return [{
    distanceMeters: metres, durationSeconds: metres / (mode === "walking" ? 1.3 : 7),
    geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, origin.latitude], [destination.longitude, destination.latitude]] },
    legs: [{ steps: [{ instruction: "Turn left onto Hosur Road", name: "Hosur Road", distanceMeters: metres / 2, durationSeconds: 60, maneuver: { type: "turn", modifier: "left", location: [destination.longitude, origin.latitude] } }] }],
  }] as unknown as NormalizedRoute[]
}

async function run() {
  console.log("🧪 Running real-road-path tests...\n")
  const realGetRoute = routingService.getRoute, realNow = Date.now
  routingService.getRoute = async (r: RouteRequest) => {
    asked.push({ mode: r.mode, from: r.origin.latitude })
    return answer(r)
  }
  const paths = (body: object) => request(app).post("/api/routes/leg-paths").send(body)
  try {
    console.log("1️⃣ A guest gets the real path of each leg, in the same order...")
    resetRoadLegStoreForTesting()
    answer = (r) => (r.destination.latitude === MAJESTIC.latitude ? [] : road(r))
    const some = await paths({ legs: [auto, { mode: "auto", from: RV, to: MAJESTIC }, walk] })
    assert(some.status === 200 && some.body.success === true, `a guest gets an answer (got ${some.status} ${some.body.message ?? ""})`)
    const [first, second, third] = some.body.data?.paths ?? []
    assert(some.body.data?.paths?.length === 3 && first?.geometry.coordinates.length === 3 && second === null && third?.geometry.coordinates.length === 3, `two paths, and null for the leg the road service does not know (${JSON.stringify(some.body.data?.paths).slice(0, 200)})`)
    assert(first?.geometry.coordinates[0][0] === SILK.longitude && third?.geometry.coordinates[2][1] === NEAR_SILK.latitude, "each in its own place")
    assert(first?.steps?.[0]?.street === "Hosur Road" && Object.keys(first).sort().join() === "geometry,steps", "with directions, and no time, distance or fare: those stay as planned")
    assert(asked.map((a) => a.mode).sort().join() === "driving,driving,walking", `an auto drives and a walk walks (${JSON.stringify(asked)})`)
    asked = []
    await paths({ legs: [auto, walk] })
    assert(asked.length === 0, "a path that is known is not asked for again")

    console.log("2️⃣ The road service is down...")
    resetRoadLegStoreForTesting()
    asked = []
    answer = () => { throw new Error("router down") }
    // The planner itself has just failed twice to get this leg.
    const key = legKey("driving", SILK, RV)
    await roadLegStore.share(key, async () => null)
    await roadLegStore.share(key, async () => null, { retry: true })
    let now = realNow()
    Date.now = () => now
    const counts: number[] = []
    for (const seconds of [0, 5, 20, 60]) {
      now = realNow() + seconds * 1000
      const down = await paths({ legs: [auto] })
      assert(down.status === 200 && JSON.stringify(down.body.data?.paths) === "[null]", `after ${seconds} s: no path, and no error (got ${down.status})`)
      counts.push(asked.length)
    }
    assert(counts.join() === "0,1,2,3", `the question right after a failure waits; the later ones reach the road service (${counts})`)
    await roadLegStore.share(key, async () => { asked.push({ from: 0 }); return null })
    assert(asked.length === 3, "a search still leaves such a leg alone for a minute")
    now += 5000
    answer = road
    assert((await paths({ legs: [auto] })).body.data?.paths?.[0]?.geometry.coordinates.length === 3, "and the path is there once the service is back")
    Date.now = realNow

    console.log("3️⃣ A walk the road service cannot make sense of...")
    resetRoadLegStoreForTesting()
    answer = (r) => road(r, 12)
    assert((await paths({ legs: [{ mode: "walking", from: MAJESTIC, to: GATE }] })).body.data?.paths?.[0] === null, "a detour round a flyover is not drawn as the way to walk")

    console.log("4️⃣ What it refuses...")
    for (const [bad, why] of [
      [{}, "no legs"],
      [{ legs: [] }, "an empty list"],
      [{ legs: Array(7).fill(auto) }, "seven legs"],
      [{ legs: [{ ...auto, mode: "bus" }] }, "a bus leg"],
      [{ legs: [{ ...auto, to: at(13.0827, 80.2707) }] }, "a point outside the Bengaluru area"],
      [{ legs: [auto, { ...walk, from: at(0, 0) }] }, "one bad leg among good ones"],
      [{ legs: [{ mode: "auto", from: SILK }] }, "a leg to nowhere"],
    ] as const) {
      const r = await paths(bad)
      assert(r.status === 400, `${why} is refused (got ${r.status})`)
    }

    console.log("5️⃣ Its own limit...")
    answer = road
    const limit = (await paths({ legs: [auto] })).headers
    assert((limit["x-ratelimit-limit"] ?? limit["ratelimit-limit"]) === "120", `120 per 10 minutes (${limit["x-ratelimit-limit"]})`)
    let status = 0
    for (let i = 0; i < 85 && status !== 429; i++) status = (await request(app).post("/api/routes/multimodal").send({})).status
    const still = await paths({ legs: [auto] })
    assert(status === 429 && still.status === 200, `a guest who has used up the trip searches still gets paths (${status}, ${still.status})`)
  } finally {
    routingService.getRoute = realGetRoute
    Date.now = realNow
    resetRoadLegStoreForTesting()
  }
  console.log(failed === 0 ? `\n🎉 ALL ${passed} ROAD-PATH CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
