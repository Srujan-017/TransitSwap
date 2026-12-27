import mongoose from "mongoose"
import request from "supertest"
import { app, registerTestAdmin, registerTestUser, authHeader, ensureDbConnected } from "../helpers/testApp"
import { RideLog } from "../../models/RideLog"
import { summariseRides, type RideRecord } from "../../services/rideLogService"

/** Upgrade plan, task 7: rides the team really took, and how far the planner was off. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const ride = (error: number, extra: Partial<RideRecord> = {}): RideRecord => ({
  plannedMinutes: 30, actualMinutes: 30 + error, plannedFare: 40, actualFare: 45,
  legs: [{ mode: "bus", plannedMinutes: 25, actualMinutes: 25 + error }, { mode: "walking", plannedMinutes: 5, actualMinutes: 5 }],
  ...extra,
})

async function run() {
  console.log("🧪 Running ride log tests...\n")
  console.log("1️⃣ The sums...")
  const s = summariseRides([ride(4), ride(-2), ride(6)])
  assert(s.rides === 3 && s.meanAbsErrorMin === 4 && s.medianErrorMin === 4, `errors +4, -2, +6: mean error 4.0, middle +4 (got ${s.meanAbsErrorMin}, ${s.medianErrorMin})`)
  assert(s.within5MinPercent === 66.7 && s.meanFareErrorRs === 5, "two of three within 5 minutes; fares Rs 5 off")
  assert(s.byMode.bus?.legs === 3 && s.byMode.bus.meanAbsErrorMin === 4 && s.byMode.walking?.meanAbsErrorMin === 0, "each way of travelling has its own error")
  assert(summariseRides([ride(2), ride(5)]).medianErrorMin === 3.5, "an even number of rides: halfway between the middle two")
  const none = summariseRides([])
  assert(none.rides === 0 && none.meanAbsErrorMin === null && none.medianErrorMin === null && none.within5MinPercent === null, "no rides: no numbers, not zero error")

  if (!(await ensureDbConnected())) {
    console.log("⚠️  SKIPPED the API part — MONGODB_URI is not configured. This is an honest skip, not a pass.\n")
    process.exit(failed === 0 ? 0 : 1)
  }
  await RideLog.deleteMany({})
  const rider = await registerTestUser()
  const adminToken = (await registerTestAdmin()).token
  const body = { ...ride(4), clientId: "ride-0001", from: "=Silk Board", to: 'Majestic, "KBS"', leftAt: "2026-12-28T03:15:00.000Z" }
  const send = (payload: object, token = rider.token) => request(app).post("/api/field/rides").set(...authHeader(token)).send(payload)

  console.log("2️⃣ Sending a ride...")
  assert((await request(app).post("/api/field/rides").send(body)).status === 401, "a ride needs an account")
  assert((await send(body)).status === 201, "a ride is saved")
  assert((await send(body)).status < 300 && (await RideLog.countDocuments()) === 1, "sent twice by a phone with bad signal, it is kept once")
  for (const [bad, why] of [
    [{ ...body, clientId: "ride-0002", actualMinutes: 0 }, "a ride of no time"],
    [{ ...body, clientId: "ride-0002", actualMinutes: 5000 }, "a ride of three days"],
    [{ ...body, clientId: "ride-0002", actualFare: -5 }, "a negative fare"],
    [{ ...body, clientId: "ride-0002", legs: [] }, "a ride without legs"],
    [{ ...body, clientId: "ride-0002", legs: [{ mode: "helicopter", plannedMinutes: 5, actualMinutes: 5 }] }, "an unknown way of travelling"],
    [{ ...body, clientId: { $ne: "" } }, "an id that is not text"],
  ] as const) assert((await send(bad)).status === 400, `${why} is refused`)

  console.log("3️⃣ The summary and the spreadsheet...")
  await send({ ...body, ...ride(-2), clientId: "ride-0002" }); await send({ ...body, ...ride(6), clientId: "ride-0003" })
  const summary = (await request(app).get("/api/field/rides/summary")).body.data
  assert(summary.rides === 3 && summary.meanAbsErrorMin === 4 && summary.medianErrorMin === 4, "the summary counts every ride")
  assert(!JSON.stringify(summary).includes("Silk Board"), "and gives no places or people away")
  assert((await request(app).get("/api/field/rides.csv").set(...authHeader(rider.token))).status === 403, "the spreadsheet is for admins")
  const csv = await request(app).get("/api/field/rides.csv").set(...authHeader(adminToken))
  const lines = csv.text.replace(/^\uFEFF/, "").trim().split("\r\n")
  assert(csv.status === 200 && /text\/csv/.test(csv.headers["content-type"]) && lines.length === 4, "one line per ride under the headings")
  assert(csv.text.includes(`"'=Silk Board"`) && csv.text.includes('"Majestic, ""KBS"""'), "text cannot become a formula or break the columns")
  assert(!csv.text.includes(rider.email) && !csv.text.includes(rider.userId), "no rider is named")

  await RideLog.deleteMany({})
  await mongoose.disconnect()
  console.log(failed === 0 ? `\n🎉 ALL ${passed} RIDE LOG CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
