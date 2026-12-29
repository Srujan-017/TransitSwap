import crypto from "crypto"
import { AsyncLocalStorage } from "node:async_hooks"
import {
  METRO_STATIONS,
  BUS_STOPS,
  BUS_ROUTES,
  METRO_LINES,
  FARE_CONFIG,
  metroFareForDistance,
  autoMeterFare,
  busFareEstimate,
  getStation,
  getStop,
  stationsOnPath,
} from "../data/transitData"
import { busShape, metroShape } from "./lineShapes"
import { floodCost, type FloodConditions } from "./floodService"
import { legKey, measuredLegStore, roadLegStore, type RoadLegEstimate } from "./roadLegStore"
import { routingService, type MeasuredLeg } from "./routingService"
import { accessibilityService } from "./accessibilityService"
import { isPolicyProfile, metroOpenAt, PROFILE_POLICIES } from "./profilePolicy"
import { BUS_SPEED_MPS, BUS_DISTANCE_FACTOR, headwayAt, nextBuses } from "./busTimetable"
import { fullBusCandidates, fullHeadway, fullNetworkOn, isFullBus, isRealFullLeg, nextFullBuses } from "./fullBus"
import { BAD_WEATHER_MAX_WALK_M } from "./weatherService"
import { roadSpeedMps, trafficAdjustedSeconds } from "./roadTraffic"
import { currentTime } from "../utils/clock"
import { parseLocalDateTime, formatClockTime } from "../utils/dateTime"
import type { NormalizedRoute, TransportMode } from "../types/routing"
import type {
  MultimodalRoute,
  MultimodalRequest,
  RouteSegment,
  RouteLabel,
  MultimodalMode,
  SegmentLocation,
  TurnStep,
} from "../types/multimodal"

// Phase 9 — these were previously bare module-level `const`s. Bundled into a
// single exported, mutable object so a sensitivity-sweep script (see
// scripts/sensitivity-sweep.ts) can perturb one at a time and re-run real
// route generation against it, then restore the original — a primitive
// `const` can't be reassigned from outside the module at all, and even an
// exported `let` wouldn't work here (this compiles to CommonJS, where an
// external assignment to an imported binding does not propagate back to the
// internal variable the module's own functions read). Mutating a shared
// object's properties works correctly under either module system, and the
// default values below are byte-identical to the former standalone consts,
// so this is a pure refactor with no behavior change for every existing caller.
export const ROUTING_CONSTANTS = {
  MAX_WALK_TO_METRO_M: 2000,
  MAX_WALK_TO_BUS_M: 1200,
  WALK_SPEED_MPS: 1.4,
  // The published end-to-end times: the whole Purple Line (36 rides from station to station) in 82 minutes, the whole
  // Yellow Line (15) in 32 to 35. Until 29 Dec 2026 this was a guess of 2.5, and changing trains took no time at all.
  METRO_MIN_PER_STOP: 2.3,
  // Assumed: from one platform to the other. On top of it comes half the gap between trains (see changeMinutes).
  METRO_CHANGE_WALK_MIN: 3,
  // Phase 5 — METRO_WAIT_SEC/BUS_WAIT_SEC (previously flat 300s/480s for every
  // train/bus regardless of line or route) were replaced by each line's/
  // route's own frequencyMinutes field (see metroSegment()/busSegment() below).
  BUS_SPEED_MPS, // shared with the bus timetable (busTimetable.ts) so a bus's clock times match its route duration
  // Auto speed is no longer a constant: it follows Bengaluru's typical road speed for the hour (roadTraffic.ts).
  // Phase 9 — these 3 distance-inflation factors were previously inline
  // literals (1.15, 1.35, 1.25) at their one call site each. Named and moved
  // here so the sensitivity sweep can cover them too, per
  // PROJECT_MASTER_PLAN.md §13's "distance factors" entry.
  METRO_DISTANCE_FACTOR: 1.15,
  BUS_DISTANCE_FACTOR,
  AUTO_DISTANCE_FACTOR: 1.25,
}

export type RoutingConstants = typeof ROUTING_CONSTANTS

const CONTINUITY_TOLERANCE_M = 50
const SAME_POINT_TOLERANCE_M = 25
// Phase 4 fix (B12) — a walking segment shorter than this is dropped from
// the final route entirely (see omitNegligibleWalks below), rather than
// surfacing degenerate instructions like "Walk 0 m to Majestic Metro" with a
// two-identical-coordinate geometry. Comfortably under CONTINUITY_TOLERANCE_M
// so dropping one never breaks validateCandidate()'s boundary/continuity
// checks — by construction, a walk below this threshold connects two points
// already within CONTINUITY_TOLERANCE_M of each other.
const MIN_WALK_SEGMENT_M = 20

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

// Phase 4 fix (B4) — excludeIds lets callers keep an admin-deactivated
// station out of route generation's nearest-station lookups. Defaults to an
// empty set so every existing caller (including getNearbyTransit, which is
// deliberately a pure function with no DB access) is unaffected.
function nearestMetro(lat: number, lng: number, maxM: number, excludeIds: ReadonlySet<string> = new Set()) {
  let best: (typeof METRO_STATIONS)[0] | null = null
  let bestDist = Infinity
  for (const s of METRO_STATIONS) {
    if (excludeIds.has(s.id)) continue
    const d = haversine(lat, lng, s.latitude, s.longitude)
    if (d < bestDist && d <= maxM) {
      best = s
      bestDist = d
    }
  }
  return best ? { station: best, distM: bestDist } : null
}

function nearestBusStop(lat: number, lng: number, maxM: number, excludeIds: ReadonlySet<string> = new Set()) {
  let best: (typeof BUS_STOPS)[0] | null = null
  let bestDist = Infinity
  for (const s of BUS_STOPS) {
    if (excludeIds.has(s.id)) continue
    const d = haversine(lat, lng, s.latitude, s.longitude)
    if (d < bestDist && d <= maxM) {
      best = s
      bestDist = d
    }
  }
  return best ? { stop: best, distM: bestDist } : null
}

function line(lat1: number, lng1: number, lat2: number, lng2: number): RouteSegment["geometry"] {
  return { type: "LineString", coordinates: [[lng1, lat1], [lng2, lat2]] }
}

// Bus and metro lines come from their real road and track (lineShapes.ts). Only a leg without such a shape is still a line
// from stop to stop; for that one the driving router draws the road. This changes the drawing only (distance, time and fare
// are worked out in metroSegment()/busSegment()), and runs only on the few routes about to be shown. If the router does not
// answer, the stop-to-stop line stays.
function joinsOnlyItsStops(segment: RouteSegment): boolean {
  // A leg of the full timetable stays a line through all its stops: the router's quickest road is often not the bus's.
  if (isFullBus(segment.transitDetails?.routeId)) return false
  const stops = segment.transitDetails?.stopPoints ?? []
  const points = segment.geometry.coordinates
  return points.length === stops.length && points.every(([lng, lat], i) => lng === stops[i].longitude && lat === stops[i].latitude)
}

async function roadSnapTransitSegment(ctx: RoadContext, segment: RouteSegment): Promise<RouteSegment> {
  if ((segment.mode !== "metro" && segment.mode !== "bus") || !joinsOnlyItsStops(segment)) return segment
  const leg = await roadLeg(ctx, "driving", segment.from.latitude, segment.from.longitude, segment.to.latitude, segment.to.longitude)
  if (!leg) return segment
  return { ...segment, geometry: leg.geometry }
}

async function roadSnapCandidateGeometry(ctx: RoadContext, segments: RouteSegment[]): Promise<RouteSegment[]> {
  return Promise.all(segments.map((segment) => roadSnapTransitSegment(ctx, segment)))
}

function metroGeometry(stationIds: string[]): RouteSegment["geometry"] {
  const track = metroShape(stationIds)
  if (track) return { type: "LineString", coordinates: track }
  return {
    type: "LineString",
    coordinates: stationIds.map((id) => {
      const s = getStation(id)!
      return [s.longitude, s.latitude]
    }),
  }
}

function busGeometry(routeId: string, stopIds: string[]): RouteSegment["geometry"] {
  const road = busShape(routeId, stopIds[0], stopIds[stopIds.length - 1])
  if (road) return { type: "LineString", coordinates: road }
  return {
    type: "LineString",
    coordinates: stopIds.map((id) => {
      const stop = getStop(id)!
      return [stop.longitude, stop.latitude]
    }),
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function validLatitude(value: unknown): value is number {
  return isFiniteNumber(value) && value >= -90 && value <= 90
}

function validLongitude(value: unknown): value is number {
  return isFiniteNumber(value) && value >= -180 && value <= 180
}

function isValidGeometry(geometry: RouteSegment["geometry"] | undefined): geometry is RouteSegment["geometry"] {
  return Boolean(
    geometry &&
      geometry.type === "LineString" &&
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length >= 2 &&
      geometry.coordinates.every((coord) => (
        Array.isArray(coord) &&
        coord.length === 2 &&
        validLongitude(coord[0]) &&
        validLatitude(coord[1])
      )),
  )
}

// A walking path far longer than the straight line usually means the map's footpath data has no crossing where people
// really walk — a flyover, an expressway or a railway in between. Found on the live site: Silk Board Junction -> Silk
// Board metro came back as a 4.2 km, 56-minute walk to a station 372 m away, and that route was ranked first. Such a path
// is not used: the walk is estimated at 1.3x the straight line (a typical city detour) and the leg says so.
export const WALK_DETOUR_RATIO = 3
export const WALK_DETOUR_MIN_EXTRA_M = 800
export const WALK_ESTIMATE_FACTOR = 1.3
export function isImplausibleWalk(routedMeters: number, straightMeters: number): boolean {
  return routedMeters > straightMeters * WALK_DETOUR_RATIO && routedMeters - straightMeters > WALK_DETOUR_MIN_EXTRA_M
}

// The router first moves both ends to the nearest path it knows. When that is the same point, two places 150 m apart come back
// as a 0 m walk, which would hide the distance from riders with a walking limit. A walk this much shorter than the straight
// line is not believed: it is estimated instead.
export const WALK_SHORTFALL_MAX_M = 50

// The router's steps, kept as navigation manoeuvres. Zero-length intermediate steps are dropped; the
// final "arrive" step is kept so the screen knows where the leg ends.
function toTurnSteps(route: Partial<NormalizedRoute>): TurnStep[] | undefined {
  const steps: TurnStep[] = []
  for (const leg of route.legs ?? []) {
    for (const step of leg.steps ?? []) {
      if (!step.maneuver?.location) continue
      steps.push({
        instruction: step.instruction,
        distanceMeters: step.distanceMeters,
        durationSeconds: step.durationSeconds,
        type: step.maneuver.type,
        ...(step.maneuver.modifier ? { modifier: step.maneuver.modifier } : {}),
        ...(step.name ? { street: step.name } : {}),
        location: step.maneuver.location,
      })
    }
  }
  return steps.length > 0 ? steps : undefined
}

export interface RoadLegProvider {
  getRoute(request: {
    origin: { latitude: number; longitude: number }
    destination: { latitude: number; longitude: number }
    mode: TransportMode
  }): Promise<NormalizedRoute[]>
  /** Distances and times of many legs in one request, without their paths. Optional: without it, legs are asked one by one. */
  measure?(mode: TransportMode, pairs: Array<{ from: { latitude: number; longitude: number }; to: { latitude: number; longitude: number } }>): Promise<Array<MeasuredLeg | null>>
}

interface RoadContext {
  provider: RoadLegProvider
  cache: Map<string, Promise<RoadLegEstimate | null>>
  // Phase 4 fix (B4) — stationIds/stopIds an admin has deactivated, carried
  // through the whole candidate-generation call tree for this one request.
  excludeIds: ReadonlySet<string>
  // Whether this request may use the legs shared between searches. False only when a test has installed its own provider: tests
  // swap providers to give the SAME coordinates different answers.
  sharedCacheEnabled: boolean
  // When this request stops waiting for the road router: a leg not answered by then keeps its straight-line estimate. Without a
  // limit, a slow or overloaded router made a journey search take as long as all its legs' timeouts added together.
  deadlineAt: number
  // When the trip starts (India Standard Time): autos and cabs move at Bengaluru's typical road speed for that hour
  // (roadTraffic.ts), not at the router's empty-road speed.
  departAt: Date
  // Asks for the leg's full path, one leg at a time, and once more for legs that failed a moment ago (only for routes about to
  // be shown). Everything else is only measured, all legs together.
  retry?: boolean
  // How long a leg that failed is left alone, when not the usual minute.
  restMs?: number
  // Real paths are needed while options are still being compared: in rain, whether a leg meets a flooding spot depends on them.
  needPaths?: boolean
}

// How long one search may spend waiting for road legs (finding candidates), and then for snapping the chosen routes' metro and
// bus legs to the road (a cosmetic step, so it gets less).
let roadBudgetMs = 8000
const SNAP_BUDGET_MS = 4000
// How long the routes about to be shown may wait for a second try at legs that are still estimates.
export const REFINE_BUDGET_MS = 3000
// Real distances can bring other options to the top, whose legs may be estimates too: look at most this many times. (The time
// above is the real limit; five rounds is the most any trip needed when every first request failed.)
export const REFINE_MAX_ROUNDS = 8
export function setRoadBudgetForTesting(ms: number | null): void {
  roadBudgetMs = ms ?? 8000
}

function withinBudget<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("road budget exhausted")), ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (err) => { clearTimeout(timer); reject(err) },
    )
  })
}

let roadLegProviderOverride: RoadLegProvider | null = null

export function setMultimodalRoadLegProviderForTesting(provider: RoadLegProvider | null): void {
  roadLegProviderOverride = provider
}

// Legs are shared between searches (roadLegStore.ts): saved ones, ones fetched in the last six hours, and requests still on
// their way. Only genuine answers are kept, never a fallback, so a router outage cannot poison it.
function createRoadContext(excludeIds: ReadonlySet<string> = new Set(), budgetMs: number = roadBudgetMs, departAt: Date = currentTime(), retry = false): RoadContext {
  return {
    provider: roadLegProviderOverride ?? routingService,
    cache: new Map(),
    excludeIds,
    sharedCacheEnabled: roadLegProviderOverride === null,
    deadlineAt: Date.now() + budgetMs,
    departAt,
    retry,
  }
}

function fallbackRoadLeg(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  factor: number,
  speedMps: number,
): RoadLegEstimate {
  const distanceMeters = Math.round(haversine(fromLat, fromLng, toLat, toLng) * factor)
  return {
    distanceMeters,
    durationSeconds: Math.round(distanceMeters / speedMps),
    geometry: line(fromLat, fromLng, toLat, toLng),
    estimated: true,
  }
}

function hasPlausibleModeDuration(route: MeasuredLeg, mode: TransportMode): boolean {
  if (route.distanceMeters === 0) return true
  if (route.durationSeconds <= 0) return false
  const metersPerSecond = route.distanceMeters / route.durationSeconds
  if (mode === "walking") return metersPerSecond <= 2.5
  if (mode === "cycling") return metersPerSecond <= 12
  return true
}

function isUsableRoadRoute(route: NormalizedRoute | undefined, mode: TransportMode): route is NormalizedRoute {
  return Boolean(
    route &&
      isFiniteNumber(route.distanceMeters) &&
      route.distanceMeters >= 0 &&
      isFiniteNumber(route.durationSeconds) &&
      route.durationSeconds >= 0 &&
      isValidGeometry(route.geometry) &&
      hasPlausibleModeDuration(route, mode),
  )
}

/**
 * One request for every leg asked about in the same moment: a search looks at 14 to 21 legs and shows only a few of them.
 * Legs asked for by different searches at the same time travel together too.
 */
const MEASURE_WAIT_MS = 10
const MEASURE_MAX_PAIRS = 45 // at most 90 places; the router accepts 100
type LegEnds = { from: { latitude: number; longitude: number }; to: { latitude: number; longitude: number } }
const openBatches = new WeakMap<RoadLegProvider, Map<TransportMode, { pairs: Map<string, LegEnds>; answers: Promise<Map<string, MeasuredLeg | null>> }>>()

async function measureLeg(provider: RoadLegProvider, mode: TransportMode, key: string, ends: LegEnds): Promise<RoadLegEstimate | null> {
  const open = openBatches.get(provider) ?? new Map()
  openBatches.set(provider, open)
  let batch = open.get(mode)
  if (!batch || batch.pairs.size >= MEASURE_MAX_PAIRS) {
    const pairs = new Map<string, LegEnds>()
    const answers = (async () => {
      await new Promise((resolve) => setTimeout(resolve, MEASURE_WAIT_MS))
      if (open.get(mode)?.pairs === pairs) open.delete(mode)
      const measured = await provider.measure!(mode, [...pairs.values()])
      return new Map([...pairs.keys()].map((k, i) => [k, measured[i] ?? null]))
    })()
    batch = { pairs, answers }
    open.set(mode, batch)
  }
  batch.pairs.set(key, ends)
  const leg = (await batch.answers).get(key)
  return leg ? judgeLeg(mode, ends.from, ends.to, leg) : null
}

// A test or a script that replaces the router's getRoute replaces all of it: nothing may slip past to the real one.
const realGetRoute = routingService.getRoute
const canMeasure = (provider: RoadLegProvider) => Boolean(provider.measure) && (provider !== routingService || routingService.getRoute === realGetRoute)

/** One leg from the road router, or null when it has no usable answer. A walk round an implausible detour is replaced by an estimate. */
export async function fetchRoadLeg(provider: RoadLegProvider, mode: TransportMode, from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }): Promise<RoadLegEstimate | null> {
  const routes = await provider.getRoute({ origin: from, destination: to, mode })
  const route = routes.find((candidate) => isUsableRoadRoute(candidate, mode))
  return route ? judgeLeg(mode, from, to, route) : null
}

/** What is believed of the router's answer. A leg without a path is `undrawn`: its line is straight until it is about to be shown. */
function judgeLeg(mode: TransportMode, from: LegEnds["from"], to: LegEnds["to"], route: MeasuredLeg & Partial<NormalizedRoute>): RoadLegEstimate | null {
  if (!hasPlausibleModeDuration(route, mode)) return null
  const straightMeters = haversine(from.latitude, from.longitude, to.latitude, to.longitude)
  if (mode === "walking" && isImplausibleWalk(Math.round(route.distanceMeters), straightMeters)) {
    const distanceMeters = Math.round(straightMeters * WALK_ESTIMATE_FACTOR)
    return {
      distanceMeters,
      durationSeconds: Math.round(distanceMeters / ROUTING_CONSTANTS.WALK_SPEED_MPS),
      geometry: line(from.latitude, from.longitude, to.latitude, to.longitude),
      noFootpathFound: { routedMeters: Math.round(route.distanceMeters), straightMeters: Math.round(straightMeters) },
    }
  }
  if (mode === "walking" && straightMeters - route.distanceMeters > WALK_SHORTFALL_MAX_M) {
    const distanceMeters = Math.round(straightMeters * WALK_ESTIMATE_FACTOR)
    return {
      distanceMeters,
      durationSeconds: Math.round(distanceMeters / ROUTING_CONSTANTS.WALK_SPEED_MPS),
      geometry: line(from.latitude, from.longitude, to.latitude, to.longitude),
      estimated: true,
    }
  }
  const steps = toTurnSteps(route)
  return {
    distanceMeters: Math.round(route.distanceMeters),
    durationSeconds: Math.round(route.durationSeconds),
    geometry: route.geometry ?? line(from.latitude, from.longitude, to.latitude, to.longitude),
    ...(route.geometry ? {} : { undrawn: true as const }),
    ...(steps ? { steps } : {}),
  }
}

async function roadLeg(
  ctx: RoadContext,
  mode: TransportMode,
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
): Promise<RoadLegEstimate | null> {
  // A leg that starts where it ends (a station used as both ends of a hop) needs no road at all: the caller's straight-line
  // estimate is exact, and asking the router wastes one of its few allowed requests.
  if (haversine(fromLat, fromLng, toLat, toLng) < 2) return null

  const from = { latitude: fromLat, longitude: fromLng }, to = { latitude: toLat, longitude: toLng }
  const key = legKey(mode, from, to)
  const cached = ctx.cache.get(key)
  if (cached) return cached

  const known = ctx.sharedCacheEnabled ? roadLegStore.get(key) : undefined
  const remainingMs = ctx.deadlineAt - Date.now()
  if (!known && remainingMs <= 0) return null // out of time for this search: the caller keeps its straight-line estimate

  // The request itself runs on when this search stops waiting for it, so its answer is there for the next one.
  const measuring = !ctx.retry && canMeasure(ctx.provider)
  const load = () => (measuring ? measureLeg(ctx.provider, mode, key, { from, to }) : fetchRoadLeg(ctx.provider, mode, from, to))
  const store = measuring ? measuredLegStore : roadLegStore
  const request = known
    ? Promise.resolve(known)
    : withinBudget(ctx.sharedCacheEnabled ? store.share(key, load, { retry: ctx.retry, restMs: ctx.restMs }) : load(), remainingMs).catch(() => null)
  ctx.cache.set(key, request)
  return request
}

type LegPath = Pick<RouteSegment, "geometry" | "steps">

/** A leg's real path and directions; null when the router has none, or only an estimate. */
async function realPath(ctx: RoadContext, { mode, from, to }: LegEnds & { mode: MultimodalMode }): Promise<LegPath | null> {
  const leg = await roadLeg(ctx, mode === "walking" ? "walking" : "driving", from.latitude, from.longitude, to.latitude, to.longitude)
  if (!leg || leg.estimated || leg.undrawn || leg.noFootpathFound) return null
  return { geometry: leg.geometry, ...(leg.steps ? { steps: leg.steps } : {}) }
}

async function bestEffortRoadLeg(
  ctx: RoadContext,
  mode: TransportMode,
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  fallbackFactor: number,
  fallbackSpeedMps: number,
): Promise<RoadLegEstimate> {
  return (
    (await roadLeg(ctx, mode, fromLat, fromLng, toLat, toLng)) ??
    fallbackRoadLeg(fromLat, fromLng, toLat, toLng, fallbackFactor, fallbackSpeedMps)
  )
}

function metroLineForHop(fromId: string, toId: string) {
  return METRO_LINES.find((lineDef) => {
    const fromIndex = lineDef.stations.indexOf(fromId)
    const toIndex = lineDef.stations.indexOf(toId)
    return fromIndex !== -1 && toIndex !== -1 && Math.abs(fromIndex - toIndex) === 1
  })
}

function validateMetroPath(stationPath: string[]): boolean {
  if (stationPath.length < 2) return false
  if (!stationPath.every((id) => Boolean(getStation(id)))) return false
  for (let i = 0; i < stationPath.length - 1; i++) {
    if (!metroLineForHop(stationPath[i], stationPath[i + 1])) return false
  }
  return true
}

function shortLineName(lineName: string): string {
  return lineName.split("—")[0].trim()
}

function metroLineDetails(stationPath: string[]) {
  const linesUsed: typeof METRO_LINES = []
  for (let i = 0; i < stationPath.length - 1; i++) {
    const lineDef = metroLineForHop(stationPath[i], stationPath[i + 1])
    if (!lineDef) return null
    if (linesUsed[linesUsed.length - 1]?.id !== lineDef.id) linesUsed.push(lineDef)
  }
  if (linesUsed.length === 0) return null
  return {
    lineName: linesUsed.map((lineDef) => shortLineName(lineDef.name)).join(" + "),
    lineColor: linesUsed[0].color,
  }
}

function busPathDistance(stopIds: string[]): number {
  let distance = 0
  for (let i = 0; i < stopIds.length - 1; i++) {
    const from = getStop(stopIds[i])
    const to = getStop(stopIds[i + 1])
    if (!from || !to) return Infinity
    distance += haversine(from.latitude, from.longitude, to.latitude, to.longitude)
  }
  return Math.round(distance * ROUTING_CONSTANTS.BUS_DISTANCE_FACTOR)
}

function busStopPath(routeStops: string[], fromIndex: number, toIndex: number): string[] {
  return fromIndex <= toIndex
    ? routeStops.slice(fromIndex, toIndex + 1)
    : routeStops.slice(toIndex, fromIndex + 1).reverse()
}

/**
 * Ride time between two stops of a route: BMTC's scheduled minutes when the route has them (real timetable,
 * approximate), otherwise distance at the modelled bus speed.
 */
function busRideSeconds(route: (typeof BUS_ROUTES)[0], originIndex: number, destinationIndex: number, distanceMeters: number): number {
  const minutes = route.stopMinutes
  if (minutes && minutes.length === route.stops.length) {
    return Math.max(60, Math.round(Math.abs(minutes[destinationIndex] - minutes[originIndex]) * 60))
  }
  return Math.round(distanceMeters / ROUTING_CONSTANTS.BUS_SPEED_MPS)
}

/** BMTC's fare between two stops of a route (either direction), or the distance-based estimate. */
function busFare(route: (typeof BUS_ROUTES)[0], fromId: string, toId: string, distanceMeters: number): number {
  const real = route.fares?.[`${fromId}>${toId}`] ?? route.fares?.[`${toId}>${fromId}`]
  if (typeof real === "number" && real > 0) return real
  return busFareEstimate(distanceMeters)
}

// Bus routes THIS search must not use (Swap Now: "my bus didn't come"), by route id or by the number on the bus. Carried
// through the search's own async calls, so two searches running at once never see each other's exclusions; the shared
// transit graph is built without any exclusion.
const avoidedBusRoutes = new AsyncLocalStorage<ReadonlySet<string>>()
function isAvoidedBusRoute(route: { id: string; number?: string }): boolean {
  const avoided = avoidedBusRoutes.getStore()
  return Boolean(avoided && (avoided.has(route.id) || (route.number !== undefined && avoided.has(route.number))))
}

function selectBusRoute(fromStop: (typeof BUS_STOPS)[0], toStop: (typeof BUS_STOPS)[0]) {
  const candidates = BUS_ROUTES.filter((route) => !isAvoidedBusRoute(route)).map((route) => {
    const originIndex = route.stops.indexOf(fromStop.id)
    const destinationIndex = route.stops.indexOf(toStop.id)
    if (originIndex === -1 || destinationIndex === -1 || originIndex === destinationIndex) return null
    const stopPath = busStopPath(route.stops, originIndex, destinationIndex)
    if (!stopPath.every((stopId) => Boolean(getStop(stopId)))) return null
    const distanceMeters = busPathDistance(stopPath)
    return {
      route,
      stopPath,
      stopCount: Math.abs(destinationIndex - originIndex),
      distanceMeters,
      rideSeconds: busRideSeconds(route, originIndex, destinationIndex, distanceMeters),
      // Which end of the route's own stop list this boarding direction heads
      // toward — real buses display their final terminus on the headboard,
      // not the rider's own alighting stop, so that's what we surface too.
      forward: originIndex <= destinationIndex,
    }
  }).filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate))

  // The route that gets the rider there soonest: its boarding wait (one headway, as in busSegment) plus
  // the ride. Used to be fewest stops, which ignored that a route with a bus every 7 minutes beats one
  // every 16 even when it makes a stop or two more.
  const effectiveSeconds = (candidate: (typeof candidates)[number]) =>
    candidate.route.frequencyMinutes * 60 + candidate.rideSeconds
  candidates.sort((a, b) => (
    effectiveSeconds(a) - effectiveSeconds(b) ||
    a.stopCount - b.stopCount ||
    a.distanceMeters - b.distanceMeters ||
    a.route.id.localeCompare(b.route.id)
  ))

  return candidates[0] ?? null
}

function stationByName(name: string) {
  const normalized = name.toLowerCase()
  return METRO_STATIONS.find((station) => station.name.toLowerCase() === normalized)
}

function stopByName(name: string) {
  const normalized = name.toLowerCase()
  return BUS_STOPS.find((stop) => stop.name.toLowerCase() === normalized)
}

async function walkSegment(
  ctx: RoadContext,
  fromName: string,
  fromLat: number,
  fromLng: number,
  toName: string,
  toLat: number,
  toLng: number,
): Promise<RouteSegment> {
  // Without the router a walk is taken as 1.3 x the straight line. It used to be the straight line itself, which is shorter
  // than any real path: a rider with a 150 m limit could be sent on a longer walk.
  const leg = await bestEffortRoadLeg(ctx, "walking", fromLat, fromLng, toLat, toLng, WALK_ESTIMATE_FACTOR, ROUTING_CONSTANTS.WALK_SPEED_MPS)
  const dist = leg.distanceMeters
  return {
    id: crypto.randomUUID(),
    mode: "walking",
    from: { name: fromName, latitude: fromLat, longitude: fromLng },
    to: { name: toName, latitude: toLat, longitude: toLng },
    distanceMeters: dist,
    durationSeconds: leg.durationSeconds,
    estimatedFare: FARE_CONFIG.walking,
    instruction: `Walk ${dist < 1000 ? dist + " m" : (dist / 1000).toFixed(1) + " km"} to ${toName}`,
    geometry: leg.geometry,
    ...(leg.estimated ? { estimated: true as const } : {}), ...(leg.undrawn ? { undrawn: true as const } : {}),
    ...(leg.steps ? { steps: leg.steps } : {}),
    ...(leg.noFootpathFound
      ? {
          pathNote:
            `About ${dist} m (estimated). The map's footpaths have no direct way here — the walking router's only path was ` +
            `${(leg.noFootpathFound.routedMeters / 1000).toFixed(1)} km round a flyover or main road — so use the nearest ` +
            `crossing or skywalk.`,
        }
      : {}),
  }
}

/** Minutes to change to a line: over to its platform, and on average half the gap until its next train. */
const changeMinutes = (line: { frequencyMinutes: number }) => ROUTING_CONSTANTS.METRO_CHANGE_WALK_MIN + line.frequencyMinutes / 2

/** From the first train leaving to getting off the last, changes included; the wait for the first train is not in it. */
function metroRideSeconds(stationPath: string[]): number {
  let minutes = (stationPath.length - 1) * ROUTING_CONSTANTS.METRO_MIN_PER_STOP
  let previous = metroLineForHop(stationPath[0], stationPath[1])
  for (let i = 1; i < stationPath.length - 1; i++) {
    const line = metroLineForHop(stationPath[i], stationPath[i + 1])
    if (line && line.id !== previous?.id) minutes += changeMinutes(line)
    previous = line
  }
  return minutes * 60
}

// Where a metro journey changes line (a hop whose line differs from the previous hop's), named by the
// station where the change happens.
export function metroLineChanges(stationPath: string[]): Array<{ station: string; toLine: string; minutes: number }> {
  const changes: Array<{ station: string; toLine: string; minutes: number }> = []
  let previousLine: string | undefined
  for (let i = 0; i < stationPath.length - 1; i++) {
    const line = metroLineForHop(stationPath[i], stationPath[i + 1])
    if (!line) continue
    if (previousLine !== undefined && line.id !== previousLine) {
      changes.push({ station: getStation(stationPath[i])?.name ?? stationPath[i], toLine: shortLineName(line.name), minutes: Math.round(changeMinutes(line)) })
    }
    previousLine = line.id
  }
  return changes
}

function metroSegment(fromId: string, toId: string, stationPath: string[]): RouteSegment | null {
  const from = getStation(fromId)
  const to = getStation(toId)
  if (!from || !to || !validateMetroPath(stationPath)) return null

  const stopCount = stationPath.length - 1
  const distanceMeters = Math.round(
    stationPath.slice(0, -1).reduce((sum, stationId, index) => {
      const a = getStation(stationId)!
      const b = getStation(stationPath[index + 1])!
      return sum + haversine(a.latitude, a.longitude, b.latitude, b.longitude)
    }, 0) * ROUTING_CONSTANTS.METRO_DISTANCE_FACTOR,
  )
  // Phase 5 — boarding wait is the frequency of the line actually boarded
  // (the first hop's line), instead of the previous flat METRO_WAIT_SEC
  // constant. validateMetroPath() above already confirmed every hop in
  // stationPath resolves to a real line, so this lookup cannot be undefined.
  const boardingLine = metroLineForHop(stationPath[0], stationPath[1])!
  const waitSeconds = boardingLine.frequencyMinutes * 60
  const durationSeconds = Math.round(waitSeconds + metroRideSeconds(stationPath))
  // Real BMRCL distance-slab fare for the length of this ride.
  const fare = metroFareForDistance(distanceMeters)
  const lineDetails = metroLineDetails(stationPath)
  if (!lineDetails) return null

  const stopNames = stationPath.map((id) => getStation(id)?.name ?? id)

  return {
    id: crypto.randomUUID(),
    mode: "metro",
    from: { name: from.name, latitude: from.latitude, longitude: from.longitude },
    to: { name: to.name, latitude: to.latitude, longitude: to.longitude },
    distanceMeters,
    durationSeconds,
    estimatedFare: fare,
    instruction: `Take Metro from ${from.name} to ${to.name} (${stopCount} stop${stopCount === 1 ? "" : "s"})`,
    geometry: metroGeometry(stationPath),
    transitDetails: {
      ...lineDetails, stopCount, stops: stopNames, waitMinutes: Math.round(waitSeconds / 60),
      stopPoints: stationPath.map((id) => ({ name: getStation(id)!.name, latitude: getStation(id)!.latitude, longitude: getStation(id)!.longitude })),
      lineChanges: metroLineChanges(stationPath),
    },
  }
}

function busSegment(fromStop: (typeof BUS_STOPS)[0], toStop: (typeof BUS_STOPS)[0]): RouteSegment | null {
  const selected = selectBusRoute(fromStop, toStop)
  if (!selected) return null

  const distanceMeters = selected.distanceMeters
  // Phase 5 — boarding wait is this specific route's own frequencyMinutes,
  // instead of the previous flat BUS_WAIT_SEC constant applied to every bus.
  const waitSeconds = selected.route.frequencyMinutes * 60
  const durationSeconds = Math.round(waitSeconds + selected.rideSeconds)
  const fare = busFare(selected.route, fromStop.id, toStop.id, distanceMeters)
  const stopNames = selected.stopPath.map((id) => getStop(id)?.name ?? id)
  // The destination a rider should look for on the bus's headboard: BMTC's own headsign for this direction when known,
  // otherwise the end of the route in this boarding direction (the same physical stop serves both directions).
  const terminusStopId = selected.forward
    ? selected.route.stops[selected.route.stops.length - 1]
    : selected.route.stops[0]
  const towards = selected.route.headsigns
    ? (selected.forward ? selected.route.headsigns.forward : selected.route.headsigns.backward)
    : getStop(terminusStopId)?.name

  return {
    id: crypto.randomUUID(),
    mode: "bus",
    from: { name: fromStop.name, latitude: fromStop.latitude, longitude: fromStop.longitude },
    to: { name: toStop.name, latitude: toStop.latitude, longitude: toStop.longitude },
    distanceMeters,
    durationSeconds,
    estimatedFare: fare,
    instruction: `Take bus ${selected.route.number}${towards ? ` (towards ${towards})` : ""} from ${fromStop.name} to ${toStop.name}`,
    geometry: busGeometry(selected.route.id, selected.stopPath),
    transitDetails: {
      lineName: selected.route.name,
      lineColor: "#16a34a",
      stopCount: selected.stopCount,
      stops: stopNames,
      waitMinutes: Math.round(waitSeconds / 60),
      towards,
      routeNumber: selected.route.number,
      ...(selected.route.serviceType ? { serviceType: selected.route.serviceType } : {}),
      routeId: selected.route.id,
      stopPoints: selected.stopPath.map((id) => ({ name: getStop(id)!.name, latitude: getStop(id)!.latitude, longitude: getStop(id)!.longitude })),
    },
  }
}

async function autoSegment(
  ctx: RoadContext,
  fromName: string,
  fromLat: number,
  fromLng: number,
  toName: string,
  toLat: number,
  toLng: number,
): Promise<RouteSegment> {
  // The router's road distance and path, but not its empty-road time: an auto takes the longer of that and the distance
  // at Bengaluru's typical speed for the hour of the trip (TomTom Traffic Index 2025, see roadTraffic.ts).
  const speedMps = roadSpeedMps(ctx.departAt)
  const leg = await bestEffortRoadLeg(ctx, "driving", fromLat, fromLng, toLat, toLng, ROUTING_CONSTANTS.AUTO_DISTANCE_FACTOR, speedMps)
  const durationSeconds = trafficAdjustedSeconds(leg.durationSeconds, leg.distanceMeters, ctx.departAt)
  // The official meter fare for the ride, night surcharge included when the ride starts between 10 pm and 5 am.
  const fare = autoMeterFare(leg.distanceMeters, ctx.departAt)
  return {
    id: crypto.randomUUID(),
    mode: "auto",
    from: { name: fromName, latitude: fromLat, longitude: fromLng },
    to: { name: toName, latitude: toLat, longitude: toLng },
    distanceMeters: leg.distanceMeters,
    durationSeconds,
    estimatedFare: fare,
    instruction: `Take Auto from ${fromName} to ${toName}`,
    geometry: leg.geometry,
    ...(leg.estimated ? { estimated: true as const } : {}), ...(leg.undrawn ? { undrawn: true as const } : {}),
    ...(leg.steps ? { steps: leg.steps } : {}),
  }
}

function locationsClose(a: SegmentLocation, b: SegmentLocation, toleranceMeters = CONTINUITY_TOLERANCE_M): boolean {
  return haversine(a.latitude, a.longitude, b.latitude, b.longitude) <= toleranceMeters
}

function validLocation(location: SegmentLocation | undefined): location is SegmentLocation {
  return Boolean(location && location.name && validLatitude(location.latitude) && validLongitude(location.longitude))
}

function transitStopsMatchDataset(segment: RouteSegment): boolean {
  const details = segment.transitDetails
  if (!details || details.stopCount < 1 || !Array.isArray(details.stops) || details.stops.length < 2) return false

  if (segment.mode === "metro") {
    const stations = details.stops.map(stationByName)
    if (stations.some((station) => !station)) return false
    if (stations[0]?.name !== segment.from.name || stations[stations.length - 1]?.name !== segment.to.name) return false
    return validateMetroPath(stations.map((station) => station!.id))
  }

  if (segment.mode === "bus") {
    if (isFullBus(details.routeId)) return fullNetworkOn() && isRealFullLeg(segment)
    const stops = details.stops.map(stopByName)
    if (stops.some((stop) => !stop)) return false
    if (stops[0]?.name !== segment.from.name || stops[stops.length - 1]?.name !== segment.to.name) return false
    return BUS_ROUTES.some((route) => {
      const indexes = stops.map((stop) => route.stops.indexOf(stop!.id))
      if (indexes.some((index) => index === -1)) return false
      const increasing = indexes.every((index, i) => i === 0 || index === indexes[i - 1] + 1)
      const decreasing = indexes.every((index, i) => i === 0 || index === indexes[i - 1] - 1)
      return increasing || decreasing
    })
  }

  return false
}

function validSegment(segment: RouteSegment): boolean {
  const validModes: MultimodalMode[] = ["walking", "metro", "bus", "auto"]
  if (!validModes.includes(segment.mode)) return false
  if (!validLocation(segment.from) || !validLocation(segment.to)) return false
  if (!isFiniteNumber(segment.distanceMeters) || segment.distanceMeters < 0) return false
  if (!isFiniteNumber(segment.durationSeconds) || segment.durationSeconds < 0) return false
  if (!isFiniteNumber(segment.estimatedFare) || segment.estimatedFare < 0) return false
  if (!isValidGeometry(segment.geometry)) return false

  if (segment.mode === "metro" || segment.mode === "bus") {
    if (segment.distanceMeters <= 0 || segment.durationSeconds <= 0) return false
    return transitStopsMatchDataset(segment)
  }

  return segment.transitDetails === undefined
}

function validateCandidate(
  segments: RouteSegment[] | null,
  origin: SegmentLocation,
  destination: SegmentLocation,
): segments is RouteSegment[] {
  if (!segments || segments.length === 0) return false
  if (!segments.every(validSegment)) return false
  if (!locationsClose(segments[0].from, origin)) return false
  if (!locationsClose(segments[segments.length - 1].to, destination)) return false
  for (let i = 0; i < segments.length - 1; i++) {
    if (!locationsClose(segments[i].to, segments[i + 1].from)) return false
  }
  return true
}

// A metro or bus leg that ends more than this much farther from the destination than it began is a
// detour no rider would choose (e.g. a bus east to Hoodi, then a walk to a metro that goes west). The
// bounded graph search can produce these when they happen to be cheap, so they are rejected up front.
const MAX_RIDE_AWAY_M = 1500

function ridesAwayFromDestination(segments: RouteSegment[], destination: SegmentLocation): boolean {
  return segments.some((segment) => {
    if (segment.mode !== "metro" && segment.mode !== "bus") return false
    const before = haversine(segment.from.latitude, segment.from.longitude, destination.latitude, destination.longitude)
    const after = haversine(segment.to.latitude, segment.to.longitude, destination.latitude, destination.longitude)
    return after - before > MAX_RIDE_AWAY_M
  })
}

function locationKey(location: SegmentLocation): string {
  return `${location.name.toLowerCase()}@${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`
}

function routeSignature(segments: RouteSegment[]): string {
  return segments.map((segment) => {
    const transit = segment.transitDetails
      ? `${segment.transitDetails.lineName}:${segment.transitDetails.stops.join(">")}`
      : ""
    return `${segment.mode}:${locationKey(segment.from)}>${locationKey(segment.to)}:${transit}`
  }).join("|")
}

/**
 * Phase 4 fix (B12) — drops any walking segment under MIN_WALK_SEGMENT_M
 * from a candidate's segment list (access walk, egress walk, or an internal
 * connector walk — the same rule applies uniformly to all three). Safe for
 * validateCandidate()'s boundary/continuity checks: whichever two points a
 * dropped walk connected are, by construction, already within
 * CONTINUITY_TOLERANCE_M of each other, so removing it never introduces a
 * gap validateCandidate() would reject. Never drops a metro/bus/auto
 * segment — those are the only segments that can never legitimately be
 * zero-length (validSegment() already requires distanceMeters > 0 for
 * transit segments).
 */
function omitNegligibleWalks(segments: RouteSegment[]): RouteSegment[] {
  return segments.filter((segment) => !(segment.mode === "walking" && segment.distanceMeters < MIN_WALK_SEGMENT_M))
}

/**
 * Two bus legs in a row on the same route are one ride: merged into a single leg from the first boarding stop to the
 * last alighting stop (rebuilt with busSegment, so stops, wait and fare are those of one ride). A safety net — the
 * graph search no longer produces such chains — kept so no candidate source can show "stay on the same bus" as a change.
 */
const sameSpot = (a: SegmentLocation, b: SegmentLocation) => a.latitude === b.latitude && a.longitude === b.longitude

/** Asks once more for a route's estimated walking and auto legs. Returns the same array when nothing new was learnt. */
async function refineEstimatedLegs(ctx: RoadContext, segments: RouteSegment[]): Promise<RouteSegment[]> {
  const unfinished = (segment: RouteSegment) => segment.estimated || (ctx.needPaths && segment.undrawn)
  if (!segments.some(unfinished)) return segments
  const refined = await Promise.all(segments.map(async (segment) => {
    if (!unfinished(segment) || sameSpot(segment.from, segment.to)) return segment
    const { from, to } = segment
    const again = await (segment.mode === "walking" ? walkSegment : autoSegment)(ctx, from.name, from.latitude, from.longitude, to.name, to.latitude, to.longitude)
    return again.estimated ? segment : again
  }))
  return refined.some((segment, i) => segment !== segments[i]) ? refined : segments
}

const roadKeyOf = (segment: RouteSegment) => `${segment.mode}:${legKey("driving", segment.from, segment.to)}`

/** The real legs learnt by asking once more for the estimated legs of the chosen candidates. */
async function learnLegs(ctx: RoadContext, chosen: RouteSegment[][]): Promise<Map<string, RouteSegment>> {
  const learnt = new Map<string, RouteSegment>()
  await Promise.all(chosen.map(async (segments) => {
    const refined = await refineEstimatedLegs(ctx, segments)
    refined.forEach((segment, i) => { if (segment !== segments[i]) learnt.set(roadKeyOf(segment), segment) })
  }))
  return learnt
}

/** Puts learnt legs into a candidate; the same array when it uses none of them. */
function withLearntLegs(segments: RouteSegment[], learnt: Map<string, RouteSegment>): RouteSegment[] {
  const improves = (segment: RouteSegment) => (segment.estimated || segment.undrawn) && learnt.has(roadKeyOf(segment))
  if (!segments.some(improves)) return segments
  return segments.map((segment) => (improves(segment) ? { ...learnt.get(roadKeyOf(segment))!, id: segment.id } : segment))
}

/** The metro ride between two stations, by name. */
function metroRide(from: string, to: string): RouteSegment | null {
  const [fromId, toId] = [from, to].map((name) => METRO_STATIONS.find((station) => station.name === name)?.id)
  const path = fromId && toId ? stationsOnPath(fromId, toId) : null
  return path ? metroSegment(fromId!, toId!, path) : null
}

function mergeContinuousRides(segments: RouteSegment[]): RouteSegment[] {
  const out: RouteSegment[] = []
  for (const segment of segments) {
    const previous = out[out.length - 1]
    const sameRoute =
      previous && previous.mode === "bus" && segment.mode === "bus" &&
      previous.transitDetails?.routeId && previous.transitDetails.routeId === segment.transitDetails?.routeId &&
      previous.to.name === segment.from.name
    if (sameRoute) {
      const fromStop = BUS_STOPS.find((stop) => stop.name === previous.from.name)
      const toStop = BUS_STOPS.find((stop) => stop.name === segment.to.name)
      const merged = fromStop && toStop ? busSegment(fromStop, toStop) : null
      if (merged && merged.transitDetails?.routeId === segment.transitDetails?.routeId) {
        out[out.length - 1] = merged
        continue
      }
    }
    // From one train to another at the same station is still one journey: one ticket, with a change of line.
    if (previous?.mode === "metro" && segment.mode === "metro" && previous.to.name === segment.from.name) {
      const whole = metroRide(previous.from.name, segment.to.name)
      if (whole?.transitDetails?.stops.includes(segment.from.name)) {
        out[out.length - 1] = whole
        continue
      }
    }
    out.push(segment)
  }
  return out
}

function removeDuplicateCandidates(candidates: RouteSegment[][]): RouteSegment[][] {
  const seen = new Set<string>()
  const unique: RouteSegment[][] = []
  for (const candidate of candidates) {
    const signature = routeSignature(candidate)
    if (seen.has(signature)) continue
    seen.add(signature)
    unique.push(candidate)
  }
  return unique
}

/** What vehicle a ride segment is: a bus route, a metro line (its first line), or an auto. */
function segmentRideKey(segment: RouteSegment): string {
  if (segment.mode === "bus") return `bus:${segment.transitDetails?.routeId ?? segment.transitDetails?.routeNumber ?? segment.transitDetails?.lineName ?? ""}`
  if (segment.mode === "metro") return `metro:${segment.transitDetails?.lineName?.split(" + ")[0] ?? ""}`
  return segment.mode
}

/**
 * Number of changes between vehicles: boarding a different bus route, a different metro line (including a line change
 * inside one metro leg, e.g. Green -> Yellow at RV Road), or switching between auto, metro and bus. Walking is not a
 * vehicle. (It used to count only mode changes, so bus -> another bus counted as no change.)
 */
function calculateTransferCount(segments: RouteSegment[]): number {
  const rides = segments.filter((segment) => segment.mode !== "walking")
  let transfers = 0
  for (let i = 0; i < rides.length; i++) {
    if (rides[i].mode === "metro") transfers += rides[i].transitDetails?.lineChanges?.length ?? 0
    if (i > 0 && segmentRideKey(rides[i]) !== segmentRideKey(rides[i - 1])) transfers += 1
  }
  return transfers
}

const ROUTE_LABELS: Record<RouteLabel, { display: string; color: string }> = {
  // Darkened (completion-phase 4) so the white label text meets WCAG AA contrast (4.5:1).
  FASTEST: { display: "Fastest", color: "#0369a1" },
  CHEAPEST: { display: "Lowest Cost", color: "#15803d" },
  MIN_WALKING: { display: "Least Walking", color: "#9333ea" },
  BALANCED: { display: "Balanced", color: "#c2410c" },
}
const labelled = (label: RouteLabel) => ({ label, labelDisplay: ROUTE_LABELS[label].display, labelColor: ROUTE_LABELS[label].color })

function buildRoute(segments: RouteSegment[], label: RouteLabel): MultimodalRoute {
  const totalDistanceMeters = segments.reduce((s, seg) => s + seg.distanceMeters, 0)
  const totalDurationSeconds = segments.reduce((s, seg) => s + seg.durationSeconds, 0)
  const totalWalkingMeters = segments
    .filter((seg) => seg.mode === "walking")
    .reduce((s, seg) => s + seg.distanceMeters, 0)
  const totalFare = segments.reduce((s, seg) => s + seg.estimatedFare, 0)
  const modes: MultimodalMode[] = [...new Set(segments.map((s) => s.mode))]
  const transferCount = calculateTransferCount(segments)

  const modeEmojis: Record<MultimodalMode, string> = {
    walking: "🚶", metro: "🚇", bus: "🚌", auto: "🛺",
  }
  const modeLabels: Record<MultimodalMode, string> = {
    walking: "Walk", metro: "Metro", bus: "Bus", auto: "Auto",
  }
  const modeSummary = segments.map((s) => `${modeEmojis[s.mode]} ${modeLabels[s.mode]}`).join(" → ")

  return {
    id: crypto.randomUUID(),
    ...labelled(label),
    segments,
    totalDistanceMeters,
    totalDurationSeconds,
    totalWalkingMeters,
    totalFare,
    transferCount,
    modes,
    summary: modeSummary,
    isDemoData: true,
  }
}

const UPCOMING_DEPARTURES_SHOWN = 2

// Fills in each transit segment's estimatedBoardingTime (and the next couple of departures after it)
// by walking the route in order. Metro: prior segments' durationSeconds (which already include each
// segment's own boarding wait) plus this segment's own headway, as before. Bus: the real next buses
// from the route's timetable (busTimetable.ts) — the first bus at or after the rider reaches the stop,
// the two after it, and when that bus reaches the stop where the rider gets off; the clock then
// continues from that arrival, so a later leg's boarding time follows the actual bus. (Route totals keep
// the conservative one-headway wait, so the clock arrival can be a little earlier than the total implies.)
// When no departure time was supplied, every segment is left without these fields rather than inventing
// one from "now" — the same honesty rule reliabilityService's calculateSmartDeparture follows.
function busesForLeg(segment: RouteSegment, notBefore: Date, count: number) {
  const routeId = segment.transitDetails!.routeId!
  if (isFullBus(routeId)) return nextFullBuses(routeId, segment.from, segment.to, notBefore, count)
  const from = stopByName(segment.from.name)
  const to = stopByName(segment.to.name)
  return from && to ? nextBuses(routeId, from.id, to.id, notBefore, count) : []
}

function attachBoardingEstimates(route: MultimodalRoute, departureDate: Date | null): MultimodalRoute {
  if (!departureDate) return route

  route.departureAt = departureDate.toISOString()
  let cursorMs = departureDate.getTime()
  for (const segment of route.segments) {
    const details = segment.transitDetails
    if (details && segment.mode === "bus" && details.routeId) {
      const buses = busesForLeg(segment, new Date(cursorMs), UPCOMING_DEPARTURES_SHOWN + 1)
      if (buses.length > 0) {
        details.estimatedBoardingTime = formatClockTime(buses[0].board)
        details.upcomingBoardingTimes = buses.slice(1).map((bus) => formatClockTime(bus.board))
        details.estimatedArrivalTime = formatClockTime(buses[0].arrive)
        details.boardingAtIso = buses[0].board.toISOString()
        details.arrivalAtIso = buses[0].arrive.toISOString()
        const busRoute = BUS_ROUTES.find((r) => r.id === details.routeId)
        if (busRoute) details.headwayMinutes = headwayAt(busRoute, buses[0].board)
        else if (isFullBus(details.routeId)) details.headwayMinutes = fullHeadway(details.routeId, segment.from, segment.to, buses[0].board)
        cursorMs = buses[0].arrive.getTime()
        continue
      }
    }
    if (details) {
      const arriveAtStopMs = cursorMs
      const headwayMs = details.waitMinutes * 60_000
      details.estimatedBoardingTime = formatClockTime(new Date(arriveAtStopMs + headwayMs))
      details.boardingAtIso = new Date(arriveAtStopMs + headwayMs).toISOString()
      // Starts at the SECOND departure — the first is estimatedBoardingTime above, so this is only the ones after it.
      details.upcomingBoardingTimes = Array.from({ length: UPCOMING_DEPARTURES_SHOWN }, (_, i) =>
        formatClockTime(new Date(arriveAtStopMs + (i + 2) * headwayMs)),
      )
    }
    cursorMs += segment.durationSeconds * 1000
  }
  return route
}

/**
 * False when a bus leg of this candidate has no bus left that day at the time the rider would reach its
 * stop (the last bus has gone). Walks the candidate in order, following the real bus arrivals like
 * attachBoardingEstimates() does. Only used when the rider chose a departure time.
 */
// A bus the rider would have to wait longer than this for (e.g. the first bus tomorrow morning) is not an option tonight.
const MAX_BUS_WAIT_MS = 90 * 60 * 1000

function busServiceAvailable(segments: RouteSegment[], departureDate: Date): boolean {
  let cursorMs = departureDate.getTime()
  for (const segment of segments) {
    const details = segment.transitDetails
    if (segment.mode === "bus" && details?.routeId) {
      const buses = busesForLeg(segment, new Date(cursorMs), 1)
      if (buses.length === 0) return false
      if (buses[0].board.getTime() - cursorMs > MAX_BUS_WAIT_MS) return false
      cursorMs = buses[0].arrive.getTime()
    } else {
      cursorMs += segment.durationSeconds * 1000
    }
  }
  return true
}

/** False when a metro leg would be boarded while the metro is closed (about 23:00 to 05:00). */
function metroServiceAvailable(segments: RouteSegment[], departureDate: Date): boolean {
  let cursorMs = departureDate.getTime()
  for (const segment of segments) {
    if (segment.mode === "metro" && !metroOpenAt(new Date(cursorMs))) return false
    cursorMs += segment.durationSeconds * 1000
  }
  return true
}

async function tryWalkMetroWalk(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
): Promise<RouteSegment[] | null> {
  const nearO = nearestMetro(origin.latitude, origin.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_METRO_M, ctx.excludeIds)
  const nearD = nearestMetro(destination.latitude, destination.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_METRO_M, ctx.excludeIds)
  if (!nearO || !nearD || nearO.station.id === nearD.station.id) return null

  const path = stationsOnPath(nearO.station.id, nearD.station.id)
  if (!path || !validateMetroPath(path)) return null

  const metro = metroSegment(nearO.station.id, nearD.station.id, path)
  if (!metro) return null

  const [accessWalk, egressWalk] = await Promise.all([
    walkSegment(ctx, origin.name, origin.latitude, origin.longitude, nearO.station.name, nearO.station.latitude, nearO.station.longitude),
    walkSegment(ctx, nearD.station.name, nearD.station.latitude, nearD.station.longitude, destination.name, destination.latitude, destination.longitude),
  ])

  return [accessWalk, metro, egressWalk]
}

/** Extra options from BMTC's whole timetable (BUS_NETWORK=full). If anything goes wrong there, today's options stand alone. */
async function wholeTimetableCandidates(ctx: RoadContext, origin: SegmentLocation, destination: SegmentLocation): Promise<RouteSegment[][]> {
  try {
    const journeys = fullBusCandidates(origin, destination, ctx.departAt, {
      avoided: (number) => isAvoidedBusRoute({ id: number, number }),
      excluded: ctx.excludeIds,
    })
    const walk = (from: SegmentLocation, to: SegmentLocation) => walkSegment(ctx, from.name, from.latitude, from.longitude, to.name, to.latitude, to.longitude)
    return await Promise.all(journeys.map(async (buses) => {
      const parts = await Promise.all(buses.map(async (bus, i) => {
        const before = i === 0 ? origin : buses[i - 1].to
        return sameSpot(before, bus.from) ? [bus] : [await walk(before, bus.from), bus]
      }))
      return [...parts.flat(), await walk(buses[buses.length - 1].to, destination)]
    }))
  } catch (error) {
    console.error("Full bus network:", error)
    return []
  }
}

async function tryWalkBusWalk(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
): Promise<RouteSegment[] | null> {
  const nearO = nearestBusStop(origin.latitude, origin.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_BUS_M, ctx.excludeIds)
  const nearD = nearestBusStop(destination.latitude, destination.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_BUS_M, ctx.excludeIds)
  if (!nearO || !nearD || nearO.stop.id === nearD.stop.id) return null

  const bus = busSegment(nearO.stop, nearD.stop)
  if (!bus) return null

  const [accessWalk, egressWalk] = await Promise.all([
    walkSegment(ctx, origin.name, origin.latitude, origin.longitude, nearO.stop.name, nearO.stop.latitude, nearO.stop.longitude),
    walkSegment(ctx, nearD.stop.name, nearD.stop.latitude, nearD.stop.longitude, destination.name, destination.latitude, destination.longitude),
  ])

  return [accessWalk, bus, egressWalk]
}

async function tryWalkMetroAuto(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
): Promise<RouteSegment[] | null> {
  const nearO = nearestMetro(origin.latitude, origin.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_METRO_M, ctx.excludeIds)
  if (!nearO) return null

  const nearD = nearestMetro(destination.latitude, destination.longitude, 5000, ctx.excludeIds)
  if (!nearD || nearO.station.id === nearD.station.id) return null

  const walkFromMetroDist = haversine(nearD.station.latitude, nearD.station.longitude, destination.latitude, destination.longitude)
  if (walkFromMetroDist < 500) return null

  const path = stationsOnPath(nearO.station.id, nearD.station.id)
  if (!path || !validateMetroPath(path)) return null

  const metro = metroSegment(nearO.station.id, nearD.station.id, path)
  if (!metro || !nearD.station.hasAutoHub) return null

  const [accessWalk, auto] = await Promise.all([
    walkSegment(ctx, origin.name, origin.latitude, origin.longitude, nearO.station.name, nearO.station.latitude, nearO.station.longitude),
    autoSegment(ctx, nearD.station.name, nearD.station.latitude, nearD.station.longitude, destination.name, destination.latitude, destination.longitude),
  ])

  return [accessWalk, metro, auto]
}

async function tryWalkBusMetroWalk(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
): Promise<RouteSegment[] | null> {
  const nearD = nearestMetro(destination.latitude, destination.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_METRO_M, ctx.excludeIds)
  const nearO = nearestBusStop(origin.latitude, origin.longitude, ROUTING_CONSTANTS.MAX_WALK_TO_BUS_M, ctx.excludeIds)
  if (!nearD || !nearO) return null

  const connectorCandidates: Array<{
    stop: (typeof BUS_STOPS)[0]
    metro: (typeof METRO_STATIONS)[0]
    bus: RouteSegment
    walkDistanceMeters: number
  }> = []

  for (const metro of METRO_STATIONS) {
    if (ctx.excludeIds.has(metro.id)) continue
    for (const stop of BUS_STOPS) {
      if (stop.id === nearO.stop.id) continue
      if (ctx.excludeIds.has(stop.id)) continue
      const walkDistanceMeters = haversine(metro.latitude, metro.longitude, stop.latitude, stop.longitude)
      if (walkDistanceMeters > 600) continue
      const bus = busSegment(nearO.stop, stop)
      if (!bus) continue
      connectorCandidates.push({ stop, metro, bus, walkDistanceMeters })
    }
  }

  connectorCandidates.sort((a, b) => (
    a.bus.transitDetails!.stopCount - b.bus.transitDetails!.stopCount ||
    a.walkDistanceMeters - b.walkDistanceMeters ||
    a.stop.id.localeCompare(b.stop.id) ||
    a.metro.id.localeCompare(b.metro.id)
  ))

  for (const candidate of connectorCandidates) {
    if (candidate.metro.id === nearD.station.id) continue
    const path = stationsOnPath(candidate.metro.id, nearD.station.id)
    if (!path || !validateMetroPath(path)) continue
    const metro = metroSegment(candidate.metro.id, nearD.station.id, path)
    if (!metro) continue

    const [accessWalk, connectorWalk, egressWalk] = await Promise.all([
      walkSegment(ctx, origin.name, origin.latitude, origin.longitude, nearO.stop.name, nearO.stop.latitude, nearO.stop.longitude),
      walkSegment(ctx, candidate.stop.name, candidate.stop.latitude, candidate.stop.longitude, candidate.metro.name, candidate.metro.latitude, candidate.metro.longitude),
      walkSegment(ctx, nearD.station.name, nearD.station.latitude, nearD.station.longitude, destination.name, destination.latitude, destination.longitude),
    ])

    return [accessWalk, candidate.bus, connectorWalk, metro, egressWalk]
  }

  return null
}

// ── Phase 6 — Graph-based candidate generation engine ───────────────────────
//
// The 4 tryWalk*() pattern functions above are kept completely unchanged
// (per PROJECT_MASTER_PLAN.md Phase 6's explicit risk mitigation: never
// remove them). This section ADDS a second, independent candidate source: a
// bounded multi-criteria search over a small stop graph built from every
// metro station and bus stop, which can find candidates none of the 4 fixed
// patterns can — multi-interchange metro journeys beyond one hop, bus->bus
// transfers, and journeys that simply don't match any of the 4 shapes.
//
// This is NOT an exact k-shortest-paths or RAPTOR implementation — it is a
// bounded label-expanding search (cap the number of times any node is
// expanded, cap total hops/transfers, cap the search queue to the most
// promising labels by duration) that trades search completeness for
// guaranteed termination on this small demo graph. What IS exact is the
// final Pareto-dominance filter (filterParetoOptimalRouteCandidates, below
// removeDuplicateCandidates), applied to every candidate — old patterns and
// new search alike — using the real, materialized route totals. That filter
// is what actually guarantees "no Pareto-dominated route is ever returned,"
// not the search's own pruning, which is a performance heuristic only.

const TRANSFER_WALK_RADIUS_M = 600
const AUTO_EGRESS_MIN_M = 500
const AUTO_EGRESS_MAX_M = 8000
const MAX_SEARCH_HOPS = 6
const MAX_SEARCH_TRANSFERS = 3
const MAX_NODE_EXPANSIONS = 3
const MAX_SEARCH_ITERATIONS = 1500
const SEARCH_QUEUE_CAP = 300
const MAX_GRAPH_CANDIDATES = 8

type GraphNodeType = "metro" | "bus"

interface GraphNode {
  key: string
  type: GraphNodeType
  id: string
  name: string
  latitude: number
  longitude: number
  hasAutoHub: boolean
}

type GraphHop =
  | { mode: "metro"; lineId: string; fromId: string; toId: string; stationPath: string[]; durationSeconds: number; distanceMeters: number; fareEstimate: number }
  | { mode: "bus"; routeId: string; fromStop: (typeof BUS_STOPS)[0]; toStop: (typeof BUS_STOPS)[0]; durationSeconds: number; distanceMeters: number; fareEstimate: number }
  | { mode: "walking"; durationSeconds: number; distanceMeters: number }
  | { mode: "auto"; durationSeconds: number; distanceMeters: number; fareEstimate: number }

interface GraphEdge {
  toNodeKey: string
  hop: GraphHop
}

interface TransitGraph {
  nodes: Map<string, GraphNode>
  edges: Map<string, GraphEdge[]>
}

let cachedGraph: TransitGraph | null = null

function nodeKey(type: GraphNodeType, id: string): string {
  return `${type}:${id}`
}

/**
 * Builds the stop graph once (cached for the process lifetime — the
 * underlying transitData.ts arrays are static, so this never needs
 * rebuilding). Three edge types:
 *   - metro ride edges: every pair of stations sharing a line (not just
 *     adjacent ones — each edge IS a complete ride, built via the existing
 *     metroSegment(), exactly as the old patterns already build one), both
 *     directions.
 *   - bus ride edges: every pair of stops connected by some direct route
 *     (selectBusRoute() already picks the best one if several exist), via
 *     the existing busSegment(), both directions.
 *   - transfer walk edges: any two distinct nodes (cross-mode included —
 *     this is what makes bus<->metro and bus<->bus transfers possible
 *     anywhere they're geographically close, not just at designated
 *     interchange stations) within TRANSFER_WALK_RADIUS_M.
 */
function buildTransitGraph(): TransitGraph {
  const nodes = new Map<string, GraphNode>()
  for (const s of METRO_STATIONS) {
    nodes.set(nodeKey("metro", s.id), { key: nodeKey("metro", s.id), type: "metro", id: s.id, name: s.name, latitude: s.latitude, longitude: s.longitude, hasAutoHub: s.hasAutoHub })
  }
  for (const s of BUS_STOPS) {
    nodes.set(nodeKey("bus", s.id), { key: nodeKey("bus", s.id), type: "bus", id: s.id, name: s.name, latitude: s.latitude, longitude: s.longitude, hasAutoHub: false })
  }

  const edges = new Map<string, GraphEdge[]>()
  function addEdge(fromKey: string, toKey: string, hop: GraphHop) {
    const list = edges.get(fromKey)
    if (list) list.push({ toNodeKey: toKey, hop })
    else edges.set(fromKey, [{ toNodeKey: toKey, hop }])
  }

  for (const lineDef of METRO_LINES) {
    for (let i = 0; i < lineDef.stations.length; i++) {
      for (let j = i + 1; j < lineDef.stations.length; j++) {
        const fromId = lineDef.stations[i]
        const toId = lineDef.stations[j]
        const forwardPath = lineDef.stations.slice(i, j + 1)
        const forwardSegment = metroSegment(fromId, toId, forwardPath)
        if (forwardSegment) {
          addEdge(nodeKey("metro", fromId), nodeKey("metro", toId), {
            mode: "metro", lineId: lineDef.id, fromId, toId, stationPath: forwardPath,
            durationSeconds: forwardSegment.durationSeconds, distanceMeters: forwardSegment.distanceMeters, fareEstimate: forwardSegment.estimatedFare,
          })
        }
        const backwardPath = [...forwardPath].reverse()
        const backwardSegment = metroSegment(toId, fromId, backwardPath)
        if (backwardSegment) {
          addEdge(nodeKey("metro", toId), nodeKey("metro", fromId), {
            mode: "metro", lineId: lineDef.id, fromId: toId, toId: fromId, stationPath: backwardPath,
            durationSeconds: backwardSegment.durationSeconds, distanceMeters: backwardSegment.distanceMeters, fareEstimate: backwardSegment.estimatedFare,
          })
        }
      }
    }
  }

  const busStopIds = BUS_STOPS.map((s) => s.id)
  for (let i = 0; i < busStopIds.length; i++) {
    for (let j = i + 1; j < busStopIds.length; j++) {
      const fromStop = getStop(busStopIds[i])!
      const toStop = getStop(busStopIds[j])!
      const forward = busSegment(fromStop, toStop)
      if (forward) {
        addEdge(nodeKey("bus", fromStop.id), nodeKey("bus", toStop.id), {
          mode: "bus", routeId: forward.transitDetails?.routeId ?? "", fromStop, toStop, durationSeconds: forward.durationSeconds, distanceMeters: forward.distanceMeters, fareEstimate: forward.estimatedFare,
        })
      }
      const backward = busSegment(toStop, fromStop)
      if (backward) {
        addEdge(nodeKey("bus", toStop.id), nodeKey("bus", fromStop.id), {
          mode: "bus", routeId: backward.transitDetails?.routeId ?? "", fromStop: toStop, toStop: fromStop, durationSeconds: backward.durationSeconds, distanceMeters: backward.distanceMeters, fareEstimate: backward.estimatedFare,
        })
      }
    }
  }

  const allNodes = [...nodes.values()]
  for (let i = 0; i < allNodes.length; i++) {
    for (let j = i + 1; j < allNodes.length; j++) {
      const a = allNodes[i]
      const b = allNodes[j]
      const d = haversine(a.latitude, a.longitude, b.latitude, b.longitude)
      if (d <= 0 || d > TRANSFER_WALK_RADIUS_M) continue
      addEdge(a.key, b.key, { mode: "walking", durationSeconds: Math.round(d / ROUTING_CONSTANTS.WALK_SPEED_MPS), distanceMeters: Math.round(d) })
      addEdge(b.key, a.key, { mode: "walking", durationSeconds: Math.round(d / ROUTING_CONSTANTS.WALK_SPEED_MPS), distanceMeters: Math.round(d) })
    }
  }

  return { nodes, edges }
}

/** Every walk between a stop and a station (or two of either) close enough together to change there. */
export function transferWalks(): Array<{ from: SegmentLocation; to: SegmentLocation }> {
  const { nodes, edges } = getTransitGraph()
  const place = (key: string) => { const { name, latitude, longitude } = nodes.get(key)!; return { name, latitude, longitude } }
  return [...edges].flatMap(([key, list]) => list.filter((edge) => edge.hop.mode === "walking").map((edge) => ({ from: place(key), to: place(edge.toNodeKey) })))
}

function getTransitGraph(): TransitGraph {
  if (!cachedGraph) cachedGraph = buildTransitGraph()
  return cachedGraph
}

function isRideMode(mode: MultimodalMode): boolean {
  return mode === "metro" || mode === "bus" || mode === "auto"
}

interface SearchPathStep {
  mode: MultimodalMode
  hop: GraphHop
  fromNodeKey: string
  toNodeKey: string
}

interface SearchLabel {
  nodeKey: string
  durationSeconds: number
  fareEstimate: number
  walkingMeters: number
  transferCount: number
  lastRideMode: MultimodalMode | null
  /**
   * Which vehicle the rider is on: "bus:<routeId>", "metro:<lineId>" or "auto". Boarding a different one is a
   * transfer — also bus to a different bus, or metro to a different line. (Counting only mode changes let the search
   * chain one bus route stop by stop as "0 transfers": Hebbal -> Electronic City came out as five bus legs.)
   */
  lastRideKey: string | null
  /** How far the rider has come on the current metro ticket. */
  metroMeters: number
  path: SearchPathStep[]
  visited: Set<string>
}

function rideKeyOf(hop: GraphHop): string | null {
  if (hop.mode === "bus") return `bus:${hop.routeId}`
  if (hop.mode === "metro") return `metro:${hop.lineId}`
  if (hop.mode === "auto") return "auto"
  return null
}

function labelSignature(label: SearchLabel): string {
  return label.path.map((step) => `${step.mode}:${step.fromNodeKey}>${step.toNodeKey}`).join("|")
}

function dedupeLabelsBySignature(labels: SearchLabel[]): SearchLabel[] {
  const seen = new Set<string>()
  const result: SearchLabel[] = []
  for (const label of labels) {
    const signature = labelSignature(label)
    if (seen.has(signature)) continue
    seen.add(signature)
    result.push(label)
  }
  return result
}

function labelMetricsDominate(a: SearchLabel, b: SearchLabel): boolean {
  const leOrEq = a.durationSeconds <= b.durationSeconds && a.fareEstimate <= b.fareEstimate &&
    a.walkingMeters <= b.walkingMeters && a.transferCount <= b.transferCount
  const strictlyBetter = a.durationSeconds < b.durationSeconds || a.fareEstimate < b.fareEstimate ||
    a.walkingMeters < b.walkingMeters || a.transferCount < b.transferCount
  return leOrEq && strictlyBetter
}

function paretoFilterLabels(labels: SearchLabel[]): SearchLabel[] {
  return labels.filter((candidate) => !labels.some((other) => other !== candidate && labelMetricsDominate(other, candidate)))
}

function nodeLocation(key: string): { name: string; latitude: number; longitude: number } | null {
  const node = getTransitGraph().nodes.get(key)
  return node ? { name: node.name, latitude: node.latitude, longitude: node.longitude } : null
}

/**
 * Converts a label's abstract hop sequence into real RouteSegment objects —
 * calling the SAME segment builders (walkSegment/metroSegment/busSegment/
 * autoSegment) the 4 fixed patterns already use, so a graph-search
 * candidate is built identically to a pattern-search one. Walking/auto hops
 * go through the real async builder (which tries OSRM, then falls back),
 * not the search's own synchronous estimate — the estimate is only ever
 * used to decide which paths are worth materializing.
 */
async function materializeLabel(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
  label: SearchLabel,
): Promise<RouteSegment[] | null> {
  // Every leg is asked for at once: none needs another's answer.
  const segments = await Promise.all(label.path.map(async (step): Promise<RouteSegment | null> => {
    const fromLoc = step.fromNodeKey === "ORIGIN" ? origin : nodeLocation(step.fromNodeKey)
    const toLoc = step.toNodeKey === "DESTINATION" ? destination : nodeLocation(step.toNodeKey)
    if (!fromLoc || !toLoc) return null

    if (step.mode === "walking") {
      return walkSegment(ctx, fromLoc.name, fromLoc.latitude, fromLoc.longitude, toLoc.name, toLoc.latitude, toLoc.longitude)
    }
    if (step.mode === "auto") {
      return autoSegment(ctx, fromLoc.name, fromLoc.latitude, fromLoc.longitude, toLoc.name, toLoc.latitude, toLoc.longitude)
    }
    if (step.mode === "metro") {
      const hop = step.hop as Extract<GraphHop, { mode: "metro" }>
      return metroSegment(hop.fromId, hop.toId, hop.stationPath)
    }
    const hop = step.hop as Extract<GraphHop, { mode: "bus" }>
    return busSegment(hop.fromStop, hop.toStop)
  }))
  return segments.every((segment): segment is RouteSegment => segment !== null) ? segments : null
}

/**
 * Bounded multi-criteria label-expanding search from origin to destination
 * over the stop graph. See the section comment above for exactly what
 * "bounded" means and why the real correctness guarantee is the separate
 * filterParetoOptimalRouteCandidates() step, not this search's pruning.
 */
async function searchGraphCandidates(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
): Promise<RouteSegment[][]> {
  const graph = getTransitGraph()

  const startEdges: Array<{ toNodeKey: string; durationSeconds: number; distanceMeters: number }> = []
  const endEdges: Array<{ fromNodeKey: string; mode: "walking" | "auto"; durationSeconds: number; distanceMeters: number; fareEstimate: number }> = []

  for (const node of graph.nodes.values()) {
    if (ctx.excludeIds.has(node.id)) continue
    const maxAccessM = node.type === "metro" ? ROUTING_CONSTANTS.MAX_WALK_TO_METRO_M : ROUTING_CONSTANTS.MAX_WALK_TO_BUS_M

    const dOrigin = haversine(origin.latitude, origin.longitude, node.latitude, node.longitude)
    // ">= 0": a trip that starts or ends exactly at a station must still be able to start/end there (it used to be
    // excluded, so a trip to Electronic City station rode on to Bommasandra and took an auto back).
    if (dOrigin >= 0 && dOrigin <= maxAccessM) {
      startEdges.push({ toNodeKey: node.key, durationSeconds: Math.round(dOrigin / ROUTING_CONSTANTS.WALK_SPEED_MPS), distanceMeters: Math.round(dOrigin) })
    }

    const dDest = haversine(node.latitude, node.longitude, destination.latitude, destination.longitude)
    if (dDest >= 0 && dDest <= maxAccessM) {
      endEdges.push({ fromNodeKey: node.key, mode: "walking", durationSeconds: Math.round(dDest / ROUTING_CONSTANTS.WALK_SPEED_MPS), distanceMeters: Math.round(dDest), fareEstimate: 0 })
    }
    if (node.hasAutoHub && dDest > AUTO_EGRESS_MIN_M && dDest <= AUTO_EGRESS_MAX_M) {
      const autoDistance = Math.round(dDest * ROUTING_CONSTANTS.AUTO_DISTANCE_FACTOR)
      endEdges.push({
        fromNodeKey: node.key, mode: "auto",
        durationSeconds: Math.round(autoDistance / roadSpeedMps(ctx.departAt)), distanceMeters: autoDistance,
        fareEstimate: autoMeterFare(autoDistance, ctx.departAt),
      })
    }
  }

  if (startEdges.length === 0 || endEdges.length === 0) return []

  const endEdgesByNode = new Map<string, typeof endEdges>()
  for (const e of endEdges) {
    const list = endEdgesByNode.get(e.fromNodeKey)
    if (list) list.push(e); else endEdgesByNode.set(e.fromNodeKey, [e])
  }

  const finalLabels: SearchLabel[] = []
  const expansionsAtNode = new Map<string, number>()

  let queue: SearchLabel[] = startEdges.map((e) => ({
    nodeKey: e.toNodeKey,
    durationSeconds: e.durationSeconds,
    fareEstimate: 0,
    walkingMeters: e.distanceMeters,
    transferCount: 0,
    lastRideMode: null,
    lastRideKey: null,
    metroMeters: 0,
    path: [{ mode: "walking" as MultimodalMode, hop: { mode: "walking", durationSeconds: e.durationSeconds, distanceMeters: e.distanceMeters }, fromNodeKey: "ORIGIN", toNodeKey: e.toNodeKey }],
    visited: new Set([e.toNodeKey]),
  }))

  let iterations = 0
  while (queue.length > 0 && iterations < MAX_SEARCH_ITERATIONS) {
    iterations++
    queue.sort((a, b) => a.durationSeconds - b.durationSeconds)
    const current = queue.shift()!

    const endsHere = endEdgesByNode.get(current.nodeKey)
    if (endsHere) {
      for (const endEdge of endsHere) {
        // The search never chains two walking hops, and that includes the final walk to the destination:
        // a transfer walk followed by an egress walk is just one longer walk, listed as two steps.
        if (endEdge.mode === "walking" && current.path[current.path.length - 1].mode === "walking") continue
        finalLabels.push({
          nodeKey: "DESTINATION",
          durationSeconds: current.durationSeconds + endEdge.durationSeconds,
          fareEstimate: current.fareEstimate + endEdge.fareEstimate,
          walkingMeters: current.walkingMeters + (endEdge.mode === "walking" ? endEdge.distanceMeters : 0),
          transferCount: current.transferCount,
          lastRideMode: current.lastRideMode,
          lastRideKey: current.lastRideKey,
          metroMeters: current.metroMeters,
          path: [...current.path, {
            mode: endEdge.mode,
            hop: endEdge.mode === "walking"
              ? { mode: "walking", durationSeconds: endEdge.durationSeconds, distanceMeters: endEdge.distanceMeters }
              : { mode: "auto", durationSeconds: endEdge.durationSeconds, distanceMeters: endEdge.distanceMeters, fareEstimate: endEdge.fareEstimate },
            fromNodeKey: current.nodeKey, toNodeKey: "DESTINATION",
          }],
          visited: current.visited,
        })
      }
    }

    if (current.path.length < MAX_SEARCH_HOPS) {
      const expansions = expansionsAtNode.get(current.nodeKey) ?? 0
      if (expansions < MAX_NODE_EXPANSIONS) {
        expansionsAtNode.set(current.nodeKey, expansions + 1)
        const outgoing = graph.edges.get(current.nodeKey)
        const lastStep = current.path[current.path.length - 1]

        if (outgoing) {
          for (const edge of outgoing) {
            // No two consecutive walking hops — a direct walk already covers
            // whatever an intermediate walk-then-walk would, and this keeps
            // the search from wasting its bounded budget on redundant paths.
            if (edge.hop.mode === "walking" && lastStep.mode === "walking") continue

            const targetNode = graph.nodes.get(edge.toNodeKey)
            if (targetNode && ctx.excludeIds.has(targetNode.id)) continue
            if (edge.hop.mode === "bus" && isAvoidedBusRoute({ id: edge.hop.routeId, number: BUS_ROUTES.find((r) => r.id === (edge.hop as { routeId: string }).routeId)?.number })) continue
            if (current.visited.has(edge.toNodeKey)) continue

            // Riding on along the same bus route or metro line in a second hop is never useful: the direct edge
            // from the first stop already covers it (and would not wait for the same bus twice).
            const rideKey = rideKeyOf(edge.hop)
            if (rideKey !== null && lastStep.mode !== "walking" && rideKeyOf(lastStep.hop) === rideKey) continue
            const isNewRide = rideKey !== null && rideKey !== current.lastRideKey
            const newTransferCount = current.transferCount + (isNewRide && current.lastRideKey !== null ? 1 : 0)
            if (newTransferCount > MAX_SEARCH_TRANSFERS) continue

            // From train to train: the same ticket, for the whole distance, and the time to change instead of a first wait
            // (as metroSegment counts it for the whole journey, see mergeContinuousRides).
            const onSameTicket = edge.hop.mode === "metro" && lastStep.mode === "metro"
            const metroMeters = edge.hop.mode !== "metro" ? 0 : edge.hop.distanceMeters + (onSameTicket ? current.metroMeters : 0)
            const seconds = onSameTicket && edge.hop.mode === "metro"
              ? metroRideSeconds(edge.hop.stationPath) + changeMinutes(metroLineForHop(edge.hop.stationPath[0], edge.hop.stationPath[1])!) * 60
              : edge.hop.durationSeconds
            const fare = edge.hop.mode === "walking" ? 0
              : onSameTicket ? metroFareForDistance(metroMeters) - metroFareForDistance(current.metroMeters)
              : edge.hop.fareEstimate
            const walking = edge.hop.mode === "walking" ? edge.hop.distanceMeters : 0

            queue.push({
              nodeKey: edge.toNodeKey,
              durationSeconds: current.durationSeconds + seconds,
              fareEstimate: current.fareEstimate + fare,
              walkingMeters: current.walkingMeters + walking,
              transferCount: newTransferCount,
              lastRideMode: isRideMode(edge.hop.mode) ? edge.hop.mode : current.lastRideMode,
              lastRideKey: rideKey ?? current.lastRideKey,
              metroMeters,
              path: [...current.path, { mode: edge.hop.mode, hop: edge.hop, fromNodeKey: current.nodeKey, toNodeKey: edge.toNodeKey }],
              visited: new Set([...current.visited, edge.toNodeKey]),
            })
          }
        }
      }
    }

    if (queue.length > SEARCH_QUEUE_CAP) {
      queue.sort((a, b) => a.durationSeconds - b.durationSeconds)
      queue = queue.slice(0, SEARCH_QUEUE_CAP)
    }
  }

  const dedupedLabels = dedupeLabelsBySignature(finalLabels)
  const paretoLabels = paretoFilterLabels(dedupedLabels).slice(0, MAX_GRAPH_CANDIDATES)

  const materialized = await Promise.all(paretoLabels.map((label) => materializeLabel(ctx, origin, destination, label)))
  return materialized.filter((segments): segments is RouteSegment[] => segments !== null)
}

/**
 * Phase 6 — the actual correctness guarantee behind "no Pareto-dominated
 * route is ever returned." Applied to the FULL combined candidate set (the
 * 4 fixed patterns + the graph search), using the real materialized route
 * totals rather than the search's own estimates.
 */
function routeMetricsFor(segments: RouteSegment[]) {
  return {
    dur: segments.reduce((s, seg) => s + seg.durationSeconds, 0),
    fare: segments.reduce((s, seg) => s + seg.estimatedFare, 0),
    walking: segments.filter((s) => s.mode === "walking").reduce((s, seg) => s + seg.distanceMeters, 0),
    transfers: calculateTransferCount(segments),
    wetSpots: 0,
  }
}

function routeMetricsDominate(a: ReturnType<typeof routeMetricsFor>, b: ReturnType<typeof routeMetricsFor>): boolean {
  const leOrEq = a.dur <= b.dur && a.fare <= b.fare && a.walking <= b.walking && a.transfers <= b.transfers && a.wetSpots <= b.wetSpots
  const strictlyBetter = a.dur < b.dur || a.fare < b.fare || a.walking < b.walking || a.transfers < b.transfers || a.wetSpots < b.wetSpots
  return leOrEq && strictlyBetter
}

/** A metro option is always listed in rain, unless even the quickest takes this many times as long as the quickest option. */
export const METRO_IN_RAIN_MAX_SLOWDOWN = 1.5

function filterParetoOptimalRouteCandidates(candidates: RouteSegment[][], flood?: FloodConditions): RouteSegment[][] {
  const metrics = candidates.map(routeMetricsFor)
  if (flood && candidates.length > 1) {
    const costs = candidates.map((segments) => floodCost(segments, flood))
    // A spot every option passes (the rider's own doorstep, say) tells them apart in nothing.
    const shared = new Set(costs[0].severeSpotIds.filter((id) => costs.every((cost) => cost.severeSpotIds.includes(id))))
    costs.forEach((cost, i) => {
      metrics[i].dur += cost.delaySeconds
      metrics[i].wetSpots = cost.severeSpotIds.filter((id) => !shared.has(id)).length
    })
  }
  const kept = candidates.map((_, index) => index).filter((index) => (
    !metrics.some((other, otherIndex) => otherIndex !== index && routeMetricsDominate(other, metrics[index]))
  ))
  // In rain the train is the one ride that is never flooded, so the quickest metro option stays on the list even when an
  // auto beats it on every measure, unless it takes far longer.
  const usesMetro = (index: number) => candidates[index].some((segment) => segment.mode === "metro")
  if (flood?.raining && kept.length > 0 && !kept.some(usesMetro)) {
    const limit = Math.min(...kept.map((index) => metrics[index].dur)) * METRO_IN_RAIN_MAX_SLOWDOWN
    const metro = candidates.map((_, index) => index).filter((index) => usesMetro(index) && metrics[index].dur <= limit).sort((a, b) => metrics[a].dur - metrics[b].dur)[0]
    if (metro !== undefined) kept.push(metro)
  }
  return kept.map((index) => candidates[index])
}

interface CandidateMetrics {
  segs: RouteSegment[]
  signature: string
  dur: number
  fare: number
  walking: number
}

function compareCandidates(a: CandidateMetrics, b: CandidateMetrics): number {
  return a.dur - b.dur || a.fare - b.fare || a.walking - b.walking || a.signature.localeCompare(b.signature)
}

/** What each option is best at, in the order given: one is the fastest, one the cheapest, one has the least walking; the others are balanced. */
function labelsOf(options: Array<Pick<CandidateMetrics, "dur" | "fare" | "walking">>): RouteLabel[] {
  const labels = options.map((): RouteLabel => "BALANCED")
  if (options.length < 2) return labels
  const give = (label: RouteLabel, value: (option: (typeof options)[number]) => number) => {
    const least = Math.min(...options.map(value))
    const index = options.findIndex((option, i) => labels[i] === "BALANCED" && value(option) === least)
    if (index >= 0) labels[index] = label
  }
  give("FASTEST", (option) => option.dur)
  give("CHEAPEST", (option) => option.fare)
  give("MIN_WALKING", (option) => option.walking)
  return labels
}

const LABEL_ORDER: RouteLabel[] = ["FASTEST", "CHEAPEST", "MIN_WALKING", "BALANCED"]

function assignLabels(candidates: RouteSegment[][]): { segments: RouteSegment[]; label: RouteLabel }[] {
  if (candidates.length === 0) return []

  const scored = candidates.map<CandidateMetrics>((segs) => ({
    segs,
    signature: routeSignature(segs),
    dur: segs.reduce((s, seg) => s + seg.durationSeconds, 0),
    fare: segs.reduce((s, seg) => s + seg.estimatedFare, 0),
    walking: segs.filter((s) => s.mode === "walking").reduce((s, seg) => s + seg.distanceMeters, 0),
  })).sort(compareCandidates)

  const labels = labelsOf(scored)
  return scored
    .map((candidate, i) => ({ segments: candidate.segs, label: labels[i] }))
    .sort((a, b) => LABEL_ORDER.indexOf(a.label) - LABEL_ORDER.indexOf(b.label))
}

// ── Feature-upgrade phase 3 — autos for the first and last mile ──────────────
//
// The patterns above only ever WALK to a metro station (up to 2 km) and can use an auto only at the
// end of a trip from a handful of "auto hub" stations. For a wheelchair user, a senior or a rider
// with a stroller that leaves almost nothing usable: the walk alone breaks their limits. These
// candidates are generated for accessibility profiles (and as a last resort for anyone, so a trip
// inside Bengaluru always has an answer):
//   - a door-to-door auto;
//   - a short walk-only trip;
//   - {walk | auto} -> metro -> {walk | auto}, for the nearest few stations at each end — walking is
//     offered for short legs, an auto for longer ones, and both in the overlap.
// Which of them a rider is actually offered is decided by the profile rules (profilePolicy.ts), not here.

// Bengaluru Urban district and its metro/bus corridors (the demonstration network's service area; the box covers every
// locality in bengaluruUrbanPlaces.json with a margin).
export const SERVICE_AREA = { minLat: 12.6, maxLat: 13.25, minLng: 77.3, maxLng: 77.95 }
const ACCESS_STATIONS_PER_END = 4
const ACCESS_STATION_RADIUS_M = 8000
const WALK_VARIANT_MAX_M = 400
const AUTO_VARIANT_MIN_M = 150
// Short on purpose: a rider who cannot walk even 200 m (wheelchair cap 150 m) still needs an answer.
const DOOR_TO_DOOR_AUTO_MIN_M = 100
const WALK_ONLY_MAX_M = 1000

function inServiceArea(location: SegmentLocation): boolean {
  return (
    location.latitude >= SERVICE_AREA.minLat && location.latitude <= SERVICE_AREA.maxLat &&
    location.longitude >= SERVICE_AREA.minLng && location.longitude <= SERVICE_AREA.maxLng
  )
}

function nearestMetros(location: SegmentLocation, count: number, maxM: number, excludeIds: ReadonlySet<string>) {
  return METRO_STATIONS
    .filter((station) => !excludeIds.has(station.id))
    .map((station) => ({ station, distM: haversine(location.latitude, location.longitude, station.latitude, station.longitude) }))
    .filter((entry) => entry.distM <= maxM)
    .sort((a, b) => a.distM - b.distM)
    .slice(0, count)
}

// The ways to cover one first/last-mile stretch: nothing (already there), a walk, an auto, or both options.
async function accessLegOptions(ctx: RoadContext, from: SegmentLocation, to: SegmentLocation): Promise<RouteSegment[][]> {
  const distance = haversine(from.latitude, from.longitude, to.latitude, to.longitude)
  if (distance < MIN_WALK_SEGMENT_M) return [[]]
  const options: Promise<RouteSegment[]>[] = []
  if (distance <= WALK_VARIANT_MAX_M) {
    options.push(walkSegment(ctx, from.name, from.latitude, from.longitude, to.name, to.latitude, to.longitude).then((seg) => [seg]))
  }
  if (distance >= AUTO_VARIANT_MIN_M) {
    options.push(autoSegment(ctx, from.name, from.latitude, from.longitude, to.name, to.latitude, to.longitude).then((seg) => [seg]))
  }
  return Promise.all(options)
}

const ACCESS_BUS_STOPS_PER_END = 3
const ACCESS_BUS_STOP_RADIUS_M = 1500

function nearestBusStops(location: SegmentLocation, count: number, maxM: number, excludeIds: ReadonlySet<string>) {
  return BUS_STOPS
    .filter((stop) => !excludeIds.has(stop.id))
    .map((stop) => ({ stop, distM: haversine(location.latitude, location.longitude, stop.latitude, stop.longitude) }))
    .filter((entry) => entry.distM <= maxM)
    .sort((a, b) => a.distM - b.distM)
    .slice(0, count)
}

async function generateAccessCandidates(
  ctx: RoadContext,
  origin: SegmentLocation,
  destination: SegmentLocation,
  // True for profiles that may use a bus (senior, luggage, reduced mobility: only when it is LOW crowd —
  // decided later by the profile rules): adds {walk | auto} -> bus -> {walk | auto} candidates.
  includeBus = false,
): Promise<RouteSegment[][]> {
  if (!inServiceArea(origin) || !inServiceArea(destination)) return []
  const candidates: RouteSegment[][] = []
  const direct = haversine(origin.latitude, origin.longitude, destination.latitude, destination.longitude)
  const wholeWay: Array<Promise<RouteSegment>> = []

  if (direct >= DOOR_TO_DOOR_AUTO_MIN_M) {
    wholeWay.push(autoSegment(ctx, origin.name, origin.latitude, origin.longitude, destination.name, destination.latitude, destination.longitude))
  }
  if (direct <= WALK_ONLY_MAX_M) {
    wholeWay.push(walkSegment(ctx, origin.name, origin.latitude, origin.longitude, destination.name, destination.latitude, destination.longitude))
  }

  const nearO = nearestMetros(origin, ACCESS_STATIONS_PER_END, ACCESS_STATION_RADIUS_M, ctx.excludeIds)
  const nearD = nearestMetros(destination, ACCESS_STATIONS_PER_END, ACCESS_STATION_RADIUS_M, ctx.excludeIds)
  const pairs: Array<{ o: (typeof nearO)[number]; d: (typeof nearD)[number] }> = []
  for (const o of nearO) for (const d of nearD) if (o.station.id !== d.station.id) pairs.push({ o, d })

  const metroOptions = Promise.all(pairs.map(async ({ o, d }) => {
    const path = stationsOnPath(o.station.id, d.station.id)
    if (!path || !validateMetroPath(path)) return [] as RouteSegment[][]
    const metro = metroSegment(o.station.id, d.station.id, path)
    if (!metro) return [] as RouteSegment[][]
    const [firstMile, lastMile] = await Promise.all([
      accessLegOptions(ctx, origin, { name: o.station.name, latitude: o.station.latitude, longitude: o.station.longitude }),
      accessLegOptions(ctx, { name: d.station.name, latitude: d.station.latitude, longitude: d.station.longitude }, destination),
    ])
    const routes: RouteSegment[][] = []
    for (const first of firstMile) for (const last of lastMile) routes.push([...first, metro, ...last])
    return routes
  }))
  let busOptions: Promise<RouteSegment[][][]> | undefined

  if (includeBus) {
    const busO = nearestBusStops(origin, ACCESS_BUS_STOPS_PER_END, ACCESS_BUS_STOP_RADIUS_M, ctx.excludeIds)
    const busD = nearestBusStops(destination, ACCESS_BUS_STOPS_PER_END, ACCESS_BUS_STOP_RADIUS_M, ctx.excludeIds)
    const busPairs: Array<{ o: (typeof busO)[number]; d: (typeof busD)[number] }> = []
    for (const o of busO) for (const d of busD) if (o.stop.id !== d.stop.id) busPairs.push({ o, d })
    busOptions = Promise.all(busPairs.map(async ({ o, d }) => {
      const bus = busSegment(o.stop, d.stop)
      if (!bus) return [] as RouteSegment[][]
      const [firstMile, lastMile] = await Promise.all([
        accessLegOptions(ctx, origin, { name: o.stop.name, latitude: o.stop.latitude, longitude: o.stop.longitude }),
        accessLegOptions(ctx, { name: d.stop.name, latitude: d.stop.latitude, longitude: d.stop.longitude }, destination),
      ])
      const routes: RouteSegment[][] = []
      for (const first of firstMile) for (const last of lastMile) routes.push([...first, bus, ...last])
      return routes
    }))
  }
  // All started above, so every leg is asked for together; the order of the options stays the same.
  for (const segment of await Promise.all(wholeWay)) candidates.push([segment])
  for (const routes of await metroOptions) candidates.push(...routes)
  for (const routes of (await busOptions) ?? []) candidates.push(...routes)
  return candidates
}

export interface GenerateRoutesOptions {
  /**
   * Return every valid candidate, unfiltered and unlabelled, for the profile-aware selection in
   * tripPlanner.ts. Without it the candidates are Pareto-filtered on time/fare/walking/transfers,
   * which would discard a usable route whenever an unusable one beats it on those four measures.
   */
  pool?: boolean
  /**
   * Bad weather (rain, thunderstorm, extreme heat): autos are offered for the first and last mile to every
   * profile, and any candidate with a single walk over BAD_WEATHER_MAX_WALK_M is dropped (kept only if no
   * candidate is left without one, so a trip is never left without an answer).
   */
  badWeather?: boolean
  /**
   * Also offer autos for the first and last mile (and a door-to-door auto) to a rider without an accessibility
   * profile — so "fastest" can pick auto -> metro when that really is quicker, and "comfort" can avoid a long walk.
   */
  withAccessOptions?: boolean
  /**
   * Flooding now (rain, or riders' reports): the time a bus or auto would lose in the water and the severe spots an option
   * passes count when options are compared, so a dry option is not thrown away for a wet one that only looks quicker.
   * The legs' own times are not changed here: applyMonsoon adds the delay, once.
   */
  flood?: FloodConditions
  /** Filled in by the search: what the opening hours took away, for the line that says why there is no metro. */
  closed?: { metro?: boolean }
}

function normalizeRequestLocation(location: MultimodalRequest["origin"], fallbackName: string): SegmentLocation {
  return {
    name: location.name?.trim() || fallbackName,
    latitude: location.latitude,
    longitude: location.longitude,
  }
}

const NEARBY_SEARCH_RADIUS_M = 3000

export interface NearbyTransitResult {
  stationId: string
  stationName: string
  transportMode: "metro" | "bus"
  latitude: number
  longitude: number
  distanceMeters: number
  estimatedWalkingMinutes: number
}

/** Drops any route that still uses an avoided bus route or passes an avoided station (Swap Now's guarantee). */
function withoutAvoided(routes: MultimodalRoute[], avoid: MultimodalRequest["avoid"]): MultimodalRoute[] {
  const buses = new Set((avoid?.busRoutes ?? []).filter(Boolean))
  const stationNames = new Set(
    (avoid?.stations ?? []).map((id) => getStation(id)?.name ?? getStop(id)?.name).filter((name): name is string => Boolean(name)),
  )
  if (buses.size === 0 && stationNames.size === 0) return routes
  return routes.filter((route) => route.segments.every((segment) => {
    const details = segment.transitDetails
    if (segment.mode === "bus" && details && (buses.has(details.routeId ?? "") || buses.has(details.routeNumber ?? ""))) return false
    // An avoided station is one the rider cannot board or leave the train at; riding through it is fine.
    if (stationNames.has(segment.from.name) || stationNames.has(segment.to.name)) return false
    return true
  }))
}

export const multimodalService = {
  /**
   * The candidate routes for a trip. With `avoid` (Swap Now), the search runs without the bus routes and stations the
   * rider cannot use right now, and any candidate that still touches one is dropped.
   */
  async generateRoutes(request: MultimodalRequest, options: GenerateRoutesOptions = {}): Promise<MultimodalRoute[]> {
    const avoidBus = (request.avoid?.busRoutes ?? []).filter((value) => typeof value === "string" && value.length > 0)
    const search = () => multimodalService.generateRoutesWithin(request, options)
    const routes = avoidBus.length > 0 ? await avoidedBusRoutes.run(new Set(avoidBus), search) : await search()
    return withoutAvoided(routes, request.avoid)
  },

  async generateRoutesWithin(request: MultimodalRequest, options: GenerateRoutesOptions = {}): Promise<MultimodalRoute[]> {
    const origin = normalizeRequestLocation(request.origin, "Origin")
    const destination = normalizeRequestLocation(request.destination, "Destination")

    if (!validLocation(origin) || !validLocation(destination)) return []
    if (haversine(origin.latitude, origin.longitude, destination.latitude, destination.longitude) <= SAME_POINT_TOLERANCE_M) {
      return []
    }

    // Phase 4 fix (B4) — stations/stops an admin has deactivated are kept out
    // of every candidate pattern generated below (see RoadContext.excludeIds).
    const inactiveIds = await accessibilityService.getInactiveStationIds()
    // Swap Now: stations this rider cannot use right now are kept out exactly like a deactivated one.
    const avoidStations = (request.avoid?.stations ?? []).filter((value) => typeof value === "string" && value.length > 0)
    const excluded = avoidStations.length > 0 ? new Set([...inactiveIds, ...avoidStations]) : inactiveIds
    // "Leave now" means now: autos move at this hour's road speed, and a closed metro or a bus that has stopped running is
    // no option. (Only a chosen time fixes the start of the route: `departureDate`.)
    const departureDate = parseLocalDateTime(request.departureTime)
    const leaveAt = departureDate ?? currentTime()
    const ctx = createRoadContext(excluded, roadBudgetMs, leaveAt)

    // Phase 6 — the 4 fixed patterns (unchanged) run alongside the new
    // bounded graph search, not instead of it. Every candidate from both
    // sources goes through the exact same validation/dedup/Pareto pipeline
    // below, so neither source gets preferential treatment.
    // Autos for the first/last mile and a door-to-door auto: for accessibility profiles up front,
    // for everyone else only if nothing else is found (below).
    const needsAccessCandidates = isPolicyProfile(request.profile) || Boolean(options.badWeather) || Boolean(options.withAccessOptions)
    const busAllowed = isPolicyProfile(request.profile) ? PROFILE_POLICIES[request.profile].bus !== "never" : true
    const [patternResults, graphResults, accessResults, fullResults] = await Promise.all([
      Promise.all([
        tryWalkMetroWalk(ctx, origin, destination),
        tryWalkBusWalk(ctx, origin, destination),
        tryWalkMetroAuto(ctx, origin, destination),
        tryWalkBusMetroWalk(ctx, origin, destination),
      ]),
      searchGraphCandidates(ctx, origin, destination),
      needsAccessCandidates ? generateAccessCandidates(ctx, origin, destination, busAllowed) : [],
      busAllowed && fullNetworkOn() ? wholeTimetableCandidates(ctx, origin, destination) : [],
    ])
    const generated: Array<RouteSegment[] | null> = [...patternResults, ...graphResults, ...accessResults, ...fullResults]

    // Phase 4 fix (B12) — drop degenerate near-zero walking segments (e.g. an
    // access walk of 0m when the origin IS the station) before validation,
    // instead of surfacing "Walk 0 m to X" with a two-identical-coordinate
    // geometry in the final route.
    const cleaned = generated.map((segments) => (segments ? mergeContinuousRides(omitNegligibleWalks(segments)) : segments))

    // To change trains is to board one, so not at a closed station, nor where it is too crowded to get on. Where only the
    // road outside is the problem, a change inside is fine.
    const roadOnly = new Set(request.avoid?.roadOnly ?? [])
    const noChangeAt = new Set([...excluded].filter((id) => !roadOnly.has(id) || inactiveIds.has(id)).map((id) => getStation(id)?.name))
    const changesWhereItCannot = (segments: RouteSegment[]) => segments.some((segment) => segment.transitDetails?.lineChanges?.some((change) => noChangeAt.has(change.station)))

    const validCandidates = cleaned.filter((segments): segments is RouteSegment[] => (
      validateCandidate(segments, origin, destination) && !ridesAwayFromDestination(segments, destination) && !changesWhereItCannot(segments)
    ))
    // A bus that has stopped running is not an option, nor is a closed metro. (A pool keeps the metro: an accessibility
    // profile's own rules exclude it there, and say why.)
    const running = (candidates: RouteSegment[][]) => candidates.filter((segments) => {
      if (!busServiceAvailable(segments, leaveAt)) return false
      if (options.pool || metroServiceAvailable(segments, leaveAt)) return true
      if (options.closed) options.closed.metro = true
      return false
    })
    let uniqueCandidates = running(removeDuplicateCandidates(validCandidates))

    if (options.pool) {
      return uniqueCandidates.map((segments) => attachBoardingEstimates(buildRoute(segments, "BALANCED"), departureDate))
    }

    // Nothing found for a standard rider: a trip inside Bengaluru can still be made by auto.
    const byRoad = async () => {
      const fallback = (await generateAccessCandidates(ctx, origin, destination))
        .map((segments) => omitNegligibleWalks(segments))
        .filter((segments): segments is RouteSegment[] => validateCandidate(segments, origin, destination))
      // Only the simplest answers: a door-to-door auto, or a short walk.
      return removeDuplicateCandidates(fallback.filter((segments) => segments.length === 1))
    }
    if (uniqueCandidates.length === 0 && !needsAccessCandidates) uniqueCandidates = await byRoad()

    // Phase 6 — strip any candidate that is strictly worse than another on
    // every one of (duration, fare, walking, transfers), from either
    // source. This is the guarantee, not the search's own pruning.
    const best = (candidates: RouteSegment[][]) => {
      const noLongWalk = (segments: RouteSegment[]) =>
        segments.every((segment) => segment.mode !== "walking" || segment.distanceMeters <= BAD_WEATHER_MAX_WALK_M)
      const dry = options.badWeather ? candidates.filter(noLongWalk) : []
      return filterParetoOptimalRouteCandidates(dry.length > 0 ? dry : candidates, options.flood)
    }
    let paretoOptimalCandidates = best(uniqueCandidates)
    // Legs that are still estimates are asked for once more, and the options compared again on the real distances.
    const again = { ...createRoadContext(excluded, REFINE_BUDGET_MS, ctx.departAt, true), needPaths: Boolean(options.flood) }
    for (let round = 0; round < REFINE_MAX_ROUNDS; round++) {
      const learnt = await learnLegs(again, paretoOptimalCandidates)
      if (learnt.size === 0) break
      // A walk that is longer than the estimate can miss the last train or bus, so the hours are checked again.
      uniqueCandidates = running(uniqueCandidates.map((segments) => withLearntLegs(segments, learnt)))
      if (uniqueCandidates.length === 0) uniqueCandidates = await byRoad()
      paretoOptimalCandidates = best(uniqueCandidates)
    }

    if (paretoOptimalCandidates.length === 0) return []

    // Road-snap metro/bus geometry only for this small final set (not the
    // candidates discarded above) — see roadSnapCandidateGeometry().
    const geometrySnappedCandidates = await Promise.all(
      paretoOptimalCandidates.map((segments) => roadSnapCandidateGeometry(ctx, segments)),
    )

    return assignLabels(geometrySnappedCandidates).map(({ segments, label }) =>
      attachBoardingEstimates(buildRoute(segments, label), departureDate),
    )
  },

  /**
   * For candidates from a pool: asks once more for the estimated legs of the chosen ones, and puts each real leg into every
   * candidate that uses it. Returns the same array when nothing new was learnt. `until` is when to stop waiting.
   */
  async refinePool(routes: MultimodalRoute[], chosenIds: ReadonlySet<string>, departureTime: string | undefined, until: number, needPaths = false): Promise<MultimodalRoute[]> {
    const departureDate = parseLocalDateTime(departureTime)
    const ctx = { ...createRoadContext(new Set(), until - Date.now(), departureDate ?? currentTime(), true), needPaths }
    const learnt = await learnLegs(ctx, routes.filter((route) => chosenIds.has(route.id)).map((route) => route.segments))
    if (learnt.size === 0) return routes
    return routes.map((route) => {
      const segments = withLearntLegs(route.segments, learnt)
      return segments === route.segments ? route : { ...attachBoardingEstimates(buildRoute(segments, "BALANCED"), departureDate), id: route.id }
    })
  },

  /** Labels the options of a list chosen from a pool by what each is best at. The order stays. */
  labelOptions<T extends MultimodalRoute>(routes: T[], fareOf: (route: T) => number = (route) => route.totalFare): T[] {
    const labels = labelsOf(routes.map((route) => ({ dur: route.totalDurationSeconds, fare: fareOf(route), walking: route.totalWalkingMeters })))
    return routes.map((route, i) => ({ ...route, ...labelled(labels[i]) }))
  },

  /** Gives the legs of routes about to be shown their real path and directions. Times, distances and fares stay as they are. */
  async drawRoutes<T extends MultimodalRoute>(routes: T[]): Promise<T[]> {
    if (!routes.some((route) => route.segments.some((segment) => segment.undrawn))) return routes
    const ctx = createRoadContext(new Set(), REFINE_BUDGET_MS, new Date(), true)
    return Promise.all(routes.map(async (route) => ({
      ...route,
      segments: await Promise.all(route.segments.map(async (segment) => {
        if (!segment.undrawn) return segment
        const path = await realPath(ctx, segment)
        if (!path) return segment
        const { undrawn: _undrawn, ...drawn } = segment
        return { ...drawn, ...path }
      })),
    })))
  },

  /**
   * The real paths of walking and auto legs that a plan could only draw as straight lines, in the same order; null while the
   * road router has none. The screen asks again a few seconds later, so a leg that failed is left alone for less than that.
   */
  async pathsForLegs(legs: Array<LegEnds & { mode: "walking" | "auto" }>, budgetMs = 8000): Promise<Array<LegPath | null>> {
    const ctx = { ...createRoadContext(new Set(), budgetMs, currentTime(), true), restMs: 4000 }
    return Promise.all(legs.map((leg) => realPath(ctx, leg)))
  },

  /** Recomputes boarding/arrival estimates after a route's timings changed (e.g. the profile's walking pace). */
  refreshBoardingEstimates<T extends MultimodalRoute>(route: T, departureDate: Date | null): T {
    return attachBoardingEstimates(route, departureDate) as T
  },

  /** Whether every bus on the route still comes when the rider, at their own pace, is at the stop. */
  busesRun(route: Pick<MultimodalRoute, "segments">, leaveAt: Date): boolean {
    return busServiceAvailable(route.segments, leaveAt)
  },

  /** Road-snaps metro/bus geometry for routes chosen from a pool (generateRoutes with `pool`). */
  async snapRouteGeometry<T extends MultimodalRoute>(route: T): Promise<T> {
    const segments = await roadSnapCandidateGeometry(createRoadContext(new Set(), SNAP_BUDGET_MS), route.segments)
    return { ...route, segments }
  },

  getNearbyTransit(latitude: number, longitude: number): { metro: NearbyTransitResult | null; bus: NearbyTransitResult | null } {
    const nearMetro = nearestMetro(latitude, longitude, NEARBY_SEARCH_RADIUS_M)
    const nearBus = nearestBusStop(latitude, longitude, NEARBY_SEARCH_RADIUS_M)

    const metro: NearbyTransitResult | null = nearMetro
      ? {
          stationId: nearMetro.station.id,
          stationName: nearMetro.station.name,
          transportMode: "metro",
          latitude: nearMetro.station.latitude,
          longitude: nearMetro.station.longitude,
          distanceMeters: Math.round(nearMetro.distM),
          estimatedWalkingMinutes: Math.max(1, Math.round(nearMetro.distM / ROUTING_CONSTANTS.WALK_SPEED_MPS / 60)),
        }
      : null

    const bus: NearbyTransitResult | null = nearBus
      ? {
          stationId: nearBus.stop.id,
          stationName: nearBus.stop.name,
          transportMode: "bus",
          latitude: nearBus.stop.latitude,
          longitude: nearBus.stop.longitude,
          distanceMeters: Math.round(nearBus.distM),
          estimatedWalkingMinutes: Math.max(1, Math.round(nearBus.distM / ROUTING_CONSTANTS.WALK_SPEED_MPS / 60)),
        }
      : null

    return { metro, bus }
  },
}

export type { MultimodalRoute, RouteSegment, SegmentLocation }
