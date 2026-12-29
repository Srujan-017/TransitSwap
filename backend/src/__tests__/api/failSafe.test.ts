process.env.WEATHER_SOURCE = "clear"
import request from "supertest"
import { app } from "../helpers/testApp"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../../services/multimodalService"

/** Fail-Safe Routes through the real API (upgrade plan, task 10): open to guests, strict about what it accepts. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

async function run() {
  console.log("🧪 Running API tests — Fail-Safe Routes...\n")
  setMultimodalRoadLegProviderForTesting({ async getRoute() { throw new Error("offline") } } as unknown as RoadLegProvider)
  const trip = {
    origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 },
    destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
    departureTime: "2026-12-28T08:45", weather: "clear", profile: "standard",
  }
  const planned = await request(app).post("/api/routes/multimodal").send(trip)
  const route = planned.body.data.find((r: { modes: string[] }) => r.modes.includes("bus")) ?? planned.body.data[0]
  type Segment = { mode: string; from: object; to: object; durationSeconds: number; estimatedFare: number; transitDetails?: { routeId?: string; routeNumber?: string; boardingAtIso?: string; headwayMinutes?: number } }
  const legsOf = (planned: { segments: Segment[] }) => planned.segments.map((s) => {
    const { routeId, routeNumber, boardingAtIso, headwayMinutes } = s.transitDetails ?? {}
    return { mode: s.mode, from: s.from, to: s.to, durationSeconds: s.durationSeconds, estimatedFare: s.estimatedFare, routeId, routeNumber, boardingAtIso, headwayMinutes }
  })
  const legs = legsOf(route)
  const check = (body: object) => request(app).post("/api/routes/fail-safe").send(body)

  console.log("1️⃣ A guest checks a planned route...")
  const ok = await check({ ...trip, legs })
  assert(ok.status === 200 && ok.body.success === true, `a guest gets an answer (got ${ok.status} ${ok.body.message ?? ""})`)
  const report = ok.body.data
  assert(report.tested === report.plans.length && report.tested >= 1 && report.withinMinutes === 15, "with a count and a plan for each problem")
  const again = await request(app).post("/api/routes/multimodal").send(trip)
  assert(JSON.stringify(again.body.data.map((r: { summary: string; totalFare: number }) => [r.summary, r.totalFare])) === JSON.stringify(planned.body.data.map((r: { summary: string; totalFare: number }) => [r.summary, r.totalFare])), "and checking changes nothing in the plan itself")

  console.log("   A rider with a stroller: no bus and no packed train in any Plan B...")
  for (const departureTime of ["2026-12-28T08:45", "2026-12-28T18:30"]) {
    const stroller = { ...trip, departureTime, profile: "stroller" }
    const byMetro = (await request(app).post("/api/routes/multimodal").send(stroller)).body.data.find((r: { modes: string[] }) => r.modes.includes("metro"))
    const { plans } = (await check({ ...stroller, legs: legsOf(byMetro) })).body.data as { plans: Array<{ kind: string; route?: { modes: string[]; crowd?: { legs?: Array<{ level?: string }> } } }> }
    assert(plans.some((p) => p.kind === "lift_broken" && p.route) && plans.some((p) => p.kind === "heavy_rain" && p.route), `${departureTime}: a broken lift and heavy rain each have a Plan B`)
    assert(plans.every((p) => !p.route?.modes.includes("bus") && !p.route?.crowd?.legs?.some((leg) => leg.level === "HIGH")), `${departureTime}: without a bus or a packed train`)
  }

  console.log("2️⃣ What it refuses...")
  for (const [bad, why] of [
    [{ ...trip }, "no legs"],
    [{ ...trip, legs: [] }, "an empty route"],
    [{ ...trip, legs: Array(13).fill(legs[0]) }, "more legs than any trip has"],
    [{ ...trip, legs: [{ ...legs[0], mode: "rocket" }] }, "an unknown way to travel"],
    [{ ...trip, legs: [{ ...legs[0], durationSeconds: -5 }] }, "a negative time"],
    [{ ...trip, legs: [{ ...legs[0], from: { name: "x", latitude: 200, longitude: 0 } }] }, "a place that is not on Earth"],
    [{ ...trip, legs: [{ ...legs[0], from: undefined }] }, "a leg from nowhere"],
    [{ ...trip, legs: [{ ...legs[0], boardingAtIso: "soon" }] }, "a time that is not a time"],
    [{ ...trip, origin: { latitude: "a", longitude: 1 }, legs }, "a bad origin"],
  ] as const) {
    const r = await check(bad)
    assert(r.status === 400, `${why} is refused (got ${r.status})`)
  }

  console.log("3️⃣ Its own limit...")
  assert(ok.headers["x-ratelimit-limit"] === "80" || ok.headers["ratelimit-limit"] === "80", "80 checks per 10 minutes")
  const before = Number((await request(app).post("/api/routes/multimodal").send({})).headers["x-ratelimit-remaining"])
  for (let i = 0; i < 3; i++) await check({})
  const after = Number((await request(app).post("/api/routes/multimodal").send({})).headers["x-ratelimit-remaining"])
  assert(before - after === 1, `checks do not use up a guest's trip searches (${before} then ${after})`)

  setMultimodalRoadLegProviderForTesting(null)
  console.log(failed === 0 ? `\n🎉 ALL ${passed} FAIL-SAFE API CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
