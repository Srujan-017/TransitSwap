import type { AccessibilityProfile } from "./index"
import type { MultimodalRoute, RouteSegment } from "./multimodal"

export type AccessibilityStatus = "accessible" | "partially_accessible" | "not_accessible" | "unknown"
export type CrowdLevel = "LOW" | "MEDIUM" | "HIGH"
// Why a candidate route was ruled out for a rider's profile.
//   station: a station on it fails the profile's access rule; walking_distance: too much walking;
//   crowd: a crowded leg; mode: a mode not suitable for the profile (e.g. a bus for a wheelchair user);
//   service_hours: the metro is not running at that time.
export type ExclusionReasonType = "station" | "walking_distance" | "crowd" | "mode" | "service_hours"

// The result of choosing a route for an accessibility profile: why this route, in plain language.
export interface ProfileFit {
  profile: string
  rank: number // 1 = the best route for this rider
  isBest: boolean
  headline: string // "Best for a wheelchair user" / "Also suitable (option 2)"
  reasons: string[]
  tips: string[]
}
// RIDER_ANSWER: the rider's own answer to "Are the buses crowded?", for this one search.
export type DataSource = "LIVE_USER_REPORT" | "RECENT_USER_REPORT" | "HISTORICAL_DATA" | "RIDER_ANSWER" | "DEMO_DATA" | "UNAVAILABLE" | "NOT_APPLICABLE"
export type WeatherImpactLevel = "low" | "medium" | "high" | "unavailable"

export interface WeatherData {
  temperatureC: number
  feelsLikeC: number
  condition: string
  rainMm: number
  windKph: number
  humidity: number
  observedAt: string
  source: "Open-Meteo" | "OpenWeatherMap" | "Open-Meteo (read by your browser)" | "Demo (selected by you)" | "Demo Weather Data"
  isDemoData: boolean
  // WMO weather code (Open-Meteo / demo conditions).
  weatherCode?: number
  // Set when this is the forecast for the chosen departure hour ("2026-11-16T18:00", city local time)
  // rather than the current conditions.
  forecastFor?: string
}

export interface WeatherImpact {
  available: boolean
  level: WeatherImpactLevel
  walkingPenaltyPercent: number
  weatherFriendly: boolean
  summary: string
  warnings: string[]
  weather?: WeatherData
}

export interface AccessibilityRecord {
  stationId: string
  stationName: string
  transportMode: "metro" | "bus"
  latitude: number | null
  longitude: number | null
  hasLift: boolean | null
  hasRamp: boolean | null
  hasEscalator: boolean | null
  stairCount: number | null
  tactilePaving: boolean | null
  accessibleToilet: boolean | null
  wheelchairAccessible: boolean | null
  stepFreeEntrance: boolean | null
  stepFreePlatform: boolean | null
  lastVerified: string
  // "no_record_found" — Phase 4 fix (B5): synthesized in-memory for a transit
  // station that appears in a route but has no accessibility record at all
  // (as opposed to "synthetic_demo", which means a demo record DOES exist).
  // Never persisted; accessibilityService.extractTransitStations() creates
  // this on the fly so such a station is never silently dropped from
  // scoring, warnings, or checkedStations.
  /** Set when rider reports (or a simulated outage) changed this record for the current search (phase 4). */
  liveIssues?: LiveIssue[]
  liveWarnings?: string[]
  verificationSource: "synthetic_demo" | "field_survey" | "community_report" | "transit_authority" | "external_dataset" | "Demo Accessibility Dataset" | "Surveyed Dataset" | "User Report" | "no_record_found"
  status: AccessibilityStatus
  notes: string | null
  // Problem 23 — optional so existing DEMO_ACCESSIBILITY_DATA entries don't need
  // updating; absent/undefined is treated as active.
  active?: boolean
}

export interface CheckedAccessibilityStation {
  stationId: string
  stationName: string
  status: AccessibilityStatus
  warnings: string[]
  // The facilities the profile rules check (phase 3); null = not recorded.
  hasLift?: boolean | null
  hasEscalator?: boolean | null
  stepFreeEntrance?: boolean | null
  stepFreePlatform?: boolean | null
  accessibleToilet?: boolean | null
  verificationSource?: string
  /** Rider reports (or a simulated outage) affecting this station right now (phase 4). */
  liveIssues?: LiveIssue[]
}

/** One reported problem at a station, as the live status sees it. */
export interface LiveIssue {
  issueType: string
  /** active: confirmed by an admin, or reported by 2+ different riders within 6 h; unverified: one rider so far. */
  state: "active" | "unverified"
  reporters: number
  confirmedByAdmin: boolean
  minutesAgo: number
  simulated?: boolean
}

export interface LiveStationStatus {
  stationId: string
  stationName: string
  issues: LiveIssue[]
}

export interface AccessibilityEvaluation {
  profile: AccessibilityProfile | "fastest" | "cheapest" | "comfort"
  status: AccessibilityStatus
  blocked: boolean
  summary: string
  warnings: string[]
  checkedStations: CheckedAccessibilityStation[]
  accessibilityScore: number // 0-100, transparent composite score
  rejectionReason: string | null // explains why a route was rejected if blocked
  // Distinguishes WHY a route was blocked, for the frontend to pick the right
  // icon/copy without parsing rejectionReason text. Optional — existing
  // station-based rejections predate this field and simply omit it.
  blockedReasonType?: ExclusionReasonType
  // "no_data" — Phase 4 fix (B5): every transit station on this route has no
  // accessibility record at all (distinct from "mixed", which means multiple
  // real sources are blended; "no_data" means there is no real source).
  dataSource: "synthetic_demo" | "field_survey" | "community_report" | "transit_authority" | "external_dataset" | "mixed" | "no_data"
}

// Completion-phase 2 (B3) — a candidate route the engine EXCLUDED for the
// rider's profile, with the typed reason. Returned alongside (or, when nothing
// is left, instead of) the recommended routes so a rider is told which routes
// existed and why each was ruled out, not just that "no route was found".
export interface ExcludedRouteSummary {
  summary: string
  durationMinutes: number
  walkingMeters: number
  reasonType: NonNullable<AccessibilityEvaluation["blockedReasonType"]>
  reason: string
}

export interface CrowdStationEstimate {
  stationId: string
  stationName: string
  crowdLevel?: CrowdLevel
  source: DataSource
  confidence: number
  summary: string
}

// Crowd on one metro or bus leg: the worse of boarding and getting off (and, for a bus,
// the crowd on board that route at that hour), at the time the rider reaches the leg.
export interface LegCrowd {
  segmentId: string
  mode: "metro" | "bus"
  label: string // line name, or "Bus 5"
  from: string
  to: string
  level?: CrowdLevel
  source: DataSource
  boardLevel?: CrowdLevel
  alightLevel?: CrowdLevel
  onboardLevel?: CrowdLevel
  /** Metro legs with real data: riders an hour on the busiest stretch of the ride, and which stretch that is. */
  onboardRidersPerHour?: number
  busiestStretch?: string
  /** Metro legs with real data: how full the train is on that stretch, in percent of its comfortable capacity. */
  fullPercent?: number
  /** Metro legs with real data: train load (0..1) on this ride for every hour of the day type, for the day's curve. */
  hourlyLoads?: number[]
}

export interface RouteCrowdSummary {
  level?: CrowdLevel
  source: DataSource
  summary: string
  stations: CrowdStationEstimate[]
  // Per metro/bus leg; the route's level is the most crowded leg.
  legs?: LegCrowd[]
}

/** One feature's share of a route's ranking score: weight x normalised value (phase 6). */
export interface ScoreContribution {
  feature: string
  weight: number
  value: number
  contribution: number
}

export interface ReliabilityAnalysis {
  score: number // 0 - 100
  level: "HIGH" | "MEDIUM" | "LOW"
  summary: string
  delayVarianceMinutes: number
  factors: string[]
}

export interface ConfidenceInterval {
  expectedArrivalMin: string // e.g. "8:57 AM"
  expectedArrivalMax: string // e.g. "9:03 AM"
  meanDurationMinutes: number
  lowerBoundMinutes: number
  upperBoundMinutes: number
  confidenceLevelPercent: number // e.g. 90; 0 when isDataDriven is false — not a real percentage
  explanation: string
  // Problem 2 fix — true only when this interval was computed from sufficient
  // historical JourneyObservation data. False means it's a rule-of-thumb demo
  // fallback and must not be presented as a genuine confidence interval.
  isDataDriven: boolean
}

export interface TransferRiskDetail {
  fromSegmentMode: string
  toSegmentMode: string
  transferStation: string
  scheduledBufferMinutes: number
  estimatedRiskPercent: number
  riskLevel: "LOW" | "MEDIUM" | "HIGH"
  explanation: string
}

export interface MissedConnectionRisk {
  overallRiskPercent: number // 0 - 100
  riskLevel: "LOW" | "MEDIUM" | "HIGH"
  simulatedTrialsCount: number // e.g. 500 Monte Carlo runs
  transfers: TransferRiskDetail[]
  summary: string
}

export interface DepartureSuggestion {
  recommendedDepartureOffsetMinutes: number // e.g. -10 for 10 min earlier
  suggestedDepartureTime: string // e.g. "8:05 AM"
  expectedArrival: string
  reason: string
  reliabilityGainPercent: number
}

export interface LastMileOption {
  mode: "walk" | "auto" | "bike"
  distanceMeters: number
  durationSeconds: number
  estimatedFare: number
  comfortScore: number
  isRecommended: boolean
  instruction: string
}

export interface EnrichedRoute extends MultimodalRoute {
  /** How the ranking score was built, feature by feature (phase 6). */
  scoreBreakdown?: ScoreContribution[]
  /** Rank this route would have under the profile's default weights (no personal history). */
  defaultRank?: number
  /** On the first route: in plain words, why it is first for this rider. */
  whyFirst?: string[]
  /** On every other route, against the first: what more it costs (Rs) and how many minutes it saves; below zero the other way round. */
  tradeOff?: { extraFare: number; savedMinutes: number }
  weatherImpact?: WeatherImpact
  accessibility?: AccessibilityEvaluation
  crowd?: RouteCrowdSummary
  reliability?: ReliabilityAnalysis
  confidenceInterval?: ConfidenceInterval
  missedConnectionRisk?: MissedConnectionRisk
  departureSuggestion?: DepartureSuggestion
  lastMileOptions?: LastMileOption[]
  whyRecommended?: string[]
  // Set for accessibility profiles: why this route suits the rider, and whether it is the best one.
  profileFit?: ProfileFit
  transitDnaScore?: number
  // Problem 23 — honest personalization status: true only when a trained
  // per-user TransitDNA (Pairwise Logistic Regression) model was actually used
  // to rank this route.
  isPersonalized?: boolean
  // Problem 9 — relative (0-100) sustainability score, NOT a real emissions estimate.
  sustainabilityScore?: number
  sustainabilitySummary?: string
}

export interface RouteSnapshot {
  routeId: string
  label: string
  summary: string
  segments: RouteSegment[]
  totalDistanceMeters: number
  totalDurationSeconds: number
  totalWalkingMeters: number
  totalFare: number
  transferCount: number
  modes: string[]
  weatherImpact?: WeatherImpact
  accessibility?: AccessibilityEvaluation
  crowd?: RouteCrowdSummary
  reliability?: ReliabilityAnalysis
  confidenceInterval?: ConfidenceInterval
  missedConnectionRisk?: MissedConnectionRisk
  whyRecommended?: string[]
  sustainabilityScore?: number
  sustainabilitySummary?: string
}

