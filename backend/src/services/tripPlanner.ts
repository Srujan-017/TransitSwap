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
import { oncePerPlan, withPlanScope } from "../utils/planScope"
import { describeRoute } from "../utils/routeDescription"
import { AppError } from "../middleware/errorHandler"
import {
  PROFILE_POLICIES, applyProfileTiming, buildProfileFit, compareKeys, coreSignature, describePolicy, evaluatePolicy, fitKey, isPolicyProfile, metroOpenAt,
  seatLikelihood, stationNeedVerdict, type PolicyProfile, type ProfilePolicy, type SeatLikelihood, type StationNeedVerdict,
} from "./profilePolicy"
import { groupFare, mergePolicies, normaliseTravellers, type GroupRule } from "./groupPolicy"
import { applyMonsoon, describeMonsoon, FLOOD_AVOID_MAX_EXTRA_MIN, floodPlace, preferFloodFree, spotsFirstAvoids, type FloodConditions, type MonsoonReport } from "./floodService"
import { kannadaNameFor } from "../data/transitData"
import { floodReportService } from "./floodReportService"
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

const MAX_OPTIONS_SHOWN = 3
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
  crowd: Map<string, RouteCrowdSummary>
  excludedRoutes: ExcludedRouteSummary[]
  suitableCount: number
  monsoon: MonsoonReport
  /** The first route is first because it avoids flooding, not because of the profile's own order. */
  movedForWater: boolean
  /** The opening hours took a metro route away. */
  metroClosed: boolean
}

/**
 * Candidate selection for an accessibility profile. Generates the full pool (including autos for
 * the first and last mile and a door-to-door auto), applies the station and walking rules, then the
 * profile rules (modes, walking caps, crowd, metro hours), and keeps the best option for each
 * distinct way of travelling — at most three, best first.
 */
async function selectForProfile(
  body: MultimodalRequest,
  policy: ProfilePolicy,
  travelTime: Date,
  badWeather: boolean,
  flood: FloodConditions,
  memberProfiles: PolicyProfile[] = [policy.profile],
): Promise<ProfileSelection> {
  const generated = await multimodalService.generateRoutes(body, { pool: true, badWeather })
  if (generated.length === 0) {
    throw new AppError("No multimodal route found. The selected locations may be outside the demo transit service area.", 404)
  }
  let pool = generated
  let selection = await chooseFromPool(pool, body, policy, travelTime, flood, memberProfiles)
  // Legs the road router has not answered yet are asked for once more on the chosen options; then the rules are checked and
  // the options sorted again, on the real distances (a 120 m estimate may be a 200 m walk).
  const until = Date.now() + REFINE_BUDGET_MS
  for (let round = 0; round < REFINE_MAX_ROUNDS; round++) {
    const refined = await multimodalService.refinePool(pool, new Set(selection.routes.map((route) => route.id)), body.departureTime, until, flood.raining || flood.reports.length > 0)
    if (refined === pool) break
    pool = refined
    selection = await chooseFromPool(pool, body, policy, travelTime, flood, memberProfiles)
  }
  return selection
}

async function chooseFromPool(
  generated: MultimodalRoute[],
  body: MultimodalRequest,
  policy: ProfilePolicy,
  travelTime: Date,
  flood: FloodConditions,
  memberProfiles: PolicyProfile[],
): Promise<ProfileSelection> {
  // The candidates as THIS rider would travel them: their own walking pace, extra minutes at every change, and the
  // first/last mile by their vehicle (app cab / wheelchair-accessible cab). Boarding times are recomputed to match.
  const departure = parseLocalDateTime(body.departureTime)
  const pool = generated.map((route) => multimodalService.refreshBoardingEstimates(applyProfileTiming(route, policy), departure))

  // Every member's own accessibility rules, one after another (a group's route must suit each of them; a single rider is
  // a group of one).
  let remaining: MultimodalRoute[] = pool
  let feasible: Awaited<ReturnType<typeof accessibilityService.partitionRoutes>>["feasible"] = []
  const excludedAll: ExcludedRouteSummary[] = []
  for (const member of memberProfiles) {
    const part = await accessibilityService.partitionRoutes(remaining, member, { simulateOutages: body.simulate?.outages })
    feasible = part.feasible
    remaining = part.feasible
    for (const { route, evaluation } of part.excluded) {
      const summary = toExcludedSummary(route, evaluation)
      excludedAll.push(memberProfiles.length > 1 ? { ...summary, reason: `For ${PROFILE_POLICIES[member].noun}: ${summary.reason}` } : summary)
    }
  }

  const withCrowd = await Promise.all(feasible.map(async (route) => ({ route, crowd: await crowdService.routeSummary(route, travelTime, { busCrowd: body.busCrowd }) })))
  const suitable: Array<{ route: (typeof feasible)[number]; crowd: RouteCrowdSummary; key: number[]; seat: SeatLikelihood; stations: StationNeedVerdict }> = []
  const exclude = (route: MultimodalRoute, reasonType: ExcludedRouteSummary["reasonType"], reason: string) => excludedAll.push({
    summary: describeRoute(route),
    durationMinutes: Math.round(route.totalDurationSeconds / 60),
    walkingMeters: Math.round(route.totalWalkingMeters),
    reasonType,
    reason,
  })
  let metroClosed = false
  for (const { route, crowd } of withCrowd) {
    const verdict = evaluatePolicy(route, crowd, travelTime, policy)
    if (verdict.blocked) {
      if (verdict.reasonType === "service_hours") metroClosed = true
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
    const seat = seatLikelihood(route, travelTime)
    suitable.push({ route, crowd, seat, stations, key: fitKey(route, crowd.level, policy, { seatLikely: seat.likely, stationPenalty: stations.penalty }) })
  }

  // Pregnant and stroller riders: a MEDIUM-crowd metro/bus option is ruled out whenever a LOW-crowd one exists.
  const usesTransit = (route: MultimodalRoute) => route.segments.some((segment) => segment.mode === "metro" || segment.mode === "bus")
  if (policy.avoidMediumWhenLowExists && suitable.some((entry) => usesTransit(entry.route) && entry.crowd.level === "LOW")) {
    for (let i = suitable.length - 1; i >= 0; i--) {
      const entry = suitable[i]
      if (usesTransit(entry.route) && entry.crowd.level === "MEDIUM") {
        exclude(entry.route, "crowd", `MEDIUM crowd at that time — a LOW-crowd option exists, which is better for ${policy.noun} (less standing in a busy carriage).`)
        suitable.splice(i, 1)
      }
    }
  }

  if (suitable.length === 0) {
    throw new AppError(NO_ACCESSIBLE_ROUTE_MESSAGE, 404, { excludedRoutes: dedupeExcluded(excludedAll) })
  }

  // Monsoon mode, before the best three are picked: flooded time counts, and a route through a confirmed flood or on foot
  // through a severe spot goes when another suitable one avoids it.
  const wet = applyMonsoon(suitable.map((entry) => entry.route), flood.raining, flood.reports)
  if (wet.report.active) {
    const entryOf = new Map(suitable.map((entry) => [entry.route.id, entry]))
    suitable.length = 0
    for (const route of wet.routes) {
      const entry = entryOf.get(route.id)!
      suitable.push({ ...entry, route, key: fitKey(route, entry.crowd.level, policy, { seatLikely: entry.seat.likely, stationPenalty: entry.stations.penalty }) })
    }
  }
  // Staying dry is worth up to FLOOD_AVOID_MAX_EXTRA_MIN; a longer detour has to be better in some other way too.
  const worthIt = (wetter: MultimodalRoute, drier: MultimodalRoute) => drier.totalDurationSeconds <= wetter.totalDurationSeconds + FLOOD_AVOID_MAX_EXTRA_MIN * 60
  const severeSpots = (route: MultimodalRoute) => new Set((route.floodWarnings ?? []).filter((w) => w.severity === "severe").map((w) => w.spotId)).size

  // Never offer a route that another suitable one beats on time, fare, walking AND crowd — e.g. an
  // auto -> metro -> auto that is slower and dearer than a plain auto.
  const crowdRank = (level?: string) => (level === "HIGH" ? 2 : level === "MEDIUM" ? 1 : 0)
  const beats = (a: (typeof suitable)[number], b: (typeof suitable)[number]) => {
    const noWorse =
      a.route.totalDurationSeconds <= b.route.totalDurationSeconds && a.route.totalFare <= b.route.totalFare &&
      a.route.totalWalkingMeters <= b.route.totalWalkingMeters && crowdRank(a.crowd.level) <= crowdRank(b.crowd.level) &&
      (severeSpots(a.route) <= severeSpots(b.route) || !worthIt(a.route, b.route))
    const better =
      a.route.totalDurationSeconds < b.route.totalDurationSeconds || a.route.totalFare < b.route.totalFare ||
      a.route.totalWalkingMeters < b.route.totalWalkingMeters || crowdRank(a.crowd.level) < crowdRank(b.crowd.level) ||
      severeSpots(a.route) < severeSpots(b.route)
    return noWorse && better
  }
  const allSuitable = [...suitable]
  const undominated = suitable.filter((entry) => !suitable.some((other) => other !== entry && beats(other, entry)))
  suitable.length = 0
  suitable.push(...undominated)

  suitable.sort((a, b) => compareKeys(a.key, b.key))
  const bestPerOption = new Map<string, (typeof suitable)[number]>()
  for (const entry of suitable) {
    const core = coreSignature(entry.route)
    if (!bestPerOption.has(core)) bestPerOption.set(core, entry)
  }
  let chosen = [...bestPerOption.values()].slice(0, MAX_OPTIONS_SHOWN)
  const firstByRules = chosen[0].route
  if (wet.report.active) {
    let shown = preferFloodFree([...bestPerOption.values()].map((entry) => entry.route)).slice(0, MAX_OPTIONS_SHOWN)
    if (flood.raining) shown = withMetroOption(shown, allSuitable.map((entry) => entry.route))
    chosen = shown.map((route) => allSuitable.find((entry) => entry.route === route)!)
  }
  for (const entry of chosen) {
    entry.route.profileInsights = {
      walkSpeedMps: policy.walkSpeedMps,
      transferBufferMin: policy.transferBufferMin,
      seatLikely: entry.seat.likely,
      ...(policy.prefersSeat && entry.seat.reason ? { seatReason: entry.seat.reason } : {}),
      ...(entry.stations.facts.length ? { stationFacts: entry.stations.facts } : {}),
    }
  }

  const routes = await Promise.all(chosen.map((entry) => multimodalService.snapRouteGeometry(entry.route)))
  const crowd = new Map(chosen.map((entry, i) => [routes[i].id, entry.crowd] as const))
  return { routes, crowd, excludedRoutes: dedupeExcluded(excludedAll), suitableCount: bestPerOption.size, monsoon: wet.report, movedForWater: chosen[0].route !== firstByRules, metroClosed }
}

const usesAuto = (route: MultimodalRoute) => route.segments.some((segment) => segment.mode === "auto")
// An auto alternative is only worth showing a standard rider when it saves real time.
export const STANDARD_AUTO_MIN_SAVING_S = 10 * 60
// "Comfort" never picks something this much slower than the quickest option on the list.
export const COMFORT_MAX_SLOWDOWN = 1.5
const MAX_GENERAL_OPTIONS = 4

/**
 * In rain the list keeps a metro option when there is one (the train is the one ride that is never flooded), unless even the
 * quickest takes far longer (METRO_IN_RAIN_MAX_SLOWDOWN).
 */
function withMetroOption<T extends MultimodalRoute>(shown: T[], all: T[]): T[] {
  const usesMetro = (route: T) => route.segments.some((segment) => segment.mode === "metro")
  if (shown.length === 0 || shown.some(usesMetro)) return shown
  const limit = Math.min(...shown.map((route) => route.totalDurationSeconds)) * METRO_IN_RAIN_MAX_SLOWDOWN
  const metro = all.filter((route) => usesMetro(route) && route.totalDurationSeconds <= limit).sort((a, b) => a.totalDurationSeconds - b.totalDurationSeconds)[0]
  return metro ? [...shown, metro] : shown
}

/**
 * Which options a rider without an accessibility profile is shown (the learned ranker orders them afterwards):
 *  - standard: walking/bus/metro first, as before, plus at most ONE auto option when it saves 10+ minutes;
 *  - fastest: everything, autos included, so the quickest really is on the list;
 *  - comfort: everything, but nothing 1.5x slower than the quickest (comfort is not "any length of trip");
 *  - cheapest: unchanged (no autos were generated).
 * In bad weather autos already replace long walks for everyone, so the standard rule is not applied then.
 */
export function shapeOptionsForProfile<T extends MultimodalRoute>(routes: T[], profile: string, badWeather: boolean): T[] {
  if (routes.length <= 1) return routes
  if (profile === "standard" && !badWeather) {
    const transitOnly = routes.filter((route) => !usesAuto(route))
    if (transitOnly.length === 0) return routes.slice(0, MAX_GENERAL_OPTIONS)
    const bestTransit = Math.min(...transitOnly.map((route) => route.totalDurationSeconds))
    const fasterAuto = routes
      .filter((route) => usesAuto(route) && route.totalDurationSeconds <= bestTransit - STANDARD_AUTO_MIN_SAVING_S)
      .sort((a, b) => a.totalDurationSeconds - b.totalDurationSeconds || a.totalFare - b.totalFare)[0]
    return fasterAuto ? [...transitOnly, fasterAuto] : transitOnly
  }
  if (profile === "comfort") {
    const quickest = Math.min(...routes.map((route) => route.totalDurationSeconds))
    const reasonable = routes.filter((route) => route.totalDurationSeconds <= quickest * COMFORT_MAX_SLOWDOWN)
    return (reasonable.length > 0 ? reasonable : routes).slice(0, MAX_GENERAL_OPTIONS)
  }
  if (profile === "fastest") {
    return [...routes].sort((a, b) => a.totalDurationSeconds - b.totalDurationSeconds).slice(0, MAX_GENERAL_OPTIONS)
  }
  return routes
}

// When a profile's guard (not the score) put a route first, this is the honest reason.
const GUARD_REASONS: Record<string, string> = {
  standard: "Listed first because Standard shows bus and metro options before the one 'faster with an auto' option.",
  fastest: "Listed first because it is the quickest option.",
  cheapest: "Listed first because it has the lowest fare.",
  comfort: "Listed first by the comfort ranking (crowd, changes and walking).",
}

const MAX_STANDARD_TRANSIT_OPTIONS = 3
// Within this much, "fastest" may keep the learned ranker's (cheaper) choice on top.
const FASTEST_TIE_S = 60
const CHEAPEST_TIE_RS = 5

/**
 * The learned ranker orders the options; these guards keep each profile's promise visible on top:
 *  - fastest: the quickest option is first (unless the ranker's choice is within a minute of it);
 *  - cheapest: the lowest fare is first (unless within Rs 5);
 *  - standard: bus/metro options first (at most three), then the one "faster with an auto" option.
 */
export function applyObjectiveGuards<T extends MultimodalRoute>(ranked: T[], profile: string, badWeather: boolean): T[] {
  if (ranked.length <= 1) return ranked
  const moveToFront = (pick: T) => [pick, ...ranked.filter((route) => route !== pick)]
  if (profile === "fastest") {
    const quickest = ranked.reduce((a, b) => (b.totalDurationSeconds < a.totalDurationSeconds ? b : a))
    return ranked[0].totalDurationSeconds - quickest.totalDurationSeconds > FASTEST_TIE_S ? moveToFront(quickest) : ranked
  }
  if (profile === "cheapest") {
    const cheapest = ranked.reduce((a, b) => (b.totalFare < a.totalFare ? b : a))
    const ordered = ranked[0].totalFare - cheapest.totalFare > CHEAPEST_TIE_RS ? moveToFront(cheapest) : ranked
    return ordered.slice(0, MAX_GENERAL_OPTIONS)
  }
  if (profile === "standard" && !badWeather) {
    const transit = ranked.filter((route) => !usesAuto(route)).slice(0, MAX_STANDARD_TRANSIT_OPTIONS)
    const autos = ranked.filter((route) => usesAuto(route))
    return transit.length > 0 ? [...transit, ...autos.slice(0, 1)] : ranked.slice(0, MAX_GENERAL_OPTIONS)
  }
  return ranked
}

// Labels, the "why this suits you" explanation, and wheelchair-specific wording for the chosen routes.
function decorateForProfile(routes: EnrichedRoute[], policy: ProfilePolicy, suitableCount: number) {
  routes.forEach((route, index) => {
    const rank = index + 1
    route.profileFit = buildProfileFit(route, rank, suitableCount, routes, policy)
    route.labelDisplay = rank === 1 ? "Best for you" : "Also suitable"
    route.labelColor = rank === 1 ? "#0f766e" : "#475569"
    // The first/last-mile vehicle is already set per leg (applyProfileTiming); the one-line summary says it too.
    if (route.segments.some((segment) => segment.vehicle === "accessible_cab")) route.summary = route.summary.replace(/Auto/g, "Accessible cab")
    else if (route.segments.some((segment) => segment.vehicle === "cab")) route.summary = route.summary.replace(/Auto/g, "Cab")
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
}

/** "closed": the metro is shut when the trip starts. "closing": it shuts before the rider could board. */
export interface NoMetro {
  reason: "closed" | "closing"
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
  "Rain of 0.5 mm/h or more, heavy rain (5 mm/h), a thunderstorm or a feels-like temperature of 35 °C or more replaces every walk over 300 m with an auto, and routes with less walking come first."

// What the general profiles do (the accessibility profiles describe themselves: describePolicy in profilePolicy.ts).
export const GENERAL_PROFILE_RULES: Record<string, string[]> = {
  standard: [
    "Bus and metro first, ordered by a balance of time, fare, walking, crowd and reliability (personalised once TransitDNA has learned you).",
    "One extra 'faster with an auto' option when it saves at least 10 minutes, with what it costs.",
  ],
  fastest: ["The quickest option first; autos are allowed for the first and last mile."],
  cheapest: ["The lowest fare first; walking, bus and metro only (no autos generated)."],
  comfort: ["Least crowd, fewest changes and least walking first; nothing 1.5x slower than the quickest option."],
}

export interface PlanOptions {
  userId?: string
  skipWeatherEffect?: boolean
  /** For answers that show no map: the routes' legs are measured, but the router is not asked for their paths. */
  skipPaths?: boolean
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

    // Accessibility profiles: candidates are chosen by the profile's own rules (profilePolicy.ts) and
    // come back already ordered, best first. Everyone else keeps the original flow.
    // Travel Together: a group plans with everyone's rules combined (the strictest of each), and the route must pass each
    // member's own accessibility rules. A group of adults only plans normally, with fares for the whole group.
    const travellers = normaliseTravellers(body.travellers)
    const people = travellers.reduce((n, t) => n + (t.count ?? 1), 0)
    const group = travellers.length > 0 && (people > 1 || travellers.some((t) => isPolicyProfile(t.profile))) ? mergePolicies(travellers) : undefined
    const policy = group?.policy ?? (isPolicyProfile(profile) ? PROFILE_POLICIES[profile] : undefined)
    let accessibilityFiltered: Array<MultimodalRoute & { accessibility?: AccessibilityEvaluation }>
    let excludedRoutes: ExcludedRouteSummary[]
    const precomputedCrowd = new Map<string, RouteCrowdSummary>()
    let suitableCount = 0
    // Monsoon mode: in rain, and wherever riders have reported flooding, routes are checked against BBMP's known flooding
    // spots and the live reports: a walk through a severe spot, or a leg through a confirmed flood, is dropped when another
    // route avoids it; buses and autos through a severe spot in rain lose time (an assumption); each route lists the
    // flooding spots it passes. This happens while options are being chosen, before the slower ones are thrown away.
    const raining = weatherAssessment.kind === "rain" || weatherAssessment.kind === "heavy_rain" || weatherAssessment.kind === "thunderstorm"
    const flood: FloodConditions = { raining, reports: await floodReportService.liveFloods() }
    let monsoonReport: MonsoonReport
    let movedForWater = false
    let metroClosed = false

    if (policy) {
      // A group searches as its strictest member (so buses and first/last-mile vehicles follow the group's rules).
      const selection = group?.policy
        ? await selectForProfile({ ...body, profile: policy.profile }, policy, travelTime, weatherAssessment.bad, flood, group.memberProfiles)
        : await selectForProfile(body, policy, travelTime, weatherAssessment.bad, flood)
      monsoonReport = selection.monsoon
      movedForWater = selection.movedForWater
      metroClosed = selection.metroClosed
      accessibilityFiltered = selection.routes
      excludedRoutes = selection.excludedRoutes
      suitableCount = selection.suitableCount
      for (const [id, crowd] of selection.crowd) precomputedCrowd.set(id, crowd)
    } else {
      // Autos for the first/last mile are offered to "fastest" and "comfort" (and to "standard" as one extra, clearly
      // labelled faster option, see shapeOptionsForProfile); "cheapest" stays on walking, bus and metro.
      const withAccessOptions = profile === "fastest" || profile === "comfort" || profile === "standard"
      const closed: { metro?: boolean } = {}
      const routes = await multimodalService.generateRoutes(body, {
        badWeather: weatherAssessment.bad,
        withAccessOptions,
        closed,
        ...(flood.raining || flood.reports.length > 0 ? { flood } : {}),
      })
      metroClosed = Boolean(closed.metro)
      if (routes.length === 0) {
        throw new AppError(
          "No multimodal route found. The selected locations may be outside the demo transit service area.",
          404,
        )
      }
      const partition = await accessibilityService.partitionRoutes(routes, profile, { simulateOutages: body.simulate?.outages })
      // Shaped before enrichment, so the reliability simulation only runs for options the rider will see.
      const wet = applyMonsoon(partition.feasible, flood.raining, flood.reports)
      monsoonReport = wet.report
      accessibilityFiltered = shapeOptionsForProfile(wet.routes, profile, weatherAssessment.bad)
      if (raining) accessibilityFiltered = withMetroOption(accessibilityFiltered, wet.routes)
      excludedRoutes = partition.excluded.map(({ route, evaluation }) => toExcludedSummary(route, evaluation))
    }
    const allWalkingMeters = accessibilityFiltered.map((route) => route.totalWalkingMeters)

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
      accessibilityFiltered.map(async (route, index) => {
        const enrichedRoute: EnrichedRoute = {
          ...route,
          weatherImpact: calculateWeatherImpact(
            weather ?? undefined,
            route.totalWalkingMeters,
            allWalkingMeters.filter((_, otherIndex) => otherIndex !== index),
          ),
          crowd: precomputedCrowd.get(route.id) ?? (await crowdService.routeSummary(route, travelTime, { busCrowd: body.busCrowd })),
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
          enrichedRoute.accessibility.warnings.push(
            `This route passes through a HIGH-crowd station — may be uncomfortable or difficult to navigate for your selected profile.`,
          )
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

    const crowdFiltered = enriched

    // Pairwise Logistic Regression ML Learning-to-Rank Engine + TransitDNA Explicit User Preferences
    // For accessibility profiles the order was already decided by the profile's rules (best first); the
    // learned ranker is for everyone else, and personalisation never overrides a safety rule.
    const ranking = policy
      ? {
          rankedRoutes: crowdFiltered,
          statusMessage: `${policy.label} profile rules: autos and metro first, limited walking, no crowded metro, buses only where allowed`,
          isPersonalized: false,
        }
      : await mlPreferenceService.rankRoutes(authUserId, crowdFiltered, profile, userPreferences)
    let { statusMessage, isPersonalized } = ranking
    // In the wet, a route that stays clear of the severe flooding spots goes first if it is not much slower. "Fastest" and
    // "cheapest" keep their promise instead (the time lost in the water is already counted, and the warning is shown).
    const avoidsWater = monsoonReport.active && profile !== "fastest" && profile !== "cheapest"
    const inOrder = (routes: EnrichedRoute[]) => {
      const guarded = applyObjectiveGuards(routes, profile, weatherAssessment.bad)
      const kept = raining ? withMetroOption(guarded, routes) : guarded
      return avoidsWater ? preferFloodFree(kept) : kept
    }
    let rankedRoutes = policy ? ranking.rankedRoutes : inOrder(ranking.rankedRoutes)
    if (!policy) movedForWater = avoidsWater && rankedRoutes[0] !== applyObjectiveGuards(ranking.rankedRoutes, profile, weatherAssessment.bad)[0]

    // The first route's "why it beat the second" is worked out on the final order (after the profile's guards). When a
    // guard, not the score, put it first (Standard lists bus and metro before the auto even if the score preferred the
    // auto), the reason is the guard — listing the features it happened to win on would credit the wrong thing.
    if (!policy) {
      for (const route of rankedRoutes) delete route.whyFirst
      if (rankedRoutes.length >= 2) {
        const guardDecided = rankedRoutes[0] !== ranking.rankedRoutes[0]
        const reasons = guardDecided ? [] : explainFirst(rankedRoutes[0], rankedRoutes[1], isPersonalized)
        rankedRoutes[0].whyFirst = reasons.length > 0 ? reasons : [GUARD_REASONS[profile] ?? "Listed first by this profile's rule."]
      }
      // "Without your travel history this route would be #N": the default-weights order with the same guards applied, so
      // a place the profile's rule gave a route is not credited to TransitDNA.
      if (isPersonalized) {
        const byDefault = [...ranking.rankedRoutes].sort((a, b) => (a.defaultRank ?? Infinity) - (b.defaultRank ?? Infinity))
        const guardedDefault = inOrder(byDefault).map((route) => route.id)
        for (const route of rankedRoutes) {
          const index = guardedDefault.indexOf(route.id)
          if (index >= 0) route.defaultRank = index + 1
          else delete route.defaultRank
        }
      }
    }

    // Accessibility profiles: the rules decide WHICH routes are suitable; once the rider's model is personalised, it
    // decides their ORDER (never adding a route the rules excluded).
    if (policy && rankedRoutes.length > 1 && authUserId) {
      const status = await mlPreferenceService.getModelStatus(authUserId, profile, userPreferences)
      if (status.isPersonalized) {
        const ruleOrder = rankedRoutes.map((route) => route.id)
        const scored = scoreCandidates(rankedRoutes, status.weights, userPreferences).sort((a, b) => b.score - a.score)
        rankedRoutes = scored.map(({ route, breakdown }) => ({ ...route, scoreBreakdown: breakdown, defaultRank: ruleOrder.indexOf(route.id) + 1 }))
        if (rankedRoutes.length >= 2) rankedRoutes[0].whyFirst = explainFirst(rankedRoutes[0], rankedRoutes[1], true)
        movedForWater = false
        isPersonalized = true
        statusMessage = `${policy.label} rules chose the ${rankedRoutes.length} suitable options; your learned preferences put them in order`
      }
    }

    if (policy && monsoonReport.active) {
      const [firstBefore] = rankedRoutes
      rankedRoutes = preferFloodFree(rankedRoutes)
      if (rankedRoutes[0] !== firstBefore) movedForWater = true
    }
    // Moved up for the water, not for its score: say so.
    const quickestOther = Math.min(...rankedRoutes.slice(1).map((route) => route.totalDurationSeconds))
    const keptDry = movedForWater ? spotsFirstAvoids(rankedRoutes) : []
    if (keptDry.length > 0) {
      const slowerBy = Math.round((rankedRoutes[0].totalDurationSeconds - quickestOther) / 60)
      rankedRoutes[0].whyFirst = [`Listed first because it stays clear of flooding at ${keptDry.slice(0, 2).map(floodPlace).join(" and ")}${slowerBy > 0 ? `, for ${slowerBy} min more` : ""}.`]
    }

    if (policy) decorateForProfile(rankedRoutes, policy, suitableCount)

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

    // The one auto option a standard rider is shown says plainly what it buys and what it costs.
    if (profile === "standard" && !weatherAssessment.bad) {
      const transit = rankedRoutes.filter((route) => !usesAuto(route))
      const bestTransit = transit.length ? transit.reduce((a, b) => (a.totalDurationSeconds <= b.totalDurationSeconds ? a : b)) : undefined
      for (const route of rankedRoutes) {
        if (!usesAuto(route) || !bestTransit) continue
        const savedMin = Math.round((bestTransit.totalDurationSeconds - route.totalDurationSeconds) / 60)
        const extraRs = Math.round(route.totalFare - bestTransit.totalFare)
        route.whyRecommended = [
          `⚡ Faster with an auto: saves ${savedMin} min for Rs ${extraRs} more than the best bus/metro option`,
          ...(route.whyRecommended ?? []),
        ].slice(0, 4)
      }
    }

    // Bug fix — confirmed by manually testing: a rider near bus stops at both
    // ends of their trip could still see zero bus-involving routes with no
    // explanation, because the graph search (buildTransitGraph) correctly
    // explored a bus/bus-transfer path but then correctly Pareto-filtered it
    // out for being strictly worse than the metro route on every measure —
    // a real result, not a bug, but invisible to the rider, who has no way
    // to tell "no bus exists here" apart from "bus exists but loses." Reuses
    // the already-exported, already-tested getNearbyTransit() to check bus
    // proximity at both ends; never changes which routes are recommended.
    const noBusInResults = !policy && !rankedRoutes.some((route) => route.segments.some((seg) => seg.mode === "bus"))
    let busAlternativeNote = ""
    if (noBusInResults) {
      const [originBus, destinationBus] = await Promise.all([
        multimodalService.getNearbyTransit(body.origin.latitude, body.origin.longitude),
        multimodalService.getNearbyTransit(body.destination.latitude, body.destination.longitude),
      ])
      if (originBus.bus && destinationBus.bus) {
        busAlternativeNote =
          ` A bus stop exists near both your origin (${originBus.bus.stationName}) and destination (${destinationBus.bus.stationName}), ` +
          `but TransitSwap's route search found no bus-based path that beats the recommended route on time, fare, walking, or transfers for this specific trip.`
      }
    }

    const hasMetro = rankedRoutes.some((route) => route.segments.some((segment) => segment.mode === "metro"))
    const noMetro: NoMetro | undefined = metroClosed && !hasMetro ? { reason: metroOpenAt(travelTime) ? "closing" : "closed" } : undefined

    const longWalkRemains =
      weatherAssessment.bad &&
      rankedRoutes.some((route) => route.segments.some((s) => s.mode === "walking" && s.distanceMeters > BAD_WEATHER_MAX_WALK_M))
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
    const profileRules = group && group.rules.length > 0
      ? [
          ...group.rules.map((r) => `${r.rule}${r.for.length > 0 && !r.for.includes("everyone") ? ` — for ${r.for.join(", ")}` : ""}.`),
          ...(group.policy ? [] : (GENERAL_PROFILE_RULES[profile] ?? GENERAL_PROFILE_RULES.standard)),
        ]
      : policy ? describePolicy(policy) : (GENERAL_PROFILE_RULES[profile] ?? GENERAL_PROFILE_RULES.standard)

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
            ? `${weatherAssessment.headline}: walks over 300 m were replaced with autos.`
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
      rankedRoutes: options.skipPaths ? rankedRoutes : await multimodalService.drawRoutes(rankedRoutes), statusMessage, isPersonalized, excludedRoutes, busAlternativeNote: busAlternativeNote.trim(), profileRules, weatherEffect,
      ...(group && group.people > 1 ? { group: { description: group.description, people: group.people, rules: group.rules } } : {}),
      ...(monsoonReport.active ? { monsoon: describeMonsoon(monsoonReport, rankedRoutes) } : {}),
      ...(noMetro ? { noMetro } : {}),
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
    crowdLevel: route.crowd?.level,
    legs: describeLegs(route),
  }
}

const rideSignature = (legs: string[]) => legs.filter((leg) => !leg.startsWith("Walk")).map((leg) => leg.replace(/ [\d.]+ km$/, "")).join(" | ")

/** Why this profile's best route is not Standard's — or, when it is the same, what still differs. */
export function explainDifference(profile: string, route: ComparedRoute, standard: ComparedRoute | undefined, raw?: EnrichedRoute): string[] {
  if (!standard || profile === "standard") return []
  const policy = isPolicyProfile(profile) ? PROFILE_POLICIES[profile] : undefined
  const out: string[] = []
  const signed = (n: number, unit: string) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)}${unit}`
  const sameRide = rideSignature(route.legs) === rideSignature(standard.legs)
  if (sameRide) {
    out.push(`Same vehicles as Standard — that route already meets the ${profileLabel(profile)} rules.`)
    if (route.durationMinutes !== standard.durationMinutes) out.push(`Timed for this rider: ${route.durationMinutes} min (${signed(route.durationMinutes - standard.durationMinutes, " min")}).`)
  } else {
    const standardBus = standard.legs.some((leg) => leg.startsWith("Bus"))
    const thisBus = route.legs.some((leg) => leg.startsWith("Bus"))
    if (standardBus && !thisBus && policy?.bus === "never") out.push(`No bus: buses are never suggested for ${policy.noun}.`)
    else if (standardBus && !thisBus && policy) out.push("No bus: Standard's bus was too crowded at that time for this profile (only LOW-crowd buses are allowed).")
    const cab = route.legs.find((leg) => /^(Accessible cab|Cab|Auto) /.test(leg))
    if (cab && !standard.legs.some((leg) => /^(Accessible cab|Cab|Auto) /.test(leg))) out.push(`${cab.split(" ")[0] === "Accessible" ? "A wheelchair-accessible cab" : cab.startsWith("Cab") ? "An app cab" : "An auto"} covers the first/last mile (${cab.replace(/^(Accessible cab|Cab|Auto) /, "")}).`)
    out.push(`${route.durationMinutes} min (${signed(route.durationMinutes - standard.durationMinutes, " min")}), Rs ${route.fare} (${signed(route.fare - standard.fare, "")}), ${route.walkingMeters} m walking (Standard ${standard.walkingMeters} m).`)
    if (route.crowdLevel && standard.crowdLevel && route.crowdLevel !== standard.crowdLevel) out.push(`${route.crowdLevel} crowd instead of ${standard.crowdLevel}.`)
    if (route.transfers !== standard.transfers) out.push(`${route.transfers} change${route.transfers === 1 ? "" : "s"} instead of ${standard.transfers}.`)
  }
  if (raw?.profileInsights?.seatReason) out.push(raw.profileInsights.seatReason)
  if (policy && route.walkingMeters > 0) out.push(`Walking timed at ${policy.walkSpeedMps} m/s (Standard 1.3 m/s).`)
  return out.slice(0, 5)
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
  const raws: Record<string, EnrichedRoute | undefined> = {}
  let weather: WeatherReport | undefined
  const planOne = async (profile: string): Promise<ProfileComparisonRow> => {
    try {
      const plan = await planTrip({ ...body, profile: profile as MultimodalRequest["profile"] }, { ...options, skipWeatherEffect: true, skipPaths: true })
      weather = weather ?? plan.weather
      const excludedByReason: Record<string, number> = {}
      for (const e of plan.excludedRoutes) excludedByReason[e.reasonType] = (excludedByReason[e.reasonType] ?? 0) + 1
      raws[profile] = plan.rankedRoutes[0]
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
    if (row.best) row.differsFromStandard = explainDifference(row.profile, row.best, standard, raws[row.profile])
  }
  const distinctBestRoutes = new Set(rows.filter((row) => row.best).map((row) => rideSignature(row.best!.legs))).size
  return { rows, distinctBestRoutes, weather }
}
