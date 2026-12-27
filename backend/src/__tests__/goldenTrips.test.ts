process.env.WEATHER_SOURCE = "clear"
import { buildGoldenTrips, compareGolden, readGoldenFile } from "./helpers/goldenTrips"

/**
 * Golden trips: today's answers for 27 trips x 10 rider profiles x clear weather and heavy rain, plus two groups on the
 * demo trips, recorded before the upgrade. A change to an answer must be made on purpose: re-record with
 * `npx ts-node --transpile-only scripts/golden-trips.ts --write` and list the changes in the commit.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

async function run() {
  console.log("🧪 Running golden-trip checks...\n")

  console.log("1️⃣ A difference is reported...")
  const sample = { "a|standard|clear": ["walk 100 m | 5 min"], "b|standard|clear": ["bus | 9 min"] }
  assert(compareGolden(sample, sample).length === 0, "equal answers have no differences")
  assert(compareGolden(sample, { ...sample, "b|standard|clear": ["bus | 10 min"] }).length === 1, "a changed answer is one difference")
  assert(compareGolden(sample, { "a|standard|clear": sample["a|standard|clear"] }).length === 1, "a missing answer is one difference")
  assert(compareGolden(sample, { ...sample, "c|standard|clear": ["x"] }).length === 1, "an extra answer is one difference")

  console.log("2️⃣ Today's answers equal the recorded ones...")
  const recorded = readGoldenFile()
  const started = Date.now()
  const current = await buildGoldenTrips()
  const seconds = Math.round((Date.now() - started) / 1000)
  const keys = Object.keys(recorded)
  assert(keys.filter((key) => !key.includes("group:")).length === 27 * 10 * 2, `27 trips x 10 profiles x 2 weathers are recorded (got ${keys.length})`)
  assert(keys.filter((key) => key.includes("group:")).length === 5 * 2 * 2, "5 demo trips x 2 groups x 2 weathers are recorded")
  const answered = Object.values(recorded).filter((lines) => !lines[0].startsWith("no route")).length
  assert(answered >= keys.length * 0.95, `most recorded trips have an answer (${answered} of ${keys.length})`)
  const differences = compareGolden(recorded, current)
  for (const line of differences.slice(0, 10)) console.error(`   ${line}`)
  assert(differences.length === 0, `${differences.length} of ${keys.length} answers changed (first 10 above)`)
  console.log(`   ${keys.length} answers checked in ${seconds} s\n`)

  console.log(failed === 0 ? `🎉 ALL ${passed} GOLDEN-TRIP CHECKS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
