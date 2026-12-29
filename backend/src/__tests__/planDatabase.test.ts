process.env.WEATHER_SOURCE = "clear"
import mongoose from "mongoose"
import { compareProfiles, planTrip } from "../services/tripPlanner"
import { setMultimodalRoadLegProviderForTesting } from "../services/multimodalService"
import { oncePerPlan, withPlanScope } from "../utils/planScope"
import { ensureDbConnected } from "./helpers/testApp"
import { FloodReport } from "../models/FloodReport"
import { User } from "../models/User"

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { offlineProvider } = require("../../scripts/generate-accessibility-paper-data")

/**
 * Upgrade plan, task 5: on the live site the database is far from the server, so every question costs about 0.2 s. A plan
 * used to ask about 20, one after another and many of them twice. Now no question is asked twice and they overlap.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const DELAY_MS = 200
const asked: string[] = []
/** When each question was asked and answered. */
const waits: Array<{ from: number; to: number }> = []
/** The most questions that were asked strictly one after another (it does not depend on how fast the computer is). */
function longestRow(): number {
  let inRow = 0, end = -Infinity
  for (const wait of [...waits].sort((a, b) => a.to - b.to)) if (wait.from >= end) { inRow++; end = wait.to }
  return inRow
}

/** Every question to the database takes 0.2 s longer, as on the live site. */
function slowDatabase(): () => void {
  const query = mongoose.Query.prototype as any, aggregate = mongoose.Aggregate.prototype as any
  const [find, group] = [query.exec, aggregate.exec]
  const timed = async (ask: () => Promise<unknown>) => {
    const wait = { from: performance.now(), to: Infinity }
    waits.push(wait)
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS))
    try { return await ask() } finally { wait.to = performance.now() }
  }
  query.exec = async function (...args: unknown[]) { asked.push(`${this.model.modelName} ${this.op} ${JSON.stringify(this.getFilter()).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "time")} ${JSON.stringify(this._fields ?? {})}`); return timed(() => find.apply(this, args)) }
  aggregate.exec = async function (...args: unknown[]) { asked.push(`${this._model.modelName} aggregate ${JSON.stringify(this.pipeline())}`); return timed(() => group.apply(this, args)) }
  return () => { query.exec = find; aggregate.exec = group }
}

async function run() {
  console.log("🧪 Running plan database tests...\n")
  let loads = 0
  const load = async () => ++loads
  await withPlanScope(async () => {
    await Promise.all([oncePerPlan("a", load), withPlanScope(() => oncePerPlan("a", load))])
    assert(loads === 1, "inside one plan, and the plans it makes, the same question is asked once")
    await oncePerPlan("fails", async () => { throw new Error("down") }).catch(() => undefined)
    assert((await oncePerPlan("fails", async () => "back")) === "back", "a failed question is asked again")
  })
  await withPlanScope(() => oncePerPlan("a", load))
  await oncePerPlan("a", load)
  assert(loads === 3, "the next plan asks again, so nothing goes stale")

  if (!(await ensureDbConnected())) { console.log("⚠️  SKIPPED the rest — no database available"); process.exit(failed ? 1 : 0) }
  setMultimodalRoadLegProviderForTesting(offlineProvider)
  const trip = {
    origin: { name: "Silk Board Junction", latitude: 12.9172, longitude: 77.6232 }, destination: { name: "Majestic Kempegowda Bus Station", latitude: 12.9767, longitude: 77.5713 },
    departureTime: "2026-12-28T08:45", weather: "clear" as const,
  }
  await planTrip({ ...trip, profile: "standard" }) // builds the stop graph and the indexes
  // A flood report on the map asks one question more: who reported it. (This file must not depend on what others left behind.)
  const rider = await User.create({ name: "Plan database", email: `plan-database-${Date.now()}@test.local`, password: "not-a-real-password-1" })
  const report = await FloodReport.create({ userId: rider._id, latitude: 13.05, longitude: 77.5, placeName: "Plan database test" })
  const restore = slowDatabase()
  try {
    for (const profile of ["standard", "wheelchair"] as const) {
      asked.length = 0
      waits.length = 0
      await planTrip({ ...trip, profile })
      const twice = [...new Set(asked.filter((q, i) => asked.indexOf(q) !== i))]
      assert(asked.length > 0 && twice.length === 0, `${profile}: no question twice (${twice.length} repeated, e.g. ${twice[0]?.slice(0, 120)})`)
      assert(longestRow() <= 3, `${profile}: at most three questions one after another (${longestRow()} of ${asked.length})`)
    }
    asked.length = 0
    await compareProfiles({ ...trip, profile: "standard" })
    assert(new Set(asked).size === asked.length, `comparing all profiles asks each question once (${asked.length} asked, ${new Set(asked).size} different)`)
  } finally {
    restore()
    await FloodReport.deleteOne({ _id: report._id })
    await User.deleteOne({ _id: rider._id })
  }
  console.log(failed === 0 ? `\n🎉 ALL ${passed} PLAN DATABASE CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
