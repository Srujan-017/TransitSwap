import "../../config/timezone"
import fs from "node:fs"
import path from "node:path"
import { EVALUATION_SCENARIOS } from "../../services/evaluationService"
import { createSeededRandom } from "../../services/ml/seededRandom"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../../services/multimodalService"
import { PREWARM_TRIPS } from "../../services/prewarm"
import { planTrip } from "../../services/tripPlanner"
import type { MultimodalRequest, MultimodalRoute } from "../../types/multimodal"
import type { NormalizedRoute } from "../../types/routing"

/**
 * Golden trips: a recording of what the planner answers, so an upgrade cannot change an existing answer unnoticed.
 * Everything that could vary between two runs is fixed: roads (straight line x 1.2, as in the paper's offline runs), the
 * clock, and the random numbers of the missed-connection simulation. No database and no network are used.
 */
export type GoldenTrips = Record<string, string[]>

export const GOLDEN_FILE = path.join(__dirname, "..", "fixtures", "goldenTrips.json")
const DEPARTURE = "2026-12-28T08:45" // a Monday
const CLOCK = "2026-12-28T08:00:00"
const PROFILES = ["standard", "fastest", "cheapest", "comfort", "wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"] as const
const WEATHERS = ["clear", "heavy_rain"] as const
const GROUPS: Record<string, NonNullable<MultimodalRequest["travellers"]>> = {
  "group:senior": [{ profile: "standard", count: 1 }, { profile: "senior", count: 1 }],
  "group:wheelchair+stroller": [{ profile: "standard", count: 2 }, { profile: "wheelchair", count: 1 }, { profile: "stroller", count: 1 }],
}

function straightLine(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}

const offlineRoads: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const distanceMeters = straightLine(origin, destination) * 1.2
    return [{
      distanceMeters,
      durationSeconds: distanceMeters / (mode === "walking" ? 1.3 : mode === "cycling" ? 4 : 8),
      geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] },
    }] as unknown as NormalizedRoute[]
  },
}

/** Runs `work` with the clock stopped at CLOCK, and puts the real clock and random numbers back afterwards. */
async function withFixedClock<T>(work: () => Promise<T>): Promise<T> {
  const RealDate = Date
  const realRandom = Math.random
  const now = new RealDate(CLOCK).getTime()
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(now)
      else super(...(args as [string]))
    }
    static now() { return now }
  }
  globalThis.Date = FixedDate as unknown as DateConstructor
  try {
    return await work()
  } finally {
    globalThis.Date = RealDate
    Math.random = realRandom
  }
}

function describe(route: MultimodalRoute): string {
  const legs = route.segments.map((s) => {
    const line = s.mode === "walking" || s.mode === "auto" ? `${Math.round(s.distanceMeters)} m` : (s.transitDetails?.routeNumber ?? s.transitDetails?.routeId ?? "")
    return `${s.vehicle ?? s.mode} ${line} ${s.from.name} > ${s.to.name}`
  })
  return `${legs.join(" | ")} || ${Math.round(route.totalDurationSeconds / 60)} min, Rs ${Math.round(route.totalFare)}, walk ${Math.round(route.totalWalkingMeters)} m, ${route.transferCount} change(s)`
}

async function answer(request: MultimodalRequest): Promise<string[]> {
  Math.random = createSeededRandom(20261228)
  try {
    const plan = await planTrip({ ...request, departureTime: DEPARTURE }, { skipWeatherEffect: true })
    return plan.rankedRoutes.map(describe)
  } catch (error) {
    return [`no route: ${(error as Error).message}`]
  }
}

export async function buildGoldenTrips(): Promise<GoldenTrips> {
  const trips = [...PREWARM_TRIPS, ...EVALUATION_SCENARIOS]
  setMultimodalRoadLegProviderForTesting(offlineRoads)
  try {
    return await withFixedClock(async () => {
      const golden: GoldenTrips = {}
      for (const [index, trip] of trips.entries()) {
        const name = `${String(index + 1).padStart(2, "0")} ${trip.origin.name} > ${trip.destination.name}`
        for (const weather of WEATHERS) {
          for (const profile of PROFILES) golden[`${name}|${profile}|${weather}`] = await answer({ ...trip, profile, weather })
          if (index >= PREWARM_TRIPS.length) continue
          for (const [group, travellers] of Object.entries(GROUPS)) {
            golden[`${name}|${group}|${weather}`] = await answer({ ...trip, profile: "standard", travellers, weather })
          }
        }
      }
      return golden
    })
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
}

export function readGoldenFile(): GoldenTrips {
  return JSON.parse(fs.readFileSync(GOLDEN_FILE, "utf8")) as GoldenTrips
}

export function writeGoldenFile(golden: GoldenTrips): void {
  fs.mkdirSync(path.dirname(GOLDEN_FILE), { recursive: true })
  fs.writeFileSync(GOLDEN_FILE, `${JSON.stringify(golden, null, 1)}\n`)
}

/** One entry per trip whose answer differs: what was recorded and what the planner says now. */
export function compareGolden(recorded: GoldenTrips, current: GoldenTrips): string[] {
  const keys = [...new Set([...Object.keys(recorded), ...Object.keys(current)])]
  return keys
    .filter((key) => JSON.stringify(recorded[key]) !== JSON.stringify(current[key]))
    .map((key) => `${key}\n      was: ${(recorded[key] ?? ["(not recorded)"]).join("\n           ")}\n      now: ${(current[key] ?? ["(missing)"]).join("\n           ")}`)
}
