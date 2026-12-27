import { spawnSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import osmStations from "../data/metroStationsOsm.json"

/**
 * Upgrade plan, task 6: the study on today's 88 stations sits beside the paper's, never over it, and says which part of each
 * number rests on made-up data.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const root = path.join(__dirname, "../../..")
const PAPER = path.join(root, "docs/paper/ieee/data/accessibility-paper-data.json")
const hash = () => crypto.createHash("sha256").update(fs.readFileSync(PAPER, "utf8").replace(/\r\n/g, "\n")).digest("hex")
const study = (...args: string[]) =>
  spawnSync(process.execPath, [require.resolve("ts-node/dist/bin.js"), "--transpile-only", "scripts/generate-accessibility-paper-data.ts", ...args], { cwd: path.join(__dirname, "../.."), encoding: "utf8", timeout: 60_000 })

console.log("🧪 Running accessibility study tests...\n")

console.log("1️⃣ The paper's file is safe...")
const before = hash()
const noOut = study()
assert(noOut.status !== 0 && /--out/.test(noOut.stderr), "without --out the script stops and says what is missing")
const intoPaper = study("--out", "../docs/paper/ieee/data/accessibility-paper-data.json")
assert(intoPaper.status !== 0 && /--paper/.test(intoPaper.stderr), "it refuses to write into docs/paper without --paper")
assert(hash() === before, "and the paper's data file is unchanged")

console.log("2️⃣ Stations are labelled by where their data really comes from...")
const osm = (osmStations as unknown as { stations: Record<string, { wheelchair: string | null; lifts: number; escalators: number; accessibleToilets: number }> }).stations
const metro = DEMO_ACCESSIBILITY_DATA.filter((r) => r.transportMode === "metro")
for (const record of metro) {
  const facts = osm[record.stationId]
  const known = Boolean(facts) && (["yes", "limited", "no"].includes(facts.wheelchair ?? "") || facts.lifts > 0 || facts.escalators > 0 || facts.accessibleToilets > 0)
  assert((record.verificationSource === "external_dataset") === known, `${record.stationName}: ${known ? "OpenStreetMap has facts, so it is the source" : "OpenStreetMap says nothing, so the record stays labelled as made-up"}`)
}

console.log("3️⃣ The published numbers...")
type Causes = { stationData: number; walkingDistance: number; madeUpMetroData: number; madeUpStopData: number }
const published = JSON.parse(fs.readFileSync(path.join(root, "src/data/accessibilityStudy.json"), "utf8"))
const paper = JSON.parse(fs.readFileSync(PAPER, "utf8"))
const paperWheelchair = paper.perClock.weekdayAmPeak.profiles.wheelchair.infrastructure
assert(published.paper.metroStations === 41 && published.today.metroStations === 88, "both networks are named by size")
assert(published.paper.unusablePercent === paperWheelchair.violation.shortestTime.percent && published.paper.trips === paperWheelchair.odPairs, "the earlier network's numbers are the paper's own")
const { causes, trips, unusable, unusablePercent, realDataPercent } = published.today as { causes: Causes; trips: number; unusable: number; unusablePercent: number; realDataPercent: number }
const one = (n: number) => Math.round((1000 * n) / trips) / 10
assert(Object.values(causes).reduce((a, b) => a + b, 0) === unusable, "the causes add up to the total")
assert(unusablePercent === one(unusable) && realDataPercent === one(causes.stationData + causes.walkingDistance), "and the percentages follow from the counts")
const planner = published.planner
assert(planner.answered + planner.noRoute === planner.trips && planner.trips === trips, "today's planner was asked for the same trips")

console.log(failed === 0 ? `\n🎉 ALL ${passed} ACCESSIBILITY STUDY CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
