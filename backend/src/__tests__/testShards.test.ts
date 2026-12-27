import places from "../data/bengaluruUrbanPlaces.json"

/**
 * The test runner can be split into parts that run side by side ("--shard 1/3"). A split must never lose a test: every
 * file runs in exactly one part, except the all-localities sweep, which is itself cut into equal parts of the 221 places.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SPLIT_ENTRIES, envForEntry, parsePart, partOf, shardOf } = require("../../scripts/test-shards.js")
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ALL_ENTRIES } = require("../../scripts/run-tests.js")

let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const throws = (fn: () => unknown) => { try { fn(); return false } catch { return true } }

console.log("🧪 Running test-shard checks...\n")

console.log("1️⃣ Every test file runs in exactly one part...")
for (const n of [1, 2, 3, 4]) {
  const shards: string[][] = Array.from({ length: n }, (_, k) => shardOf(ALL_ENTRIES, k + 1, n))
  for (const entry of ALL_ENTRIES as string[]) {
    const runs = shards.filter((shard) => shard.includes(entry)).length
    const expected = SPLIT_ENTRIES.includes(entry) ? n : 1
    assert(runs === expected, `n=${n}: ${entry} runs in ${runs} part(s), expected ${expected}`)
  }
  assert(shards.every((shard) => shard.length === new Set(shard).size), `n=${n}: no part repeats a file`)
  const sizes = shards.map((shard) => shard.length)
  assert(Math.max(...sizes) - Math.min(...sizes) <= 1, `n=${n}: the parts are about the same size (${sizes.join(", ")})`)
}

console.log("2️⃣ The all-localities sweep is cut into parts that together cover every place...")
const names = places.places.map((p) => p.name)
assert(SPLIT_ENTRIES.length === 1 && SPLIT_ENTRIES[0] === "src/__tests__/urbanCoverage.test.ts", "only the coverage sweep is split")
for (const n of [2, 3]) {
  const parts: string[][] = Array.from({ length: n }, (_, k) => partOf(names, `${k + 1}/${n}`))
  const all = parts.flat()
  assert(all.length === names.length && new Set(all).size === names.length, `n=${n}: the parts cover all ${names.length} places once (got ${all.length})`)
  assert(parts.every((part) => part.length >= Math.floor(names.length / n)), `n=${n}: no part is nearly empty`)
}
assert(partOf(names, undefined).length === names.length, "without a part, every place is covered")
assert(envForEntry("src/__tests__/urbanCoverage.test.ts", { i: 2, n: 3 }).COVERAGE_PART === "2/3", "the runner tells the sweep which part to run")
assert(Object.keys(envForEntry("src/__tests__/ml.test.ts", { i: 2, n: 3 })).length === 0, "other files get no part")
assert(Object.keys(envForEntry("src/__tests__/urbanCoverage.test.ts", null)).length === 0, "without --shard the sweep covers everything")

console.log("3️⃣ A mistyped part is refused, never treated as a pass...")
assert(parsePart("2/3").i === 2 && parsePart("2/3").n === 3, "2/3 is part 2 of 3")
for (const bad of ["0/3", "4/3", "x/3", "2", "", "1/0"]) assert(throws(() => parsePart(bad)), `"${bad}" is refused`)

console.log(failed === 0 ? `\n🎉 ALL ${passed} TEST-SHARD CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
