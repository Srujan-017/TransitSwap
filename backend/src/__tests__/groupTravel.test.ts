process.env.WEATHER_SOURCE = process.env.WEATHER_SOURCE || "clear"
import request from "supertest"
import app from "../app"
import { planTrip } from "../services/tripPlanner"
import { mergePolicies, groupFare, normaliseTravellers } from "../services/groupPolicy"
import { PROFILE_POLICIES, evaluatePolicy, stationNeedVerdict, type PolicyProfile } from "../services/profilePolicy"
import { accessibilityService } from "../services/accessibilityService"
import { crowdService } from "../services/crowdService"
import { setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import type { RoadLegProvider } from "../services/multimodalService"
import type { MultimodalRoute } from "../types/multimodal"

/**
 * Travel Together (5-day plan, phase 4): one route that suits everyone in a group. The group's rules are the strictest of
 * each member's, every rule says who it is for, fares are for the whole group (tickets each, autos shared), and — the
 * property that matters — the chosen route passes EVERY member's own rules.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const offline = { async getRoute() { throw new Error("offline") } } as unknown as RoadLegProvider
const WHEN = "2026-12-23T10:30"
const TRIPS = [
  { origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 }, destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 } },
  { origin: { name: "Hoodi", latitude: 12.9897, longitude: 77.7126 }, destination: { name: "MG Road", latitude: 12.9757, longitude: 77.6079 } },
  { origin: { name: "Jayanagar 4th Block", latitude: 12.925, longitude: 77.5838 }, destination: { name: "Indiranagar", latitude: 12.9719, longitude: 77.6412 } },
]
const GROUPS: Array<Array<{ profile: string; count?: number }>> = [
  [{ profile: "standard" }, { profile: "senior" }, { profile: "stroller" }],
  [{ profile: "standard", count: 2 }, { profile: "wheelchair" }],
  [{ profile: "pregnant" }, { profile: "luggage" }],
]

/** The route must pass this member's own rules: their station needs and their routing rules, at the route's crowd. */
async function passesMember(route: MultimodalRoute, member: PolicyProfile, when: Date): Promise<string | null> {
  const { feasible } = await accessibilityService.partitionRoutes([route], member)
  if (feasible.length === 0) return `${member}: fails the accessibility check`
  const crowd = await crowdService.routeSummary(route, when)
  const verdict = evaluatePolicy(route, crowd, when, PROFILE_POLICIES[member])
  if (verdict.blocked) return `${member}: ${verdict.reason}`
  const stations = stationNeedVerdict(feasible[0].accessibility?.checkedStations ?? [], PROFILE_POLICIES[member])
  if (stations.blocked) return `${member}: ${stations.reason}`
  return null
}

async function run() {
  console.log("🧪 Running Travel Together tests...\n")

  console.log("1️⃣ The group's rules are the strictest of each member's...")
  const g = mergePolicies([{ profile: "standard" }, { profile: "senior" }, { profile: "stroller" }])
  const p = g.policy!
  assert(g.people === 3 && /senior/.test(g.description) && /stroller/.test(g.description), `three people: ${g.description}`)
  assert(p.stationNeed === "lift", "a lift at every station (the stroller's need beats the senior's)")
  assert(p.bus === "never", "no buses (the stroller rules them out)")
  assert(p.walkSpeedMps === 0.9, "the senior's walking pace")
  assert(p.maxWalkLegM === 300 && p.maxWalkTotalM === 500, "the shortest walking limits")
  assert(p.prefersSeat && p.packedTrain === "never", "the senior's seat, and no packed trains because of the stroller")
  assert(g.rules.some((r) => /lift/i.test(r.rule) && r.for.includes("the stroller")), "the lift rule says it is for the stroller")
  assert(g.rules.some((r) => /m\/s/.test(r.rule) && r.for.includes("the senior traveller")), "the pace rule says it is for the senior")
  const w = mergePolicies([{ profile: "wheelchair" }, { profile: "luggage" }])
  assert(w.policy!.firstLastMile === "accessible_cab" && w.policy!.stationNeed === "step_free", "a wheelchair user makes it step-free with an accessible cab")
  assert(w.policy!.bus === "never" && w.policy!.packedTrain === "never" && !w.policy!.bothVehicles, "no bus and no packed train; an accessible cab has room for the bags, so no second cab")
  const adults = mergePolicies([{ profile: "standard", count: 3 }])
  assert(adults.policy === undefined && adults.people === 3, "three adults: normal planning, group fares")
  assert(normaliseTravellers([{ profile: "senior", count: 9 }, { profile: "robot" }, { profile: "standard", count: 2 }]).reduce((n, t) => n + (t.count ?? 1), 0) === 6, "at most six people; unknown profiles ignored")
  console.log("   ✅ merge\n")

  console.log("2️⃣ Group fares: tickets each, autos and cabs shared...")
  const seg = (mode: string, fare: number, vehicle?: string) => ({ mode, estimatedFare: fare, ...(vehicle ? { vehicle } : {}) }) as unknown as MultimodalRoute["segments"][number]
  const metroAuto = { segments: [seg("auto", 100, "auto"), seg("metro", 40), seg("walking", 0)] }
  assert(groupFare(metroAuto, 3).total === 100 + 120 && groupFare(metroAuto, 3).perPerson === 73, "3 people: one auto (Rs 100) + three tickets (Rs 120)")
  assert(groupFare(metroAuto, 4).total === 200 + 160, "4 people: two autos")
  assert(groupFare({ segments: [seg("auto", 300, "cab")] }, 4).total === 300, "4 people fit one cab")
  assert(/1 auto/.test(groupFare(metroAuto, 3).breakdown) && /3 tickets/.test(groupFare(metroAuto, 3).breakdown), `breakdown: ${groupFare(metroAuto, 3).breakdown}`)
  console.log("   ✅ fares\n")

  console.log("3️⃣ The group's route passes EVERY member's own rules (3 trips x 3 groups)...")
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    let checked = 0
    for (const trip of TRIPS) {
      for (const travellers of GROUPS) {
        const plan = await planTrip({ ...trip, departureTime: WHEN, weather: "clear", profile: "standard", travellers })
        const members = travellers.map((t) => t.profile).filter((m): m is PolicyProfile => m in PROFILE_POLICIES)
        for (const route of plan.rankedRoutes) {
          for (const member of members) {
            const problem = await passesMember(route, member, new Date(`${WHEN}:00`))
            assert(problem === null, `${trip.origin.name} -> ${trip.destination.name}, group ${members.join("+")}: ${problem}`)
            checked++
          }
          assert(Boolean(route.groupFare) && route.groupFare!.people === travellers.reduce((n, t) => n + (t.count ?? 1), 0), "each route carries the group's fare")
        }
        assert(Boolean(plan.group) && plan.group!.rules.length > 0, "the plan says how the group was planned")
      }
    }
    assert(checked >= 20, `(sanity) many member checks ran: ${checked}`)
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ every member\n")

  console.log("4️⃣ The API: travellers accepted and validated...")
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    const ok = await request(app).post("/api/routes/multimodal").send({ ...TRIPS[0], departureTime: WHEN, weather: "clear", travellers: GROUPS[0] })
    assert(ok.status === 200 && ok.body.group?.people === 3 && typeof ok.body.data[0]?.groupFare?.total === "number", `200 with the group and its fares (got ${ok.status})`)
    const bad = await request(app).post("/api/routes/multimodal").send({ ...TRIPS[0], travellers: [{ profile: "dragon" }] })
    assert(bad.status === 400, `400 for an unknown traveller (got ${bad.status})`)
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("   ✅ API\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} TRAVEL TOGETHER TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
