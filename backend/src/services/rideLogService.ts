import mongoose from "mongoose"
import { AppError } from "../middleware/errorHandler"
import { RIDE_MODES, RideLog, type RideMode } from "../models/RideLog"
import { csvFile, csvRow } from "../utils/csv"

/** Rides the team really took, against what the planner had said (upgrade plan, task 7). */
export interface RideRecord {
  plannedMinutes: number
  actualMinutes: number
  plannedFare: number
  actualFare: number
  legs: Array<{ mode: RideMode; plannedMinutes: number; actualMinutes: number; name?: string }>
}

export interface RideInput extends RideRecord {
  clientId: string
  from: string
  to: string
  leftAt: string
}

export interface RideSummary {
  rides: number
  /** How far off the arrival was, early or late alike. Null without rides: there is nothing to say yet. */
  meanAbsErrorMin: number | null
  /** The middle error; above 0 means rides take longer than planned. */
  medianErrorMin: number | null
  within5MinPercent: number | null
  meanFareErrorRs: number | null
  byMode: Partial<Record<RideMode, { legs: number; meanAbsErrorMin: number; medianErrorMin: number }>>
}

const round1 = (n: number) => Math.round(n * 10) / 10
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function summariseRides(rides: RideRecord[]): RideSummary {
  if (rides.length === 0) return { rides: 0, meanAbsErrorMin: null, medianErrorMin: null, within5MinPercent: null, meanFareErrorRs: null, byMode: {} }
  const errors = rides.map((ride) => ride.actualMinutes - ride.plannedMinutes)
  const byMode: RideSummary["byMode"] = {}
  for (const mode of RIDE_MODES) {
    const legErrors = rides.flatMap((ride) => ride.legs.filter((leg) => leg.mode === mode).map((leg) => leg.actualMinutes - leg.plannedMinutes))
    if (legErrors.length > 0) byMode[mode] = { legs: legErrors.length, meanAbsErrorMin: round1(mean(legErrors.map(Math.abs))), medianErrorMin: round1(median(legErrors)) }
  }
  return {
    rides: rides.length,
    meanAbsErrorMin: round1(mean(errors.map(Math.abs))),
    medianErrorMin: round1(median(errors)),
    within5MinPercent: round1((100 * errors.filter((error) => Math.abs(error) <= 5).length) / rides.length),
    meanFareErrorRs: round1(mean(rides.map((ride) => Math.abs(ride.actualFare - ride.plannedFare)))),
    byMode,
  }
}

export const rideLogService = {
  async save(userId: string, ride: RideInput): Promise<void> {
    if (mongoose.connection.readyState !== 1) throw new AppError("Rides need the database, which is not connected right now. Your ride stays on this phone.", 503)
    const { clientId, from, to, leftAt, plannedMinutes, actualMinutes, plannedFare, actualFare, legs } = ride
    const kept = {
      from, to, leftAt: new Date(leftAt), plannedMinutes, actualMinutes, plannedFare, actualFare,
      legs: legs.map(({ mode, plannedMinutes: planned, actualMinutes: actual, name }) => ({ mode, plannedMinutes: planned, actualMinutes: actual, ...(name ? { name } : {}) })),
    }
    await RideLog.updateOne({ userId, clientId }, { $setOnInsert: kept }, { upsert: true, runValidators: true })
  },

  async summary(): Promise<RideSummary> {
    if (mongoose.connection.readyState !== 1) return summariseRides([])
    return summariseRides(await RideLog.find().select("plannedMinutes actualMinutes plannedFare actualFare legs").limit(5000).lean())
  },

  /** For the report: one line per ride. No rider is named. */
  async csv(): Promise<string> {
    const rides = mongoose.connection.readyState === 1 ? await RideLog.find().sort({ leftAt: 1 }).limit(5000).lean() : []
    return csvFile([
      csvRow(["left at", "from", "to", "planned minutes", "actual minutes", "error minutes", "planned fare Rs", "paid Rs", "legs (planned > actual minutes)"]),
      ...rides.map((r) =>
        csvRow([
          new Date(r.leftAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }), r.from, r.to, r.plannedMinutes, r.actualMinutes,
          round1(r.actualMinutes - r.plannedMinutes), r.plannedFare, r.actualFare,
          r.legs.map((leg) => `${leg.name ?? leg.mode} ${leg.plannedMinutes} > ${leg.actualMinutes}`).join("; "),
        ]),
      ),
    ])
  },
}
