import mongoose from "mongoose"
import { User } from "../models/User"
import { accessibilityService } from "./accessibilityService"
import { crowdService } from "./crowdService"
import { METRO_IN_RAIN_MAX_SLOWDOWN, REFINE_BUDGET_MS, REFINE_MAX_ROUNDS, multimodalService } from "./multimodalService"
import { assessWeather, BAD_WEATHER_MAX_WALK_M, calculateWeatherImpact, weatherService, type WeatherAssessment } from "./weatherService"
import { reliabilityService } from "./reliabilityService"
import { transitDnaService } from "./transitDnaService"
import { explainFirst, matchPercent, mlPreferenceService, scoreCandidates } from "./ml/mlPreferenceService"
import { sustainabilityService } from "./sustainabilityService"
import { currentTime } from "../utils/clock"
import { parseLocalDateTime } from "../utils/dateTime"
import { haversineDistance } from "../utils/geo"
import { oncePerPlan, withPlanScope } from "../utils/planScope"
import { describeRoute } from "../utils/routeDescription"
import { AppError } from "../middleware/errorHandler"
import {
  PROFILE_POLICIES, applyProfileTiming, buildProfileFit, describePolicy, evaluatePolicy, generalPolicy, isPolicyProfile, metroOpenAt, packedLeg, packedText,
  seatLikelihood, stationNeedVerdict, withSecondVehicle,
  type GeneralProfile, type ProfilePolicy, type SeatLikelihood, type StationNeedVerdict, type TravelPolicy, type Vehicle,
} from "./profilePolicy"
import { OPTION_RULES, describeOrder, explainPlace, inAHurry, leadsWhenQuieter, mergeOptionRules, pickOptions, routeKind, toCandidate, type Candidate, type OptionRule, type RoutingProfile } from "./optionRules"
import { groupFare, whoTravels, type GroupRule } from "./groupPolicy"
import { applyMonsoon, describeMonsoon, floodPlace, preferFloodFree, spotsFirstAvoids, type FloodConditions, type MonsoonReport } from "./floodService"
import { kannadaNameFor } from "../data/transitData"
import { floodReportService } from "./floodReportService"
import { quieterTime, type QuieterTime } from "./quieterTime"
import { roadSpeedMps } from "./roadTraffic"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"
import type { AccessibilityEvaluation, EnrichedRoute, ExcludedRouteSummary, RouteCrowdSummary, WeatherData } from "../types/intelligence"

export const NO_ACCESSIBLE_ROUTE_MESSAGE =
  "No accessible multimodal route found for the selected profile in the current demo dataset."

// Completion-phase 2 (B3): turns an excluded route + its typed rejection into the
// shape the client shows ("this route existed, and here is why it was ruled out").
export function toExcludedSummary(route: MultimodalRoute, evaluation: AccessibilityEvaluation): ExcludedRouteSummary {
  return {
    summary: describeRoute(route),
    durationMinutes: Math.round(route.totalDurationSeconds / 60),
    walkingMeters: Math.round(route.totalWalkingMeters),
    reasonType: evaluation.blockedReasonType ?? "station",
    reason: evaluation.rejectionReason ?? evaluation.summary,
  }
}

const MAX_EXCLUDED_SHOWN = 12

// Distinct excluded routes, interleaved across reason types so a long list of (say) walking exclusions
// cannot push the crowd or station reasons out of the capped list the rider sees.
function dedupeExcluded(input: ExcludedRouteSummary[]): ExcludedRouteSummary[] {
  // Exclusions caused by a live rider report or a what-if outage are what the rider most needs to see: listed first. Then
  // a station's missing lift / step-free access / escalator (the reason a wheelchair or stroller rider cares about most),
  // so it is never crowded out of the short list by generic "stop marked not accessible" lines (with the complete metro
  // network there are many more of those).
  const isLive = (e: ExcludedRouteSummary) => /simulated outage|reported by \d+ rider/.test(e.reason)
  const isFacility = (e: ExcludedRouteSummary) => !isLive(e) && /\blift\b|step-free|escalator/i.test(e.reason)
  const list = [...input.filter(isLive), ...input.filter(isFacility), ...input.filter((e) => !isLive(e) && !isFacility(e))]
  const seen = new Set<string>()
  const byType = new Map<string, ExcludedRouteSummary[]>()
  for (const item of list) {
    const key = `${item.summary}|${item.reasonType}`
    if (seen.has(key)) continue
    seen.add(key)
    const group = byType.get(item.reasonType)
    if (group) group.push(item)
    else byType.set(item.reasonType, [item])
  }
  const groups = [...byType.values()]
  const out: ExcludedRouteSummary[] = []
  for (let i = 0; out.length < MAX_EXCLUDED_SHOWN && groups.some((g) => i < g.length); i++) {
    for (const group of groups) if (i < group.length && out.length < MAX_EXCLUDED_SHOWN) out.push(group[i])
  }
  return out
}

interface ProfileSelection {
  routes: Array<MultimodalRoute & { accessibility?: AccessibilityEvaluation }>
  /** The facts the rules weighed, by route. */
  facts: Map<string, Candidate>
  crowd: Map<string, RouteCrowdSummary>
  excludedRoutes: ExcludedRouteSummary[]
  monsoon: MonsoonReport
  /** The first route is first because it avoids flooding, not because of the profile's own order. */
  movedForWater: boolean
  /** The opening hours took a metro route away. */
  metroClosed: boolean
  /** Why no route on the list uses the metro. */
  noMetroBecause?: MetroMissing
  /** The trains are too full for this rider now, and less so at another time near it. */
  quieterTime?: QuieterTime
  /** A bus could make this trip, even if none is on the list. */
  busFound: boolean
  /** Nothing kept to the limits of a comfortable trip, so they were dropped. */
  limitsDropped?: true
}

/** One search: where and when, and for whom. */
interface Search {
  body: MultimodalRequest
  policy: TravelPolicy
  rule: OptionRule
  travelTime: Date
  badWeather: boolean
  flood: FloodConditions
  /** Whose accessibility rules every route must pass: each member of a group in turn, or the one rider. */
  members: RoutingProfile[]
  people: number
}

/**
 * The options for a rider or a group, whatever their profile: every way to make the trip (autos for the first and last mile
 * and door to door included), minus what the station, walking, crowd and opening-hour rules take away, and from what is left a
 * real choice, best first (optionRules.ts).
 */
async function selectForProfile(search: Search): Promise<ProfileSelection> {
  const { body, flood } = search
  const generated = await multimodalService.generateRoutes(body, { pool: true, badWeather: search.badWeather, withAccessOptions: true })
  if (generated.length === 0) {
    throw new AppError("No multimodal route found. The selected locations may be outside the demo transit service area.", 404)
  }
  let pool = generated
  let selection = await chooseFromPool(pool, search)
  // Legs the road router has not answered yet are asked for once more on the chosen options; then the rules are checked and
  // the options sorted again, on the real distances (a 120 m estimate may be a 200 m walk).
  const until = Date.now() + REFINE_BUDGET_MS
  for (let round = 0; round < REFINE_MAX_ROUNDS; round++) {
    const refined = await multimodalService.refinePool(pool, new Set(selection.routes.map((route) => route.id)), body.departureTime, until, flood.raining || flood.reports.length > 0)
    if (refined === pool) break
    pool = refined
    selection = await chooseFromPool(pool, search)
  }
  return selection
}

const usesMode = (route: Pick<MultimodalRoute, "segments">, mode: string) => route.segments.some((segment) => segment.mode === mode)
const hasLongWalk = (route: Pick<MultimodalRoute, "segments">) => route.segments.some((segment) => segment.mode === "walking" && segment.distanceMeters > BAD_WEATHER_MAX_WALK_M)

/** A rider wonders why there is no metro on a list of autos and cabs from this far, in a straight line. */
const METRO_EXPECTED_FROM_M = 2_000

/** Why a list has no metro route: nothing near, closed, or what the rules took away from the quickest one. */
type MetroMissing = "no_station" | "closed" | "walking" | "station" | "crowd" | "no_gain"

const METRO_MISSING_TEXT: Record<MetroMissing, string> = {
  no_station: "no metro station is near enough to help",
  closed: "the metro is closed at that time",
  walking: "the metro would need more walking than the limit",
  station: "the metro stations on the way lack what this trip needs",
  crowd: "the trains are packed at that time",
  no_gain: "the metro would take longer and gain nothing here",
}

async function chooseFromPool(generated: MultimodalRoute[], search: Search): Promise<ProfileSelection> {
  const { body, policy, rule, travelTime, flood, members, people } = search
  // The candidates as THIS rider would travel them: their own walking pace, extra minutes at every change, and the
  // first/last mile by their vehicle (app cab / wheelchair-accessible cab). Boarding times are recomputed to match.
  const departure = parseLocalDateTime(body.departureTime)
  const pool = generated.map((route) => multimodalService.refreshBoardingEstimates(applyProfileTiming(route, policy), departure))

  // Every member's own accessibility rules, one after another (a group's route must suit each of them; a single rider is
  // a group of one).
  let remaining: MultimodalRoute[] = pool
  let feasible: Awaited<ReturnType<typeof accessibilityService.partitionRoutes>>["feasible"] = []
  const excludedAll: ExcludedRouteSummary[] = []
  // The quickest metro route that was taken away, and why.
  let lostMetro: { route: MultimodalRoute; because: MetroMissing } | undefined
  const lose = (route: MultimodalRoute, reasonType: ExcludedRouteSummary["reasonType"]) => {
    const because = { station: "station", walking_distance: "walking", crowd: "crowd", service_hours: "closed", mode: undefined }[reasonType] as MetroMissing | undefined
    if (because && usesMode(route, "metro") && !usesMode(route, "bus") && (!lostMetro || route.totalDurationSeconds < lostMetro.route.totalDurationSeconds)) lostMetro = { route, because }
  }
  for (const member of members) {
    const part = await accessibilityService.partitionRoutes(remaining, member, { simulateOutages: body.simulate?.outages })
    feasible = part.feasible
    remaining = part.feasible
    for (const { route, evaluation } of part.excluded) {
      const summary = toExcludedSummary(route, evaluation)
      lose(route, summary.reasonType)
      excludedAll.push(members.length > 1 && isPolicyProfile(member) ? { ...summary, reason: `For ${PROFILE_POLICIES[member].noun}: ${summary.reason}` } : summary)
    }
  }

  const withCrowd = await Promise.all(feasible.map(async (route) => ({ route, crowd: await crowdService.routeSummary(route, travelTime, { busCrowd: body.busCrowd }) })))
  const suitable: Array<{ route: (typeof feasible)[number]; crowd: RouteCrowdSummary; seat: SeatLikelihood; stations: StationNeedVerdict }> = []
  // Riders without limits are told once that the metro is closed (noMetro), not train by train.
  const noLimits = policy.bus === "any"
  const exclude = (route: MultimodalRoute, reasonType: ExcludedRouteSummary["reasonType"], reason: string) => {
    lose(route, reasonType)
    if (noLimits && reasonType === "service_hours") return
    excludedAll.push({
      summary: describeRoute(route),
      durationMinutes: Math.round(route.totalDurationSeconds / 60),
      walkingMeters: Math.round(route.totalWalkingMeters),
      reasonType,
      reason,
    })
  }
  let metroClosed = false
  // Metro routes that would suit this rider if their trains were emptier.
  const crowdedOut: Candidate[] = []
  for (const { route, crowd } of withCrowd) {
    const verdict = evaluatePolicy(route, crowd, travelTime, policy)
    if (verdict.blocked) {
      if (verdict.reasonType === "service_hours") metroClosed = true
      if (verdict.reasonType === "crowd" && !stationNeedVerdict(route.accessibility?.checkedStations ?? [], policy).blocked) {
        crowdedOut.push(toCandidate(route, crowd, { seatLikely: false, stationPenalty: 0, people }))
      }
      exclude(route, verdict.reasonType!, verdict.reason!)
      continue
    }
    // At this rider's own pace the last bus may be gone by the time they reach the stop.
    if (!multimodalService.busesRun(route, travelTime)) {
      exclude(route, "service_hours", "The last bus on this route has gone by the time you reach the stop.")
      continue
    }
    // What every metro station on the route must offer this rider (lift, step-free, no stairs-only).
    const stations = stationNeedVerdict(route.accessibility?.checkedStations ?? [], policy)
    if (stations.blocked) {
      exclude(route, "station", stations.reason!)
      continue
    }
    suitable.push({ route, crowd, seat: seatLikelihood(route, travelTime), stations })
  }

  // Comfort is a wish, not a need: when nothing keeps to its limits, or the trip is too short for an auto, everything open
  // is offered.
  if (!noLimits && !isPolicyProfile(policy.profile) && (suitable.length === 0 || !pool.some((route) => routeKind(route) === "road"))) {
    const everything = await chooseFromPool(generated, { ...search, policy: { ...policy, maxWalkLegM: Infinity, maxWalkTotalM: Infinity, bus: "any" } })
    return { ...everything, limitsDropped: true }
  }
  if (suitable.length === 0) throw new AppError(NO_ACCESSIBLE_ROUTE_MESSAGE, 404, { excludedRoutes: dedupeExcluded(excludedAll) })
  // In bad weather nobody is sent on a long walk while another route avoids it.
  const dry = search.badWeather ? suitable.filter(({ route }) => !hasLongWalk(route)) : []
  const open = dry.length > 0 ? dry : suitable

  // Monsoon mode, before the options are picked: flooded time counts, and a route through a confirmed flood or on foot
  // through a severe spot goes when another suitable one avoids it.
  const wet = applyMonsoon(open.map((entry) => entry.route), flood.raining, flood.reports)
  const factsOf = new Map(open.map((entry) => [entry.route.id, entry]))
  const candidates = new Map(wet.routes.map((route) => {
    const { crowd, seat, stations } = factsOf.get(route.id)!
    return [route.id, toCandidate(route, crowd, { seatLikely: seat.likely, stationPenalty: stations.penalty, people })]
  }))
  let picked = pickOptions([...candidates.values()], rule).map((candidate) => candidate.route)
  const firstByRules = picked[0]
  if (wet.report.active) {
    // "Fastest" and "cheapest" keep their promise instead: the time lost in the water is counted, and the warning is shown.
    if (rule.order === "score") picked = preferFloodFree(picked)
    if (flood.raining) picked = withMetroOption(picked, wet.routes)
  }

  const crowd = new Map<string, RouteCrowdSummary>()
  const drawn = await Promise.all(picked.map(async (route) => {
    const facts = factsOf.get(route.id)!
    crowd.set(route.id, facts.crowd)
    if (!noLimits) {
      route.profileInsights = {
        walkSpeedMps: policy.walkSpeedMps,
        transferBufferMin: policy.transferBufferMin,
        seatLikely: facts.seat.likely,
        ...(policy.prefersSeat && facts.seat.reason ? { seatReason: facts.seat.reason } : {}),
        ...(facts.stations.facts.length ? { stationFacts: facts.stations.facts } : {}),
      }
    }
    return nameVehicles(await multimodalService.snapRouteGeometry(route))
  }))
  const noMetroBecause = picked.some((route) => usesMode(route, "metro")) ? undefined
    : suitable.some(({ route }) => usesMode(route, "metro") && !usesMode(route, "bus")) ? "no_gain"
    : lostMetro?.because ?? "no_station"
  const quieterAt = quieterMetro(picked.map((route) => candidates.get(route.id)!), crowdedOut, rule, travelTime)
  return {
    routes: withSecondVehicle(drawn, policy, travelTime).map(nameVehicles),
    facts: candidates, crowd, excludedRoutes: dedupeExcluded(excludedAll), monsoon: wet.report, movedForWater: picked[0] !== firstByRules, metroClosed,
    ...(noMetroBecause ? { noMetroBecause } : {}),
    ...(quieterAt ? { quieterTime: quieterAt } : {}),
    busFound: suitable.some(({ route }) => usesMode(route, "bus")),
  }
}

/**
 * A ride by road is first, and the metro would be if its trains were not too full for this rider: the nearest time when they
 * are not. No tip while the list has a metro ride with emptier trains.
 */
function quieterMetro(listed: Candidate[], crowdedOut: Candidate[], rule: OptionRule, leaveAt: Date): QuieterTime | undefined {
  const [ride] = listed
  if (!Number.isFinite(rule.leadBelowFull) || !ride || routeKind(ride.route) !== "road") return undefined
  const metros = listed.filter((c) => usesMode(c.route, "metro"))
  if (metros.some((c) => (c.fullest ?? 0) < rule.leadBelowFull)) return undefined
  const tooFull = [...metros, ...crowdedOut].filter((c) => routeKind(c.route) === "metro" && leadsWhenQuieter(c, ride, rule, 0)).sort((a, b) => a.minutes - b.minutes)
  for (const c of tooFull) {
    const quieter = quieterTime(c.route, leaveAt, rule.leadBelowFull)
    if (quieter && leadsWhenQuieter(c, ride, rule, quieter.fullPercent, roadSpeedMps(leaveAt) / roadSpeedMps(new Date(quieter.leaveAtIso)))) return quieter
  }
  return undefined
}

/**
 * In rain the list keeps a metro option when there is one (the train is the one ride that is never flooded), unless even the
 * quickest takes far longer (METRO_IN_RAIN_MAX_SLOWDOWN).
 */
function withMetroOption<T extends MultimodalRoute>(shown: T[], all: T[]): T[] {
  const usesMetro = (route: T) => usesMode(route, "metro")
  if (shown.length === 0 || shown.some(usesMetro)) return shown
  const limit = Math.min(...shown.map((route) => route.totalDurationSeconds)) * METRO_IN_RAIN_MAX_SLOWDOWN
  const metro = all.filter((route) => usesMetro(route) && route.totalDurationSeconds <= limit).sort((a, b) => a.totalDurationSeconds - b.totalDurationSeconds)[0]
  return metro ? [...shown, metro] : shown
}

// Within this much, "fastest" may keep the learned order's (cheaper) choice on top.
const FASTEST_TIE_S = 60

/**
 * What a learned order may not undo, so that every profile keeps its promise:
 *  - packed trains stay behind the others where the rules put them last, and the same ride in another vehicle stays right
 *    behind that ride;
 *  - fastest: the quickest option is first (or one within a minute of it);
 *  - cheapest: the lowest fare is first;
 *  - standard: a route without an auto is first when it is not much slower than the quickest;
 *  - comfort: never a bus without a metro first.
 */
export function keepPromises<T extends EnrichedRoute>(ordered: T[], rule: OptionRule, fareOf: (route: T) => number = (route) => route.totalFare): T[] {
  const packed = (route: T) => Number(rule.packedTrain === "last" && Boolean(packedLeg(route.crowd)))
  const own = ordered.filter((route) => !route.sameRideBy).sort((a, b) => packed(a) - packed(b))
  if (own.length === 0) return ordered
  const least = (value: (route: T) => number) => own.reduce((a, b) => (value(b) < value(a) ? b : a))
  const quickest = least((route) => route.totalDurationSeconds)
  const first =
    rule.order === "minutes" ? (own[0].totalDurationSeconds - quickest.totalDurationSeconds > FASTEST_TIE_S ? quickest : own[0])
    : rule.order === "fare" ? least(fareOf)
    : rule.onFootFirstWithinMin !== undefined
      ? own.find((route) => !usesMode(route, "auto") && route.totalDurationSeconds <= quickest.totalDurationSeconds + rule.onFootFirstWithinMin! * 60)
    : rule.onlyMetroLeads ? own.find((route) => usesMode(route, "metro") || !usesMode(route, "bus"))
    : own[0]
  const kept = first && first !== own[0] ? [first, ...own.filter((route) => route !== first)] : own
  return kept.flatMap((route) => [route, ...ordered.filter((other) => other.sameRideBy && other.id === `${route.id}-${other.sameRideBy}`)])
}

/** Whether the rider set travel preferences of their own; the values every new account starts with say nothing. */
const hasOwnPreferences = (preferences?: import("../types").UserPreferences) => Boolean(preferences) && (
  (preferences!.preferredMode ?? "any") !== "any" || (preferences!.walkingTolerance ?? "medium") !== "medium" ||
  (preferences!.budgetPreference ?? "balanced") !== "balanced" || (preferences!.prioritize ?? "reliability") !== "reliability"
)

const VEHICLE_NAME: Record<Vehicle, string> = { auto: "Auto", cab: "Cab", accessible_cab: "Accessible cab" }

/** The one-line summary names the vehicle of each leg (applyProfileTiming), in the order they are ridden. */
function nameVehicles<T extends MultimodalRoute>(route: T): T {
  const vehicles = route.segments.filter((segment) => segment.mode === "auto").map((segment) => VEHICLE_NAME[segment.vehicle ?? "auto"])
  return { ...route, summary: route.summary.replace(/Auto|Cab|Accessible cab/g, () => vehicles.shift() ?? "Auto") }
}

// Labels and the "why this suits you" explanation for the chosen routes.
function decorateForProfile(routes: EnrichedRoute[], policy: ProfilePolicy) {
  routes.forEach((route, index) => {
    const rank = index + 1
    route.profileFit = buildProfileFit(route, rank, routes, policy)
    route.labelDisplay = rank === 1 ? "Best for you" : "Also suitable"
    route.labelColor = rank === 1 ? "#0f766e" : "#475569"
  })
}

// What the rider is told about the weather: the conditions, whether they are bad for walking, and what was done.
export interface WeatherReport {
  available: boolean
  condition?: string
  temperatureC?: number
  feelsLikeC?: number
  rainMm?: number
  source?: WeatherData["source"]
  isDemo?: boolean
  forecastFor?: string
  bad: boolean
  kind: WeatherAssessment["kind"]
  headline: string
  rule: string
  // Set when bad weather could not be avoided: every option still has a long walk.
  note?: string
}

export function summariseWeather(weather: WeatherData | null, assessment: WeatherAssessment, longWalkRemains: boolean): WeatherReport {
  if (!weather) return { available: false, bad: false, kind: null, headline: "Weather unavailable right now — routes were planned without it.", rule: "" }
  return {
    available: true,
    condition: weather.condition,
    temperatureC: weather.temperatureC,
    feelsLikeC: weather.feelsLikeC,
    rainMm: weather.rainMm,
    source: weather.source,
    isDemo: weather.isDemoData,
    ...(weather.forecastFor ? { forecastFor: weather.forecastFor } : {}),
    bad: assessment.bad,
    kind: assessment.kind,
    headline: assessment.headline,
    rule: assessment.rule,
    ...(longWalkRemains ? { note: `No route avoids every walk over ${BAD_WEATHER_MAX_WALK_M} m for this trip — the shortest walks are shown first.` } : {}),
  }
}

export interface TripPlan {
  weather: WeatherReport
  rankedRoutes: EnrichedRoute[]
  statusMessage: string
  isPersonalized: boolean
  excludedRoutes: ExcludedRouteSummary[]
  busAlternativeNote: string
  /** The rules this trip was planned with, in plain language ("How this profile was planned"). */
  profileRules: string[]
  /** What the weather changed: the same trip planned in clear weather, compared (only computed in bad weather). */
  weatherEffect: WeatherEffect
  /** Travel Together: who the trip was planned for, and the combined rules with who each is for. */
  group?: { description: string; people: number; rules: GroupRule[] }
  /** Monsoon mode: what the rain or riders' flood reports changed (flooding spots avoided or nearby). */
  monsoon?: MonsoonReport
  /** Why no route on the list uses the metro, when the rider would wonder. */
  noMetro?: NoMetro
  /** The metro is too full for this rider at the time asked for; at this time near it, it is not. */
  quieterTime?: QuieterTime
}

/**
 * "closed": the metro is shut when the trip starts. "closing": it shuts before the rider could board. The other reasons are
 * given when only autos and cabs are left on the list.
 */
export interface NoMetro {
  reason: "closing" | MetroMissing
}

export interface WeatherEffect {
  changed: boolean
  summary: string
  /** The rule that was checked, so "no change" is visibly a decision, not an omission. */
  checked: string
  withoutWeather?: ComparedRoute
  withWeather?: ComparedRoute
}

export const WEATHER_RULE_TEXT =
  "Rain of 0.5 mm/h or more, heavy rain (5 mm/h), a thunderstorm or a feels-like temperature of 35 °C or more replaces every walk over 300 m with an auto or a cab."

// What standard, fastest and cheapest do (the other profiles have limits, and describe themselves: describePolicy in profilePolicy.ts).
export const GENERAL_PROFILE_RULES: Partial<Record<RoutingProfile, string[]>> = {
  standard: [
    "Every sensible way to make the trip, up to 10: walking, bus, metro, auto and mixes of them.",
    "Left out: a route that another one beats on time, fare, walking and crowding together (one without an auto is compared only with others without an auto), and anything far slower than the quickest.",
    "A route without an auto is listed first when it takes at most 25 minutes longer than the quickest. The others follow by time, fare, walking, changes and crowding together, or in your own order once TransitDNA has learned it.",
  ],
  fastest: [
    "The quickest option first, with autos for all or part of the way. When two take the same minutes, the cheaper one is first.",
    "A slower option is listed when it is at least Rs 10 cheaper than the one before it. The ride by road is listed too, unless it is far slower.",
    "In rain, the quickest way past the fewest flooding spots is always on the list.",
  ],
  cheapest: [
    "The lowest fare first, whatever the vehicle. A dearer option is listed when it is at least 5 minutes quicker than the one before it.",
    "In rain, the cheapest way past the fewest flooding spots is always on the list.",
  ],
}

/** The map draws the first routes at once; the others get their paths when they are opened (/api/routes/leg-paths). */
const DRAWN_AT_ONCE = 4

export interface PlanOptions {
  userId?: string
  skipWeatherEffect?: boolean
  /** For answers that show no map: the routes' legs are measured, but the router is not asked for their paths. */
  skipPaths?: boolean
  /** Running late (Swap Now): within the rider's own rules, the quickest option first. */
  hurry?: boolean
}

/**
 * The whole route-planning pipeline (candidate generation -> hard accessibility constraints ->
 * enrichment -> crowd constraint -> ranking -> explanations). Lives here, not in the controller,
 * so the HTTP endpoint and the offline test matrix run exactly the same code.
 * Throws AppError (404) when no route exists or every route is excluded.
 */
export function planTrip(body: MultimodalRequest, options: PlanOptions = {}): Promise<TripPlan> {
  return withPlanScope(() => planWithin(body, options))
}

async function planWithin(body: MultimodalRequest, options: PlanOptions): Promise<TripPlan> {
  {
    const profile = body.profile ?? "standard"
    // The time the rider will actually be at the stations — the chosen departure
    // time, or now — against which historical crowd data is matched (B4).
    const chosenTime = parseLocalDateTime(body.departureTime)
    const travelTime = chosenTime ?? currentTime()
    // What every plan needs from the database, asked for together at the start (see utils/planScope.ts); used further down.
    void Promise.allSettled([floodReportService.liveFloods(), accessibilityService.getInactiveStationIds(), accessibilityService.listStations(), accessibilityService.liveStatus(), crowdService.askForReports(travelTime)])
    // Weather where the trip starts, at the chosen departure hour (forecast) or now (current conditions).
    const weather = await weatherService.getCurrent(body.origin.latitude, body.origin.longitude, { when: chosenTime ?? undefined, mode: body.weather, seen: body.weatherSeen })
    const weatherAssessment = assessWeather(weather)

    // Every profile's options are chosen by its own rules (profilePolicy.ts, optionRules.ts) and come back in order, best first.
    // Travel Together: a group plans with everyone's rules combined (the strictest of each), and the route must pass each
    // member's own accessibility rules. A group of adults only plans normally, with fares for the whole group.
    const { people, group, policy } = whoTravels(body)
    // Monsoon mode: in rain, and wherever riders have reported flooding, routes are checked against BBMP's known flooding
    // spots and the live reports: a walk through a severe spot, or a leg through a confirmed flood, is dropped when another
    // route avoids it; buses and autos through a severe spot in rain lose time (an assumption); each route lists the
    // flooding spots it passes. This happens while options are being chosen, before the slower ones are thrown away.
    const raining = weatherAssessment.kind === "rain" || weatherAssessment.kind === "heavy_rain" || weatherAssessment.kind === "thunderstorm"
    const flood: FloodConditions = { raining, reports: await floodReportService.liveFloods() }

    const travel: TravelPolicy = policy ?? generalPolicy(profile as GeneralProfile, raining)
    const usual = group?.policy ? mergeOptionRules(group.memberProfiles.map((member) => OPTION_RULES[member])) : OPTION_RULES[profile]
    const rule = options.hurry ? inAHurry(usual) : usual
    // A group searches as its strictest member (so buses and first/last-mile vehicles follow the group's rules).
    const selection = await selectForProfile({
      body: { ...body, profile: travel.profile }, policy: travel, rule, travelTime, badWeather: weatherAssessment.bad, flood,
      members: group?.policy ? group.memberProfiles : [profile], people: Math.max(1, people),
    })
    const { excludedRoutes, monsoon: monsoonReport } = selection
    let { movedForWater } = selection
    const allWalkingMeters = selection.routes.map((route) => route.totalWalkingMeters)

    // Load authenticated user's profile preferences
    let userPreferences: import("../types").UserPreferences | undefined = undefined
    const authUserId = options.userId

    if (authUserId && mongoose.connection.readyState === 1) {
      try {
        const dbUser = await oncePerPlan(`user ${authUserId}`, () => User.findById(authUserId).exec())
        if (dbUser?.preferences) {
          userPreferences = dbUser.preferences
        }
      } catch {
        // Non-fatal — fall back to baseline defaults
      }
    }

    // Phase 4 fix (B2) — the enrichment loop below used to score each route
    // with User.transitDNA.learnedWeights ("personalizedWeights"), but
    // mlPreferenceService.rankRoutes() (called further down, after
    // enrichment) scores from UserPreferenceModel via getModelStatus() and
    // always overwrites transitDnaScore whenever there are 2+ candidate
    // routes — so that computation was discarded on every multi-route
    // request. It was NOT discarded for a single-route result (rankRoutes()
    // returns a 1-route set unchanged), so fetching the weights from the
    // same source used below keeps that one real case correct too, instead
    // of silently reading a value (User.transitDNA.learnedWeights) nothing
    // else in the system treats as authoritative.
    const { weights: scoringWeights } = await mlPreferenceService.getModelStatus(authUserId, profile, userPreferences)

    // Enrich each route with weather, crowd, reliability, and intelligence scores
    const enriched: EnrichedRoute[] = await Promise.all(
      selection.routes.map(async (route, index) => {
        const enrichedRoute: EnrichedRoute = {
          ...route,
          weatherImpact: calculateWeatherImpact(
            weather ?? undefined,
            route.totalWalkingMeters,
            allWalkingMeters.filter((_, otherIndex) => otherIndex !== index),
          ),
          // (The same ride in another vehicle has no reading of its own.)
          crowd: selection.crowd.get(route.id) ?? (await crowdService.routeSummary(route, travelTime, { busCrowd: body.busCrowd })),
        }

        // Bug fix — confirmed by manually testing every profile: a route
        // through a known HIGH-crowd station was ranked and shown with no
        // indication at all that crowding might matter for a profile like
        // pregnant/stroller/senior/wheelchair/luggage/reduced_mobility — the
        // soft ranking weight alone (mlPreferenceService.ts) can still be
        // outvoted by faster/cheaper options, so the rider needs to actually
        // SEE this, the same way they already see a walking-distance warning
        // (accessibilityService.ts's walkingWarnings). Appended here, after
        // crowd is computed, rather than inside accessibilityService itself,
        // so the existing hard-constraint accessibility engine stays
        // untouched — this is a pure warning, never a route rejection, and
        // only fires on a genuinely known (not "UNAVAILABLE") HIGH reading.
        if (
          profile !== "standard" &&
          enrichedRoute.crowd?.level === "HIGH" &&
          enrichedRoute.crowd?.source !== "UNAVAILABLE" &&
          enrichedRoute.accessibility
        ) {
          const packed = packedLeg(enrichedRoute.crowd)
          enrichedRoute.accessibility.warnings.push(packed
            ? `${packedText(packed)}: ${packed.label}, ${packed.from} → ${packed.to}. You will probably have to stand.`
            : "This route passes through a very crowded station: it may be hard to move around there.")
        }

        // Rule-based prototype reliability estimate (not a calibrated ML model)
        enrichedRoute.reliability = reliabilityService.calculateReliability(enrichedRoute)

        // Data-driven 90% prediction interval derived from historical journey duration prediction errors
        // and Data-Driven Monte Carlo simulation (1,000 empirical trials over historical delay distribution)
        ;[enrichedRoute.confidenceInterval, enrichedRoute.missedConnectionRisk] = await Promise.all([
          reliabilityService.calculateConfidenceInterval(enrichedRoute, body.departureTime),
          reliabilityService.calculateMissedConnectionRisk(enrichedRoute),
        ])

        // Smart departure suggestion — null when no departure time was supplied,
        // so the frontend can honestly ask the user to pick one.
        enrichedRoute.departureSuggestion =
          (await reliabilityService.calculateSmartDeparture(enrichedRoute, body.departureTime)) ?? undefined

        // Last-mile connectivity options
        enrichedRoute.lastMileOptions = reliabilityService.calculateLastMileOptions(enrichedRoute)

        // The match on the card when this is the only route. With two or more, rankRoutes() below works it out again from
        // the same weights, comparing the routes with each other.
        const [{ score }] = scoreCandidates([enrichedRoute], scoringWeights, userPreferences)
        enrichedRoute.transitDnaScore = matchPercent(score, scoringWeights, userPreferences)

        // Problem 9 — relative (0-100) sustainability score, an additional
        // decision-support metric. Not part of the 7-feature ML ranking model.
        const sustainability = sustainabilityService.calculateSustainability(enrichedRoute)
        enrichedRoute.sustainabilityScore = sustainability.sustainabilityScore
        enrichedRoute.sustainabilitySummary = sustainability.sustainabilitySummary

        return enrichedRoute
      }),
    )

    if (enriched.length === 0) {
      throw new AppError(NO_ACCESSIBLE_ROUTE_MESSAGE, 404, { excludedRoutes })
    }

    // The rules decide WHICH routes are offered, for everyone. They also decide the ORDER, until TransitDNA has learned this
    // rider's own (or, without accessibility needs, until the rider sets preferences of their own). A learned order never adds
    // a route and never breaks a profile's promise (keepPromises).
    const learned = await mlPreferenceService.rankRoutes(authUserId, enriched, profile, userPreferences)
    const { isPersonalized } = learned
    // (Someone who is late wants the quickest, not their usual order.)
    const ownOrder = !options.hurry && enriched.length > 1 && (isPersonalized || (!policy && hasOwnPreferences(userPreferences)))
    const placeByRules = new Map(enriched.map((route, i) => [route.id, i + 1]))
    // (A rider with accessibility needs sees no learned scores while the rules decide the order.)
    const scored: EnrichedRoute[] = policy && !ownOrder ? enriched
      : learned.rankedRoutes.map(({ whyFirst: _why, ...route }) => ({ ...route, defaultRank: placeByRules.get(route.id) }))
    // What a group pays is what the group compares.
    const fareOf = (route: EnrichedRoute) => (people > 1 ? groupFare(route, people).total : route.totalFare)
    let rankedRoutes = ownOrder ? keepPromises(scored, rule, fareOf) : [...scored].sort((a, b) => placeByRules.get(a.id)! - placeByRules.get(b.id)!)
    let statusMessage = !policy ? learned.statusMessage
      : ownOrder ? `${policy.label} rules chose the ${rankedRoutes.length} suitable options; your learned preferences put them in order`
      : `${policy.label} profile rules: limited walking, ${policy.bus === "never" ? "no buses" : "only quiet buses"}, ${policy.packedTrain === "never" ? "no packed trains" : "packed trains last"}`
    if (rankedRoutes.length > 1) {
      // What was learned gets the credit only for a place it gave: not for one that a rule gave.
      const byLearning = ownOrder && rankedRoutes[0] === scored[0] ? explainFirst(rankedRoutes[0], rankedRoutes[1], isPersonalized) : []
      const shown = rankedRoutes.map((route) => selection.facts.get(route.id)).filter((facts): facts is Candidate => Boolean(facts))
      rankedRoutes[0].whyFirst = byLearning.length > 0 ? byLearning
        : [explainPlace(shown, rule, profileLabel(profile), selection.noMetroBecause && METRO_MISSING_TEXT[selection.noMetroBecause])]
    }
    // In the wet, a route that stays clear of the severe flooding spots goes first if it is not much slower ("fastest" and
    // "cheapest" keep their promise instead). In the rules' order that is already done.
    if (ownOrder) {
      const [firstBefore] = rankedRoutes
      if (monsoonReport.active && rule.order === "score") rankedRoutes = preferFloodFree(rankedRoutes)
      movedForWater = rankedRoutes[0] !== firstBefore
      if (movedForWater) delete firstBefore.whyFirst
    }
    // "TransitDNA moved it up for you" is said only of a place that learning gave, not one a rule or the water gave.
    if (ownOrder && rankedRoutes[0] !== scored[0]) delete rankedRoutes[0].defaultRank
    // Moved up for the water, not for its score: say so.
    const quickestOther = Math.min(...rankedRoutes.slice(1).map((route) => route.totalDurationSeconds))
    const keptDry = movedForWater ? spotsFirstAvoids(rankedRoutes) : []
    if (keptDry.length > 0) {
      const slowerBy = Math.round((rankedRoutes[0].totalDurationSeconds - quickestOther) / 60)
      rankedRoutes[0].whyFirst = [`Listed first because it stays clear of flooding at ${keptDry.slice(0, 2).map(floodPlace).join(" and ")}${slowerBy > 0 ? `, for ${slowerBy} min more` : ""}.`]
    }

    if (policy) decorateForProfile(rankedRoutes, policy)
    else rankedRoutes = multimodalService.labelOptions(rankedRoutes, fareOf)

    // Attach plain-language explainability reasons and an honest personalization
    // status to each route (Problem 23 — surfaced in the UI as a badge, distinct
    // from a merely profile-based recommendation).
    rankedRoutes.forEach((route) => {
      route.whyRecommended = transitDnaService.generateWhyRecommended(
        route,
        rankedRoutes,
        profile,
        userPreferences,
        isPersonalized,
      )
      route.isPersonalized = isPersonalized
    })

    // Every other option says plainly what it buys and what it costs against the first one.
    const shownMinutes = (route: EnrichedRoute) => Math.round(route.totalDurationSeconds / 60)
    for (const route of rankedRoutes.slice(1)) {
      route.tradeOff = { extraFare: Math.round(fareOf(route)) - Math.round(fareOf(rankedRoutes[0])), savedMinutes: shownMinutes(rankedRoutes[0]) - shownMinutes(route) }
    }
    // Heavy bags on the metro: BMRCL allows one bag of a certain size, so the screen says which.
    if ((group?.memberProfiles ?? [profile]).some((member) => member === "luggage")) {
      for (const route of rankedRoutes) if (usesMode(route, "metro")) route.bagRule = true
    }

    // A rider near bus stops at both ends who sees no bus is told whether none was found, or whether it lost to these options.
    // (Riders with limits are told why their buses were left out, in the list of removed routes.)
    const noBusInResults = travel.bus === "any" && !rankedRoutes.some((route) => usesMode(route, "bus"))
    let busAlternativeNote = ""
    if (noBusInResults) {
      const [originBus, destinationBus] = await Promise.all([
        multimodalService.getNearbyTransit(body.origin.latitude, body.origin.longitude),
        multimodalService.getNearbyTransit(body.destination.latitude, body.destination.longitude),
      ])
      if (originBus.bus && destinationBus.bus) {
        busAlternativeNote =
          ` A bus stop exists near both your origin (${originBus.bus.stationName}) and destination (${destinationBus.bus.stationName}), ` +
          (selection.busFound ? "but every bus route found for this trip takes longer or costs more than the options listed." : "but no bus route between them was found for this trip.")
      }
    }

    // Nobody asks where the metro is on a short ride; everyone does when a list has only autos and cabs.
    const wondered = rankedRoutes.every((route) => routeKind(route) === "road")
      && haversineDistance(body.origin.latitude, body.origin.longitude, body.destination.latitude, body.destination.longitude) >= METRO_EXPECTED_FROM_M
    const noMetro: NoMetro | undefined = !selection.noMetroBecause ? undefined
      : selection.metroClosed ? { reason: metroOpenAt(travelTime) ? "closing" : "closed" }
      : wondered ? { reason: selection.noMetroBecause } : undefined

    const longWalkRemains = weatherAssessment.bad && rankedRoutes.some(hasLongWalk)
    // Kannada names for the metro stations and bus stops on every route (shown when the app is in Kannada).
    for (const route of rankedRoutes) {
      for (const segment of route.segments) {
        for (const end of [segment.from, segment.to]) {
          const kn = kannadaNameFor(end.name)
          if (kn) end.nameKn = kn
        }
      }
    }

    // A group's rules say who each one is for ("A working lift at every metro station — for the stroller").
    const byWhom = group?.rules.map((r) => `${r.rule}${r.for.length > 0 && !r.for.includes("everyone") ? ` — for ${r.for.join(", ")}` : ""}.`) ?? []
    const orderRule = describeOrder(rule, travel.bus !== "never")
    const ownRules = GENERAL_PROFILE_RULES[profile] ?? [
      ...describePolicy(travel), orderRule,
      ...(selection.limitsDropped ? ["No route keeps to these limits on this trip, so every route that runs is offered."] : []),
    ]
    const profileRules = [...byWhom, ...(group?.policy ? [orderRule] : ownRules)]

    // Travel Together: what the whole group pays for each option (tickets each; autos and cabs shared).
    if (group && group.people > 1) {
      for (const route of rankedRoutes) route.groupFare = groupFare(route, group.people)
      // (The explanation already reads "Best for your group": the merged policy's noun is "your group".)
      if (group.policy) statusMessage = `Travelling together (${group.description}): everyone's rules, the strictest of each`
    }

    // What the weather changed (a counterfactual: the same trip, same profile, in clear weather). Only in bad weather.
    let weatherEffect: WeatherEffect = {
      changed: false,
      checked: WEATHER_RULE_TEXT,
      summary: weather
        ? `${weather.condition}, ${weather.temperatureC}°C${weather.rainMm ? `, ${weather.rainMm} mm rain` : ""} — no weather rule applies, so the routes are the same as in clear weather.`
        : "Weather unavailable — routes were planned without it.",
    }
    if (weatherAssessment.bad && !options.skipWeatherEffect && rankedRoutes[0]) {
      try {
        const clear = await planTrip({ ...body, weather: "clear" }, { ...options, skipWeatherEffect: true, skipPaths: true })
        const withWeather = compareRoute(rankedRoutes[0])
        const withoutWeather = clear.rankedRoutes[0] ? compareRoute(clear.rankedRoutes[0]) : undefined
        const changed = Boolean(withoutWeather) && (withoutWeather!.legs.join("|") !== withWeather.legs.join("|"))
        const signed = (n: number, unit: string) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)}${unit}`
        weatherEffect = {
          changed,
          checked: WEATHER_RULE_TEXT,
          withWeather,
          ...(withoutWeather ? { withoutWeather } : {}),
          summary: !withoutWeather
            ? `${weatherAssessment.headline}: walks over 300 m were replaced with an auto or a cab.`
            : changed
              ? `Because of ${weatherAssessment.headline.toLowerCase()}, the best route changed: ${withWeather.walkingMeters} m of walking instead of ${withoutWeather.walkingMeters} m in clear weather (${signed(withWeather.durationMinutes - withoutWeather.durationMinutes, " min")}, ${signed(withWeather.fare - withoutWeather.fare, "")} Rs).`
              : `${weatherAssessment.headline}: the best route has no walk over 300 m, so nothing needed to change.`,
        }
      } catch {
        // The comparison is a nice-to-have; the plan itself stands.
      }
    }
    return {
      weather: summariseWeather(weather, weatherAssessment, longWalkRemains),
      rankedRoutes: options.skipPaths ? rankedRoutes : [...(await multimodalService.drawRoutes(rankedRoutes.slice(0, DRAWN_AT_ONCE))), ...rankedRoutes.slice(DRAWN_AT_ONCE)], statusMessage, isPersonalized, excludedRoutes, busAlternativeNote: busAlternativeNote.trim(), profileRules, weatherEffect,
      ...(group && group.people > 1 ? { group: { description: group.description, people: group.people, rules: group.rules } } : {}),
      ...(monsoonReport.active ? { monsoon: describeMonsoon(monsoonReport, rankedRoutes) } : {}),
      ...(noMetro ? { noMetro } : {}),
      ...(selection.quieterTime ? { quieterTime: selection.quieterTime } : {}),
    }
  }
}


// ── Compare every profile on one trip (judge-demo plan, phase 3) ─────────────

export const COMPARE_PROFILES = ["standard", "fastest", "cheapest", "comfort", "wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"] as const
const GENERAL_LABELS: Record<string, string> = { standard: "Standard", fastest: "Fastest", cheapest: "Cheapest", comfort: "Comfort" }
export const profileLabel = (profile: string) => GENERAL_LABELS[profile] ?? (isPolicyProfile(profile) ? PROFILE_POLICIES[profile].label : profile)

export interface ComparedRoute {
  durationMinutes: number
  fare: number
  walkingMeters: number
  transfers: number
  crowdLevel?: string
  legs: string[]
}

export interface ProfileComparisonRow {
  profile: string
  label: string
  best?: ComparedRoute
  optionsCount: number
  excludedCount: number
  excludedByReason: Record<string, number>
  rules: string[]
  differsFromStandard: string[]
  error?: string
}

/** One line per leg, the way a rider reads it: "Bus 226-NA: Kumbalagodu → Kengeri Metro Station". */
export function describeLegs(route: MultimodalRoute): string[] {
  return route.segments.flatMap((segment) => {
    const km = Math.round(segment.distanceMeters / 100) / 10
    if (segment.mode === "walking") return segment.distanceMeters >= 30 ? [`Walk ${Math.round(segment.distanceMeters)} m`] : []
    if (segment.mode === "auto") {
      const vehicle = segment.vehicle === "accessible_cab" ? "Accessible cab" : segment.vehicle === "cab" ? "Cab" : "Auto"
      return [`${vehicle} ${km} km`]
    }
    if (segment.mode === "bus") return [`Bus ${segment.transitDetails?.routeNumber ?? ""}: ${segment.from.name} → ${segment.to.name}`]
    return [`Metro (${segment.transitDetails?.lineName ?? "metro"}): ${segment.from.name.replace(/ Metro$/, "")} → ${segment.to.name.replace(/ Metro$/, "")}`]
  })
}

export function compareRoute(route: EnrichedRoute): ComparedRoute {
  return {
    durationMinutes: Math.round(route.totalDurationSeconds / 60),
    fare: Math.round(route.totalFare),
    walkingMeters: Math.round(route.totalWalkingMeters),
    transfers: route.transferCount,
    // (Nobody else is in an auto or a cab: a ride by road has no crowd to compare.)
    ...(usesMode(route, "metro") || usesMode(route, "bus") ? { crowdLevel: route.crowd?.level } : {}),
    legs: describeLegs(route),
  }
}

const rideSignature = (legs: string[]) => legs.filter((leg) => !leg.startsWith("Walk")).map((leg) => leg.replace(/ [\d.]+ km$/, "")).join(" | ")

const ROAD_LEG = /^(Accessible cab|Cab|Auto) (.+)$/
const BY_VEHICLE: Record<string, string> = { "Accessible cab": "A wheelchair-accessible cab", Cab: "An app cab", Auto: "An auto" }
const usesTransit = (route: ComparedRoute) => route.legs.some((leg) => /^(Bus|Metro) /.test(leg))

/** Why the bus that Standard takes is not on this profile's list. Nothing when a bus is on it, or when any bus may be used. */
function whyNoBus(profile: string, standard: ComparedRoute, plan: ComparedPlan): string | undefined {
  const bus = standard.legs.find((leg) => leg.startsWith("Bus "))
  const { bus: rule, noun } = isPolicyProfile(profile) ? PROFILE_POLICIES[profile] : generalPolicy(profile as GeneralProfile, false)
  if (!bus || rule === "any" || plan.rankedRoutes.some((route) => usesMode(route, "bus"))) return undefined
  if (rule === "never") return `No bus: buses are never suggested for ${noun}.`
  const removed = plan.excludedRoutes.find((route) => route.summary.includes(`(bus ${bus.slice(4, bus.indexOf(":"))})`))
  return `No bus: ${removed ? removed.reason[0].toLowerCase() + removed.reason.slice(1) : "none keeps to the rules of this profile on this trip."}`
}

type ComparedPlan = Pick<TripPlan, "rankedRoutes" | "excludedRoutes">

/** Why this profile's first route is not Standard's, by the rules that put it first, or what differs when it is the same. */
export function explainDifference(profile: string, route: ComparedRoute, standard: ComparedRoute | undefined, plan: ComparedPlan): string[] {
  if (!standard || profile === "standard") return []
  const signed = (n: number, unit: string) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)}${unit}`
  const [first] = plan.rankedRoutes
  const why = first.whyFirst?.[0] ?? "The only option for this trip that keeps to the rules of this profile."
  const policy = isPolicyProfile(profile) ? PROFILE_POLICIES[profile] : undefined
  const slower = route.durationMinutes - standard.durationMinutes
  const road = route.legs.map((leg) => ROAD_LEG.exec(leg)).find(Boolean)
  const lines = rideSignature(route.legs) === rideSignature(standard.legs)
    ? [
        `Same vehicles as Standard — that route already meets the ${profileLabel(profile)} rules.`,
        why,
        slower !== 0 && `Timed for this rider: ${route.durationMinutes} min (${signed(slower, " min")}).`,
        first.profileInsights?.seatReason,
      ]
    : [
        whyNoBus(profile, standard, plan),
        why,
        road && !standard.legs.some((leg) => ROAD_LEG.test(leg)) && `${BY_VEHICLE[road[1]]} ${usesTransit(route) ? "covers the first/last mile" : "all the way"} (${road[2]}).`,
        `${route.durationMinutes} min (${signed(slower, " min")}), Rs ${route.fare} (${signed(route.fare - standard.fare, "")}), ${route.walkingMeters} m walking (Standard ${standard.walkingMeters} m).`,
        first.profileInsights?.seatReason,
        route.crowdLevel && standard.crowdLevel && route.crowdLevel !== standard.crowdLevel && `${route.crowdLevel} crowd instead of ${standard.crowdLevel}.`,
        route.transfers !== standard.transfers && `${route.transfers} change${route.transfers === 1 ? "" : "s"} instead of ${standard.transfers}.`,
      ]
  if (policy && route.walkingMeters > 0) lines.push(`Walking timed at ${policy.walkSpeedMps} m/s (Standard 1.3 m/s).`)
  return lines.filter((line): line is string => Boolean(line)).slice(0, 5)
}

/**
 * Plans the same trip for every profile (the real pipeline, one profile at a time) and says, per profile, what it chose,
 * which rules it applied, what it ruled out and how that differs from Standard.
 */
export function compareProfiles(body: MultimodalRequest, options: { userId?: string } = {}): ReturnType<typeof compareWithin> {
  return withPlanScope(() => compareWithin(body, options))
}

async function compareWithin(body: MultimodalRequest, options: { userId?: string }): Promise<{ rows: ProfileComparisonRow[]; distinctBestRoutes: number; weather?: WeatherReport }> {
  const rows: ProfileComparisonRow[] = []
  const plans: Record<string, TripPlan> = {}
  let weather: WeatherReport | undefined
  const planOne = async (profile: string): Promise<ProfileComparisonRow> => {
    try {
      const plan = await planTrip({ ...body, profile: profile as MultimodalRequest["profile"] }, { ...options, skipWeatherEffect: true, skipPaths: true })
      weather = weather ?? plan.weather
      const excludedByReason: Record<string, number> = {}
      for (const e of plan.excludedRoutes) excludedByReason[e.reasonType] = (excludedByReason[e.reasonType] ?? 0) + 1
      plans[profile] = plan
      return {
        profile, label: profileLabel(profile),
        best: plan.rankedRoutes[0] ? compareRoute(plan.rankedRoutes[0]) : undefined,
        optionsCount: plan.rankedRoutes.length,
        excludedCount: plan.excludedRoutes.length,
        excludedByReason,
        rules: plan.profileRules,
        differsFromStandard: [],
      }
    } catch (err) {
      return { profile, label: profileLabel(profile), optionsCount: 0, excludedCount: 0, excludedByReason: {}, rules: [], differsFromStandard: [], error: (err as Error).message }
    }
  }
  // Standard first (it fills the shared road-leg cache), then the other nine three at a time: one after another took
  // over 40 s on the live server, close to the page's 60 s limit. Rows keep COMPARE_PROFILES order.
  const [first, ...others] = COMPARE_PROFILES
  const results: ProfileComparisonRow[] = [await planOne(first)]
  for (let i = 0; i < others.length; i += 3) results.push(...(await Promise.all(others.slice(i, i + 3).map(planOne))))
  rows.push(...results)
  const standard = rows.find((row) => row.profile === "standard")?.best
  for (const row of rows) {
    if (row.best) row.differsFromStandard = explainDifference(row.profile, row.best, standard, plans[row.profile])
  }
  const distinctBestRoutes = new Set(rows.filter((row) => row.best).map((row) => rideSignature(row.best!.legs))).size
  return { rows, distinctBestRoutes, weather }
}
