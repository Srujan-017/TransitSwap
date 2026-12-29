// Phase 3 — Multimodal types (mirrors backend/src/types/multimodal.ts).
// Keep in sync when backend types change.

export type MultimodalMode = "walking" | "metro" | "bus" | "auto"

export interface SegmentLocation {
  name: string
  latitude: number
  longitude: number
  /** The place's official name in Kannada (metro stations and BMTC stops), shown when the app is in Kannada. */
  nameKn?: string
}

export interface TransitDetails {
  lineName: string
  lineColor: string
  stopCount: number
  stops: string[]
  // Minutes the rider should expect to wait at the stop before boarding,
  // from the line/route's own scheduled frequency — not a live GPS-tracked
  // arrival.
  waitMinutes: number
  // Route number riders look for on the bus itself (buses only).
  routeNumber?: string
  // Clock time the rider should expect to board, e.g. "8:42 AM". Only
  // present when a departure date/time was supplied with the request.
  estimatedBoardingTime?: string
  // The next couple of departures after estimatedBoardingTime (same rule).
  upcomingBoardingTimes?: string[]
  // The route's real terminus in this boarding direction (buses only) —
  // what to look for on the bus's own headboard.
  towards?: string
  routeId?: string
  /** Whole BMTC timetable only: other bus numbers that make this same ride, and whether BMTC gave no fare for it. */
  alsoBuses?: string[]
  fareEstimated?: true
  // Buses only: when the same bus reaches the stop where the rider gets off, and the headway at the time.
  estimatedArrivalTime?: string
  headwayMinutes?: number
  // Where each stop on the leg is (same order as `stops`), for "N stops left" while riding.
  stopPoints?: Array<{ name: string; latitude: number; longitude: number }>
  // Metro only: where the rider changes to another line, e.g. at Majestic to the Green Line, and about how long that takes.
  lineChanges?: Array<{ station: string; toLine: string; minutes?: number }>
  // The boarding / arrival times as ISO timestamps, for a live countdown.
  boardingAtIso?: string
  arrivalAtIso?: string
}

// One manoeuvre of a walking or auto leg: "Turn right onto 80 Feet Road".
export interface TurnStep {
  instruction: string
  distanceMeters: number
  durationSeconds: number
  type: string
  modifier?: string
  street?: string
  location: [number, number] // [longitude, latitude]
}

export interface RouteSegment {
  id: string
  mode: MultimodalMode
  from: SegmentLocation
  to: SegmentLocation
  distanceMeters: number
  durationSeconds: number
  estimatedFare: number
  instruction: string
  geometry: { type: "LineString"; coordinates: [number, number][] }
  transitDetails?: TransitDetails
  // Turn-by-turn steps for walking and auto legs, when the road router supplied them.
  steps?: TurnStep[]
  // Auto legs: an auto-rickshaw, an app cab or a wheelchair-accessible cab (set by the rider's profile).
  vehicle?: "auto" | "cab" | "accessible_cab"
  // Walking legs: no mapped footpath here (flyover, expressway), so the walk is an estimate — this says so.
  pathNote?: string
  // Walking and auto legs: the road service did not answer, so distance and time are worked out from the straight line.
  estimated?: true
}

export type RouteLabel = "FASTEST" | "CHEAPEST" | "MIN_WALKING" | "BALANCED"
export type CrowdLevel = "LOW" | "MEDIUM" | "HIGH"
// RIDER_ANSWER: the rider's own answer to "Are the buses crowded?", for this one search.
export type DataSource = "LIVE_USER_REPORT" | "RECENT_USER_REPORT" | "HISTORICAL_DATA" | "RIDER_ANSWER" | "DEMO_DATA" | "UNAVAILABLE" | "NOT_APPLICABLE"
export type AccessibilityStatus = "accessible" | "partially_accessible" | "not_accessible" | "unknown"

export interface WeatherImpact {
  available: boolean
  level: "low" | "medium" | "high" | "unavailable"
  walkingPenaltyPercent: number
  weatherFriendly: boolean
  summary: string
  warnings: string[]
  weather?: {
    temperatureC: number
    feelsLikeC: number
    condition: string
    rainMm: number
    windKph: number
    humidity: number
    observedAt: string
    source: "OpenWeatherMap" | "Demo Weather Data"
    isDemoData: boolean
  }
}

export interface AccessibilityEvaluation {
  profile: string
  status: AccessibilityStatus
  blocked: boolean
  summary: string
  warnings: string[]
  checkedStations: Array<{
    stationId: string
    stationName: string
    status: AccessibilityStatus
    warnings: string[]
    hasLift?: boolean | null
    hasEscalator?: boolean | null
    verificationSource?: string
    liveIssues?: Array<{ issueType: string; state: "active" | "unverified"; reporters: number; confirmedByAdmin: boolean; minutesAgo: number; simulated?: boolean }>
  }>
  accessibilityScore: number
  rejectionReason: string | null
  dataSource: string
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
  // Metro legs with real BMRCL data: riders an hour on the busiest stretch, which stretch, how full it is, and the day's curve.
  onboardRidersPerHour?: number
  busiestStretch?: string
  fullPercent?: number
  hourlyLoads?: number[]
}

export interface RouteCrowdSummary {
  level?: CrowdLevel
  source: DataSource
  summary: string
  legs?: LegCrowd[]
  stations: Array<{
    stationId: string
    stationName: string
    crowdLevel?: CrowdLevel
    source: DataSource
    confidence: number
    summary: string
  }>
}

export interface ReliabilityAnalysis {
  score: number
  level: "HIGH" | "MEDIUM" | "LOW"
  summary: string
  delayVarianceMinutes: number
  factors: string[]
}

export interface ConfidenceInterval {
  expectedArrivalMin: string
  expectedArrivalMax: string
  meanDurationMinutes: number
  lowerBoundMinutes: number
  upperBoundMinutes: number
  confidenceLevelPercent: number
  explanation: string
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
  overallRiskPercent: number
  riskLevel: "LOW" | "MEDIUM" | "HIGH"
  simulatedTrialsCount: number
  transfers: TransferRiskDetail[]
  summary: string
}

export interface DepartureSuggestion {
  recommendedDepartureOffsetMinutes: number
  suggestedDepartureTime: string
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

// What the rider is told about the weather (mirrors backend WeatherReport).
export type WeatherMode = "live" | "clear" | "rain" | "heavy_rain" | "heat"

// What the weather changed: the same trip planned in clear weather, compared (backend tripPlanner.ts).
export interface WeatherEffect {
  changed: boolean
  summary: string
  checked: string
  withoutWeather?: ComparedRoute
  withWeather?: ComparedRoute
}

export interface WeatherReport {
  available: boolean
  condition?: string
  temperatureC?: number
  feelsLikeC?: number
  rainMm?: number
  source?: "Open-Meteo" | "OpenWeatherMap" | "Open-Meteo (read by your browser)" | "Demo (selected by you)" | "Demo Weather Data"
  isDemo?: boolean
  forecastFor?: string // "2026-11-16T18:00" when this is the forecast for the chosen departure hour
  bad: boolean
  kind: "rain" | "heavy_rain" | "thunderstorm" | "heat" | null
  headline: string
  rule: string
  note?: string
}

// Why a route was chosen for an accessibility profile (mirrors backend ProfileFit).
export interface ProfileFit {
  profile: string
  rank: number // 1 = the best route for this rider
  isBest: boolean
  headline: string
  reasons: string[]
  tips: string[]
}

/** Travel Together: what the whole group pays for a route (tickets each; autos and cabs shared). */
export interface GroupFare {
  people: number
  total: number
  perPerson: number
  breakdown: string
}

/** Travel Together: who is in the group and the combined rules, each with who it is for. */
export interface GroupInfo {
  description: string
  people: number
  rules: Array<{ rule: string; for: string[] }>
}

export interface Traveller {
  profile: string
  count: number
}

/** What only the rider can know, for one search. Left out: the app predicts bus crowding, and books an accessible cab. */
export interface RiderAnswers {
  busCrowd?: "quiet" | "crowded"
  wheelchairFolds?: boolean
}

/** Monsoon mode: a flooding spot on a route (BBMP's known spot in rain, or a rider's live report). */
export interface FloodWarning {
  spotId: string
  name: string
  kind: "known_spot" | "rider_report"
  severity: "severe" | "moderate"
  segmentIndex: number
  mode: MultimodalMode
  source: string
}

export interface FloodMarker {
  id: string
  name: string
  latitude: number
  longitude: number
  radiusM: number
  kind: "known_spot" | "rider_report"
  severity: "severe" | "moderate"
}

/** Monsoon mode: what the rain (or riders' flood reports) changed for this trip. */
export interface MonsoonInfo {
  active: boolean
  raining: boolean
  avoided: Array<{ name: string; kind: "known_spot" | "rider_report"; source: string }>
  note?: string
  markers: FloodMarker[]
  summary: string
}

/** The real path of a walking or auto leg that first came as a straight line (POST /api/routes/leg-paths). */
export interface LegPath {
  geometry: RouteSegment["geometry"]
  steps?: TurnStep[]
}

/**
 * Why no route on the list uses the metro. "closed": it is shut when the trip starts. "closing": it shuts before the rider could
 * board. The other reasons come with a list of autos and cabs only.
 */
export interface NoMetro {
  reason: "closed" | "closing" | "crowd" | "walking" | "station" | "no_station" | "no_gain"
}

/** The metro is too full for this rider at the time asked for, and less full at this time near it. */
export interface QuieterTime {
  /** Local date and time, e.g. "2026-12-28T17:45:00". */
  leaveAtIso: string
  fullPercent: number
  nowPercent: number
}

/** What an option costs and saves against another. Below zero: it is cheaper, or takes longer. */
export interface TradeOff {
  extraFare: number
  savedMinutes: number
}

export interface MultimodalRoute {
  id: string
  label: RouteLabel
  labelDisplay: string
  labelColor: string
  segments: RouteSegment[]
  totalDistanceMeters: number
  totalDurationSeconds: number
  totalWalkingMeters: number
  totalFare: number
  transferCount: number
  modes: MultimodalMode[]
  summary: string
  isDemoData: true
  // When the journey starts (ISO); set only when a departure time was chosen.
  departureAt?: string
  /** Travel Together: the whole group's fare for this route. */
  groupFare?: GroupFare
  /** This is the ride by road just above it on the list, in this other vehicle. */
  sameRideBy?: NonNullable<RouteSegment["vehicle"]>
  /** That ride was by accessible cab: this one needs a wheelchair that folds and a rider who can move to a seat. */
  onlyIfWheelchairFolds?: true
  /** What this option costs and saves against the first one on the list (for a group: what they all pay). */
  tradeOff?: TradeOff
  /** By metro with heavy bags: the screen says what BMRCL allows. */
  bagRule?: true
  /** Monsoon mode: flooding spots this route passes. */
  floodWarnings?: FloodWarning[]
  weatherImpact?: WeatherImpact
  accessibility?: AccessibilityEvaluation
  crowd?: RouteCrowdSummary
  reliability?: ReliabilityAnalysis
  confidenceInterval?: ConfidenceInterval
  missedConnectionRisk?: MissedConnectionRisk
  departureSuggestion?: DepartureSuggestion
  lastMileOptions?: LastMileOption[]
  whyRecommended?: string[]
  // Set for accessibility profiles only.
  profileFit?: ProfileFit
  // How the ranking score was built (weight x normalised value per feature), the rank it would have without the
  // rider's history, and — on the first route — why it beat the second.
  scoreBreakdown?: Array<{ feature: string; weight: number; value: number; contribution: number }>
  defaultRank?: number
  whyFirst?: string[]
  // How the profile shaped this route: walking pace, change buffer, seat likelihood, station facts.
  profileInsights?: { walkSpeedMps: number; transferBufferMin: number; seatLikely?: boolean; seatReason?: string; stationFacts?: string[] }
  transitDnaScore?: number
  // Problem 23 — honest personalization status: true only when a trained
  // per-user TransitDNA (Pairwise Logistic Regression) model was actually used
  // to rank this route, not merely because a profile/preferences were set.
  isPersonalized?: boolean
  // Problem 9 — relative (0-100) sustainability score. NOT a real emissions estimate.
  sustainabilityScore?: number
  sustainabilitySummary?: string
}

// Problem 11 — Nearby Transit
export interface NearbyTransitStation {
  stationId: string
  stationName: string
  transportMode: "metro" | "bus"
  latitude: number
  longitude: number
  distanceMeters: number
  estimatedWalkingMinutes: number
  accessibility:
    | {
        status: string
        hasLift: boolean | null
        hasRamp: boolean | null
      }
    | "unknown"
  crowd:
    | {
        level?: CrowdLevel
        source: string
      }
    | "unavailable"
}

// A candidate route the engine excluded for the rider's profile, with the typed
// reason (mirrors backend ExcludedRouteSummary).
export type ExclusionReasonType = "station" | "walking_distance" | "crowd" | "mode" | "service_hours"

export interface ExcludedRoute {
  summary: string
  durationMinutes: number
  walkingMeters: number
  reasonType: ExclusionReasonType
  reason: string
}

// The same trip planned for every profile (POST /routes/multimodal/compare-profiles).
export interface ComparedRoute {
  durationMinutes: number
  fare: number
  walkingMeters: number
  transfers: number
  crowdLevel?: CrowdLevel
  legs: string[]
}

// ── Swap Now (5-day plan, phase 3) ─────────────────────────────────────────────
export type SwapReason = "bus_no_show" | "too_crowded" | "raining" | "lift_broken" | "road_flooded" | "running_late" | "missed_stop"

export interface SwapContext {
  busRouteId?: string
  busNumber?: string
  stationId?: string
  stationName?: string
  current?: ComparedRoute
}

export interface SwapInfo {
  reason: SwapReason
  /** What the re-plan did about the problem. */
  applied: string
  before?: ComparedRoute
  after?: ComparedRoute
  summary: string
}

/** One problem a planned route was tested against, and what the rider would do (POST /api/routes/fail-safe). */
export interface PlanB {
  kind: "bus_no_show" | "lift_broken" | "heavy_rain"
  /** The leg where the problem happens; for rain, the first leg. */
  legIndex: number
  routeNumber?: string
  stationName?: string
  /** When the rider should stop waiting and act. */
  decideAtIso?: string
  action: "wait_next" | "switch" | "none"
  nextBusAtIso?: string
  arriveAtIso?: string
  /** Compared with the original arrival; negative when Plan B is earlier. */
  extraMinutes?: number
  extraFare?: number
  survives: boolean
  /** Heavy rain: the plan for rain is the route the rider already has. */
  sameRoute?: true
  route?: MultimodalRoute
}

export interface FailSafeReport { tested: number; survived: number; withinMinutes: number; plans: PlanB[] }

export interface ProfileComparisonRow {
  profile: string
  label: string
  best?: ComparedRoute
  optionsCount: number
  excludedCount: number
  excludedByReason: Partial<Record<ExclusionReasonType, number>>
  rules: string[]
  differsFromStandard: string[]
  error?: string
}

export interface ProfileComparison {
  rows: ProfileComparisonRow[]
  distinctBestRoutes: number
}

export interface NearbyTransitResponse {
  metro: NearbyTransitStation | null
  bus: NearbyTransitStation | null
}

