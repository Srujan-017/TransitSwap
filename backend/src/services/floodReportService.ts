import mongoose from "mongoose"
import { oncePerPlan } from "../utils/planScope"
import { FloodReport } from "../models/FloodReport"
import { AppError } from "../middleware/errorHandler"
import { FLOOD_SPOTS, type ReportedFlood } from "./floodService"

/**
 * Riders' flood reports (Monsoon mode, 5-day plan phase 5) — the same trust rules as the lift reports
 * (accessibilityService): ONE rider's report is a warning ("unverified"); TWO different riders within the window make it
 * "active", and routes avoid it; an admin's report counts as confirmed at once. A report lasts three hours after the
 * last one for that place (floods drain), and "the water has gone" from any rider clears it.
 *
 * Reports are about a place, so they are grouped: reports within 250 m of each other are the same flooded place, named
 * after the nearest of BBMP's known flood spots when one is close, else what the rider called it.
 */

export const FLOOD_REPORT_LIFETIME_MS = 3 * 60 * 60 * 1000
export const FLOOD_CLUSTER_M = 250
export const FLOOD_REPORT_RADIUS_M = 200

export interface FloodReportLike {
  userId: string
  latitude: number
  longitude: number
  placeName: string
  status: "flooded" | "cleared"
  reportedAt: Date
  byAdmin?: boolean
}

const R = 6371000
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Pure: the live flooded places from a list of reports, at `now`. */
export function aggregateFloodReports(reports: FloodReportLike[], now: Date): ReportedFlood[] {
  const recent = reports
    .filter((r) => now.getTime() - r.reportedAt.getTime() <= FLOOD_REPORT_LIFETIME_MS && r.reportedAt.getTime() <= now.getTime())
    .sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime())
  interface Cluster { latitude: number; longitude: number; name: string; reporters: Set<string>; byAdmin: boolean; last: Date; cleared: boolean }
  const clusters: Cluster[] = []
  for (const report of recent) {
    let cluster = clusters.find((c) => haversine(c.latitude, c.longitude, report.latitude, report.longitude) <= FLOOD_CLUSTER_M)
    if (!cluster) {
      const known = FLOOD_SPOTS.find((s) => haversine(s.latitude, s.longitude, report.latitude, report.longitude) <= Math.max(FLOOD_CLUSTER_M, s.radiusM))
      cluster = { latitude: report.latitude, longitude: report.longitude, name: known?.name ?? report.placeName, reporters: new Set(), byAdmin: false, last: report.reportedAt, cleared: false }
      clusters.push(cluster)
    }
    if (report.status === "cleared") {
      // "The water has gone": everything said before it about this place no longer counts.
      cluster.reporters = new Set()
      cluster.byAdmin = false
      cluster.cleared = true
    } else {
      cluster.reporters.add(report.userId)
      cluster.byAdmin = cluster.byAdmin || Boolean(report.byAdmin)
      cluster.cleared = false
    }
    cluster.last = report.reportedAt
  }
  return clusters
    .filter((c) => !c.cleared && c.reporters.size > 0)
    .map((c, i) => ({
      id: `fr-${i + 1}`,
      name: c.name,
      latitude: Number(c.latitude.toFixed(6)),
      longitude: Number(c.longitude.toFixed(6)),
      radiusM: FLOOD_REPORT_RADIUS_M,
      state: c.reporters.size >= 2 || c.byAdmin ? "active" as const : "unverified" as const,
      reporters: c.reporters.size,
      lastReportAt: c.last.toISOString(),
    }))
}

export const floodReportService = {
  /** Live flooded places (empty without a database: nothing has been reported). */
  async liveFloods(now = new Date()): Promise<ReportedFlood[]> {
    if (mongoose.connection.readyState !== 1) return []
    return oncePerPlan("floods", () => this.readLiveFloods(now))
  },

  async readLiveFloods(now: Date): Promise<ReportedFlood[]> {
    try {
      const since = new Date(now.getTime() - FLOOD_REPORT_LIFETIME_MS)
      const docs = await FloodReport.find({ reportedAt: { $gte: since } }).sort({ reportedAt: 1 }).limit(500).populate("userId", "role").lean()
      return aggregateFloodReports(
        docs.map((d) => {
          const user = d.userId as unknown as { _id?: unknown; role?: string } | null
          return {
            userId: String(user?._id ?? d.userId),
            latitude: d.latitude,
            longitude: d.longitude,
            placeName: d.placeName,
            status: d.status,
            reportedAt: new Date(d.reportedAt),
            byAdmin: user?.role === "admin",
          }
        }),
        now,
      )
    } catch {
      return []
    }
  },

  /** A signed-in rider reports flooding (or that the water has gone) where they are. */
  async report(input: { userId: string; latitude: number; longitude: number; placeName?: string; status?: "flooded" | "cleared" }) {
    if (mongoose.connection.readyState !== 1) throw new AppError("Reports need the database, which is not connected right now.", 503)
    const known = FLOOD_SPOTS.find((s) => haversine(s.latitude, s.longitude, input.latitude, input.longitude) <= Math.max(FLOOD_CLUSTER_M, s.radiusM))
    await FloodReport.create({
      userId: input.userId,
      latitude: input.latitude,
      longitude: input.longitude,
      placeName: (input.placeName?.trim() || known?.name || "Reported flooding").slice(0, 120),
      status: input.status ?? "flooded",
    })
    const live = await this.liveFloods()
    const here = live.find((f) => haversine(f.latitude, f.longitude, input.latitude, input.longitude) <= FLOOD_CLUSTER_M)
    const nextStep = input.status === "cleared"
      ? "Thanks — this place is no longer marked flooded."
      : here?.state === "active"
        ? "Thanks — two riders have now reported it, so routes avoid this place for the next 3 hours."
        : "Thanks — other riders now see a warning here. One more report (or an admin's) makes routes avoid it."
    return { place: here ?? null, nextStep }
  },
}
