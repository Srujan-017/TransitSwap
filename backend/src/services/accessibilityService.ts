import mongoose from "mongoose"
import { oncePerPlan } from "../utils/planScope"
import { Accessibility } from "../models/Accessibility"
import { AccessibilityReport } from "../models/AccessibilityReport"
import { DEMO_ACCESSIBILITY_DATA } from "../data/accessibilityData"
import { AppError } from "../middleware/errorHandler"
import { PROFILE_POLICIES, tooMuchWalking } from "./profilePolicy"
import type { LiveIssue, LiveStationStatus } from "../types/intelligence"
import type { AccessibilityProfile } from "../types"
import type {
  AccessibilityEvaluation,
  AccessibilityRecord,
  AccessibilityStatus,
  CheckedAccessibilityStation,
} from "../types/intelligence"
import type { MultimodalRoute } from "../types/multimodal"

// ── Helpers ─────────────────────────────────────────────────────────────────

function normalizeRecord(record: AccessibilityRecord | { toObject(): unknown }): AccessibilityRecord {
  if ("toObject" in record) {
    return normalizeRecord(record.toObject() as AccessibilityRecord)
  }
  return { ...record, lastVerified: new Date(record.lastVerified).toISOString().slice(0, 10) }
}

function matchRecordByName(name: string, records: AccessibilityRecord[]) {
  const normalized = name.toLowerCase()
  return records.find((r) => r.stationName.toLowerCase() === normalized)
}

/**
 * Phase 4 fix (B5) — a transit station that appears in a route but has no
 * matching accessibility record used to be silently dropped by
 * extractTransitStations() below. With zero stations collected, the caller's
 * averaging logic (calculateProfileAccessibilityScore) defaulted to a
 * generous avgStationScore of 70 and totalStairs of 0 — so a route through
 * stations the system has NO data on could score as highly "accessible" as
 * one that was actually verified. This placeholder makes that station count
 * as a genuinely unknown one instead of not counting at all: status
 * "unknown" (the same status already used for legitimately-uncertain demo
 * records), every feature field null, and a verificationSource that's
 * never confused with an actual data source.
 */
function unrecordedStationPlaceholder(name: string, transportMode: "metro" | "bus"): AccessibilityRecord {
  return {
    stationId: `unrecorded:${name.toLowerCase()}`,
    stationName: name,
    transportMode,
    latitude: null,
    longitude: null,
    hasLift: null,
    hasRamp: null,
    hasEscalator: null,
    stairCount: null,
    tactilePaving: null,
    accessibleToilet: null,
    wheelchairAccessible: null,
    stepFreeEntrance: null,
    stepFreePlatform: null,
    lastVerified: "1970-01-01",
    verificationSource: "no_record_found",
    status: "unknown",
    notes: "No accessibility record exists for this station in the current dataset.",
  }
}

function extractTransitStations(route: MultimodalRoute, records: AccessibilityRecord[]) {
  const stationMap = new Map<string, AccessibilityRecord>()
  for (const segment of route.segments) {
    if (segment.mode !== "metro" && segment.mode !== "bus") continue
    // Where the rider gets on, changes line and gets off: a broken lift matters at each.
    for (const name of [segment.from.name, ...(segment.transitDetails?.lineChanges ?? []).map((change) => change.station), segment.to.name]) {
      const match = matchRecordByName(name, records)
      const record = match ?? unrecordedStationPlaceholder(name, segment.mode)
      stationMap.set(record.stationId, record)
    }
  }
  return [...stationMap.values()]
}

// ── Accessibility Score Calculation (0–100, transparent) ────────────────────

/**
 * Calculates a transparent, interpretable accessibility score for a single station.
 *
 * Score breakdown (each factor contributes points):
 *   Step-free entrance:     15 points
 *   Step-free platform:     15 points
 *   Lift available:         15 points
 *   Ramp available:         10 points
 *   Escalator available:    10 points
 *   Tactile paving:         10 points
 *   Accessible toilet:       5 points
 *   Low stair count:        10 points (10 if 0 stairs, 5 if <10, 0 if >=10)
 *   Wheelchair accessible:  10 points
 *   Total possible:        100 points
 */
function calculateStationScore(record: AccessibilityRecord): number {
  let score = 0

  if (record.stepFreeEntrance === true) score += 15
  else if (record.stepFreeEntrance === null) score += 7 // unknown = partial credit

  if (record.stepFreePlatform === true) score += 15
  else if (record.stepFreePlatform === null) score += 7

  if (record.hasLift === true) score += 15
  else if (record.hasLift === null) score += 7

  if (record.hasRamp === true) score += 10
  else if (record.hasRamp === null) score += 5

  if (record.hasEscalator === true) score += 10
  else if (record.hasEscalator === null) score += 5

  if (record.tactilePaving === true) score += 10
  else if (record.tactilePaving === null) score += 5

  if (record.accessibleToilet === true) score += 5
  else if (record.accessibleToilet === null) score += 2

  const stairs = record.stairCount ?? 0
  if (stairs === 0) score += 10
  else if (stairs < 10) score += 5

  if (record.wheelchairAccessible === true) score += 10
  else if (record.wheelchairAccessible === null) score += 5

  return Math.min(100, score)
}

/**
 * Calculates a profile-specific accessibility/suitability score (0-100) for a route.
 * Takes into account station features (lift, ramp, step-free, stairs), walking distance,
 * transfer count, crowd levels, and physical effort according to the selected profile.
 */
function calculateProfileAccessibilityScore(
  route: MultimodalRoute,
  stations: AccessibilityRecord[],
  profile: AccessibilityEvaluation["profile"],
): number {
  const stationScores = stations.map((s) => calculateStationScore(s))
  const avgStationScore = stationScores.length > 0
    ? stationScores.reduce((a, b) => a + b, 0) / stationScores.length
    : 70

  const totalStairs = stations.reduce((sum, s) => sum + (s.stairCount ?? 0), 0)
  const walkingMeters = route.totalWalkingMeters
  const transfers = route.transferCount

  let score = 50

  if (profile === "wheelchair") {
    score = avgStationScore
    if (totalStairs === 0) score += 10
    if (walkingMeters < 500) score += 10
    else if (walkingMeters > 700) score -= 15
    if (transfers === 0) score += 10
    else if (transfers >= 2) score -= 15
  } else if (profile === "senior") {
    score = 60
    if (totalStairs === 0) score += 25
    else if (totalStairs <= 10) score += 10
    else if (totalStairs > 20) score -= 25

    if (walkingMeters < 400) score += 25
    else if (walkingMeters <= 700) score += 10
    else if (walkingMeters > 1000) score -= 30

    if (transfers === 0) score += 20
    else if (transfers === 1) score += 10
    else if (transfers >= 2) score -= 25

    if (stations.length > 0 && stations.every((s) => s.hasLift === true || s.hasEscalator === true || (s.stairCount ?? 0) === 0)) {
      score += 15
    }
  } else if (profile === "pregnant") {
    score = 60
    if (walkingMeters < 400) score += 30
    else if (walkingMeters <= 700) score += 15
    else if (walkingMeters > 1000) score -= 35

    if (transfers === 0) score += 25
    else if (transfers === 1) score += 10
    else if (transfers >= 2) score -= 30

    if (totalStairs === 0) score += 20
    else if (totalStairs > 15) score -= 25

    if (stations.length > 0 && stations.every((s) => s.hasLift === true || s.hasEscalator === true)) {
      score += 15
    }
  } else if (profile === "luggage") {
    score = 60
    if (totalStairs === 0) score += 30
    // Problem 5 fix — >20 must be checked before >10, otherwise the >10 branch
    // always fires first and >20 can never be reached.
    else if (totalStairs > 20) score -= 40
    else if (totalStairs > 10) score -= 25

    if (stations.length > 0 && stations.every((s) => s.hasLift === true || s.hasEscalator === true || (s.stairCount ?? 0) === 0)) {
      score += 25
    }

    if (transfers === 0) score += 20
    else if (transfers === 1) score += 10
    else if (transfers >= 2) score -= 25

    if (walkingMeters < 400) score += 15
    else if (walkingMeters > 700) score -= 20
  } else if (profile === "reduced_mobility") {
    score = 60
    if (stations.length > 0 && stations.every((s) => s.stepFreeEntrance === true || s.hasLift === true || s.hasRamp === true)) {
      score += 25
    }
    if (totalStairs === 0) score += 20
    else if (totalStairs > 10) score -= 25

    if (walkingMeters < 400) score += 20
    else if (walkingMeters > 700) score -= 25

    if (transfers === 0) score += 15
    else if (transfers >= 2) score -= 20
  } else if (profile === "stroller") {
    score = 60
    if (stations.length > 0 && stations.every((s) => s.hasLift === true || s.hasRamp === true || s.stepFreeEntrance === true)) {
      score += 30
    }
    if (totalStairs === 0) score += 20
    else if (totalStairs > 10) score -= 25

    if (walkingMeters < 500) score += 15
    else if (walkingMeters > 800) score -= 25

    if (transfers === 0) score += 15
    else if (transfers >= 2) score -= 20
  } else {
    score = avgStationScore
  }

  return Math.round(Math.max(0, Math.min(100, score)))
}

/**
 * How a reason names a place. Many bus stops carry the name of the metro station beside them ("Hoodi Metro Station" is a
 * bus stop, "Hoodi Metro" the station with lifts), so a bus stop is always called one.
 */
const placeName = (record: AccessibilityRecord) => (record.transportMode === "bus" ? `The bus stop at ${record.stationName}` : record.stationName)

// ── Station-Level Warnings ──────────────────────────────────────────────────

function stationWarnings(record: AccessibilityRecord, profile: AccessibilityEvaluation["profile"]): string[] {
  const warnings: string[] = [...(record.liveWarnings ?? [])]

  // Data-source warning
  if (record.verificationSource === "synthetic_demo" || record.verificationSource === "Demo Accessibility Dataset") {
    warnings.push("Accessibility data is from the synthetic demo dataset.")
  } else if (record.verificationSource === "no_record_found") {
    // Phase 4 fix (B5) — distinct from, and stronger than, the demo-dataset
    // note above: this station has NO accessibility record of any kind.
    warnings.push(`No accessibility record exists for ${record.stationName} — treat this station's accessibility as unverified.`)
  }

  // Universal warnings
  if (record.status === "unknown") warnings.push("Accessibility information is incomplete for this station.")
  if (record.status === "not_accessible") warnings.push(`${placeName(record)} is marked not accessible.`)
  if (record.hasLift === false) warnings.push("Lift is unavailable.")
  if (record.hasRamp === false) warnings.push("Ramp is unavailable.")
  if (record.stepFreeEntrance === false) warnings.push("Step-free entrance is unavailable.")
  if (record.stepFreePlatform === false) warnings.push("Step-free platform is unavailable.")

  const stairs = record.stairCount ?? 0
  if (stairs > 0) warnings.push(`Contains approximately ${stairs} stairs.`)

  // Profile-specific warnings
  if (profile === "wheelchair") {
    if (record.wheelchairAccessible === false) warnings.push("Station is not wheelchair accessible.")
    if (record.hasLift === null) warnings.push("Lift availability unverified — wheelchair users should confirm before travel.")
  }

  if (profile === "stroller") {
    if (record.hasLift === false && record.hasRamp === false) warnings.push("No lift or ramp — stroller access may be difficult.")
    if (stairs > 10) warnings.push("Significant stair count may be difficult with a stroller.")
  }

  if (profile === "senior") {
    if (stairs > 20) warnings.push("High stair count may be difficult for senior travellers.")
    if (record.hasEscalator === false && stairs > 10) warnings.push("No escalator available with a significant stair count.")
  }

  if (profile === "pregnant") {
    if (stairs > 10) warnings.push("This station involves stair effort that may be avoidable.")
    if (record.hasLift === false && stairs > 5) warnings.push("No lift available — consider alternatives if stairs are a concern.")
  }

  if (profile === "luggage") {
    if (stairs > 10) warnings.push("Stairs may be inconvenient with heavy luggage.")
    if (record.hasLift === false && record.hasEscalator === false) warnings.push("No lift or escalator — heavy luggage may be difficult.")
  }

  if (profile === "reduced_mobility") {
    if (record.stepFreeEntrance === false) warnings.push("Step-free entrance unavailable — may require assistance.")
    if (record.hasLift === false && stairs > 5) warnings.push("No lift with stair access required.")
  }

  return warnings
}

// ── Hard Constraint Logic (route rejection) ─────────────────────────────────

/**
 * Determines if a station BLOCKS a route for the given profile.
 *
 * Hard constraints = route is REJECTED (not just ranked lower).
 * Returns a rejection reason string if blocked, null otherwise.
 */
function getBlockReason(record: AccessibilityRecord, profile: AccessibilityEvaluation["profile"]): string | null {
  // Standard/fastest/cheapest/comfort profiles are never hard-blocked
  if (profile === "standard" || profile === "fastest" || profile === "cheapest" || profile === "comfort") return null

  // Wheelchair — strictest hard constraints
  if (profile === "wheelchair") {
    if (record.status === "not_accessible") {
      return `${placeName(record)} is marked not accessible.`
    }
    if (record.wheelchairAccessible === false) {
      return `${placeName(record)} is explicitly not wheelchair accessible.`
    }
    // Requires step-free access: if entrance or platform is explicitly false AND no lift/ramp
    if (record.stepFreeEntrance === false && record.hasLift === false && record.hasRamp === false) {
      return `${placeName(record)} requires stairs and has no step-free alternative (no lift, no ramp).`
    }
    if (record.hasLift === false && record.hasRamp === false && (record.stairCount ?? 0) > 0) {
      return `${placeName(record)} has ${record.stairCount} stairs with no lift or ramp available.`
    }
    // Completion-phase 2 fix (B7). Two gaps in the rules above, both stated as
    // limitations in the paper:
    //  1. stepFreePlatform was never consulted. A platform explicitly recorded
    //     as not step-free cannot be reached in a wheelchair, whatever else the
    //     record says (explicit negatives block; unknown values still do not).
    //  2. A ramp was treated as a substitute for a lift. A ramp gets a rider
    //     from the street to the entrance; if the station still has stairs, has
    //     no lift, and the platform is not confirmed step-free, nothing gets a
    //     wheelchair from the entrance to the platform.
    // No station in the shipped demo dataset is affected (the 3 stations that
    // lack lifts also lack ramps and are already blocked above); this closes
    // the hole for records an admin edits or real survey data would introduce.
    if (record.stepFreePlatform === false) {
      return `${placeName(record)} has no step-free access to the platform.`
    }
    if (record.hasLift === false && record.hasRamp === true && (record.stairCount ?? 0) > 0 && record.stepFreePlatform !== true) {
      return `${placeName(record)} has ${record.stairCount} stairs and no lift — a ramp alone does not give step-free access to the platform.`
    }
    return null
  }

  // Stroller — hard block only when station is explicitly not_accessible or has impossible stairs
  if (profile === "stroller") {
    if (record.status === "not_accessible") {
      return `${placeName(record)} is marked not accessible.`
    }
    if (record.hasLift === false && record.hasRamp === false && (record.stairCount ?? 0) > 20) {
      return `${placeName(record)} has ${record.stairCount} stairs with no lift or ramp — impractical with a stroller.`
    }
    return null
  }

  // Senior — hard block only when genuinely impossible
  if (profile === "senior") {
    if (record.status === "not_accessible" && (record.stairCount ?? 0) > 35) {
      return `${placeName(record)} has ${record.stairCount} stairs and is marked not accessible.`
    }
    return null
  }

  // Pregnant — hard block only for extreme inaccessibility
  if (profile === "pregnant") {
    if (record.status === "not_accessible" && (record.stairCount ?? 0) > 35) {
      return `${placeName(record)} has ${record.stairCount} stairs and is marked not accessible.`
    }
    return null
  }

  // Luggage — hard block only for extreme cases
  if (profile === "luggage") {
    if (record.status === "not_accessible" && (record.stairCount ?? 0) > 35) {
      return `${placeName(record)} has ${record.stairCount} stairs and is not accessible.`
    }
    return null
  }

  // Reduced mobility — hard block when step-free is impossible
  if (profile === "reduced_mobility") {
    if (record.status === "not_accessible") {
      return `${placeName(record)} is marked not accessible.`
    }
    if (record.stepFreeEntrance === false && record.hasLift === false && record.hasRamp === false && (record.stairCount ?? 0) > 15) {
      return `${placeName(record)} requires ${record.stairCount} stairs with no step-free alternative.`
    }
    return null
  }

  return null
}

// ── Walking/Rolling Distance Hard Constraint ────────────────────────────────

// Bug fix — confirmed by manually testing every profile: a wheelchair,
// reduced-mobility, or stroller route could have arbitrarily long walking/
// rolling segments and never be excluded — totalWalkingMeters only ever fed
// a score penalty (calculateProfileAccessibilityScore) and a warning string
// (walkingWarnings below), both of which a faster/cheaper route can still
// outrank. For these profiles a genuinely excessive walking/rolling distance
// isn't a comfort trade-off, it's often not achievable at all, so it needs
// to behave like the existing station-based hard constraints above: route
// rejection, not just a lower score. 1200m sits well above the point
// (700m) where walkingWarnings already starts flagging a route as
// warning-worthy for this exact profile group, so only routes meaningfully
// beyond "long but tolerable" are excluded.
// Each profile's own, lower limit (profilePolicy.ts) is applied after this one, so
// that is the limit the rider is told: 300 m for a wheelchair user, never 1200 m.
const WALKING_DISTANCE_HARD_BLOCK_METERS = 1200

function getWalkingDistanceBlockReason(
  route: MultimodalRoute,
  profile: AccessibilityEvaluation["profile"],
): string | null {
  if (profile !== "wheelchair" && profile !== "reduced_mobility" && profile !== "stroller") return null
  if (route.totalWalkingMeters > WALKING_DISTANCE_HARD_BLOCK_METERS) {
    return tooMuchWalking(route.totalWalkingMeters, PROFILE_POLICIES[profile])
  }
  return null
}

// ── Walking Distance Warnings ───────────────────────────────────────────────

function walkingWarnings(route: MultimodalRoute, profile: AccessibilityEvaluation["profile"]) {
  const warnings: string[] = []
  const walkingMeters = route.totalWalkingMeters
  if ((profile === "senior" || profile === "pregnant" || profile === "luggage") && walkingMeters > 1000) {
    warnings.push(`This route has ${Math.round(walkingMeters)}m of walking (over 1 km).`)
  }
  if ((profile === "wheelchair" || profile === "stroller" || profile === "reduced_mobility") && walkingMeters > 700) {
    warnings.push(`This route has ${Math.round(walkingMeters)}m of walking/rolling distance.`)
  }
  return warnings
}

// ── Combined Status ─────────────────────────────────────────────────────────

function combineStatus(stations: CheckedAccessibilityStation[], blocked: boolean): AccessibilityStatus {
  if (stations.length === 0) return "unknown"
  if (blocked) return "not_accessible"
  if (stations.some((s) => s.status === "unknown")) return "unknown"
  if (stations.some((s) => s.status === "partially_accessible")) return "partially_accessible"
  if (stations.some((s) => s.status === "not_accessible")) return "not_accessible"
  return "accessible"
}

// ── Determine data source from records ──────────────────────────────────────

function determineDataSource(records: AccessibilityRecord[]): AccessibilityEvaluation["dataSource"] {
  if (records.length === 0) return "synthetic_demo"
  const sources = new Set(records.map((r) => r.verificationSource))
  if (sources.size === 1) {
    const src = [...sources][0]
    if (src === "synthetic_demo" || src === "Demo Accessibility Dataset") return "synthetic_demo"
    if (src === "field_survey" || src === "Surveyed Dataset") return "field_survey"
    if (src === "community_report" || src === "User Report") return "community_report"
    if (src === "transit_authority") return "transit_authority"
    if (src === "external_dataset") return "external_dataset"
    // Phase 4 fix (B5) — every station on this route is an
    // unrecordedStationPlaceholder; say so plainly instead of "mixed",
    // which would wrongly imply multiple real sources were blended.
    if (src === "no_record_found") return "no_data"
  }
  return "mixed"
}

// ── Live status from rider reports (judge-demo plan, phase 4) ─────────────────
//
// Like the lift-outage feeds that MTA (New York) and TfL (London) publish for trip planners, but built from riders'
// reports: one report is "unverified" (a warning, and the station ranks lower for riders who need it); two different
// riders within 6 hours, or an admin's confirmation, make it "active" — the station's record is changed for routing (a
// broken lift becomes hasLift = false), so the profile rules avoid it. Reports expire after 24 hours; a rider's "working
// again" report clears earlier reports at that station; an admin can mark a report resolved or rejected.

export const UNVERIFIED_WINDOW_MS = 6 * 60 * 60 * 1000
export const REPORT_LIFETIME_MS = 24 * 60 * 60 * 1000

export interface ReportLike {
  userId: string
  stationId: string
  stationName: string
  issueType: string
  status: string
  createdAt: Date
  updatedAt?: Date
}

const ISSUE_LABELS: Record<string, string> = {
  lift_unavailable: "lift out of service",
  escalator_not_working: "escalator not working",
  ramp_blocked: "ramp blocked",
  entrance_blocked: "step-free entrance blocked",
  stairs_issue: "problem on the stairs",
  accessible_toilet_unavailable: "accessible toilet unavailable",
  tactile_paving_damaged: "tactile paving damaged",
  station_accessibility_issue: "accessibility problem",
  other: "reported problem",
}
export const issueLabel = (issueType: string) => ISSUE_LABELS[issueType] ?? issueType.replace(/_/g, " ")

/** Pure: turns reports into each station's live issues at `now` (see the rules above). */
export function aggregateReports(reports: ReportLike[], now: Date): Map<string, LiveStationStatus> {
  const fresh = reports.filter((r) => (r.status === "pending" || r.status === "confirmed") &&
    now.getTime() - Math.max(r.createdAt.getTime(), r.status === "confirmed" ? (r.updatedAt ?? r.createdAt).getTime() : 0) <= REPORT_LIFETIME_MS &&
    r.createdAt.getTime() <= now.getTime())
  const clearedAt = new Map<string, number>()
  for (const r of fresh) {
    if (r.issueType === "working_again") clearedAt.set(r.stationId, Math.max(clearedAt.get(r.stationId) ?? 0, r.createdAt.getTime()))
  }
  const groups = new Map<string, ReportLike[]>()
  for (const r of fresh) {
    if (r.issueType === "working_again" || r.createdAt.getTime() <= (clearedAt.get(r.stationId) ?? -1)) continue
    const key = `${r.stationId}|${r.issueType}`
    const list = groups.get(key)
    if (list) list.push(r)
    else groups.set(key, [r])
  }
  const out = new Map<string, LiveStationStatus>()
  for (const list of groups.values()) {
    const confirmedByAdmin = list.some((r) => r.status === "confirmed")
    const recentUsers = new Set(list.filter((r) => now.getTime() - r.createdAt.getTime() <= UNVERIFIED_WINDOW_MS).map((r) => r.userId))
    const state: LiveIssue["state"] | null = confirmedByAdmin || recentUsers.size >= 2 ? "active" : recentUsers.size === 1 ? "unverified" : null
    if (!state) continue
    const last = Math.max(...list.map((r) => r.createdAt.getTime()))
    const issue: LiveIssue = {
      issueType: list[0].issueType, state, reporters: new Set(list.map((r) => r.userId)).size, confirmedByAdmin,
      minutesAgo: Math.max(0, Math.round((now.getTime() - last) / 60000)),
    }
    const station = out.get(list[0].stationId) ?? { stationId: list[0].stationId, stationName: list[0].stationName, issues: [] }
    station.issues.push(issue)
    out.set(station.stationId, station)
  }
  return out
}

/** What an active issue switches off in the station's record for routing. */
function applyIssue(record: AccessibilityRecord, issueType: string): void {
  if (issueType === "lift_unavailable") record.hasLift = false
  else if (issueType === "escalator_not_working") record.hasEscalator = false
  else if (issueType === "ramp_blocked") { record.hasRamp = false; record.stepFreeEntrance = false }
  else if (issueType === "entrance_blocked") record.stepFreeEntrance = false
  else if (issueType === "accessible_toilet_unavailable") record.accessibleToilet = false
  else if (issueType === "tactile_paving_damaged") record.tactilePaving = false
  else if (issueType === "station_accessibility_issue" && record.status === "accessible") record.status = "partially_accessible"
}

function describeIssue(stationName: string, issue: LiveIssue): string {
  const what = issueLabel(issue.issueType)
  if (issue.simulated) return `Simulated for this demonstration: ${what} at ${stationName}.`
  const who = `${issue.reporters} rider${issue.reporters === 1 ? "" : "s"}${issue.confirmedByAdmin ? ", confirmed by an admin" : ""}`
  return issue.state === "active"
    ? `Live report: ${what} at ${stationName} (${who}, ${issue.minutesAgo} min ago) — routes avoid it for riders who need it.`
    : `Unverified report: ${what} at ${stationName} (1 rider, ${issue.minutesAgo} min ago) — ranked lower for riders who need it until confirmed.`
}

/**
 * The station records as they are right now: every active issue (and every simulated outage) switches off the facility
 * it concerns; unverified issues only add a warning. Returns new objects; the stored records are not changed.
 */
export function applyLiveStatus(
  records: AccessibilityRecord[],
  live: Map<string, LiveStationStatus>,
  simulated: Array<{ stationId: string; issue: string }> = [],
): AccessibilityRecord[] {
  const simulatedById = new Map<string, LiveIssue[]>()
  for (const o of simulated) {
    const list = simulatedById.get(o.stationId) ?? []
    list.push({ issueType: o.issue, state: "active", reporters: 0, confirmedByAdmin: false, minutesAgo: 0, simulated: true })
    simulatedById.set(o.stationId, list)
  }
  if (live.size === 0 && simulatedById.size === 0) return records
  return records.map((record) => {
    const issues = [...(live.get(record.stationId)?.issues ?? []), ...(simulatedById.get(record.stationId) ?? [])]
    if (issues.length === 0) return record
    const next: AccessibilityRecord = { ...record, liveIssues: issues, liveWarnings: issues.map((issue) => describeIssue(record.stationName, issue)) }
    for (const issue of issues) if (issue.state === "active") applyIssue(next, issue.issueType)
    return next
  })
}

// ── Main Service ────────────────────────────────────────────────────────────

export const accessibilityService = {
  async listStations(): Promise<AccessibilityRecord[]> {
    if (mongoose.connection.readyState === 1) {
      const stored = await oncePerPlan("stations", () => Accessibility.find().sort({ stationName: 1 }).lean<Array<AccessibilityRecord & { active?: boolean }>>().exec())
      // Phase 4 fix (B4) — a station an admin deactivated (active === false)
      // is excluded from the records this service hands out. Checked against
      // the raw (unfiltered) stored.length above, so "every station happens
      // to be deactivated" is never mistaken for "no data exists yet" and
      // silently replaced with the demo dataset.
      if (stored.length > 0) return stored.filter((s) => s.active !== false).map(normalizeRecord)
    }
    return DEMO_ACCESSIBILITY_DATA
  },

  async getStation(stationId: string): Promise<AccessibilityRecord | null> {
    if (mongoose.connection.readyState === 1) {
      const stored = await Accessibility.findOne({ stationId })
      if (stored) {
        // Phase 4 fix (B4) — a deactivated station is reported as not found
        // rather than falling through to a same-id demo record below, which
        // would silently resurrect data an admin explicitly turned off.
        return stored.active === false ? null : normalizeRecord(stored)
      }
    }
    return DEMO_ACCESSIBILITY_DATA.find((s) => s.stationId === stationId) ?? null
  },

  /**
   * Phase 4 fix (B4) — the set of stationIds an admin has explicitly
   * deactivated. `Accessibility.active` was written by
   * adminService.deactivateStation()/updateStation() but never read by
   * anything — grep-confirmed — so deactivating a station had no effect on
   * route generation despite the model's own doc-comment claiming it did.
   * multimodalService.generateRoutes() uses this to exclude deactivated
   * stations from its nearest-station lookups.
   */
  async getInactiveStationIds(): Promise<Set<string>> {
    if (mongoose.connection.readyState !== 1) return new Set()
    try {
      const inactive = await oncePerPlan("inactive-stations", () => Accessibility.find({ active: false }).select("stationId").lean().exec())
      return new Set(inactive.map((r) => r.stationId))
    } catch {
      return new Set()
    }
  },

  /**
   * Evaluates the accessibility of an entire route for the given profile.
   * Checks EVERY transit station/segment, calculates score, applies hard constraints.
   */
  async evaluateRoute(
    route: MultimodalRoute,
    profile: AccessibilityProfile | "fastest" | "cheapest" | "comfort",
    // Pass the station records in when evaluating many routes in a row, so the (database-backed)
    // list is loaded once per search instead of once per candidate route.
    preloadedRecords?: AccessibilityRecord[],
  ): Promise<AccessibilityEvaluation> {
    const records = preloadedRecords ?? (await this.listStations())
    const stations = extractTransitStations(route, records)

    let firstBlockReason: string | null = null
    const checkedStations = stations.map<CheckedAccessibilityStation>((record) => {
      const blockReason = getBlockReason(record, profile)
      if (blockReason && !firstBlockReason) firstBlockReason = blockReason
      return {
        stationId: record.stationId,
        stationName: record.stationName,
        status: record.status,
        warnings: stationWarnings(record, profile),
        hasLift: record.hasLift,
        hasEscalator: record.hasEscalator,
        stepFreeEntrance: record.stepFreeEntrance,
        stepFreePlatform: record.stepFreePlatform,
        accessibleToilet: record.accessibleToilet,
        verificationSource: record.verificationSource,
        ...(record.liveIssues?.length ? { liveIssues: record.liveIssues } : {}),
      }
    })

    const walkingBlockReason = getWalkingDistanceBlockReason(route, profile)
    const blockReason = firstBlockReason ?? walkingBlockReason

    const blocked = blockReason !== null
    // Completion-phase 2 fix (B6): the route-level list is the union of every
    // station's warnings, so a generic message ("Accessibility data is from the
    // synthetic demo dataset.", "Lift is unavailable.") appeared once per
    // station — twice on a typical two-station route. Per-station detail is
    // unchanged in checkedStations[].warnings; only the combined list is
    // de-duplicated, keeping first-seen order.
    const warnings = [...new Set([...checkedStations.flatMap((s) => s.warnings), ...walkingWarnings(route, profile)])]
    const status = combineStatus(checkedStations, blocked)

    // Calculate route-level profile-specific accessibility score
    const profileScore = calculateProfileAccessibilityScore(route, stations, profile)
    const accessibilityScore = blocked ? 0 : profileScore

    const dataSource = determineDataSource(stations)

    return {
      profile,
      status,
      blocked,
      summary: blocked
        ? `Route excluded: ${blockReason}`
        : status === "accessible"
          ? "All stations accessible according to the current dataset."
          : status === "unknown"
            ? "Accessibility information is incomplete for some stations."
            : "Partially accessible; review warnings before travel.",
      warnings,
      checkedStations,
      accessibilityScore,
      rejectionReason: blockReason,
      blockedReasonType: blocked ? (firstBlockReason ? "station" : "walking_distance") : undefined,
      dataSource,
    }
  },

  /**
   * Filters routes by hard accessibility constraints, keeping only feasible routes.
   * Blocked routes are NOT silently removed — the evaluation contains the rejection reason.
   */
  async filterRoutes<T extends MultimodalRoute>(routes: T[], profile: AccessibilityProfile | "fastest" | "cheapest" | "comfort") {
    return (await this.partitionRoutes(routes, profile)).feasible
  },

  /**
   * Completion-phase 2 fix (B3). Same evaluation as filterRoutes(), but the
   * excluded routes are RETURNED (with their evaluation, which carries the typed
   * rejection reason) instead of being dropped. The controller used to call
   * filterRoutes(), so when every candidate was excluded the API could only say
   * "no accessible route" — the reasons had already been thrown away, and the
   * page showed an unrelated "no combination connects them" explanation.
   */
  /** Each station's live issues from rider reports (no database: none). */
  async liveStatus(now = new Date()): Promise<Map<string, LiveStationStatus>> {
    if (mongoose.connection.readyState !== 1) return new Map()
    return oncePerPlan("live-stations", () => this.readLiveStatus(now))
  },

  async readLiveStatus(now: Date): Promise<Map<string, LiveStationStatus>> {
    try {
      const reports = await AccessibilityReport.find({
        status: { $in: ["pending", "confirmed"] },
        $or: [{ createdAt: { $gte: new Date(now.getTime() - REPORT_LIFETIME_MS) } }, { updatedAt: { $gte: new Date(now.getTime() - REPORT_LIFETIME_MS) } }],
      }).select("userId stationId stationName issueType status createdAt updatedAt").lean()
      return aggregateReports(reports.map((r) => ({ ...r, userId: String(r.userId) })) as ReportLike[], now)
    } catch {
      return new Map()
    }
  },

  async partitionRoutes<T extends MultimodalRoute>(
    routes: T[],
    profile: AccessibilityProfile | "fastest" | "cheapest" | "comfort",
    options: { simulateOutages?: Array<{ stationId: string; issue: string }> } = {},
  ) {
    // The records as they are right now: rider reports and any what-if outage applied (never stored).
    const records = applyLiveStatus(...(await Promise.all([this.listStations(), this.liveStatus()])), options.simulateOutages ?? [])
    const evaluated = await Promise.all(routes.map(async (route) => ({ route, evaluation: await this.evaluateRoute(route, profile, records) })))
    return {
      feasible: evaluated
        .filter(({ evaluation }) => !evaluation.blocked)
        .map(({ route, evaluation }) => ({ ...route, accessibility: evaluation })),
      excluded: evaluated.filter(({ evaluation }) => evaluation.blocked),
    }
  },

  /**
   * Submits a community accessibility report for a station.
   */
  async reportIssue(
    userId: string,
    input: { stationId: string; stationName: string; issueType: string; description: string },
  ) {
    if (mongoose.connection.readyState !== 1) {
      throw new AppError("Database is not connected. Configure MONGODB_URI to submit reports.", 503)
    }
    const report = await AccessibilityReport.create({
      userId,
      stationId: input.stationId,
      stationName: input.stationName,
      issueType: input.issueType,
      description: input.description,
      status: "pending",
    })
    // Tell the rider what their report does now.
    const issue = (await this.liveStatus()).get(input.stationId)?.issues.find((i) => i.issueType === input.issueType)
    const nextStep = input.issueType === "working_again"
      ? `Thanks — earlier reports of problems at ${input.stationName} are cleared, so routes can use it again.`
      : issue?.state === "active"
        ? `Confirmed by ${issue.reporters} riders: routes now avoid ${input.stationName} for riders who need the ${issueLabel(input.issueType).replace(/ (out of service|not working|blocked|unavailable|damaged)$/, "")} (for 24 hours, or until someone reports it working again).`
        : `Thanks — one more report from another rider within 6 hours, or an admin's confirmation, will make routes avoid ${input.stationName} for riders who need it.`
    return { report, liveState: issue?.state ?? null, nextStep }
  },

  /** Stations with a reported problem right now (for the "Live station status" list). */
  async liveStatusList(): Promise<LiveStationStatus[]> {
    return [...(await this.liveStatus()).values()].sort((a, b) => a.stationName.localeCompare(b.stationName))
  },

  /**
   * Lists recent community reports for a station.
   */
  async getReportsForStation(stationId: string) {
    if (mongoose.connection.readyState !== 1) return []
    return AccessibilityReport.find({ stationId }).sort({ createdAt: -1 }).limit(20)
  },

  /**
   * Keeps the stored accessibility records in step with the dataset in code, at every startup. It used to seed only an
   * EMPTY collection, so a database seeded once never received later stations — new stops then had no record at all,
   * and renamed stops stopped matching. Now:
   *  - a station/stop missing from the database is inserted;
   *  - a stored record an admin never touched is updated to the dataset (name, position, facilities, source), so real
   *    data (OpenStreetMap facts, the real BMTC stops) reaches the live site;
   *  - an untouched stored record whose station no longer exists is removed;
   *  - anything an admin created or edited (editedByAdmin) is left exactly as it is.
   */
  async syncDemoAccessibility(): Promise<{ inserted: number; updated: number; removed: number }> {
    const result = { inserted: 0, updated: 0, removed: 0 }
    if (mongoose.connection.readyState !== 1) return result
    try {
      const stored = await Accessibility.find().select("stationId editedByAdmin")
      const storedById = new Map(stored.map((record) => [record.stationId, record]))
      const datasetIds = new Set(DEMO_ACCESSIBILITY_DATA.map((record) => record.stationId))
      const fields = (record: AccessibilityRecord) => ({
        stationId: record.stationId,
        stationName: record.stationName,
        transportMode: record.transportMode,
        latitude: record.latitude,
        longitude: record.longitude,
        hasLift: record.hasLift,
        hasRamp: record.hasRamp,
        hasEscalator: record.hasEscalator,
        stairCount: record.stairCount,
        tactilePaving: record.tactilePaving,
        accessibleToilet: record.accessibleToilet,
        wheelchairAccessible: record.wheelchairAccessible,
        stepFreeEntrance: record.stepFreeEntrance,
        stepFreePlatform: record.stepFreePlatform,
        lastVerified: new Date(record.lastVerified),
        verificationSource: record.verificationSource,
        status: record.status,
        notes: record.notes,
      })
      const ops: Parameters<typeof Accessibility.bulkWrite>[0] = []
      for (const record of DEMO_ACCESSIBILITY_DATA) {
        const existing = storedById.get(record.stationId)
        if (!existing) {
          ops.push({ insertOne: { document: { ...fields(record), active: true, editedByAdmin: false } } })
          result.inserted++
        } else if (!existing.editedByAdmin) {
          ops.push({ updateOne: { filter: { stationId: record.stationId }, update: { $set: fields(record) } } })
          result.updated++
        }
      }
      for (const record of stored) {
        if (!datasetIds.has(record.stationId) && !record.editedByAdmin) {
          ops.push({ deleteOne: { filter: { stationId: record.stationId } } })
          result.removed++
        }
      }
      if (ops.length > 0) await Accessibility.bulkWrite(ops, { ordered: false })
      console.log(`✅ Accessibility records synced: ${result.inserted} inserted, ${result.updated} updated, ${result.removed} removed.`)
    } catch (err) {
      console.warn("⚠️ Could not sync accessibility data:", err)
    }
    return result
  },

  /** Kept for existing callers: now a full sync (see syncDemoAccessibility), returning the number of records. */
  async seedDemoAccessibilityIfEmpty(): Promise<number> {
    await this.syncDemoAccessibility()
    if (mongoose.connection.readyState !== 1) return 0
    return Accessibility.countDocuments()
  },
}
