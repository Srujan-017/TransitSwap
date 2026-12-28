process.env.WEATHER_SOURCE = "clear"
import request from "supertest"
import { app } from "./helpers/testApp"
import { busesFrom } from "../services/failSafeService"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { COMPARE_PROFILES, planTrip } from "../services/tripPlanner"
import { currentTime, setTimeForTesting } from "../utils/clock"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"
import type { NormalizedRoute } from "../types/routing"

/**
 * Profile rules plan, task 2. "Leave now" used to plan without looking at the clock: at a quarter to one at night it
 * offered the metro, which opens at 5 AM. Now a trip leaving now keeps to the opening hours and timetables like a trip at
 * a chosen time, still has an answer, and says why there is no metro.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const P = (name: string, latitude: number, longitude: number) => ({ name, latitude, longitude })
const JAYANAGAR = P("Jayanagar", 12.9293, 77.583), HEBBAL = P("Hebbal", 13.0358, 77.597)
const SILK_BOARD = P("Silk Board Junction", 12.9172, 77.6232), MAJESTIC = P("Majestic", 12.9767, 77.5713)
const HOODI = P("Hoodi", 12.9897, 77.7126), MG_ROAD = P("MG Road", 12.9757, 77.6079)
const DBIT = P("Don Bosco Institute of Technology", 12.88226, 77.44494)
const TRIPS = [[JAYANAGAR, HEBBAL], [SILK_BOARD, MAJESTIC], [HOODI, MG_ROAD]] as const

function metres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
const offline: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const d = metres(origin, destination) * 1.3
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 8), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
  },
}

type Profile = MultimodalRequest["profile"]
const plan = (origin: typeof DBIT, destination: typeof DBIT, profile: string, departureTime?: string) =>
  planTrip({ origin, destination, profile: profile as Profile, ...(departureTime ? { departureTime } : {}) }, { skipWeatherEffect: true })

/** Every metro and bus leg with the time the rider reaches it. */
function boardings(route: MultimodalRoute, start: Date) {
  let at = start.getTime()
  return route.segments.flatMap((segment) => {
    const reached = new Date(at)
    at += segment.durationSeconds * 1000
    return segment.mode === "metro" || segment.mode === "bus" ? [{ segment, reached }] : []
  })
}
const minuteOf = (d: Date) => d.getHours() * 60 + d.getMinutes()
const answer = (routes: MultimodalRoute[]) => routes.map((r) => `${r.segments.map((s) => `${s.vehicle ?? s.mode}:${s.from.name}>${s.to.name}`).join("|")} ${Math.round(r.totalDurationSeconds / 60)} min Rs ${Math.round(r.totalFare)} ${Math.round(r.totalWalkingMeters)} m`).join("\n")

async function run() {
  console.log("🧪 Running 'Leave now' tests (opening hours)...\n")
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    console.log("0️⃣ The clock...")
    process.env.TEST_CLOCK = "2026-12-28T08:45:00"
    assert(currentTime().getTime() === new Date("2026-12-28T08:45:00").getTime(), "TEST_CLOCK is the time when a test sets no other")
    const at = new Date("2026-12-28T00:44:00")
    setTimeForTesting(at)
    at.setHours(12)
    currentTime().setHours(15)
    assert(currentTime().getTime() === new Date("2026-12-28T00:44:00").getTime(), "nobody can move the stopped clock by changing a date they were given")
    console.log("   ✅ clock\n")

    console.log("1️⃣ 12:44 at night, no time chosen: nothing closed, still an answer, and the reason...")
    const night = new Date("2026-12-28T00:44:00")
    for (const [from, to] of TRIPS) {
      for (const profile of COMPARE_PROFILES) {
        const name = `${from.name} -> ${to.name}, ${profile}`
        const result = await plan(from, to, profile)
        assert(result.rankedRoutes.length >= 1, `${name}: at least one route`)
        for (const route of result.rankedRoutes) {
          for (const { segment, reached } of boardings(route, night)) {
            assert(segment.mode !== "metro", `${name}: no metro at ${reached.toTimeString().slice(0, 5)}`)
            if (segment.mode !== "bus") continue
            const next = busesFrom({ mode: "bus", from: segment.from, to: segment.to, durationSeconds: segment.durationSeconds, estimatedFare: 0, routeId: segment.transitDetails?.routeId }, reached.getTime())[0]
            assert(Boolean(next) && next.board.getTime() - reached.getTime() <= 90 * 60_000, `${name}: bus ${segment.transitDetails?.routeNumber} really runs at that hour`)
          }
        }
        assert(result.noMetro?.reason === "closed", `${name}: says the metro is closed (got ${JSON.stringify(result.noMetro)})`)
      }
    }
    console.log("   ✅ night\n")

    console.log("2️⃣ 10:50 PM: no train is boarded at 11 PM or later...")
    const late = new Date("2026-12-28T22:50:00")
    setTimeForTesting(late)
    for (const [from, to] of [...TRIPS, [DBIT, MAJESTIC] as const]) {
      for (const profile of COMPARE_PROFILES) {
        const result = await plan(from, to, profile)
        for (const route of result.rankedRoutes) {
          for (const { segment, reached } of boardings(route, late)) {
            if (segment.mode === "metro") assert(minuteOf(reached) < 23 * 60 && minuteOf(reached) >= 5 * 60, `${from.name} -> ${to.name}, ${profile}: no metro boarded at ${reached.toTimeString().slice(0, 5)}`)
          }
        }
      }
    }
    // The nearest station to the college is about 8 minutes away by auto.
    setTimeForTesting(new Date("2026-12-28T22:56:00"))
    for (const profile of ["fastest", "senior"]) {
      const { noMetro, rankedRoutes } = await plan(DBIT, MAJESTIC, profile)
      assert(rankedRoutes.length >= 1 && noMetro?.reason === "closing", `college, ${profile}: the metro closes before the rider gets there (got ${JSON.stringify(noMetro)})`)
    }
    console.log("   ✅ late evening\n")

    console.log("3️⃣ 8:45 AM: leaving now is the same answer as choosing 8:45...")
    setTimeForTesting(new Date("2026-12-28T08:45:00"))
    for (const [from, to] of TRIPS) {
      for (const profile of COMPARE_PROFILES) {
        const now = await plan(from, to, profile), chosen = await plan(from, to, profile, "2026-12-28T08:45")
        assert(answer(now.rankedRoutes) === answer(chosen.rankedRoutes), `${from.name} -> ${to.name}, ${profile}: same routes\n--- now\n${answer(now.rankedRoutes)}\n--- 08:45\n${answer(chosen.rankedRoutes)}`)
        assert(now.rankedRoutes.every((r) => r.departureAt === undefined), `${profile}: a trip leaving now has no fixed start`)
        assert(!now.noMetro || !["closed", "closing"].includes(now.noMetro.reason), `${profile}: the metro is not called closed in the morning`)
      }
    }
    console.log("   ✅ morning\n")

    console.log("4️⃣ A slower walker is never sent to a bus that has gone...")
    // Every bus a senior is offered late in the evening still comes when the senior, at their own pace, is at the stop.
    let buses = 0
    for (let minute = 21 * 60 + 36; minute < 23 * 60; minute += 12) {
      const start = new Date(new Date("2026-12-28T00:00:00").getTime() + minute * 60_000)
      setTimeForTesting(start)
      for (const profile of ["senior", "reduced_mobility"]) {
        for (const chosen of [undefined, `2026-12-28T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`]) {
          for (const route of (await plan(SILK_BOARD, MAJESTIC, profile, chosen)).rankedRoutes) {
            for (const { segment, reached } of boardings(route, start)) {
              if (segment.mode !== "bus") continue
              buses++
              const next = busesFrom({ mode: "bus", from: segment.from, to: segment.to, durationSeconds: segment.durationSeconds, estimatedFare: 0, routeId: segment.transitDetails?.routeId }, reached.getTime())[0]
              assert(Boolean(next) && next.board.getTime() - reached.getTime() <= 90 * 60_000, `${profile} at ${start.toTimeString().slice(0, 5)}: bus ${segment.transitDetails?.routeNumber} has gone by ${reached.toTimeString().slice(0, 5)}`)
            }
          }
        }
      }
    }
    assert(buses > 0, "late buses were checked")
    console.log(`   ✅ ${buses} late buses\n`)

    console.log("5️⃣ The web answer carries the reason, also for a chosen hour...")
    setTimeForTesting(night)
    const now = await request(app).post("/api/routes/multimodal").send({ origin: HOODI, destination: MG_ROAD, profile: "standard", weather: "clear" })
    assert(now.status === 200 && now.body.noMetro?.reason === "closed", `leaving now at night: ${now.status} ${JSON.stringify(now.body.noMetro)}`)
    setTimeForTesting(new Date("2026-12-28T08:45:00"))
    const chosen = await request(app).post("/api/routes/multimodal").send({ origin: HOODI, destination: MG_ROAD, profile: "stroller", weather: "clear", departureTime: "2026-12-29T03:10" })
    assert(chosen.status === 200 && chosen.body.noMetro?.reason === "closed", `3:10 AM chosen: ${chosen.status} ${JSON.stringify(chosen.body.noMetro)}`)
    const day = await request(app).post("/api/routes/multimodal").send({ origin: HOODI, destination: MG_ROAD, profile: "standard", weather: "clear" })
    assert(day.status === 200 && day.body.noMetro === undefined, `by day there is a metro and no such line: ${JSON.stringify(day.body.noMetro)}`)
    const swapped = await request(app).post("/api/routes/swap").send({ origin: HOODI, destination: MG_ROAD, profile: "standard", weather: "clear", reason: "too_crowded", departureTime: "2026-12-29T03:10" })
    assert(swapped.status === 200 && swapped.body.noMetro?.reason === "closed", `Swap Now says it too: ${swapped.status} ${JSON.stringify(swapped.body.noMetro)}`)
    console.log("   ✅ web answer\n")
  } finally {
    setTimeForTesting(null)
    setMultimodalRoadLegProviderForTesting(null)
  }

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} LEAVE-NOW TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
