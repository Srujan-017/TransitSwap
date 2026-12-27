import mongoose from "mongoose"
import { User } from "../models/User"
import { Journey } from "../models/Journey"
import { SavedRoute } from "../models/SavedRoute"
import { SavedDestination } from "../models/SavedDestination"
import { CrowdReport } from "../models/CrowdReport"
import { AccessibilityReport } from "../models/AccessibilityReport"
import { Accessibility } from "../models/Accessibility"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { BUS_ROUTES, BUS_STOPS, METRO_STATIONS } from "../data/transitData"
import { AppError } from "../middleware/errorHandler"
import type { AccessibilityStatus } from "../types/intelligence"

function dbReady() {
  return mongoose.connection.readyState === 1
}

// N/A when the database isn't connected — never a fabricated count.
async function safeCount(model: { countDocuments(): mongoose.Query<number, unknown> }): Promise<number | "N/A"> {
  if (!dbReady()) return "N/A"
  try {
    return await model.countDocuments()
  } catch {
    return "N/A"
  }
}

export const adminService = {
  /**
   * Problem 23, Part 7 — real counts only, "N/A" when a count can't be retrieved.
   */
  async getOverview() {
    const [users, journeys, savedRoutes, savedDestinations, crowdReports] = await Promise.all([
      safeCount(User),
      safeCount(Journey),
      safeCount(SavedRoute),
      safeCount(SavedDestination),
      safeCount(CrowdReport),
    ])

    const accessibilityRecords = dbReady()
      ? await Accessibility.countDocuments().catch(() => DEMO_ACCESSIBILITY_DATA.length)
      : DEMO_ACCESSIBILITY_DATA.length

    let feedbackCount: number | "N/A" = "N/A"
    if (dbReady()) {
      try {
        // Phase 10 fix — {userFeedback: {$exists: true}} matched every
        // journey: Mongoose's `issues` array sub-field always persists as
        // `[]` even with no real feedback, so the parent object was never
        // actually absent. "Has feedback" means a rating was submitted.
        feedbackCount = await Journey.countDocuments({ "userFeedback.rating": { $exists: true } })
      } catch {
        feedbackCount = "N/A"
      }
    }

    return {
      users,
      journeys,
      savedRoutes,
      savedDestinations,
      crowdReports,
      accessibilityRecords,
      feedback: feedbackCount,
      databaseConnected: dbReady(),
    }
  },

  // ── Stations (Part 11/12) — reuses the existing Accessibility collection as
  // the station registry rather than introducing a duplicate Station model,
  // since it already carries stationId/stationName/coordinates/transportMode. ──

  async listStations() {
    if (!dbReady()) return DEMO_ACCESSIBILITY_DATA
    const stored = await Accessibility.find().sort({ stationName: 1 })
    return stored.length > 0 ? stored : DEMO_ACCESSIBILITY_DATA
  },

  async createStation(input: {
    stationId: string
    stationName: string
    transportMode: "metro" | "bus"
    latitude?: number | null
    longitude?: number | null
  }) {
    if (!dbReady()) throw new AppError("Database not configured — station management requires MongoDB.", 503)
    if (!input.stationId?.trim() || !input.stationName?.trim()) {
      throw new AppError("stationId and stationName are required.", 400)
    }
    if (input.latitude != null && (input.latitude < -90 || input.latitude > 90)) {
      throw new AppError("Invalid latitude.", 400)
    }
    if (input.longitude != null && (input.longitude < -180 || input.longitude > 180)) {
      throw new AppError("Invalid longitude.", 400)
    }
    const existing = await Accessibility.findOne({ stationId: input.stationId.trim() })
    if (existing) throw new AppError(`Station ID "${input.stationId}" already exists.`, 409)

    return Accessibility.create({
      stationId: input.stationId.trim(),
      stationName: input.stationName.trim(),
      transportMode: input.transportMode,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      status: "unknown",
      lastVerified: new Date(),
      verificationSource: "synthetic_demo",
      active: true,
      editedByAdmin: true,
    })
  },

  async updateStation(stationId: string, updates: Record<string, unknown>) {
    if (!dbReady()) throw new AppError("Database not configured — station management requires MongoDB.", 503)
    const station = await Accessibility.findOne({ stationId })
    if (!station) throw new AppError("Station not found.", 404)

    const allowed = ["stationName", "latitude", "longitude", "active", "notes"] as const
    for (const key of allowed) {
      if (key in updates) (station as any)[key] = updates[key]
    }
    station.editedByAdmin = true
    await station.save()
    return station
  },

  async deactivateStation(stationId: string) {
    if (!dbReady()) throw new AppError("Database not configured — station management requires MongoDB.", 503)
    const station = await Accessibility.findOne({ stationId })
    if (!station) throw new AppError("Station not found.", 404)
    station.active = false
    station.editedByAdmin = true
    await station.save()
    return station
  },

  async deleteStation(stationId: string) {
    if (!dbReady()) throw new AppError("Database not configured — station management requires MongoDB.", 503)
    const inUse = await CrowdReport.exists({ stationId })
    if (inUse) {
      throw new AppError("This station has associated crowd reports — deactivate it instead of deleting.", 409)
    }
    const deleted = await Accessibility.findOneAndDelete({ stationId })
    if (!deleted) throw new AppError("Station not found.", 404)
    return deleted
  },

  // ── Accessibility / lift status (Parts 13-17) ──────────────────────────────

  /** `seen`: the values come from somebody who was there (an approved stop survey), who also says what the status is. */
  async updateAccessibility(stationId: string, updates: Record<string, unknown>, seen?: { source: "field_survey"; status: AccessibilityStatus; seenAt: Date }) {
    if (!dbReady()) throw new AppError("Database not configured — accessibility management requires MongoDB.", 503)
    const record = await Accessibility.findOne({ stationId })
    if (!record) throw new AppError("Accessibility record not found.", 404)

    const allowed = [
      "hasLift", "hasRamp", "hasEscalator", "stairCount", "tactilePaving",
      "accessibleToilet", "wheelchairAccessible", "stepFreeEntrance", "stepFreePlatform", "notes",
    ] as const
    for (const key of allowed) {
      if (key in updates) (record as any)[key] = updates[key]
    }

    // A broken lift is a hard, immediate downgrade — the next route search reads
    // this record directly from Mongo (accessibilityService.listStations /
    // getStation have no caching layer), so this takes effect right away.
    //
    // BUG FIX (Problem 23 completion): this used to only recompute "accessible"
    // when the record was previously "not_accessible" — so a brand-new station
    // (status: "unknown" from createStation) that was immediately given a
    // working lift + ramp + wheelchair access stayed stuck at "unknown" forever.
    // Recompute status any time hasLift is explicitly set true, regardless of
    // the prior status, so newly-configured stations reflect their real fields.
    if (seen) {
      record.verificationSource = seen.source
      record.status = seen.status
    } else if ("hasLift" in updates && updates.hasLift === false) {
      record.wheelchairAccessible = false
      record.status = "not_accessible"
    } else if ("hasLift" in updates && updates.hasLift === true) {
      // Phase 11 fix — restoring the lift recomputed `status` but never
      // reset `wheelchairAccessible` back from the `false` the break branch
      // above forces it to. getBlockReason() checks `wheelchairAccessible
      // === false` directly, independent of `status`, so a wheelchair-profile
      // route through this station stayed rejected forever after the first
      // lift outage even though both the record's status and a fresh lift
      // said otherwise. Mirrors the break branch: hasLift is the one signal
      // this transition is authoritative over, same as the `false` case.
      record.wheelchairAccessible = true
      record.status = "accessible"
    }

    record.lastVerified = seen?.seenAt ?? new Date()
    // Kept by the startup dataset sync. Without it, a lift marked broken here was working again after the next restart.
    record.editedByAdmin = true
    await record.save()
    return record
  },

  async setLiftStatus(stationId: string, liftStatus: "working" | "broken") {
    if (liftStatus !== "working" && liftStatus !== "broken") {
      throw new AppError('liftStatus must be "working" or "broken".', 400)
    }
    return this.updateAccessibility(stationId, { hasLift: liftStatus === "working" })
  },

  // ── Crowd (Part 18/19) ──────────────────────────────────────────────────────

  async listCrowdReports(limit = 100) {
    if (!dbReady()) return []
    return CrowdReport.find().sort({ reportedAt: -1 }).limit(limit)
  },

  async deleteCrowdReport(reportId: string) {
    if (!dbReady()) throw new AppError("Database not configured.", 503)
    const deleted = await CrowdReport.findByIdAndDelete(reportId)
    if (!deleted) throw new AppError("Crowd report not found.", 404)
    return deleted
  },

  // ── Feedback (Part 21-23) — reuses Journey.userFeedback, never a new collection ──

  async listFeedback(filters: { rating?: number; issue?: string } = {}) {
    if (!dbReady()) return []
    // Phase 10 fix — see the matching comment on feedbackCount above.
    const query: Record<string, unknown> = { "userFeedback.rating": { $exists: true } }
    if (filters.rating) query["userFeedback.rating"] = filters.rating
    if (filters.issue) query["userFeedback.issues"] = filters.issue

    const journeys = await Journey.find(query)
      .sort({ "userFeedback.createdAt": -1 })
      .limit(200)
      .populate("userId", "name email")
      .select("origin destination userFeedback userId createdAt")

    // Never leak password/token — select() above already excludes them, and the
    // populate only requests name/email, but strip defensively in case the
    // populated user document shape ever changes.
    return journeys.map((j) => {
      const obj = j.toObject() as any
      if (obj.userId && typeof obj.userId === "object") {
        delete obj.userId.password
      }
      return obj
    })
  },

  // ── Community accessibility reports (Phase 12) — these were written by
  // accessibilityService.reportIssue() since Phase 7 but never surfaced
  // anywhere (PROJECT_MASTER_PLAN.md §32 "AccessibilityReport records are
  // written and never surfaced in any UI"). Reuses the existing collection —
  // no new model, no new submission flow. ──────────────────────────────────

  async listAccessibilityReports(filters: { status?: string } = {}) {
    if (!dbReady()) return []
    const query: Record<string, unknown> = {}
    if (filters.status) query.status = filters.status

    const reports = await AccessibilityReport.find(query)
      .sort({ createdAt: -1 })
      .limit(200)
      .populate("userId", "name email")
      .select("userId stationId stationName issueType description status createdAt")

    return reports.map((r) => {
      const obj = r.toObject() as any
      if (obj.userId && typeof obj.userId === "object") {
        delete obj.userId.password
      }
      return obj
    })
  },

  async updateAccessibilityReportStatus(reportId: string, status: string) {
    if (!dbReady()) throw new AppError("Database not configured.", 503)
    const report = await AccessibilityReport.findByIdAndUpdate(reportId, { status }, { new: true })
    if (!report) throw new AppError("Accessibility report not found.", 404)
    return report
  },

  // ── Dataset (Part 24-26) ────────────────────────────────────────────────────

  async getDatasetInfo() {
    const accessibilityCount = dbReady()
      ? await Accessibility.countDocuments().catch(() => DEMO_ACCESSIBILITY_DATA.length)
      : DEMO_ACCESSIBILITY_DATA.length
    const crowdCount = await safeCount(CrowdReport)
    const fromOsm = DEMO_ACCESSIBILITY_DATA.filter((r) => r.verificationSource === "external_dataset").length
    const baseline = `${fromOsm} metro stations with OpenStreetMap facts; ${DEMO_ACCESSIBILITY_DATA.length - fromOsm} synthetic records (bus stops, unmapped details)`

    return [
      {
        dataset: "Accessibility dataset",
        records: accessibilityCount,
        source: dbReady() && accessibilityCount !== DEMO_ACCESSIBILITY_DATA.length ? `Admin-managed + baseline (${baseline})` : baseline,
        status: "active",
      },
      {
        dataset: "Crowd reports",
        records: crowdCount,
        source: "Authenticated user reports (real, timestamped)",
        status: "active",
      },
      {
        dataset: "Transit route dataset",
        records: `${BUS_ROUTES.length} BMTC routes, ${BUS_STOPS.length} stops, ${METRO_STATIONS.length} metro stations`,
        source: "BMTC community GTFS feed (ODbL; timings approximate) and Namma Metro stations from OpenStreetMap; metro crowding from BMRCL hourly ridership (RTI 2025)",
        status: "active",
      },
    ]
  },
}
