import request from "supertest"
import { app, registerTestUser, authHeader, ensureDbConnected } from "../helpers/testApp"
import { setMultimodalRoadLegProviderForTesting } from "../../services/multimodalService"
import { AccessibilityReport } from "../../models/AccessibilityReport"

/**
 * Judge-demo plan, phase 4 — through the real API: two riders report Majestic's lift out of service, the stroller route
 * stops using Majestic, the live-status list shows it, and a "working again" report clears it. A what-if outage on a
 * search changes that search only and stores nothing.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}
const TRIP = {
  origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 },
  destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
  departureTime: "2026-12-07T11:00",
  weather: "clear",
  profile: "stroller",
}
const LIFT = { stationId: "pl-12", stationName: "Majestic Metro", issueType: "lift_unavailable", description: "Lift at Majestic is not working." }
type Route = { segments: Array<{ from: { name: string }; to: { name: string } }> }
const usesMajestic = (routes: Route[]) => routes.some((r) => r.segments.some((s) => s.from.name === "Majestic Metro" || s.to.name === "Majestic Metro"))

async function run() {
  console.log("🧪 Running API tests — rider reports change routes...\n")
  const dbAvailable = await ensureDbConnected()
  if (!dbAvailable) {
    console.log("⚠️  SKIPPED — MONGODB_URI is not configured (needed to register test users). This is an honest skip, not a pass.\n")
    return
  }
  setMultimodalRoadLegProviderForTesting({ async getRoute() { throw new Error("offline test provider") } })
  await AccessibilityReport.deleteMany({})
  try {
    const a = await registerTestUser({ accessibilityProfile: "stroller" })
    const b = await registerTestUser({ accessibilityProfile: "stroller" })
    const search = async () => (await request(app).post("/api/routes/multimodal").set(...authHeader(a.token)).send(TRIP)).body.data as Route[]

    console.log("1️⃣ Baseline...")
    assert(usesMajestic(await search()), "the stroller route uses Majestic Metro before any report")

    console.log("2️⃣ One report: unverified...")
    const first = await request(app).post("/api/accessibility/report").set(...authHeader(a.token)).send(LIFT)
    assert(first.status === 201 && first.body.liveState === "unverified" && /one more report/.test(first.body.nextStep ?? ""), "the rider is told one more report is needed")
    assert(usesMajestic(await search()), "one unverified report does not reroute (it only warns)")

    console.log("3️⃣ Second rider: active — the route changes...")
    const second = await request(app).post("/api/accessibility/report").set(...authHeader(b.token)).send(LIFT)
    assert(second.status === 201 && second.body.liveState === "active" && /routes now avoid/.test(second.body.nextStep ?? ""), "the second rider is told routes now avoid it")
    assert(!usesMajestic(await search()), "the stroller route no longer uses Majestic Metro")
    const live = await request(app).get("/api/accessibility/live-status").set(...authHeader(a.token))
    const majestic = (live.body.data ?? []).find((s: { stationId: string }) => s.stationId === "pl-12")
    assert(live.status === 200 && majestic?.issues?.[0]?.state === "active" && majestic.issues[0].reporters === 2, "the live-status list shows Majestic: active, 2 riders")

    console.log("4️⃣ 'Working again' clears it...")
    const fixed = await request(app).post("/api/accessibility/report").set(...authHeader(a.token)).send({ ...LIFT, issueType: "working_again", description: "Lift works again." })
    assert(fixed.status === 201 && /cleared/.test(fixed.body.nextStep ?? ""), "the rider is told the reports are cleared")
    assert(usesMajestic(await search()), "the stroller route uses Majestic Metro again")

    console.log("5️⃣ A what-if outage changes one search and stores nothing...")
    const before = await AccessibilityReport.countDocuments()
    const sim = await request(app).post("/api/routes/multimodal").set(...authHeader(a.token)).send({ ...TRIP, simulate: { outages: [{ stationId: "pl-12", issue: "lift_unavailable" }] } })
    assert(sim.status === 200 && !usesMajestic(sim.body.data), "the simulated outage reroutes that search")
    assert((await AccessibilityReport.countDocuments()) === before, "no report is stored for a simulation")
    const bad = await request(app).post("/api/routes/multimodal").set(...authHeader(a.token)).send({ ...TRIP, simulate: { outages: [{ stationId: "pl-12", issue: "meteor" }] } })
    assert(bad.status === 400, "an unknown simulated issue is rejected")
    console.log("   ✅ reports drive routing\n")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
    await AccessibilityReport.deleteMany({})
  }
  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} LIVE-REPORT API TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
