import request from "supertest"
import { app, registerTestUser, authHeader, ensureDbConnected } from "../helpers/testApp"
import { setMultimodalRoadLegProviderForTesting } from "../../services/multimodalService"

/**
 * Judge-demo plan, phase 3 — POST /api/routes/multimodal/compare-profiles: the same trip planned for every profile,
 * through the real HTTP API (auth required). Also checks that the normal search returns its profileRules.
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
  departureTime: "2026-12-07T08:45",
  weather: "clear",
}

async function run() {
  console.log("🧪 Running API tests — compare every profile on one trip...\n")
  const dbAvailable = await ensureDbConnected()
  if (!dbAvailable) {
    console.log("⚠️  SKIPPED — MONGODB_URI is not configured (needed to register a test user). This is an honest skip, not a pass.\n")
    return
  }
  setMultimodalRoadLegProviderForTesting({ async getRoute() { throw new Error("offline test provider") } })
  try {
    const user = await registerTestUser({ accessibilityProfile: "standard" })

    console.log("1️⃣ Compare profiles...")
    const res = await request(app).post("/api/routes/multimodal/compare-profiles").set(...authHeader(user.token)).send(TRIP)
    assert(res.status === 200, `200 (got ${res.status})`)
    const rows = res.body.data?.rows ?? []
    assert(rows.length === 10, `ten profiles (got ${rows.length})`)
    assert(rows.every((r: { best?: unknown; rules: string[] }) => Boolean(r.best) && r.rules.length >= 1), "every profile has a best route and its rules")
    assert(res.body.data.distinctBestRoutes >= 3, `several different best routes (got ${res.body.data.distinctBestRoutes})`)
    console.log("   ✅ comparison\n")

    console.log("2️⃣ Auth and validation...")
    // Open to guests (5-day plan phase 1): the Demo Lab works without an account.
    const noAuth = await request(app).post("/api/routes/multimodal/compare-profiles").send(TRIP)
    assert(noAuth.status === 200 && noAuth.body.data.rows.length === 10, `a guest can compare profiles (got ${noAuth.status})`)
    const bad = await request(app).post("/api/routes/multimodal/compare-profiles").set(...authHeader(user.token)).send({ origin: { latitude: 200 } })
    assert(bad.status === 400, `400 for an invalid body (got ${bad.status})`)
    console.log("   ✅ auth and validation\n")

    console.log("3️⃣ The normal search says how it was planned...")
    const plan = await request(app).post("/api/routes/multimodal").set(...authHeader(user.token)).send({ ...TRIP, profile: "wheelchair" })
    assert(plan.status === 200 && Array.isArray(plan.body.profileRules) && plan.body.profileRules.some((r: string) => /step-free/.test(r)), "wheelchair search returns its profile rules")
    console.log("   ✅ profileRules\n")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} COMPARE-PROFILES API TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
