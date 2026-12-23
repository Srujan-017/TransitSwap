import request from "supertest"
import { app, registerTestUser, authHeader, ensureDbConnected } from "../helpers/testApp"
import { FloodReport } from "../../models/FloodReport"

/**
 * Monsoon mode (5-day plan, phase 5) through the real API: one rider's flood report is a warning, a second rider makes it
 * active, and "the water has gone" clears it. Reports are about a place, so two riders a few metres apart count together.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

async function run() {
  console.log("🧪 Running API tests — riders report flooding...\n")
  if (!(await ensureDbConnected())) {
    console.log("⚠️  SKIPPED — MONGODB_URI is not configured (needed to register test users). This is an honest skip, not a pass.\n")
    return
  }
  await FloodReport.deleteMany({})
  const a = await registerTestUser()
  const b = await registerTestUser()
  const here = { latitude: 12.9345, longitude: 77.6101, placeName: "Test underpass" }
  const live = async () => (await request(app).get("/api/flood/status")).body.data.reports as Array<{ state: string; reporters: number }>

  console.log("1️⃣ One report: a warning...")
  const first = await request(app).post("/api/flood/report").set(...authHeader(a.token)).send(here)
  assert(first.status === 201 && /One more report/.test(first.body.message ?? ""), `the rider is told one more report is needed ("${first.body.message}")`)
  let reports = await live()
  assert(reports.length === 1 && reports[0].state === "unverified", "the place shows as unverified to everyone, guests included")

  console.log("2️⃣ A second rider: active...")
  const second = await request(app).post("/api/flood/report").set(...authHeader(b.token)).send({ ...here, latitude: here.latitude + 0.0003 })
  assert(second.status === 201 && /routes avoid/.test(second.body.message ?? ""), `the second rider is told routes now avoid it ("${second.body.message}")`)
  reports = await live()
  assert(reports.length === 1 && reports[0].state === "active" && reports[0].reporters === 2, "one active flooded place, two riders")

  console.log("3️⃣ The water has gone...")
  const cleared = await request(app).post("/api/flood/report").set(...authHeader(a.token)).send({ ...here, status: "cleared" })
  assert(cleared.status === 201, `the all-clear is accepted (got ${cleared.status})`)
  assert((await live()).length === 0, "the place is no longer marked flooded")

  console.log("4️⃣ Validation...")
  const outside = await request(app).post("/api/flood/report").set(...authHeader(a.token)).send({ latitude: 19.07, longitude: 72.87 })
  assert(outside.status === 400, `a report outside Bengaluru is refused (got ${outside.status})`)

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} FLOOD REPORT API TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
