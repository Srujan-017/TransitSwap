/**
 * Writes src/data/accessibilityStudy.json for the Research page: the paper's numbers (earlier network, 41 stations) beside the
 * same study on today's 88 stations, and what today's planner answers a wheelchair user on the same trips.
 *
 *   npx ts-node --transpile-only scripts/generate-accessibility-paper-data.ts --out scripts/data/accessibility-study-88.json --skip-lifts
 *   npx ts-node --transpile-only scripts/measure-current-planner.ts --part 1/3      (and 2/3, 3/3: they can run together)
 *   npx ts-node --transpile-only scripts/measure-current-planner.ts --write
 */
process.env.WEATHER_SOURCE = "clear"
import fs from "fs"
import os from "os"
import path from "path"
import { setMultimodalRoadLegProviderForTesting } from "../src/services/multimodalService"
import { planTrip } from "../src/services/tripPlanner"
import { buildOdSets, offlineProvider, OD_SEED, RANDOM_OD_COUNT } from "./generate-accessibility-paper-data"

const STUDY = path.join(__dirname, "data/accessibility-study-88.json")
const PAPER = path.join(__dirname, "../../docs/paper/ieee/data/accessibility-paper-data.json")
const OUT = path.join(__dirname, "../../src/data/accessibilityStudy.json")
const partFile = (i: number, n: number) => path.join(os.tmpdir(), `planner-study-${i}-of-${n}.json`)
const PARTS = 3
// The paper's weekday morning (Wednesday 28 October 2026, 08:30).
const DEPART = "2026-10-28T08:30"

type Trip = { id: string; answered: boolean; extraMinutes?: number; cabOnly?: boolean }

async function measure(i: number, n: number) {
  setMultimodalRoadLegProviderForTesting(offlineProvider)
  const trips = buildOdSets(RANDOM_OD_COUNT, OD_SEED).filter((_, k) => k % n === i - 1)
  const results: Trip[] = []
  for (const od of trips) {
    const first = async (profile: "fastest" | "wheelchair") =>
      (await planTrip({ origin: od.origin, destination: od.destination, profile, departureTime: DEPART, weather: "clear" }, { skipWeatherEffect: true }).catch(() => null))?.rankedRoutes[0]
    const quickest = await first("fastest")
    const usable = await first("wheelchair")
    results.push({
      id: od.id,
      answered: Boolean(usable),
      ...(usable && quickest ? { extraMinutes: (usable.totalDurationSeconds - quickest.totalDurationSeconds) / 60 } : {}),
      ...(usable ? { cabOnly: usable.segments.every((s) => s.mode !== "metro" && s.mode !== "bus") } : {}),
    })
  }
  fs.writeFileSync(partFile(i, n), JSON.stringify(results))
  console.log(`part ${i}/${n}: ${results.length} trips, ${results.filter((r) => r.answered).length} answered`)
}

function write() {
  const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"))
  const wheelchair = (data: any) => data.perClock.weekdayAmPeak.profiles.wheelchair.infrastructure
  const paper = read(PAPER), today = read(STUDY)
  const servedIds = new Set<string>(today.servedIds)
  // The same trips as the study: those with at least one public-transport or cab option before any rule is applied.
  const trips = Array.from({ length: PARTS }, (_, k) => read(partFile(k + 1, PARTS)) as Trip[]).flat().filter((t) => servedIds.has(t.id))
  const extra = trips.flatMap((t) => (t.extraMinutes === undefined ? [] : [t.extraMinutes])).sort((a, b) => a - b)
  const at = (q: number) => Math.round(extra[Math.round((extra.length - 1) * q)] * 10) / 10
  const network = (data: any) => ({ metroStations: data.dataset.metroStations, busStops: data.dataset.busStops })
  const result = (data: any) => {
    const { odPairs, violation } = wheelchair(data)
    return { trips: odPairs, unusable: violation.shortestTime.violations, unusablePercent: violation.shortestTime.percent, ci95: violation.shortestTime.ci95 }
  }
  const causes = wheelchair(today).violation.shortestTime.causes
  const now = result(today)
  const study = {
    note: "Written by backend/scripts/measure-current-planner.ts. Wheelchair user, weekday 08:30, sampled trips, simulated roads.",
    measuredOn: String(today.generatedAt).slice(0, 10),
    paper: { ...network(paper), ...result(paper) },
    today: { ...network(today), ...now, causes, realDataPercent: Math.round((1000 * (causes.stationData + causes.walkingDistance)) / now.trips) / 10 },
    planner: {
      trips: trips.length,
      answered: trips.filter((t) => t.answered).length,
      noRoute: trips.filter((t) => !t.answered).length,
      cabAllTheWay: trips.filter((t) => t.cabOnly).length,
      extraMinutesMedian: at(0.5),
      extraMinutesP90: at(0.9),
    },
  }
  fs.writeFileSync(OUT, JSON.stringify(study, null, 2) + "\n")
  console.log(JSON.stringify(study, null, 1))
}

const part = process.argv[process.argv.indexOf("--part") + 1]?.match(/^(\d)\/(\d)$/)
if (process.argv.includes("--write")) write()
else if (process.argv.includes("--part") && part && Number(part[2]) === PARTS) measure(Number(part[1]), PARTS).then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
else { console.error(`use --part 1/${PARTS} (to ${PARTS}/${PARTS}), then --write`); process.exit(1) }
