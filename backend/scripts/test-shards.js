// Splits the backend tests into parts that run side by side: `node scripts/run-tests.js --shard 1/3` (and 2/3, 3/3).
// Every file runs in exactly one part, except the all-localities sweep, which takes minutes on its own: each part runs
// that file on its own share of the 221 places (COVERAGE_PART), and the parts together cover all of them.

const SPLIT_ENTRIES = ["src/__tests__/urbanCoverage.test.ts"]

/** "2/3" -> { i: 2, n: 3 }. Anything else throws, so a typing mistake can never look like a pass. */
function parsePart(text) {
  const match = /^(\d+)\/(\d+)$/.exec(text ?? "")
  const i = match ? Number(match[1]) : 0
  const n = match ? Number(match[2]) : 0
  if (!match || n < 1 || i < 1 || i > n) throw new Error(`"${text}" is not a part. Use for example 1/3.`)
  return { i, n }
}

const everyNth = (items, i, n) => items.filter((_, index) => index % n === i - 1)

/** The test files part i of n runs. */
function shardOf(entries, i, n) {
  const split = entries.filter((entry) => SPLIT_ENTRIES.includes(entry))
  const whole = entries.filter((entry) => !SPLIT_ENTRIES.includes(entry))
  return [...split, ...everyNth(whole, i, n)]
}

/** This part's share of a list; the whole list when no part is given. */
function partOf(items, part) {
  if (!part) return [...items]
  const { i, n } = parsePart(part)
  return everyNth(items, i, n)
}

/** Extra environment for one test file when the run is split. */
function envForEntry(entry, shard) {
  return shard && SPLIT_ENTRIES.includes(entry) ? { COVERAGE_PART: `${shard.i}/${shard.n}` } : {}
}

module.exports = { SPLIT_ENTRIES, envForEntry, parsePart, partOf, shardOf }
