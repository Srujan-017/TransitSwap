import mongoose from "mongoose"
import request from "supertest"
import { app, ensureDbConnected } from "../helpers/testApp"
import { SharedTrip } from "../../models/SharedTrip"
import { expiryOf } from "../../services/shareService"

/** Upgrade plan, task 15: a family link shows one journey, to whoever has the link, until it ends. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const MIN = 60_000
const inMinutes = (n: number) => new Date(Date.now() + n * MIN).toISOString()
const step = (mode: string, from: string, to: string) => ({ mode, from, to, minutes: 12, path: [[77.62, 12.91], [77.57, 12.97]] })
const trip = { to: "Majestic", destination: { latitude: 12.9757, longitude: 77.5728 }, arriveAt: inMinutes(40), simulated: false, steps: [step("walking", "Silk Board", "Silk Board Metro"), step("metro", "Silk Board Metro", "Majestic Metro")] }
const at = (latitude: number, extra: object = {}) => ({ latitude, longitude: 77.6, legIndex: 1, arriveAt: inMinutes(35), done: false, simulated: false, ...extra })

async function run() {
  console.log("🧪 Running family link tests...\n")
  console.log("1️⃣ When a link ends...")
  const now = new Date("2026-12-28T04:00:00Z")
  const after = (m: number) => new Date(now.getTime() + m * MIN)
  const minutes = (d: Date) => (d.getTime() - now.getTime()) / MIN
  assert(minutes(expiryOf(now, after(40), now)) === 100, "60 minutes after the expected arrival")
  assert(minutes(expiryOf(now, after(900), now)) === 360, "never more than 6 hours after it was made")
  assert(minutes(expiryOf(now, after(-500), now)) === 60, "a practice journey in the past still gets its hour")
  assert(minutes(expiryOf(now, after(350), after(340))) === 360, "a later arrival cannot push it past 6 hours")

  if (!(await ensureDbConnected())) {
    console.log("⚠️  SKIPPED the API part — MONGODB_URI is not configured. This is an honest skip, not a pass.\n")
    process.exit(failed === 0 ? 0 : 1)
  }
  await SharedTrip.deleteMany({})
  const create = (body: object = trip) => request(app).post("/api/share").send(body)
  const see = (token: string) => request(app).get(`/api/share/${token}`)
  const move = (token: string, key: string | undefined, body: object) => {
    const r = request(app).put(`/api/share/${token}/position`)
    return (key ? r.set("x-owner-key", key) : r).send(body)
  }

  console.log("2️⃣ Making a link...")
  const made = await create()
  const { token, ownerKey, expiresAt } = made.body.data
  assert(made.status === 201 && /^[\w-]{43}$/.test(token) && /^[\w-]{43}$/.test(ownerKey) && token !== ownerKey, "a guest gets a 32-byte link and a separate 32-byte key")
  assert(Math.abs(new Date(expiresAt).getTime() - Date.now() - 100 * MIN) < MIN, "it says when it ends")
  const stored = JSON.stringify(await SharedTrip.find().lean())
  assert(!stored.includes(token) && !stored.includes(ownerKey), "neither is stored, only their hashes")
  for (const [bad, why] of [
    [{ ...trip, steps: [] }, "no steps"], [{ ...trip, steps: [step("helicopter", "a", "b")] }, "an unknown way of travelling"],
    [{ ...trip, to: { $ne: "" } }, "a name that is not text"], [{ ...trip, destination: { latitude: 400, longitude: 0 } }, "a place off the earth"],
    [{ ...trip, steps: [{ ...step("bus", "a", "b"), path: [["x", 1]] }] }, "a line that is not numbers"], [{ ...trip, arriveAt: "soon" }, "no arrival time"],
  ] as const) assert((await create(bad)).status === 400, `${why} is refused`)

  console.log("3️⃣ Following...")
  const before = await see(token)
  assert(before.status === 200 && before.body.data.to === "Majestic" && before.body.data.steps.length === 2 && before.body.data.position === null, "the family sees the steps before the rider moves")
  assert(before.headers["cache-control"] === "no-store", "nothing keeps a copy")
  assert(!JSON.stringify(before.body).toLowerCase().includes("hash") && !JSON.stringify(before.body).includes(ownerKey), "the page is never given the key")
  assert((await move(token, ownerKey, at(12.91))).status === 200 && (await move(token, ownerKey, at(12.95))).status === 200, "the rider's phone sends where it is")
  const during = (await see(token)).body.data
  assert(during.position.latitude === 12.95 && during.legIndex === 1 && Date.now() - new Date(during.position.at).getTime() < MIN, "the family sees the newest place, and how old it is")
  assert(!JSON.stringify(await SharedTrip.find().lean()).includes("12.91,\"longitude\":77.6"), "the place before it is not kept")
  await move(token, ownerKey, at(12.95, { steps: [step("auto", "Silk Board", "Majestic")], legIndex: 0 }))
  assert((await see(token)).body.data.steps[0].mode === "auto", "a Plan B taken on the way replaces the steps")
  await move(token, ownerKey, at(12.97, { done: true, simulated: true }))
  const end = (await see(token)).body.data
  assert(end.done === true && end.simulated === true, "it says the rider arrived, and that a practice journey is one")

  console.log("4️⃣ Strangers and ended links...")
  const other = (await create()).body.data
  assert((await move(token, undefined, at(1))).status === 403 && (await move(token, other.ownerKey, at(1))).status === 403, "without the right key nobody can move the rider")
  assert((await request(app).post(`/api/share/${token}/stop`).set("x-owner-key", other.ownerKey)).status === 403 && (await see(token)).status === 200, "or stop the sharing")
  assert((await move(token, ownerKey, at(95))).status === 400, "a place off the earth is refused")
  const isEnded = async (t: string, why: string) => {
    const r = await see(t)
    assert(r.status === 404 && r.body.message === "This link has ended." && !/Majestic|77\.|steps/.test(JSON.stringify(r.body)), `${why}: "This link has ended", and nothing about the trip`)
  }
  await SharedTrip.updateOne({ tokenHash: { $exists: true }, "position.latitude": { $exists: false } }, { $set: { expiresAt: new Date(Date.now() - 1000) } })
  await isEnded(other.token, "an expired link")
  assert((await move(other.token, other.ownerKey, at(12.9))).status === 404, "an expired link takes no more places")
  assert((await request(app).post(`/api/share/${token}/stop`).set("x-owner-key", ownerKey)).status === 200, "the rider stops sharing")
  await isEnded(token, "a stopped link")
  assert((await SharedTrip.countDocuments({ "position.latitude": { $exists: true } })) === 0, "stopping deletes the journey")
  await isEnded("A".repeat(43), "a wrong link")
  await isEnded("short", "a cut-off link")
  assert(SharedTrip.schema.indexes().some(([key, options]) => "expiresAt" in key && options?.expireAfterSeconds === 0), "the database deletes ended links by itself")

  await SharedTrip.deleteMany({})
  await mongoose.disconnect()
  console.log(failed === 0 ? `\n🎉 ALL ${passed} FAMILY LINK CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
