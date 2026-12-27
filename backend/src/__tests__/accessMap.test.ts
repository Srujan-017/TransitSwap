import fs from "fs"
import path from "path"
import places from "../data/bengaluruUrbanPlaces.json"
import { METRO_STATIONS } from "../data/transitData"

/** Upgrade plan, task 13: the accessibility map's data covers every locality once and its lift ranking follows from it. */
const { areaKind } = require("../../scripts/build-access-map") // eslint-disable-line @typescript-eslint/no-require-imports

let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

console.log("🧪 Running accessibility map tests...\n")
const legs = (...modes: string[]) => modes.map((mode) => ({ mode }))
assert(areaKind(legs("walking", "metro", "walking"), 9000) === "metro_on_foot", "walking to the metro")
assert(areaKind(legs("auto", "metro", "walking"), 9000) === "metro_and_cab", "a cab to the metro")
assert(areaKind(legs("auto"), 9000) === "cab_only", "a cab all the way")
assert(areaKind(legs("auto"), 700) === "at_destination", "within 1 km of Majestic it is already there")

const data = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../src/data/accessMap.json"), "utf8"))
const names = data.areas.map((a: any) => a.name)
assert(names.length === 221 && new Set(data.areas.map((a: any) => `${a.name} ${a.latitude} ${a.longitude}`)).size === 221, "every locality appears once")
assert(places.places.every((p) => names.includes(p.name)), "no locality is missing")
for (const area of data.areas) {
  const usesMetro = area.kind === "metro_on_foot" || area.kind === "metro_and_cab"
  assert(usesMetro === area.stations.length > 0, `${area.name}: ${area.kind} with stations ${area.stations.join()}`)
  if (area.kind !== "at_destination") assert(area.minutes > 0 && area.fare > 0 && area.standardMinutes > 0, `${area.name}: minutes and fares`)
}
const using = (id: string) => data.areas.filter((a: any) => a.stations.includes(id)).map((a: any) => a.name).sort()
for (const lift of data.lifts) {
  assert(METRO_STATIONS.some((s) => s.id === lift.stationId), `${lift.name} is a station`)
  assert(JSON.stringify([...lift.areas].sort()) === JSON.stringify(using(lift.stationId)), `${lift.name}: the areas that ride from or to it`)
  assert(lift.loseMetro <= lift.areas.length, `${lift.name}: areas left with a cab only`)
}
assert(data.areas.every((a: any) => a.stations.every((id: string) => data.lifts.some((l: any) => l.stationId === id))), "every station used is ranked")
const loss = data.lifts.map((l: any) => l.areas.length)
assert(loss.every((n: number, i: number) => i === 0 || loss[i - 1] >= n), "most areas first")
assert(/estimate/i.test(data.note), "the file says fares are estimates")

console.log(failed === 0 ? `\n🎉 ALL ${passed} ACCESSIBILITY MAP CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
