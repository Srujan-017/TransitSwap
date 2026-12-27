/**
 * Writes src/data/failSafeStudy.json: how often a rider still arrives within 15 minutes when one thing goes wrong, with and
 * without a Plan B worked out before leaving (Fail-Safe Routes, upgrade plan task 12).
 *
 *   npx ts-node --transpile-only scripts/measure-fail-safe.ts --part 1/3      (and 2/3, 3/3: they can run together)
 *   npx ts-node --transpile-only scripts/measure-fail-safe.ts --write
 *
 * Compared for each trip:
 *   (a) the fastest route, sticking to the plan: waiting for the next bus, not getting there when a needed lift is out,
 *       carrying on through the rain;
 *   (b) the fastest route with its Plan B;
 *   (c) the most dependable route at most 10 minutes slower than the fastest, with its Plan B.
 * Measured twice: on the fastest route of any kind, and on the fastest that uses a bus or metro. For long trips the first is
 * nearly always an auto from door to door, which has no bus to miss and no lift to break, so it says little about Plan B.
 * (The second was added after seeing that; both are published.)
 * The failures are simulated on simulated roads and each counts once. The result says nothing about how often they happen.
 */
process.env.WEATHER_SOURCE = "clear"
import fs from "fs"
import os from "os"
import path from "path"
import { checkFailSafe, busesFrom, clockOf, SURVIVE_WITHIN_MIN, type FailSafeLeg, type PlanB } from "../src/services/failSafeService"
import { floodCost } from "../src/services/floodService"
import { setMultimodalRoadLegProviderForTesting } from "../src/services/multimodalService"
import { planTrip } from "../src/services/tripPlanner"
import type { MultimodalRoute } from "../src/types/multimodal"
import { buildOdSets, offlineProvider, OD_SEED } from "./generate-accessibility-paper-data"

const PARTS = 3
const TRIPS = 200
const DEPART = "2026-12-28T08:45"
const DEPENDABLE_MAX_EXTRA_MIN = 10
const RIDERS = ["standard", "senior", "wheelchair"] as const
const OUT = path.join(__dirname, "../../src/data/failSafeStudy.json")
const partFile = (i: number) => path.join(os.tmpdir(), `fail-safe-study-${i}-of-${PARTS}.json`)
const MIN = 60_000

type Kind = PlanB["kind"]
export interface Checked { kind: Kind; stick: boolean; planB: boolean }
type RouteSet = "any" | "publicTransport"
interface Trip { profile: string; set: RouteSet; fastest: Checked[]; dependable: Checked[]; changed: boolean; extraMinutes: number }
interface CheckedRoute { route: MultimodalRoute; checks: Checked[]; share: number }

const legsOf = (route: MultimodalRoute): FailSafeLeg[] => route.segments.map((s) => ({
  mode: s.mode, from: s.from, to: s.to, durationSeconds: s.durationSeconds, estimatedFare: s.estimatedFare, vehicle: s.vehicle,
  routeId: s.transitDetails?.routeId, routeNumber: s.transitDetails?.routeNumber, boardingAtIso: s.transitDetails?.boardingAtIso,
}))

/** Minutes late when the rider sticks to the plan; null when they cannot get there. */
export function stickToPlan(route: MultimodalRoute, problem: Pick<PlanB, "kind" | "legIndex">): number | null {
  if (problem.kind === "lift_broken") return null
  if (problem.kind === "heavy_rain") return Math.round(floodCost(route.segments, { raining: true, reports: [] }).delaySeconds / 60)
  const legs = legsOf(route), start = new Date(route.departureAt ?? Date.now()).getTime()
  const clock = clockOf(legs, start)
  const next = busesFrom(legs[problem.legIndex], clock.due[problem.legIndex]! + MIN)[0]
  if (!next) return null
  const arrive = next.arrive.getTime() + legs.slice(problem.legIndex + 1).reduce((n, l) => n + l.durationSeconds, 0) * 1000
  return Math.round((arrive - Math.max(clock.end, start + legs.reduce((n, l) => n + l.durationSeconds, 0) * 1000)) / MIN)
}

export function tally(checks: Checked[]) {
  const count = (list: Checked[]) => ({ tested: list.length, stick: list.filter((c) => c.stick).length, planB: list.filter((c) => c.planB).length })
  const kinds = [...new Set(checks.map((c) => c.kind))].sort()
  return { ...count(checks), byKind: Object.fromEntries(kinds.map((kind) => [kind, count(checks.filter((c) => c.kind === kind))])) as Partial<Record<Kind, ReturnType<typeof count>>> }
}

async function measure(part: number) {
  setMultimodalRoadLegProviderForTesting(offlineProvider)
  const trips = buildOdSets(TRIPS, OD_SEED).filter((od) => od.set === "random").filter((_, k) => k % PARTS === part - 1)
  const results: Trip[] = []
  for (const od of trips) {
    for (const profile of RIDERS) {
      const trip = { origin: od.origin, destination: od.destination, profile, departureTime: DEPART, weather: "clear" as const }
      const routes = (await planTrip(trip, { skipWeatherEffect: true, skipPaths: true }).catch(() => null))?.rankedRoutes ?? []
      if (routes.length === 0) continue
      const minutes = (r: MultimodalRoute) => r.totalDurationSeconds / 60
      const known = new Map<MultimodalRoute, CheckedRoute>()
      const check = async (route: MultimodalRoute): Promise<CheckedRoute> => {
        const report = await checkFailSafe({ ...trip, legs: legsOf(route) })
        const checks = report.plans.map((plan) => {
          const late = stickToPlan(route, plan)
          return { kind: plan.kind, stick: late !== null && late <= SURVIVE_WITHIN_MIN, planB: plan.survives }
        })
        return { route, checks, share: report.tested ? report.survived / report.tested : 0 }
      }
      const ridden = routes.filter((r) => r.segments.some((s) => s.mode === "bus" || s.mode === "metro"))
      for (const [set, options] of [["any", routes], ["publicTransport", ridden]] as Array<[RouteSet, MultimodalRoute[]]>) {
        if (options.length === 0) continue
        const fastest = options.reduce((a, b) => (minutes(b) < minutes(a) ? b : a))
        const checked: CheckedRoute[] = []
        for (const route of [fastest, ...options.filter((r) => r !== fastest && minutes(r) <= minutes(fastest) + DEPENDABLE_MAX_EXTRA_MIN)]) {
          if (!known.has(route)) known.set(route, await check(route))
          checked.push(known.get(route)!)
        }
        // The most dependable; the quicker one when two are equal.
        const best = checked.reduce((a, b) => (b.share > a.share || (b.share === a.share && minutes(b.route) < minutes(a.route)) ? b : a))
        results.push({ profile, set, fastest: checked[0].checks, dependable: best.checks, changed: best !== checked[0], extraMinutes: Math.round(minutes(best.route) - minutes(fastest)) })
      }
    }
  }
  fs.writeFileSync(partFile(part), JSON.stringify(results))
  console.log(`part ${part}/${PARTS}: ${trips.length} trips, ${results.length} rider-trips`)
}

function write() {
  const results = Array.from({ length: PARTS }, (_, k) => JSON.parse(fs.readFileSync(partFile(k + 1), "utf8")) as Trip[]).flat()
  const study = {
    note: "Written by backend/scripts/measure-fail-safe.ts. Simulated failures on simulated roads, each counted equally: not how often they happen.",
    measuredOn: new Date().toISOString().slice(0, 10),
    sampledTrips: TRIPS,
    departure: "a Monday at 8:45 AM",
    withinMinutes: SURVIVE_WITHIN_MIN,
    riders: RIDERS.map((profile) => ({ profile, any: summary("any", profile), publicTransport: summary("publicTransport", profile) })),
  }
  function summary(set: RouteSet, profile: string) {
      const own = results.filter((r) => r.profile === profile && r.set === set)
      const changed = own.filter((r) => r.changed)
      return {
        trips: own.length,
        fastest: tally(own.flatMap((r) => r.fastest)),
        dependable: { ...tally(own.flatMap((r) => r.dependable)), changedTrips: changed.length, extraMinutesMean: changed.length ? Math.round((10 * changed.reduce((n, r) => n + r.extraMinutes, 0)) / changed.length) / 10 : 0 },
      }
  }
  fs.writeFileSync(OUT, JSON.stringify(study, null, 2) + "\n")
  console.log(JSON.stringify(study, null, 1))
}

if (require.main === module) {
  const part = process.argv[process.argv.indexOf("--part") + 1]?.match(/^([1-3])\/3$/)
  if (process.argv.includes("--write")) write()
  else if (process.argv.includes("--part") && part) measure(Number(part[1])).then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
  else { console.error(`use --part 1/${PARTS} (to ${PARTS}/${PARTS}), then --write`); process.exit(1) }
}
