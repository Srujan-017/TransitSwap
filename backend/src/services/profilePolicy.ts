import type { MultimodalRoute, RouteSegment } from "../types/multimodal"
import type { CheckedAccessibilityStation, CrowdLevel, ExclusionReasonType, ProfileFit, RouteCrowdSummary } from "../types/intelligence"
import { METRO_LINES, METRO_STATIONS } from "../data/transitData"
import { metroOnboardCrowd } from "../data/crowdData"

/**
 * Travel rules for riders with accessibility needs — the single place they live.
 *
 * Wheelchair users, seniors, pregnant riders, stroller users, riders with heavy luggage and
 * riders with reduced mobility each get ONE best route chosen by these rules, not a ranked
 * list of everything. The rules (agreed with the project owner, Nov 2026):
 *   - autos and metro come first; autos cover the first and last mile instead of long walks;
 *   - walking is capped (per leg and in total) — a wheelchair rider rolls essentially nowhere;
 *   - a HIGH-crowd metro leg is never suggested;
 *   - buses: never for wheelchair / pregnant / stroller; for the others only when the bus is
 *     LOW crowd, and always ranked below metro and auto;
 *   - a door-to-door auto always exists inside Bengaluru, so there is always an answer.
 * The numeric limits (walking caps, metro hours) are design assumptions, not clinically
 * validated figures, and are listed in FEATURE_UPGRADE_PLAN.md §3.
 */

export const POLICY_PROFILES = ["wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"] as const
export type PolicyProfile = (typeof POLICY_PROFILES)[number]

export function isPolicyProfile(profile: unknown): profile is PolicyProfile {
  return typeof profile === "string" && (POLICY_PROFILES as readonly string[]).includes(profile)
}

export interface ProfilePolicy {
  profile: PolicyProfile
  /** How the rider is addressed in explanations: "a wheelchair user". */
  noun: string
  label: string
  /** Walking/rolling cap for one leg, and for the whole route, in metres. */
  maxWalkLegM: number
  maxWalkTotalM: number
  /** "never": no bus leg at all. "lowCrowdOnly": a bus leg is allowed only when its crowd is LOW. */
  bus: "never" | "lowCrowdOnly"
  /** True when a door-to-door auto is as good a first choice as a metro journey (heavy luggage). */
  autoIsFirstChoice: boolean
  /**
   * True when LOW crowd is preferred over MEDIUM in the ordering (pregnant, stroller, senior: standing
   * in a packed carriage is the problem). For the others only HIGH matters, and HIGH is excluded anyway.
   */
  preferLowCrowd: boolean
  /** Wheelchair riders are told the auto is an accessible cab. */
  autoLabel: string
  // ── Judge-demo plan, phase 3: what makes each profile genuinely different ──
  /** Walking pace used for this rider's walking legs (standard 1.3 m/s). Older-adult studies report 0.8-0.9 m/s means. */
  walkSpeedMps: number
  /** Extra minutes allowed at every change of vehicle (moving through a station, waiting for lifts). */
  transferBufferMin: number
  /**
   * What every metro station on the route must offer:
   *  step_free: a lift and step-free entrance and platform (wheelchair);
   *  lift: a lift — strollers should not ride escalators (MTR, KONE, Singapore BCA safety guidance);
   *  lift_or_escalator: no stairs-only station;
   *  lift_preferred: a lift; a station with only an escalator is a last resort.
   */
  stationNeed: "step_free" | "lift" | "lift_or_escalator" | "lift_preferred"
  /** A MEDIUM-crowd metro option is ruled out whenever a LOW-crowd metro option exists (standing in a busy carriage). */
  avoidMediumWhenLowExists: boolean
  /** Prefers to board where a seat is likely: where the line starts, or where trains arrive not full (BMRCL data). */
  prefersSeat: boolean
  /** Changing lines at an interchange (Majestic, RV Road) counts double. */
  avoidsInterchanges: boolean
  /** The vehicle for the first and last mile: an auto-rickshaw, an app cab, or a wheelchair-accessible cab. */
  firstLastMile: "auto" | "cab" | "accessible_cab"
  /** Use the cab only for legs at least this long (metres); shorter legs stay autos. */
  cabFromM: number
}

// Assumed fares (no official tariff exists for app cabs or accessible cabs): an app cab about Rs 60 + Rs 20/km; a
// wheelchair-accessible cab about Rs 100 + Rs 22/km, booked about 15 minutes ahead. Shown as assumptions in the app.
export const CAB_FARE = { base: 60, perKm: 20 }
export const ACCESSIBLE_CAB_FARE = { base: 100, perKm: 22, bookingWaitMin: 15 }
export const STANDARD_WALK_SPEED_MPS = 1.3

export const PROFILE_POLICIES: Record<PolicyProfile, ProfilePolicy> = {
  wheelchair: { profile: "wheelchair", noun: "a wheelchair user", label: "Wheelchair", maxWalkLegM: 150, maxWalkTotalM: 300, bus: "never", autoIsFirstChoice: false, preferLowCrowd: false, autoLabel: "accessible cab",
    walkSpeedMps: 1.0, transferBufferMin: 5, stationNeed: "step_free", avoidMediumWhenLowExists: false, prefersSeat: false, avoidsInterchanges: true, firstLastMile: "accessible_cab", cabFromM: 0 },
  senior: { profile: "senior", noun: "a senior traveller", label: "Senior", maxWalkLegM: 300, maxWalkTotalM: 500, bus: "lowCrowdOnly", autoIsFirstChoice: false, preferLowCrowd: true, autoLabel: "auto",
    walkSpeedMps: 0.9, transferBufferMin: 3, stationNeed: "lift_or_escalator", avoidMediumWhenLowExists: false, prefersSeat: true, avoidsInterchanges: false, firstLastMile: "auto", cabFromM: 0 },
  pregnant: { profile: "pregnant", noun: "a pregnant rider", label: "Pregnant", maxWalkLegM: 300, maxWalkTotalM: 500, bus: "never", autoIsFirstChoice: false, preferLowCrowd: true, autoLabel: "auto",
    walkSpeedMps: 1.0, transferBufferMin: 2, stationNeed: "lift_or_escalator", avoidMediumWhenLowExists: true, prefersSeat: true, avoidsInterchanges: false, firstLastMile: "cab", cabFromM: 3000 },
  stroller: { profile: "stroller", noun: "a rider with a stroller", label: "Stroller", maxWalkLegM: 300, maxWalkTotalM: 500, bus: "never", autoIsFirstChoice: false, preferLowCrowd: true, autoLabel: "auto",
    walkSpeedMps: 1.1, transferBufferMin: 3, stationNeed: "lift", avoidMediumWhenLowExists: true, prefersSeat: false, avoidsInterchanges: true, firstLastMile: "auto", cabFromM: 0 },
  luggage: { profile: "luggage", noun: "a rider with heavy luggage", label: "Heavy luggage", maxWalkLegM: 300, maxWalkTotalM: 400, bus: "lowCrowdOnly", autoIsFirstChoice: true, preferLowCrowd: false, autoLabel: "cab",
    walkSpeedMps: 1.0, transferBufferMin: 3, stationNeed: "lift_or_escalator", avoidMediumWhenLowExists: false, prefersSeat: false, avoidsInterchanges: true, firstLastMile: "cab", cabFromM: 0 },
  reduced_mobility: { profile: "reduced_mobility", noun: "a rider with reduced mobility", label: "Reduced mobility", maxWalkLegM: 300, maxWalkTotalM: 400, bus: "lowCrowdOnly", autoIsFirstChoice: false, preferLowCrowd: false, autoLabel: "auto",
    walkSpeedMps: 0.8, transferBufferMin: 4, stationNeed: "lift_preferred", avoidMediumWhenLowExists: false, prefersSeat: true, avoidsInterchanges: false, firstLastMile: "auto", cabFromM: 0 },
}

// Namma Metro service hours — a synthetic assumption (about 05:00 to 23:00).
export const METRO_FIRST_MINUTE = 5 * 60
export const METRO_LAST_MINUTE = 23 * 60

const CROWD_RANK: Record<CrowdLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }

/** Why a route with this much walking is refused, in the one sentence used wherever that is checked. */
export function tooMuchWalking(totalMeters: number, policy: Pick<ProfilePolicy, "maxWalkTotalM" | "noun">): string {
  return `This route has ${Math.round(totalMeters)} m of walking, over the ${policy.maxWalkTotalM} m limit for ${policy.noun}.`
}

export interface PolicyVerdict {
  blocked: boolean
  reasonType?: ExclusionReasonType
  reason?: string
}

function legLevel(crowd: RouteCrowdSummary | undefined, segment: RouteSegment): CrowdLevel | undefined {
  return crowd?.legs?.find((leg) => leg.segmentId === segment.id)?.level
}

/** Whether a train can be boarded at this time (the metro runs from about 05:00 to 23:00). */
export function metroOpenAt(date: Date): boolean {
  const minute = date.getHours() * 60 + date.getMinutes()
  return minute >= METRO_FIRST_MINUTE && minute < METRO_LAST_MINUTE
}

/**
 * Applies the profile rules that need crowd and time of day (the station and walking-distance
 * rules in accessibilityService run first). Returns the first rule the route breaks.
 */
export function evaluatePolicy(
  route: MultimodalRoute,
  crowd: RouteCrowdSummary | undefined,
  travelTime: Date,
  policy: ProfilePolicy,
): PolicyVerdict {
  // 1. Buses.
  for (const segment of route.segments) {
    if (segment.mode !== "bus") continue
    const label = segment.transitDetails?.routeNumber ? `Bus ${segment.transitDetails.routeNumber}` : "A bus"
    if (policy.bus === "never") {
      return { blocked: true, reasonType: "mode", reason: `${label} is not suggested for ${policy.noun}: buses are avoided for this profile (autos and metro only).` }
    }
    const leg = crowd?.legs?.find((l) => l.segmentId === segment.id)
    if (leg?.level === "HIGH" && leg.source === "RIDER_ANSWER") {
      return { blocked: true, reasonType: "crowd", reason: `You said the buses are crowded. ${label} is only suggested for ${policy.noun} when it is not.` }
    }
    const level = leg?.level
    if (level !== "LOW") {
      return { blocked: true, reasonType: "crowd", reason: `${label} is ${level ?? "of unknown"} crowd; buses are only suggested for ${policy.noun} when they are not crowded.` }
    }
  }

  // 2. Walking: no single leg, and not the whole route, above the profile's caps.
  const walks = route.segments.filter((segment) => segment.mode === "walking")
  const longest = walks.reduce((max, segment) => Math.max(max, segment.distanceMeters), 0)
  const total = walks.reduce((sum, segment) => sum + segment.distanceMeters, 0)
  if (longest > policy.maxWalkLegM) {
    return { blocked: true, reasonType: "walking_distance", reason: `One walk is ${Math.round(longest)} m, over the ${policy.maxWalkLegM} m limit for ${policy.noun} (an auto should cover that stretch).` }
  }
  if (total > policy.maxWalkTotalM) {
    return { blocked: true, reasonType: "walking_distance", reason: tooMuchWalking(total, policy) }
  }

  // 3. Crowded metro legs are never suggested.
  for (const segment of route.segments) {
    if (segment.mode !== "metro") continue
    if (legLevel(crowd, segment) === "HIGH") {
      return { blocked: true, reasonType: "crowd", reason: `The metro leg ${segment.from.name} → ${segment.to.name} is HIGH crowd at that time, which is avoided for ${policy.noun}.` }
    }
  }

  // 4. Metro only runs about 05:00-23:00.
  let elapsedSeconds = 0
  for (const segment of route.segments) {
    if (segment.mode === "metro") {
      if (!metroOpenAt(new Date(travelTime.getTime() + elapsedSeconds * 1000))) {
        return { blocked: true, reasonType: "service_hours", reason: "The metro is not running at that time (service is about 05:00 to 23:00)." }
      }
    }
    elapsedSeconds += segment.durationSeconds
  }

  return { blocked: false }
}

// ── Choosing the best route ───────────────────────────────────────────────────

function metroBusLegs(route: MultimodalRoute): RouteSegment[] {
  return route.segments.filter((segment) => segment.mode === "metro" || segment.mode === "bus")
}

/** Changes between metro/bus legs; autos and walks at the ends are not counted as changes. */
function transitChanges(route: MultimodalRoute): number {
  const legs = metroBusLegs(route)
  let changes = 0
  for (let i = 1; i < legs.length; i++) if (legs[i].mode !== legs[i - 1].mode || legs[i].from.name !== legs[i - 1].to.name) changes++
  return changes
}

/**
 * 0: metro-based (or a short walk-only trip); 1: door-to-door auto (0 too for heavy luggage,
 * where an auto is often the best choice); 2: involves a bus (always below metro and auto).
 */
export function suitabilityTier(route: MultimodalRoute, policy: ProfilePolicy): number {
  const legs = metroBusLegs(route)
  if (legs.some((segment) => segment.mode === "bus")) return policy.autoIsFirstChoice ? 1 : 2
  if (legs.length === 0) {
    const hasAuto = route.segments.some((segment) => segment.mode === "auto")
    return hasAuto && !policy.autoIsFirstChoice ? 1 : 0
  }
  return 0
}

// What a minute of travel time is worth when weighing it against fare: Rs 2 a minute (about Rs 120 an hour).
export const VALUE_OF_TIME_RS_PER_MIN = 2

/**
 * Lower sorts first: tier, crowd (where it matters), changes, walking, then cost. Cost weighs fare and
 * time together — fare plus Rs 2 per minute — so a route is not chosen just for being two minutes
 * faster at three times the fare. Heavy luggage keeps "quickest first": an auto is meant to win there.
 */
export interface FitExtras {
  /** True when the rider is likely to get a seat on the first metro leg (see seatLikelihood). */
  seatLikely: boolean
  /** Stations whose needed facilities are not recorded (unknown) or only partly met (escalator but no lift). */
  stationPenalty: number
}

/** Metro line changes inside metro legs (e.g. Green -> Yellow at RV Road), which transitChanges() does not see. */
function interchangeCount(route: MultimodalRoute): number {
  return route.segments.reduce((n, s) => n + (s.mode === "metro" ? (s.transitDetails?.lineChanges?.length ?? 0) : 0), 0)
}

export function fitKey(route: MultimodalRoute, crowdLevel: CrowdLevel | undefined, policy: ProfilePolicy, extras: FitExtras = { seatLikely: true, stationPenalty: 0 }): number[] {
  const minutes = route.totalDurationSeconds / 60
  const cost = policy.autoIsFirstChoice
    ? [Math.round(route.totalDurationSeconds), route.totalFare]
    : [Math.round(route.totalFare + minutes * VALUE_OF_TIME_RS_PER_MIN)]
  const hasMetro = route.segments.some((segment) => segment.mode === "metro")
  return [
    suitabilityTier(route, policy),
    policy.preferLowCrowd ? CROWD_RANK[crowdLevel ?? "LOW"] : 0,
    policy.prefersSeat && hasMetro && !extras.seatLikely ? 1 : 0,
    (transitChanges(route) + interchangeCount(route)) * (policy.avoidsInterchanges ? 2 : 1),
    extras.stationPenalty,
    Math.round(route.totalWalkingMeters / 50),
    ...cost,
  ]
}

// ── Phase 3 helpers: timing, vehicles, stations, seats ────────────────────────

function rideKeyOf(segment: RouteSegment): string {
  if (segment.mode === "bus") return `bus:${segment.transitDetails?.routeId ?? segment.transitDetails?.routeNumber ?? ""}`
  if (segment.mode === "metro") return `metro:${segment.transitDetails?.lineName?.split(" + ")[0] ?? ""}`
  return segment.mode
}

/**
 * The same route as this rider would travel it: walking legs at the profile's own pace, extra minutes at every change of
 * vehicle, and the first/last mile by the profile's vehicle (an app cab or a wheelchair-accessible cab, with its
 * assumed fare and booking wait). Returns a copy; totals are recomputed.
 */
export function applyProfileTiming<T extends MultimodalRoute>(route: T, policy: ProfilePolicy): T {
  let previousRide: string | null = null
  const segments = route.segments.map((original) => {
    const segment: RouteSegment = { ...original, ...(original.transitDetails ? { transitDetails: { ...original.transitDetails } } : {}) }
    if (segment.mode === "walking") {
      segment.durationSeconds = Math.round(segment.durationSeconds * (STANDARD_WALK_SPEED_MPS / policy.walkSpeedMps))
    }
    if (segment.mode === "auto") {
      const useCab = policy.firstLastMile !== "auto" && segment.distanceMeters >= policy.cabFromM
      if (useCab) {
        const tariff = policy.firstLastMile === "accessible_cab" ? ACCESSIBLE_CAB_FARE : CAB_FARE
        segment.estimatedFare = Math.round(tariff.base + (segment.distanceMeters / 1000) * tariff.perKm)
        if (policy.firstLastMile === "accessible_cab") segment.durationSeconds += ACCESSIBLE_CAB_FARE.bookingWaitMin * 60
        segment.vehicle = policy.firstLastMile
        const label = policy.firstLastMile === "accessible_cab" ? "Take an accessible cab" : "Take a cab"
        segment.instruction = segment.instruction.replace(/^Take (an )?[Aa]uto/, label)
      } else {
        segment.vehicle = "auto"
      }
    }
    if (segment.mode !== "walking") {
      const key = rideKeyOf(segment)
      const changes = (previousRide !== null && key !== previousRide ? 1 : 0) + (segment.mode === "metro" ? (segment.transitDetails?.lineChanges?.length ?? 0) : 0)
      if (changes > 0) segment.durationSeconds += changes * policy.transferBufferMin * 60
      previousRide = key
    }
    return segment
  })
  return {
    ...route,
    segments,
    totalDurationSeconds: segments.reduce((sum, segment) => sum + segment.durationSeconds, 0),
    totalFare: segments.reduce((sum, segment) => sum + segment.estimatedFare, 0),
  }
}

export interface StationNeedVerdict {
  blocked: boolean
  reason?: string
  /** Unknown facilities (and, for reduced mobility, escalator-only stations): ranks the route lower. */
  penalty: number
  /** Short facts for the explanation, e.g. "lifts at Challaghatta and Majestic". */
  facts: string[]
}

// Which reported problems matter for which station need (an unverified one ranks the route lower; an active one has
// already switched the facility off in the record).
const NEED_ISSUES: Record<ProfilePolicy["stationNeed"], string[]> = {
  step_free: ["lift_unavailable", "ramp_blocked", "entrance_blocked", "station_accessibility_issue"],
  lift: ["lift_unavailable", "entrance_blocked"],
  lift_or_escalator: ["lift_unavailable", "escalator_not_working", "stairs_issue"],
  lift_preferred: ["lift_unavailable", "escalator_not_working"],
}

/** " (lift out of service — reported by 2 riders, 20 min ago)" when a live report caused the failure. */
function liveCause(station: CheckedAccessibilityStation, need: ProfilePolicy["stationNeed"]): string {
  const issue = station.liveIssues?.find((i) => i.state === "active" && NEED_ISSUES[need].includes(i.issueType))
  if (!issue) return ""
  if (issue.simulated) return " (simulated outage for this demonstration)"
  return ` (reported by ${issue.reporters} rider${issue.reporters === 1 ? "" : "s"}${issue.confirmedByAdmin ? ", confirmed by an admin" : ""}, ${issue.minutesAgo} min ago)`
}

/** Checks every METRO station on the route against what this profile needs (bus stops have no lifts to check). */
export function stationNeedVerdict(stations: CheckedAccessibilityStation[], policy: ProfilePolicy): StationNeedVerdict {
  let penalty = 0
  for (const station of stations) {
    if (station.liveIssues?.some((i) => i.state === "unverified" && NEED_ISSUES[policy.stationNeed].includes(i.issueType))) penalty++
  }
  const withLift: string[] = []
  for (const station of stations) {
    if (station.stationId.startsWith("b-")) continue
    const lift = station.hasLift
    const escalator = station.hasEscalator
    const name = station.stationName
    if (lift === true) withLift.push(name.replace(/ Metro$/, ""))
    if (policy.stationNeed === "step_free") {
      if (lift === false || station.stepFreeEntrance === false || station.stepFreePlatform === false) {
        return { blocked: true, reason: `${name} has no step-free access (no lift, or steps at the entrance or platform)${liveCause(station, "step_free")} — not usable by ${policy.noun}.`, penalty, facts: [] }
      }
      if (lift == null || station.stepFreeEntrance == null || station.stepFreePlatform == null) penalty++
    } else if (policy.stationNeed === "lift") {
      if (lift === false) return { blocked: true, reason: `${name} has no working lift${liveCause(station, "lift")}, and strollers should not ride escalators (metro and escalator-maker safety guidance).`, penalty, facts: [] }
      if (lift == null) penalty++
    } else if (policy.stationNeed === "lift_or_escalator") {
      if (lift === false && escalator === false) return { blocked: true, reason: `${name} has stairs only (no working lift or escalator)${liveCause(station, "lift_or_escalator")} — avoided for ${policy.noun}.`, penalty, facts: [] }
      if (lift == null && escalator == null) penalty++
    } else {
      if (lift === false && escalator === false) return { blocked: true, reason: `${name} has stairs only — avoided for ${policy.noun}.`, penalty, facts: [] }
      if (lift !== true) penalty++
    }
  }
  const facts = withLift.length > 0 ? [`lift${withLift.length === 1 ? "" : "s"} at ${withLift.join(", ")}`] : []
  return { blocked: false, penalty, facts }
}

const LINE_ENDS = new Set(METRO_LINES.flatMap((line) => [line.stations[0], line.stations[line.stations.length - 1]]))
const stationIdByName = new Map(METRO_STATIONS.map((station) => [station.name.toLowerCase(), station.id]))

export interface SeatLikelihood { likely: boolean; reason?: string }

/**
 * Is a seat likely on the first metro leg? Yes when the rider boards where the line starts (the train arrives empty),
 * or when BMRCL's ridership says the train usually reaches the boarding station less than 40% full at that hour.
 */
export function seatLikelihood(route: MultimodalRoute, travelTime: Date): SeatLikelihood {
  let elapsed = 0
  for (const segment of route.segments) {
    if (segment.mode === "metro") {
      const boardId = stationIdByName.get(segment.from.name.toLowerCase())
      if (!boardId) return { likely: false }
      const line = segment.transitDetails?.lineName?.split(" + ")[0] ?? "the line"
      if (LINE_ENDS.has(boardId)) return { likely: true, reason: `Seat likely: you board at ${segment.from.name.replace(/ Metro$/, "")}, where the ${line} starts.` }
      const nextName = segment.transitDetails?.stops?.[1]
      const nextId = nextName ? stationIdByName.get(nextName.toLowerCase()) : undefined
      const when = new Date(travelTime.getTime() + elapsed * 1000)
      const dayType = when.getDay() === 0 || when.getDay() === 6 ? "weekend" : "weekday"
      const onboard = nextId ? metroOnboardCrowd(boardId, nextId, dayType, when.getHours()) : undefined
      if (onboard && onboard.load < 0.4) {
        return { likely: true, reason: `Seat likely: trains reaching ${segment.from.name.replace(/ Metro$/, "")} at that hour are usually under 40% full (BMRCL ridership).` }
      }
      return { likely: false }
    }
    elapsed += segment.durationSeconds
  }
  return { likely: false }
}

/** Plain-language list of the rules this profile was planned with (shown as "How this profile was planned"). */
export function describePolicy(policy: ProfilePolicy): string[] {
  const vehicle = policy.firstLastMile === "accessible_cab"
    ? `First and last mile by wheelchair-accessible cab (assumed Rs ${ACCESSIBLE_CAB_FARE.base} + Rs ${ACCESSIBLE_CAB_FARE.perKm}/km, booked ~${ACCESSIBLE_CAB_FARE.bookingWaitMin} min ahead).`
    : policy.firstLastMile === "cab"
      ? `First and last mile by ${policy.cabFromM > 0 ? `app cab for legs over ${policy.cabFromM / 1000} km (smoother than an auto)` : "app cab (room for bags)"} — assumed Rs ${CAB_FARE.base} + Rs ${CAB_FARE.perKm}/km.`
      : "First and last mile by auto when a walk would be too long."
  const station = {
    step_free: "Every metro station must have a lift and step-free entrance and platform; unknown facilities rank lower.",
    lift: "Every metro station must have a lift (strollers should not ride escalators).",
    lift_or_escalator: "No stairs-only stations (a lift or an escalator is needed).",
    lift_preferred: "Stations with a lift come first; escalator-only stations are a last resort.",
  }[policy.stationNeed]
  return [
    `Walking at most ${policy.maxWalkLegM} m at a time and ${policy.maxWalkTotalM} m in total, timed at ${policy.walkSpeedMps} m/s (standard 1.3 m/s).`,
    policy.bus === "never" ? "No buses." : "Buses only when they are LOW crowd, ranked below metro and autos.",
    "No HIGH-crowd metro leg." + (policy.avoidMediumWhenLowExists ? " MEDIUM is ruled out whenever a LOW-crowd metro option exists." : ""),
    station,
    `${policy.transferBufferMin} extra minutes at every change of vehicle.` + (policy.avoidsInterchanges ? " Changing lines at an interchange counts double." : ""),
    ...(policy.prefersSeat ? ["Prefers boarding where a seat is likely (where the line starts, or where trains arrive less than 40% full)."] : []),
    vehicle,
    "Metro runs about 05:00-23:00; a door-to-door ride is always offered as a fallback.",
  ]
}

export function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

/** Two routes that use the same metro/bus legs are the same option with different first/last-mile choices. */
export function coreSignature(route: MultimodalRoute): string {
  const legs = metroBusLegs(route)
  if (legs.length === 0) return route.segments.some((segment) => segment.mode === "auto") ? "auto-only" : "walk-only"
  return legs.map((segment) => `${segment.mode}:${segment.from.name}>${segment.to.name}`).join("|")
}

// ── Explanations ──────────────────────────────────────────────────────────────

export function buildProfileFit(
  route: MultimodalRoute & { crowd?: RouteCrowdSummary; accessibility?: { status?: string; checkedStations?: Array<{ stationName: string }> } },
  rank: number,
  suitableCount: number,
  allSuitable: Array<MultimodalRoute & { crowd?: RouteCrowdSummary }>,
  policy: ProfilePolicy,
): ProfileFit {
  const reasons: string[] = []
  const tips: string[] = []
  const hasMetro = route.segments.some((segment) => segment.mode === "metro")
  const hasBus = route.segments.some((segment) => segment.mode === "bus")
  const autoLegs = route.segments.filter((segment) => segment.mode === "auto")
  const walkTotal = Math.round(route.totalWalkingMeters)
  const level = route.crowd?.level

  if (autoLegs.length > 0 && walkTotal === 0) {
    reasons.push(hasMetro ? `No walking: ${policy.autoLabel === "auto" ? "autos" : "an accessible cab or auto"} cover the first and last mile.` : `No walking: a door-to-door ${policy.autoLabel} takes you from start to destination.`)
  } else if (walkTotal === 0) {
    reasons.push("No walking needed.")
  } else {
    reasons.push(`Only ${walkTotal} m of walking (the limit for ${policy.noun} is ${policy.maxWalkTotalM} m).`)
  }

  if (hasMetro) {
    const names = (route.accessibility?.checkedStations ?? []).map((station) => station.stationName)
    if (names.length) {
      const verified = route.accessibility?.status === "accessible"
      reasons.push(
        `${names.length === 1 ? "Station" : "Stations"} checked for your needs: ${names.join(", ")}` +
          (verified ? " (all marked accessible)." : " (some details are unverified — demo data)."),
      )
    }
  }

  if (!hasBus) {
    reasons.push(policy.bus === "never" ? "No bus on this route (buses are avoided for this profile)." : "No bus on this route.")
  } else {
    reasons.push("Includes a bus that is not crowded at that time.")
  }

  if (route.crowd?.source === "NOT_APPLICABLE") {
    reasons.push("No metro or bus, so no transit crowding.")
  } else if (level) {
    reasons.push(level === "LOW" ? "Crowd is LOW on every metro and bus leg." : `Crowd is ${level} at worst (HIGH is never suggested).`)
  }

  const fastestRoute = allSuitable.reduce((best, r) => (r.totalDurationSeconds < best.totalDurationSeconds ? r : best), allSuitable[0])
  const cheapest = Math.min(...allSuitable.map((r) => r.totalFare))
  if (suitableCount > 1 && rank === 1) {
    const extraMin = Math.round((route.totalDurationSeconds - fastestRoute.totalDurationSeconds) / 60)
    if (route.totalDurationSeconds === fastestRoute.totalDurationSeconds) {
      reasons.push(`Also the fastest of the ${suitableCount} suitable options.`)
    } else if (route.totalFare < fastestRoute.totalFare) {
      reasons.push(`Better value: ${extraMin} min slower than the fastest suitable option, but Rs ${fastestRoute.totalFare - route.totalFare} cheaper.`)
    } else {
      reasons.push(`Chosen for comfort over speed: ${extraMin} min slower than the fastest suitable option.`)
    }
    if (route.totalFare === cheapest && route.totalFare >= fastestRoute.totalFare) reasons.push("Also the lowest fare of the suitable options.")
  }

  const insights = (route as MultimodalRoute).profileInsights
  if (insights?.seatReason) reasons.push(insights.seatReason)
  if (insights?.stationFacts?.length) reasons.push(`Station facilities checked (OpenStreetMap): ${insights.stationFacts.join("; ")}.`)
  if (walkTotal > 0) reasons.push(`Walking times use ${policy.walkSpeedMps} m/s, a comfortable pace for ${policy.noun} (standard is 1.3 m/s).`)
  const cabLegs = route.segments.filter((segment) => segment.vehicle === "cab" || segment.vehicle === "accessible_cab")
  if (cabLegs.length > 0) {
    const km = Math.round(cabLegs.reduce((sum, s) => sum + s.distanceMeters, 0) / 100) / 10
    reasons.push(cabLegs[0].vehicle === "accessible_cab"
      ? `A wheelchair-accessible cab covers ${km} km (assumed fare; book about ${ACCESSIBLE_CAB_FARE.bookingWaitMin} minutes ahead).`
      : `An app cab covers ${km} km — a smoother ride with room for bags (assumed fare).`)
  }

  if (policy.profile === "wheelchair") {
    if (autoLegs.length > 0) tips.push("Book a wheelchair-accessible cab in advance and confirm it has a ramp or lift.")
    if (hasMetro) tips.push("Ask metro station staff at the customer-care counter for help with lifts if you need it.")
  } else if (policy.profile === "pregnant" || policy.profile === "senior") {
    if (hasMetro) tips.push("Ask for a priority seat; station staff can help with lifts.")
  } else if (policy.profile === "luggage") {
    if (autoLegs.length > 0) tips.push("An auto can stop right at the station entrance, so you carry your luggage the shortest distance.")
  }

  return {
    profile: policy.profile,
    rank,
    isBest: rank === 1,
    headline: rank === 1 ? `Best for ${policy.noun}` : `Also suitable (option ${rank})`,
    reasons,
    tips,
  }
}
