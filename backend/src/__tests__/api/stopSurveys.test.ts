import mongoose from "mongoose"
import request from "supertest"
import { app, registerTestAdmin, registerTestUser, authHeader, ensureDbConnected } from "../helpers/testApp"
import { BUS_STOPS } from "../../data/transitData"
import { Accessibility } from "../../models/Accessibility"
import { StopSurvey } from "../../models/StopSurvey"
import { accessibilityService } from "../../services/accessibilityService"
import { adminService } from "../../services/adminService"
import { recordFromSurvey, type SurveyAnswers } from "../../services/stopSurveyService"

/** Upgrade plan, task 8: what the team sees at a bus stop replaces the made-up values, once an admin has approved it. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const answers = (extra: Partial<SurveyAnswers> = {}): SurveyAnswers => ({ ramp: "yes", stepFree: "yes", shelter: "yes", seating: "no", footpath: "yes", tactilePaving: "no", ...extra })
// The smallest thing that starts like a JPEG.
const PHOTO = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]).toString("base64")}`

async function run() {
  console.log("🧪 Running bus-stop survey tests...\n")
  console.log("1️⃣ From answers to a record...")
  const day = new Date("2026-12-28T05:00:00Z")
  const good = recordFromSurvey(answers(), day)
  assert(good.status === "accessible" && good.wheelchairAccessible === true && good.stepFreeEntrance === true, "step-free with a footpath: accessible")
  const steps = recordFromSurvey(answers({ ramp: "no", stepFree: "no" }), day)
  assert(steps.status === "not_accessible" && steps.wheelchairAccessible === false && steps.hasRamp === false, "steps and no ramp: not accessible")
  assert(recordFromSurvey(answers({ ramp: "yes", stepFree: "no" }), day).wheelchairAccessible === true, "steps with a ramp can be used")
  assert(recordFromSurvey(answers({ footpath: "no" }), day).status === "partially_accessible", "no footpath: only partly accessible")
  const unsure = recordFromSurvey(answers({ ramp: "unsure", stepFree: "unsure" }), day)
  assert(unsure.status === "unknown" && unsure.wheelchairAccessible === null && unsure.hasRamp === null, "not sure stays unknown, never accessible")
  assert(good.hasLift === null && good.hasEscalator === null && good.accessibleToilet === null && good.stepFreePlatform === null, "nothing made-up is left in a surveyed record")

  if (!(await ensureDbConnected())) {
    console.log("⚠️  SKIPPED the API part — MONGODB_URI is not configured. This is an honest skip, not a pass.\n")
    process.exit(failed === 0 ? 0 : 1)
  }
  await StopSurvey.deleteMany({}); await Accessibility.deleteMany({})
  await accessibilityService.syncDemoAccessibility()
  const [rider, admin] = [await registerTestUser(), await registerTestAdmin()]
  const stop = BUS_STOPS.find((s) => s.name.startsWith("Koramangala")) ?? BUS_STOPS[0]
  const record = () => Accessibility.findOne({ stationId: stop.id }).lean()
  const before = await record()
  const send = (payload: object, token = rider.token) => request(app).post("/api/field/surveys").set(...authHeader(token)).send(payload)
  const body = { clientId: "survey-0001", stopId: stop.id, answers: answers({ ramp: "no", stepFree: "no" }), notes: "High kerb.", photo: PHOTO, surveyedAt: "2026-12-28T05:00:00.000Z" }

  console.log("2️⃣ Sending a survey...")
  assert((await request(app).post("/api/field/surveys").send(body)).status === 401, "a survey needs an account")
  assert((await send(body)).status === 201 && (await send(body)).status < 300 && (await StopSurvey.countDocuments()) === 1, "sent twice, it is kept once")
  const now = await record()
  assert(now?.status === before?.status && now?.verificationSource === "synthetic_demo", "a survey waiting for approval changes no route")
  const big = { ...body, clientId: "survey-0002", photo: `data:image/jpeg;base64,/9j/${"A".repeat(350_000)}` }
  assert((await send(big)).status === 201, "a 260 KB photo fits")
  const tooBig = await send({ ...body, clientId: "survey-0003", photo: `data:image/jpeg;base64,/9j/${"A".repeat(450_000)}` })
  assert(tooBig.status === 400, `a photo over 300 KB is refused (got ${tooBig.status})`)
  const huge = await send({ ...body, clientId: "survey-0003", photo: `data:image/jpeg;base64,/9j/${"A".repeat(900_000)}` })
  assert(huge.status === 413, `and far too much data says so (got ${huge.status})`)
  const elsewhere = await request(app).post("/api/field/rides").set(...authHeader(rider.token)).send({ from: "x".repeat(300_000) })
  assert(elsewhere.status === 413, `every other address still takes 200 KB at most (got ${elsewhere.status})`)
  for (const [bad, why] of [
    [{ ...body, clientId: "survey-0004", stopId: "nowhere" }, "a stop that does not exist"],
    [{ ...body, clientId: "survey-0004", answers: { ...body.answers, ramp: "maybe" } }, "an answer that is not yes, no or unsure"],
    [{ ...body, clientId: "survey-0004", photo: "data:image/svg+xml;base64,PHN2Zz4=" }, "a picture that can carry a script"],
    [{ ...body, clientId: "survey-0004", photo: "data:image/jpeg;base64,PHN2Zz4=" }, "a file that only says it is a JPEG"],
  ] as const) assert((await send(bad)).status === 400, `${why} is refused`)

  console.log("3️⃣ Approving...")
  const list = (token: string) => request(app).get("/api/field/surveys").set(...authHeader(token))
  assert((await list(rider.token)).status === 403, "only an admin sees the surveys")
  const waiting = (await list(admin.token)).body.data
  assert(waiting.length === 2 && waiting.every((s: { photo?: string; hasPhoto: boolean }) => s.photo === undefined && s.hasPhoto), "the list says there is a photo without sending it")
  const first = waiting.find((s: { clientId?: string; notes: string; surveyedAt: string }) => s.notes === "High kerb.")
  const one = await request(app).get(`/api/field/surveys/${first._id}`).set(...authHeader(admin.token))
  assert(one.body.data.photo?.startsWith("data:image/jpeg;base64,"), "one survey comes with its photo")
  const decide = (id: string, approve: boolean, token: string) => request(app).post(`/api/field/surveys/${id}/decision`).set(...authHeader(token)).send({ approve })
  assert((await decide(first._id, true, rider.token)).status === 403, "a rider cannot approve")
  assert((await decide(first._id, true, admin.token)).status === 200, "an admin can")
  const after = await record()
  assert(after?.status === "not_accessible" && after.verificationSource === "field_survey" && after.hasRamp === false, `"no ramp" changes the stop (now ${after?.status})`)
  assert((await decide(first._id, false, admin.token)).status === 409, "a survey is decided once")
  assert((await decide(waiting.find((s: { _id: string }) => s._id !== first._id)._id, false, admin.token)).status === 200 && (await record())?.status === "not_accessible", "refusing a survey changes nothing")

  console.log("4️⃣ After a restart...")
  await accessibilityService.syncDemoAccessibility()
  assert((await record())?.verificationSource === "field_survey", "the surveyed values are still there")
  const metro = await Accessibility.findOne({ transportMode: "metro", hasLift: true })
  await adminService.setLiftStatus(metro!.stationId, "broken")
  await accessibilityService.syncDemoAccessibility()
  assert((await Accessibility.findOne({ stationId: metro!.stationId }))?.hasLift === false, "and so is a lift an admin marked broken")

  await StopSurvey.deleteMany({}); await Accessibility.deleteMany({})
  await mongoose.disconnect()
  console.log(failed === 0 ? `\n🎉 ALL ${passed} STOP SURVEY CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
