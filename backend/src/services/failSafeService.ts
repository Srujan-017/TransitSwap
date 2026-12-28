import { AppError } from "../middleware/errorHandler"
import type { MultimodalMode, MultimodalRequest, MultimodalRoute, RouteSegment, SegmentLocation } from "../types/multimodal"
import { currentTime } from "../utils/clock"
import { parseLocalDateTime } from "../utils/dateTime"
import { accessibilityService } from "./accessibilityService"
import { nextBuses } from "./busTimetable"
import { isFullBus, nextFullBuses } from "./fullBus"
import { groupFare, mergePolicies, normaliseTravellers } from "./groupPolicy"
import { isPolicyProfile, PROFILE_POLICIES } from "./profilePolicy"
import { multimodalService } from "./multimodalService"
import { idForName } from "./swapService"
import { withPlanScope } from "../utils/planScope"
import { planTrip } from "./tripPlanner"
import { assessWeather, weatherService } from "./weatherService"

/**
 * Fail-Safe Routes (upgrade plan, task 10): before the rider leaves, each route is tested against what could go wrong —
 * the bus does not come, a lift they need is out, heavy rain starts — and each problem gets its Plan B, with when to decide
 * and when it arrives. Google Maps plans again only after the plan has failed. Nothing is stored.
 *
 * The problems are simulated one at a time. The result says what would happen IF it happened, not how likely it is.
 */
export const SURVIVE_WITHIN_MIN = 15
export const BUS_GRACE_MIN = 5
const MAX_CHECKS = 6
/** Each check is a whole trip search, so only a few run together. */
const CHECKS_AT_ONCE = 3
const MIN = 60_000
/** A boarding time further from the start than this is a mistake, not a plan. */
const LONGEST_TRIP_MS = 12 * 60 * MIN

export interface FailSafeLeg {
  mode: MultimodalMode
  from: SegmentLocation
  to: SegmentLocation
  durationSeconds: number
  estimatedFare: number
  routeId?: string
  routeNumber?: string
  boardingAtIso?: string
  headwayMinutes?: number
  vehicle?: RouteSegment["vehicle"]
}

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
export type FailSafeRequest = MultimodalRequest & { legs: FailSafeLeg[] }

/** A time the planner reads as local, whatever zone the server is in. */
function localTime(ms: number): string {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

const place = (l: SegmentLocation) => ({ name: l.name, latitude: l.latitude, longitude: l.longitude })
const shape = (legs: Array<{ mode: string; from: { name: string }; to: { name: string } }>) =>
  legs.filter((l) => l.mode !== "walking").map((l) => `${l.mode}:${l.from.name}>${l.to.name}`).join("|")

/** When the rider reaches the start of each leg, when each bus is due, and when the trip ends. */
export function clockOf(legs: FailSafeLeg[], start: number) {
  let at = start
  const reach: number[] = [], due: Array<number | undefined> = []
  for (const leg of legs) {
    reach.push(at)
    if (leg.mode !== "bus") { due.push(undefined); at += leg.durationSeconds * 1000; continue }
    const given = leg.boardingAtIso ? new Date(leg.boardingAtIso).getTime() : NaN
    const usable = given >= start - MIN && given <= start + LONGEST_TRIP_MS
    const bus = busesFrom(leg, usable ? given : at)[0]
    due.push(usable ? given : bus?.board.getTime() ?? at)
    at = bus && (!usable || bus.board.getTime() === given) ? bus.arrive.getTime() : due.at(-1)! + leg.durationSeconds * 1000
  }
  return { reach, due, end: at }
}

export function busesFrom(leg: FailSafeLeg, notBefore: number) {
  if (isFullBus(leg.routeId)) return nextFullBuses(leg.routeId!, leg.from, leg.to, new Date(notBefore), 1)
  const from = idForName(leg.from.name), to = idForName(leg.to.name)
  return leg.routeId && from && to ? nextBuses(leg.routeId, from, to, new Date(notBefore), 1) : []
}

async function someAtOnce<T>(jobs: Array<() => Promise<T>>, atOnce: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, jobs.length) }, async () => {
    while (next < jobs.length) { const i = next++; out[i] = await jobs[i]() }
  }))
  return out
}

export function checkFailSafe(request: FailSafeRequest, options: { userId?: string } = {}): Promise<FailSafeReport> {
  return withPlanScope(() => checkWithin(request, options))
}

async function checkWithin(request: FailSafeRequest, options: { userId?: string }): Promise<FailSafeReport> {
  const { legs, ...trip } = request
  const start = (parseLocalDateTime(trip.departureTime) ?? currentTime()).getTime()
  const clock = clockOf(legs, start)
  // What the rider was promised: the arrival on the route's card, or the timetable's when that is later.
  const promised = Math.max(clock.end, start + legs.reduce((s, l) => s + l.durationSeconds, 0) * 1000)

  const travellers = normaliseTravellers(trip.travellers)
  const people = travellers.reduce((n, t) => n + (t.count ?? 1), 0)
  const fareOf = (segments: Array<Pick<RouteSegment, "mode" | "estimatedFare" | "vehicle">>) =>
    people > 1 ? groupFare({ segments: segments as RouteSegment[] }, people).total : Math.round(segments.reduce((s, l) => s + l.estimatedFare, 0))
  const planned = fareOf(legs)

  const outcome = (arrive: number) => {
    const extraMinutes = Math.round((arrive - promised) / MIN)
    return { arriveAtIso: new Date(arrive).toISOString(), extraMinutes, survives: extraMinutes <= SURVIVE_WITHIN_MIN }
  }
  /** The best way on from a place at a time, or null when there is none. */
  async function wayOn(change: Partial<MultimodalRequest>, at: number, legIndex: number) {
    let routes: MultimodalRoute[]
    try {
      routes = (await planTrip({ ...trip, ...change, departureTime: localTime(at) }, { ...options, skipWeatherEffect: true, skipPaths: true })).rankedRoutes
    } catch (err) {
      if (err instanceof AppError) return null // no route: an answer, not a fault
      throw err
    }
    if (routes.length === 0) return null
    const arrive = (r: MultimodalRoute) => at + r.totalDurationSeconds * 1000
    // The rider's own order counts while it still arrives in time; after that, the quickest.
    const route = routes.find((r) => outcome(arrive(r)).survives) ?? routes.reduce((a, b) => (arrive(b) < arrive(a) ? b : a))
    return { route, arrive: arrive(route), ...outcome(arrive(route)), extraFare: fareOf([...legs.slice(0, legIndex), ...route.segments]) - planned }
  }

  const checks: Array<() => Promise<PlanB>> = []

  legs.forEach((leg, legIndex) => {
    if (leg.mode !== "bus") return
    checks.push(async () => {
      const due = clock.due[legIndex]!
      const decideAt = due + BUS_GRACE_MIN * MIN
      const base = { kind: "bus_no_show" as const, legIndex, ...(leg.routeNumber ? { routeNumber: leg.routeNumber } : {}), decideAtIso: new Date(decideAt).toISOString() }
      const next = busesFrom(leg, due + MIN)[0]
      const waitArrive = next ? next.arrive.getTime() + legs.slice(legIndex + 1).reduce((s, l) => s + l.durationSeconds, 0) * 1000 : Infinity
      const gone = [leg.routeId, leg.routeNumber].filter((x): x is string => Boolean(x))
      const other = await wayOn({ origin: place(leg.from), avoid: { ...trip.avoid, busRoutes: [...(trip.avoid?.busRoutes ?? []), ...gone] } }, decideAt, legIndex)
      if (next && waitArrive <= (other?.arrive ?? Infinity)) return { ...base, action: "wait_next", nextBusAtIso: next.board.toISOString(), ...outcome(waitArrive), extraFare: 0 }
      if (!other) return { ...base, action: "none", survives: false }
      const { arrive: _arrive, ...plan } = other
      return { ...base, action: "switch", ...plan }
    })
  })

  const policy = travellers.length > 0 && (people > 1 || travellers.some((t) => isPolicyProfile(t.profile)))
    ? mergePolicies(travellers).policy
    : isPolicyProfile(trip.profile) ? PROFILE_POLICIES[trip.profile] : undefined
  if (policy) {
    const seen = new Set<string>()
    for (const [legIndex, leg] of legs.entries()) {
      if (leg.mode !== "metro") continue
      for (const { name } of [leg.from, leg.to]) {
        const stationId = idForName(name)
        if (!stationId || seen.has(stationId)) continue
        seen.add(stationId)
        // Some riders can use the escalator instead; for them a broken lift is a problem only where there is none.
        const escalatorWillDo = policy.stationNeed === "lift_or_escalator" || policy.stationNeed === "lift_preferred"
        if (escalatorWillDo && (await accessibilityService.getStation(stationId))?.hasEscalator === true) continue
        checks.push(async () => {
          const outages = [...(trip.simulate?.outages ?? []), { stationId, issue: "lift_unavailable" }]
          const at = clock.reach[legIndex]
          const other = await wayOn({ origin: place(leg.from), simulate: { ...trip.simulate, outages } }, at, legIndex)
          const base = { kind: "lift_broken" as const, legIndex, stationName: name, decideAtIso: new Date(at).toISOString() }
          if (!other) return { ...base, action: "none", survives: false }
          const { arrive: _arrive, ...plan } = other
          return { ...base, action: "switch", ...plan }
        })
      }
    }
  }

  const now = assessWeather(await weatherService.getCurrent(trip.origin.latitude, trip.origin.longitude, { when: parseLocalDateTime(trip.departureTime) ?? undefined, mode: trip.weather, seen: trip.weatherSeen })).kind
  const wetAlready = now === "rain" || now === "heavy_rain" || now === "thunderstorm"
  // Rain keeps its place however many buses and lifts there are.
  checks.splice(wetAlready ? MAX_CHECKS : MAX_CHECKS - 1)
  if (!wetAlready) {
    checks.push(async () => {
      const other = await wayOn({ weather: "heavy_rain" }, start, 0)
      const base = { kind: "heavy_rain" as const, legIndex: 0 }
      if (!other) return { ...base, action: "none", survives: false }
      const { arrive: _arrive, ...plan } = other
      return { ...base, action: "switch", ...plan, ...(shape(plan.route.segments) === shape(legs) ? { sameRoute: true as const } : {}) }
    })
  }

  const found = await someAtOnce(checks, CHECKS_AT_ONCE)
  // The rider can switch to any of these, so they need their real paths; the options that were passed over do not.
  const drawn = await multimodalService.drawRoutes(found.flatMap((p) => (p.route ? [p.route] : [])))
  let next = 0
  const plans = found.map((p) => (p.route ? { ...p, route: drawn[next++] } : p))
  return { tested: plans.length, survived: plans.filter((p) => p.survives).length, withinMinutes: SURVIVE_WITHIN_MIN, plans }
}
