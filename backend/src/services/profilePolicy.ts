import type { MultimodalRequest, MultimodalRoute, RouteSegment } from "../types/multimodal"
import type { CheckedAccessibilityStation, ExclusionReasonType, LegCrowd, ProfileFit, RouteCrowdSummary } from "../types/intelligence"
import { METRO_LINES, METRO_STATIONS, autoMeterFare } from "../data/transitData"
import { metroOnboardCrowd } from "../data/crowdData"

/**
 * Travel rules for riders with accessibility needs — the single place they live.
 *
 * This file says what a rider may use at all, and how they travel (pace, changes, vehicle). Which of the routes that are
 * left is offered, and in what order, is decided in optionRules.ts. The rules (agreed with the project owner, Nov 2026,
 * renewed Dec 2026):
 *   - walking is capped (per leg and in total); an auto or a cab covers the first and last mile instead;
 *   - buses: never for wheelchair / pregnant / stroller / luggage; for the others only when the bus is not crowded;
 *   - a packed (HIGH-crowd) train is never offered to pregnant, stroller and luggage riders, and comes last for the others;
 *   - a door-to-door ride always exists inside Bengaluru, so there is always an answer.
 * The numeric limits (walking caps, metro hours) are design assumptions, not clinically
 * validated figures, and are listed in FEATURE_UPGRADE_PLAN.md §3.
 */

export const POLICY_PROFILES = ["wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"] as const
export type PolicyProfile = (typeof POLICY_PROFILES)[number]
export type GeneralProfile = Exclude<NonNullable<MultimodalRequest["profile"]>, PolicyProfile>

export function isPolicyProfile(profile: unknown): profile is PolicyProfile {
  return typeof profile === "string" && (POLICY_PROFILES as readonly string[]).includes(profile)
}

export type StationNeed = "step_free" | "lift" | "lift_or_escalator" | "lift_preferred"

/** What a rider may use at all, and how they travel. */
export interface TravelPolicy {
  profile: NonNullable<MultimodalRequest["profile"]>
  /** How the rider is addressed in explanations: "a wheelchair user". */
  noun: string
  /** Walking/rolling cap for one leg, and for the whole route, in metres. */
  maxWalkLegM: number
  maxWalkTotalM: number
  /** "never": no bus leg at all. "lowCrowdOnly": a bus leg is allowed only when its crowd is LOW. */
  bus: "never" | "lowCrowdOnly" | "any"
  /** A packed (HIGH-crowd) train: never offered, offered last with a warning, or treated like any other. */
  packedTrain: "never" | "last" | "any"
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
   * Nothing for riders without accessibility needs.
   */
  stationNeed?: StationNeed
  /** Prefers to board where a seat is likely: where the line starts, or where trains arrive not full (BMRCL data). */
  prefersSeat: boolean
  /** The vehicle for the first and last mile: an auto-rickshaw, an app cab, or a wheelchair-accessible cab. */
  firstLastMile: Vehicle
  /** Use the cab only for legs at least this long (metres); shorter legs stay autos. */
  cabFromM: number
  /** When there is nothing to choose from but one ride by road, the same ride in this vehicle is offered too. */
  secondVehicle: Vehicle
  /** The ride by road is always offered in both vehicles (heavy luggage: an auto, and a cab with more room). */
  bothVehicles?: true
}

/** The rules of a rider with accessibility needs. */
export interface ProfilePolicy extends TravelPolicy {
  profile: PolicyProfile
  label: string
  bus: "never" | "lowCrowdOnly"
  packedTrain: "never" | "last"
  stationNeed: StationNeed
}

export type Vehicle = NonNullable<RouteSegment["vehicle"]>

// Assumed fares (no official tariff exists for app cabs or accessible cabs): an app cab about Rs 60 + Rs 20/km; a
// wheelchair-accessible cab about Rs 100 + Rs 22/km, booked about 15 minutes ahead. Shown as assumptions in the app.
export const CAB_FARE = { base: 60, perKm: 20 }
export const ACCESSIBLE_CAB_FARE = { base: 100, perKm: 22, bookingWaitMin: 15 }
export const STANDARD_WALK_SPEED_MPS = 1.3

export const PROFILE_POLICIES: Record<PolicyProfile, ProfilePolicy> = {
  wheelchair: { profile: "wheelchair", noun: "a wheelchair user", label: "Wheelchair", maxWalkLegM: 150, maxWalkTotalM: 300, bus: "never", packedTrain: "last",
    walkSpeedMps: 1.0, transferBufferMin: 5, stationNeed: "step_free", prefersSeat: false, firstLastMile: "accessible_cab", cabFromM: 0, secondVehicle: "auto" },
  senior: { profile: "senior", noun: "a senior traveller", label: "Senior", maxWalkLegM: 300, maxWalkTotalM: 500, bus: "lowCrowdOnly", packedTrain: "last",
    walkSpeedMps: 0.9, transferBufferMin: 3, stationNeed: "lift_or_escalator", prefersSeat: true, firstLastMile: "auto", cabFromM: 0, secondVehicle: "cab" },
  pregnant: { profile: "pregnant", noun: "a pregnant rider", label: "Pregnant", maxWalkLegM: 300, maxWalkTotalM: 500, bus: "never", packedTrain: "never",
    walkSpeedMps: 1.0, transferBufferMin: 2, stationNeed: "lift_or_escalator", prefersSeat: true, firstLastMile: "cab", cabFromM: 3000, secondVehicle: "auto" },
  stroller: { profile: "stroller", noun: "a rider with a stroller", label: "Stroller", maxWalkLegM: 300, maxWalkTotalM: 500, bus: "never", packedTrain: "never",
    walkSpeedMps: 1.1, transferBufferMin: 3, stationNeed: "lift", prefersSeat: false, firstLastMile: "auto", cabFromM: 0, secondVehicle: "cab" },
  luggage: { profile: "luggage", noun: "a rider with heavy luggage", label: "Heavy luggage", maxWalkLegM: 150, maxWalkTotalM: 300, bus: "never", packedTrain: "never",
    walkSpeedMps: 1.0, transferBufferMin: 3, stationNeed: "lift_or_escalator", prefersSeat: false, firstLastMile: "auto", cabFromM: 0, secondVehicle: "cab", bothVehicles: true },
  reduced_mobility: { profile: "reduced_mobility", noun: "a rider with reduced mobility", label: "Reduced mobility", maxWalkLegM: 200, maxWalkTotalM: 300, bus: "lowCrowdOnly", packedTrain: "last",
    walkSpeedMps: 0.8, transferBufferMin: 4, stationNeed: "lift_preferred", prefersSeat: true, firstLastMile: "auto", cabFromM: 0, secondVehicle: "cab" },
}

/** Comfort: how far to walk at most (less in rain), and from where a cab replaces the auto (in rain always). */
export const COMFORT_LIMITS = { walkLegM: 150, walkTotalM: 300, rainWalkLegM: 100, rainWalkTotalM: 200, cabFromM: 1000 } as const

/** Standard, fastest and cheapest may use everything, at the standard pace. */
const EVERYTHING: Omit<TravelPolicy, "profile" | "noun"> = {
  maxWalkLegM: Infinity, maxWalkTotalM: Infinity, bus: "any", packedTrain: "any", walkSpeedMps: STANDARD_WALK_SPEED_MPS, transferBufferMin: 0,
  prefersSeat: false, firstLastMile: "auto", cabFromM: 0, secondVehicle: "auto",
}

/**
 * What a rider without accessibility needs may use. Only comfort has limits: little walking, quiet buses, packed trains last.
 * An auto is open at the sides, so in rain every ride of a comfortable trip is by cab.
 */
export function generalPolicy(profile: GeneralProfile, raining: boolean): TravelPolicy {
  // Standard sees every way to go, so a trip with only a ride by road shows the cab as well. It is never the quicker or the
  // cheaper one of the two, so fastest and cheapest leave it out.
  if (profile !== "comfort") return { ...EVERYTHING, profile, noun: "this trip", ...(profile === "standard" ? { secondVehicle: "cab" as const } : {}) }
  return {
    ...EVERYTHING, profile, noun: "a comfortable trip",
    maxWalkLegM: raining ? COMFORT_LIMITS.rainWalkLegM : COMFORT_LIMITS.walkLegM,
    maxWalkTotalM: raining ? COMFORT_LIMITS.rainWalkTotalM : COMFORT_LIMITS.walkTotalM,
    bus: "lowCrowdOnly", packedTrain: "last", prefersSeat: true,
    firstLastMile: "cab", cabFromM: raining ? 0 : COMFORT_LIMITS.cabFromM, secondVehicle: raining ? "cab" : "auto",
  }
}

/** The same rules when the wheelchair folds and its user can sit in an auto: the auto and the accessible cab change places. */
export function withFoldingWheelchair(policy: ProfilePolicy): ProfilePolicy {
  return policy.firstLastMile === "accessible_cab" ? { ...policy, firstLastMile: "auto", secondVehicle: "accessible_cab" } : policy
}

// Namma Metro service hours — a synthetic assumption (about 05:00 to 23:00).
export const METRO_FIRST_MINUTE = 5 * 60
export const METRO_LAST_MINUTE = 23 * 60

/** Why a route with this much walking is refused, in the one sentence used wherever that is checked. */
export function tooMuchWalking(totalMeters: number, policy: Pick<TravelPolicy, "maxWalkTotalM" | "noun">): string {
  return `This route has ${Math.round(totalMeters)} m of walking, over the ${policy.maxWalkTotalM} m limit for ${policy.noun}.`
}

export interface PolicyVerdict {
  blocked: boolean
  reasonType?: ExclusionReasonType
  reason?: string
}

/** The train ride that is packed (HIGH) at that time, if there is one. */
export const packedLeg = (crowd: RouteCrowdSummary | undefined) => crowd?.legs?.find((leg) => leg.mode === "metro" && leg.level === "HIGH")

/** "Very crowded at this time: 81% full". The percentage is BMRCL's; riders who have just reported a crowd gave none. */
export function packedText(leg: LegCrowd): string {
  const known = leg.source === "RECENT_USER_REPORT" ? ", say riders who were just there" : leg.fullPercent === undefined ? "" : `: ${leg.fullPercent}% full`
  return `Very crowded at this time${known}`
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
  policy: TravelPolicy,
): PolicyVerdict {
  // 1. Buses.
  for (const segment of route.segments) {
    if (segment.mode !== "bus" || policy.bus === "any") continue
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

  // 3. Packed trains, for the riders who are never sent onto one.
  const packed = policy.packedTrain === "never" ? packedLeg(crowd) : undefined
  if (packed) {
    return { blocked: true, reasonType: "crowd", reason: `${packedText(packed)}, on the train ${packed.from} → ${packed.to}. Packed trains are never suggested for ${policy.noun}.` }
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

function metroBusLegs(route: MultimodalRoute): RouteSegment[] {
  return route.segments.filter((segment) => segment.mode === "metro" || segment.mode === "bus")
}

// ── Phase 3 helpers: timing, vehicles, stations, seats ────────────────────────

function rideKeyOf(segment: RouteSegment): string {
  if (segment.mode === "bus") return `bus:${segment.transitDetails?.routeId ?? segment.transitDetails?.routeNumber ?? ""}`
  if (segment.mode === "metro") return `metro:${segment.transitDetails?.lineName?.split(" + ")[0] ?? ""}`
  return segment.mode
}

/** Every change on the way: from one vehicle to the next (autos count), and from line to line inside the metro. */
export function countChanges(segments: RouteSegment[]): { vehicles: number; lines: number } {
  const rides = segments.filter((segment) => segment.mode !== "walking")
  return {
    vehicles: rides.filter((segment, i) => i > 0 && rideKeyOf(segment) !== rideKeyOf(rides[i - 1])).length,
    lines: rides.reduce((n, segment) => n + (segment.mode === "metro" ? (segment.transitDetails?.lineChanges?.length ?? 0) : 0), 0),
  }
}

const CAB_TARIFF = { cab: CAB_FARE, accessible_cab: ACCESSIBLE_CAB_FARE }
const TAKE: Record<Vehicle, string> = { auto: "Take Auto", cab: "Take a cab", accessible_cab: "Take an accessible cab" }

/** A leg by road in this vehicle. An auto costs the meter fare; the cab fares are assumptions. */
const rideBy = (leg: RouteSegment, vehicle: Vehicle, meterFare: number): RouteSegment => ({
  ...leg,
  vehicle,
  estimatedFare: vehicle === "auto" ? meterFare : Math.round(CAB_TARIFF[vehicle].base + (leg.distanceMeters / 1000) * CAB_TARIFF[vehicle].perKm),
  instruction: leg.instruction.replace(/^Take (an? )?(accessible cab|cab|auto)/i, TAKE[vehicle]),
})
const bookingSeconds = (vehicle: Vehicle) => (vehicle === "accessible_cab" ? ACCESSIBLE_CAB_FARE.bookingWaitMin * 60 : 0)

const withTotals = <T extends MultimodalRoute>(route: T, segments: RouteSegment[]): T => ({
  ...route,
  segments,
  totalDurationSeconds: segments.reduce((sum, segment) => sum + segment.durationSeconds, 0),
  totalFare: segments.reduce((sum, segment) => sum + segment.estimatedFare, 0),
})

/**
 * The same route as this rider would travel it: walking legs at the profile's own pace, extra minutes at every change of
 * vehicle, and the first/last mile by the profile's vehicle (an app cab or a wheelchair-accessible cab, with its assumed
 * fare). An accessible cab is booked ahead: the wait counts once per trip. Returns a copy; totals are recomputed.
 */
export function applyProfileTiming<T extends MultimodalRoute>(route: T, policy: TravelPolicy): T {
  let previousRide: string | null = null
  let booked = false
  const segments = route.segments.map((original) => {
    let segment: RouteSegment = { ...original, ...(original.transitDetails ? { transitDetails: { ...original.transitDetails } } : {}) }
    if (segment.mode === "walking") {
      segment.durationSeconds = Math.round(segment.durationSeconds * (STANDARD_WALK_SPEED_MPS / policy.walkSpeedMps))
    }
    if (segment.mode === "auto") {
      const vehicle = segment.distanceMeters >= policy.cabFromM ? policy.firstLastMile : "auto"
      segment = rideBy(segment, vehicle, segment.estimatedFare)
      if (!booked) segment.durationSeconds += bookingSeconds(vehicle)
      booked = true
    }
    if (segment.mode !== "walking") {
      const key = rideKeyOf(segment)
      const changes = (previousRide !== null && key !== previousRide ? 1 : 0) + (segment.mode === "metro" ? (segment.transitDetails?.lineChanges?.length ?? 0) : 0)
      if (changes > 0) segment.durationSeconds += changes * policy.transferBufferMin * 60
      previousRide = key
    }
    return segment
  })
  return withTotals(route, segments)
}

/**
 * A list with a ride by road and nothing else is no choice, so the same ride in this rider's other vehicle follows it: an auto
 * for a wheelchair that folds, a roomier cab for a stroller. For heavy luggage always.
 */
export function withSecondVehicle<T extends MultimodalRoute>(routes: T[], policy: TravelPolicy, leaveAt: Date): T[] {
  const byRoad = (route: T) => coreSignature(route) === "auto-only"
  const at = routes.findIndex(byRoad)
  if (at < 0 || !(policy.bothVehicles || routes.every(byRoad))) return routes
  const ride = routes[at]
  const usual = ride.segments.find((segment) => segment.mode === "auto")?.vehicle ?? "auto"
  const other = usual === policy.secondVehicle ? policy.firstLastMile : policy.secondVehicle
  if (other === usual) return routes
  let booked = false
  const segments = ride.segments.map((segment) => {
    if (segment.mode !== "auto") return segment
    const wait = booked ? 0 : bookingSeconds(other) - bookingSeconds(usual)
    booked = true
    return { ...rideBy(segment, other, autoMeterFare(segment.distanceMeters, leaveAt)), id: `${segment.id}-${other}`, durationSeconds: segment.durationSeconds + wait }
  })
  const copy: T = { ...withTotals(ride, segments), id: `${ride.id}-${other}`, sameRideBy: other, ...(usual === "accessible_cab" ? { onlyIfWheelchairFolds: true as const } : {}) }
  return [...routes.slice(0, at + 1), copy, ...routes.slice(at + 1)]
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
const NEED_ISSUES: Record<StationNeed, string[]> = {
  step_free: ["lift_unavailable", "ramp_blocked", "entrance_blocked", "station_accessibility_issue"],
  lift: ["lift_unavailable", "entrance_blocked"],
  lift_or_escalator: ["lift_unavailable", "escalator_not_working", "stairs_issue"],
  lift_preferred: ["lift_unavailable", "escalator_not_working"],
}

/** " (lift out of service — reported by 2 riders, 20 min ago)" when a live report caused the failure. */
function liveCause(station: CheckedAccessibilityStation, need: StationNeed): string {
  const issue = station.liveIssues?.find((i) => i.state === "active" && NEED_ISSUES[need].includes(i.issueType))
  if (!issue) return ""
  if (issue.simulated) return " (simulated outage for this demonstration)"
  return ` (reported by ${issue.reporters} rider${issue.reporters === 1 ? "" : "s"}${issue.confirmedByAdmin ? ", confirmed by an admin" : ""}, ${issue.minutesAgo} min ago)`
}

/** Checks every METRO station on the route against what this profile needs (bus stops have no lifts to check). */
export function stationNeedVerdict(stations: CheckedAccessibilityStation[], policy: Pick<TravelPolicy, "stationNeed" | "noun">): StationNeedVerdict {
  const need = policy.stationNeed
  if (!need) return { blocked: false, penalty: 0, facts: [] }
  let penalty = 0
  for (const station of stations) {
    if (station.liveIssues?.some((i) => i.state === "unverified" && NEED_ISSUES[need].includes(i.issueType))) penalty++
  }
  const withLift: string[] = []
  for (const station of stations) {
    if (station.stationId.startsWith("b-")) continue
    const lift = station.hasLift
    const escalator = station.hasEscalator
    const name = station.stationName
    if (lift === true) withLift.push(name.replace(/ Metro$/, ""))
    if (need === "step_free") {
      if (lift === false || station.stepFreeEntrance === false || station.stepFreePlatform === false) {
        return { blocked: true, reason: `${name} has no step-free access (no lift, or steps at the entrance or platform)${liveCause(station, "step_free")} — not usable by ${policy.noun}.`, penalty, facts: [] }
      }
      if (lift == null || station.stepFreeEntrance == null || station.stepFreePlatform == null) penalty++
    } else if (need === "lift") {
      if (lift === false) return { blocked: true, reason: `${name} has no working lift${liveCause(station, "lift")}, and strollers should not ride escalators (metro and escalator-maker safety guidance).`, penalty, facts: [] }
      if (lift == null) penalty++
    } else if (need === "lift_or_escalator") {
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

const STATION_RULE: Record<StationNeed, string> = {
  step_free: "Every metro station must have a lift and step-free entrance and platform; unknown facilities rank lower.",
  lift: "Every metro station must have a lift (strollers should not ride escalators).",
  lift_or_escalator: "No stairs-only stations (a lift or an escalator is needed).",
  lift_preferred: "Stations with a lift come first; escalator-only stations are a last resort.",
}

/** Plain-language list of the rules a rider was planned with (shown as "How this profile was planned"; the order: describeOrder in optionRules.ts). */
export function describePolicy(policy: TravelPolicy): string[] {
  const vehicle = policy.firstLastMile === "accessible_cab"
    ? `First and last mile by wheelchair-accessible cab (assumed Rs ${ACCESSIBLE_CAB_FARE.base} + Rs ${ACCESSIBLE_CAB_FARE.perKm}/km, booked ~${ACCESSIBLE_CAB_FARE.bookingWaitMin} min ahead).`
    : policy.firstLastMile === "cab"
      ? `First and last mile by app cab${policy.cabFromM > 0 ? ` for legs over ${policy.cabFromM / 1000} km` : ""} (smoother than an auto) — assumed Rs ${CAB_FARE.base} + Rs ${CAB_FARE.perKm}/km.`
      : "First and last mile by auto when a walk would be too long." + (policy.bothVehicles ? ` A cab with more room for bags is always offered too (assumed Rs ${CAB_FARE.base} + Rs ${CAB_FARE.perKm}/km).` : "")
  const pace = policy.walkSpeedMps === STANDARD_WALK_SPEED_MPS ? "" : `, timed at ${policy.walkSpeedMps} m/s (standard ${STANDARD_WALK_SPEED_MPS} m/s)`
  return [
    `Walking at most ${policy.maxWalkLegM} m at a time and ${policy.maxWalkTotalM} m in total${pace}.`,
    policy.bus === "never" ? "No buses." : "Buses only when they are not crowded (LOW).",
    policy.packedTrain === "never" ? "No packed (HIGH-crowd) trains." : "Packed (HIGH-crowd) trains only at the end of the list, with a warning.",
    ...(policy.stationNeed ? [STATION_RULE[policy.stationNeed]] : []),
    ...(policy.transferBufferMin > 0 ? [`${policy.transferBufferMin} extra minutes at every change of vehicle or metro line.`] : []),
    ...(policy.prefersSeat ? ["Prefers boarding where a seat is likely (where the line starts, or where trains arrive less than 40% full)."] : []),
    vehicle,
    "Metro runs about 05:00-23:00; a door-to-door ride is always offered.",
  ]
}

/** Two routes that use the same metro/bus legs are the same option with different first/last-mile choices. */
export function coreSignature(route: MultimodalRoute): string {
  const legs = metroBusLegs(route)
  if (legs.length === 0) return route.segments.some((segment) => segment.mode === "auto") ? "auto-only" : "walk-only"
  return legs.map((segment) => `${segment.mode}:${segment.from.name}>${segment.to.name}`).join("|")
}

// ── Explanations ──────────────────────────────────────────────────────────────

const AN: Record<Vehicle, string> = { auto: "an auto", cab: "a cab", accessible_cab: "an accessible cab" }

export function buildProfileFit(
  route: MultimodalRoute & { crowd?: RouteCrowdSummary; accessibility?: { status?: string; checkedStations?: Array<{ stationName: string }> } },
  rank: number,
  shown: Array<MultimodalRoute & { crowd?: RouteCrowdSummary }>,
  policy: ProfilePolicy,
): ProfileFit {
  const reasons: string[] = []
  const tips: string[] = []
  const hasMetro = route.segments.some((segment) => segment.mode === "metro")
  const hasBus = route.segments.some((segment) => segment.mode === "bus")
  const autoLegs = route.segments.filter((segment) => segment.mode === "auto")
  const walkTotal = Math.round(route.totalWalkingMeters)
  const level = route.crowd?.level

  if (route.sameRideBy) {
    reasons.push(route.sameRideBy === "accessible_cab"
      ? `The same ride by accessible cab, booked about ${ACCESSIBLE_CAB_FARE.bookingWaitMin} minutes ahead.`
      : route.sameRideBy === "cab"
        ? "The same ride by cab: closed, and with more room for bags."
        : route.onlyIfWheelchairFolds ? "The same ride by auto. Only if your wheelchair folds and you can move to a seat." : "The same ride by auto: open at the sides.")
  }
  if (autoLegs.length > 0 && walkTotal === 0) {
    const vehicles = [...new Set(autoLegs.map((leg) => AN[leg.vehicle ?? "auto"]))]
    reasons.push(hasMetro || hasBus
      ? `No walking: ${vehicles.join(" and ")} ${vehicles.length > 1 ? "cover" : "covers"} the first and last mile.`
      : `No walking: ${vehicles.join(" and ")} takes you from door to door.`)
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
    const answered = route.crowd?.legs?.some((leg) => leg.mode === "bus" && leg.source === "RIDER_ANSWER")
    reasons.push(answered ? "Includes a bus: you said the buses are not crowded." : "Includes a bus that is not crowded at that time (sample data).")
  }

  const packed = packedLeg(route.crowd)
  if (route.crowd?.source === "NOT_APPLICABLE") {
    reasons.push("No metro or bus, so no transit crowding.")
  } else if (packed) {
    reasons.push(`${packedText(packed)}, so you will probably have to stand.${rank > 1 ? " That is why it is not higher on the list." : ""}`)
  } else if (level) {
    reasons.push(level === "LOW" ? "Crowd is LOW on every metro and bus leg." : `Crowd is ${level} at worst.`)
  }

  // The same ride in another vehicle is no other route to compare with.
  const options = shown.filter((r) => !r.sameRideBy)
  if (options.length > 1 && rank === 1) {
    const fastestRoute = options.reduce((best, r) => (r.totalDurationSeconds < best.totalDurationSeconds ? r : best), options[0])
    const cheapest = Math.min(...options.map((r) => r.totalFare))
    const extraMin = Math.round((route.totalDurationSeconds - fastestRoute.totalDurationSeconds) / 60)
    if (route.totalDurationSeconds === fastestRoute.totalDurationSeconds) {
      reasons.push(`Also the fastest of the ${options.length} suitable options.`)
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
    if (cabLegs[0]?.vehicle === "accessible_cab") tips.push("Book a wheelchair-accessible cab in advance and confirm it has a ramp or lift.")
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
