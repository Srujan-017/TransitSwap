/**
 * What the whole BMTC network (BUS_NETWORK=full) changes in the planner's answers (upgrade plan, task 19).
 *
 *   npx ts-node --transpile-only scripts/measure-full-network.ts --part 1/2      (and 2/2: they can run together)
 *   npx ts-node --transpile-only scripts/measure-full-network.ts --report
 *
 * 500 trips for a standard rider on a Monday at 8:45: 250 between places near today's stops (as in the paper), and 250 between places
 * near any two of BMTC's 9,936 stops. Simulated roads. Each trip is planned with the switch off and on; the first answers are compared.
 */
process.env.WEATHER_SOURCE = "clear"
import fs from "fs"
import os from "os"
import path from "path"
import { loadFullNetwork } from "../src/services/busNetworkFull"
import { isFullBus } from "../src/services/fullBus"
import { createSeededRandom } from "../src/services/ml/seededRandom"
import { setMultimodalRoadLegProviderForTesting } from "../src/services/multimodalService"
import { planTrip } from "../src/services/tripPlanner"
import { haversineDistance } from "../src/utils/geo"
import type { MultimodalRoute } from "../src/types/multimodal"
import { buildOdSets, offlineProvider, OD_SEED } from "./generate-accessibility-paper-data"

const PARTS = 2
const DEPART = "2026-12-28T08:45"
const partFile = (i: number) => path.join(os.tmpdir(), `full-network-study-${i}-of-${PARTS}.json`)
type Place = { name: string; latitude: number; longitude: number }
interface Answer { minutes: number; fare: number; full: boolean; auto: boolean; what: string }
interface Row { set: string; trip: string; off: Answer | null; on: Answer | null; ridesOff: number | null; ridesOn: number | null; quickestOff: number; quickestOn: number; msOff: number; msOn: number }

function anywhere(count: number): Array<{ set: string; origin: Place; destination: Place }> {
  const { stops } = loadFullNetwork()
  const rand = createSeededRandom(OD_SEED + 1)
  const out = []
  while (out.length < count) {
    const [a, b] = [stops[Math.floor(rand() * stops.length)], stops[Math.floor(rand() * stops.length)]]
    const apart = haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude)
    if (apart < 2000 || apart > 25_000) continue
    const near = (s: Place) => ({ name: `near ${s.name}`, latitude: s.latitude + (rand() - 0.5) * 0.004, longitude: s.longitude + (rand() - 0.5) * 0.004 })
    out.push({ set: "anywhere", origin: near(a), destination: near(b) })
  }
  return out
}

const describe = (r: MultimodalRoute) => r.segments.filter((s) => s.mode !== "walking").map((s) => s.transitDetails?.routeNumber ?? s.transitDetails?.lineName ?? s.mode).join("+") || "walk"
const answer = (r?: MultimodalRoute): Answer | null => r ? { minutes: Math.round(r.totalDurationSeconds / 60), fare: r.totalFare, full: r.segments.some((s) => isFullBus(s.transitDetails?.routeId)), auto: r.segments.some((s) => s.mode === "auto"), what: describe(r) } : null

async function measure(part: number) {
  setMultimodalRoadLegProviderForTesting(offlineProvider)
  const trips = [...buildOdSets(250, OD_SEED).filter((od) => od.set === "random").map((od) => ({ ...od, set: "near today's stops" })), ...anywhere(250)].filter((_, k) => k % PARTS === part - 1)
  const rows: Row[] = []
  for (const { set, origin, destination } of trips) {
    const plan = async (on: boolean) => {
      process.env.BUS_NETWORK = on ? "full" : "core"
      const t0 = performance.now()
      const routes = (await planTrip({ origin, destination, departureTime: DEPART, weather: "clear" }, { skipWeatherEffect: true, skipPaths: true }).catch(() => null))?.rankedRoutes ?? []
      const rides = routes.filter((r) => r.segments.every((s) => s.mode !== "auto")).map((r) => Math.round(r.totalDurationSeconds / 60))
      return { quickest: Math.min(...routes.map((r) => Math.round(r.totalDurationSeconds / 60))), first: answer(routes[0]), rides: rides.length ? Math.min(...rides) : null, ms: performance.now() - t0 }
    }
    const off = await plan(false), on = await plan(true)
    rows.push({ set, trip: `${origin.name} → ${destination.name}`, off: off.first, on: on.first, ridesOff: off.rides, ridesOn: on.rides, quickestOff: off.quickest, quickestOn: on.quickest, msOff: off.ms, msOn: on.ms })
  }
  fs.writeFileSync(partFile(part), JSON.stringify(rows))
  console.log(`part ${part}/${PARTS}: ${rows.length} trips, memory ${Math.round(process.memoryUsage().rss / 1e6)} MB`)
}

function report() {
  const rows = Array.from({ length: PARTS }, (_, k) => JSON.parse(fs.readFileSync(partFile(k + 1), "utf8")) as Row[]).flat()
  const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
  for (const set of new Set(rows.map((r) => r.set))) {
    const own = rows.filter((r) => r.set === set)
    const both = own.filter((r) => r.off && r.on)
    const by = (f: (d: number) => boolean) => both.filter((r) => f(r.on!.minutes - r.off!.minutes))
    const slower = by((d) => d > 0), faster = by((d) => d < 0)
    console.log(`\n${set}: ${own.length} trips; answered off ${own.filter((r) => r.off).length}, on ${own.filter((r) => r.on).length}`)
    console.log(`  first answer: faster ${faster.length} (middle ${middle(faster.map((r) => r.off!.minutes - r.on!.minutes)) ?? 0} min), same ${by((d) => d === 0).length}, slower ${slower.length} (middle ${middle(slower.map((r) => r.on!.minutes - r.off!.minutes)) ?? 0} min)`)
    console.log(`  of the slower: no auto any more ${slower.filter((r) => r.off!.auto && !r.on!.auto).length}, cheaper ${slower.filter((r) => r.on!.fare < r.off!.fare).length}`)
    const lost = slower.filter((r) => r.quickestOn > r.quickestOff + 1)
    console.log(`  the quicker option of before is no longer among the answers: ${lost.length} of ${both.length} (of the slower), ${both.filter((r) => r.quickestOn > r.quickestOff + 1).length} in all`)
    for (const r of [...new Set([...both.filter((x) => x.quickestOn > x.quickestOff + 1), ...slower.filter((x) => x.on!.auto || x.on!.fare >= x.off!.fare)])].slice(0, 20)) console.log(`    look: ${r.trip}: ${r.off!.what} ${r.off!.minutes} min Rs ${Math.round(r.off!.fare)} (quickest ${r.quickestOff}) → ${r.on!.what} ${r.on!.minutes} min Rs ${Math.round(r.on!.fare)} (quickest ${r.quickestOn})`)
    console.log(`  first answer without an auto: off ${own.filter((r) => r.off && !r.off.auto).length}, on ${own.filter((r) => r.on && !r.on.auto).length}; uses a new bus ${own.filter((r) => r.on?.full).length}`)
    const rides = own.filter((r) => r.ridesOff !== null && r.ridesOn !== null)
    console.log(`  a route by bus, metro and walking exists: off ${own.filter((r) => r.ridesOff !== null).length}, on ${own.filter((r) => r.ridesOn !== null).length}; quickest faster ${rides.filter((r) => r.ridesOn! < r.ridesOff!).length}, same ${rides.filter((r) => r.ridesOn === r.ridesOff).length}, slower ${rides.filter((r) => r.ridesOn! > r.ridesOff!).length}`)
    console.log(`  time to plan: middle ${Math.round(middle(own.map((r) => r.msOff)))} → ${Math.round(middle(own.map((r) => r.msOn)))} ms`)
    for (const r of slower.sort((a, b) => b.on!.minutes - b.off!.minutes - a.on!.minutes + a.off!.minutes).slice(0, 12)) console.log(`    ${r.trip}: ${r.off!.what} ${r.off!.minutes} min Rs ${Math.round(r.off!.fare)} → ${r.on!.what} ${r.on!.minutes} min Rs ${Math.round(r.on!.fare)}`)
  }
}

if (require.main === module) {
  const part = process.argv[process.argv.indexOf("--part") + 1]?.match(/^([12])\/2$/)
  if (process.argv.includes("--report")) report()
  else if (process.argv.includes("--part") && part) measure(Number(part[1])).then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
  else { console.error(`use --part 1/${PARTS} (and ${PARTS}/${PARTS}), then --report`); process.exit(1) }
}
