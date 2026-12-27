import crypto from "crypto"
import { BUS_STOPS, METRO_STATIONS } from "../data/transitData"
import { BUS_DISTANCE_FACTOR, type BusDeparture } from "./busTimetable"
import { haversineDistance } from "../utils/geo"
import type { RouteSegment, SegmentLocation } from "../types/multimodal"

/**
 * BMTC's whole network in the planner, behind BUS_NETWORK=full (upgrade plan, task 19). Its options join the ones from today's
 * 250 routes and pass the same checks. Off (the default), the timetable is not even loaded.
 *
 * Most BMTC numbers run a few times a day while many share a road, so a leg counts every bus that goes from its first stop to its
 * last: the first one is named, `alsoBuses` names the others, and the wait is the usual gap between any of them.
 */
export const fullNetworkOn = () => process.env.BUS_NETWORK === "full"

const ID = /^bmtc-(\d{1,6})$/
export const isFullBus = (routeId?: string) => Boolean(routeId && ID.test(routeId))

/** A leg whose buses come less often than this is not offered: the timetable is too approximate to count on one bus. */
const MAX_WAIT_MIN = 30
const MAX_WALK_M = 1000
/** A stop this close to one of today's stops with the same name is that stop (usually the other side of the road). */
const SAME_STOP_M = 250
const HOUR = 60

type Point = { latitude: number; longitude: number }
// Loaded on first use only, so a server with the switch off never holds the timetable in memory.
const network = () => (require("./busNetworkFull") as typeof import("./busNetworkFull")).loadFullNetwork()
const metres = (a: Point, b: Point) => haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude)

/** The number painted on the bus, without the feed's route variant ("104 KBS-IIHS" is 104), as in build-bmtc-subset.py. */
function displayNumber(short: string): string {
  const parts = short.split(/\s+/)
  return (parts.length > 1 && parts[0].length <= 2 ? parts.slice(0, 2).join(" ") : parts[0]).replace(/^[ .,;]+|[ .,;]+$/g, "")
}

interface Place extends SegmentLocation { knownId?: string }
let places: Place[] | null = null
/** What each stop is called. A name one of our own records uses goes only to that very stop, so no other stop inherits its record. */
function placeOf(stop: number): Place {
  if (!places) {
    const byGtfs = new Map(BUS_STOPS.filter((s) => s.gtfsStopId).map((s) => [s.gtfsStopId!, s]))
    const byName = new Map(BUS_STOPS.map((s) => [s.name.toLowerCase(), s]))
    const stations = new Set(METRO_STATIONS.map((s) => s.name.toLowerCase()))
    places = network().stops.map((s) => {
      const own = byGtfs.get(s.id)
      if (own) return { name: own.name, latitude: own.latitude, longitude: own.longitude, knownId: own.id }
      const namesake = byName.get(s.name.toLowerCase())
      if (namesake && metres(namesake, s) <= SAME_STOP_M) return { name: s.name, latitude: s.latitude, longitude: s.longitude, knownId: namesake.id }
      const taken = Boolean(namesake) || stations.has(s.name.toLowerCase())
      return { name: taken ? `${s.name} (other bus stop)` : s.name, latitude: s.latitude, longitude: s.longitude }
    })
  }
  return places[stop]
}

/** Every pattern that goes from one stop to another, with where they are on it. */
function busesBetween(from: number, to: number, avoided: (number: string) => boolean = () => false) {
  const { patterns, patternsAt, routes } = network()
  const out: Array<{ pattern: number; board: number; alight: number; number: string }> = []
  for (const [pattern, board] of patternsAt[from]) {
    const alight = patterns[pattern].stops.indexOf(to, board + 1)
    if (alight < 0) continue
    const number = displayNumber(routes[patterns[pattern].route].number)
    if (!avoided(number)) out.push({ pattern, board, alight, number })
  }
  return out
}

/** Those buses on the day of `day` (and yesterday's still running after midnight), in the order they come. */
function departuresOn(buses: ReturnType<typeof busesBetween>, day: Date) {
  const { patterns } = network()
  const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime()
  const out: Array<{ board: number; arrive: number; pattern: number; number: string }> = []
  for (const { pattern, board, alight, number } of buses) {
    const { departures, minutes } = patterns[pattern]
    for (const [days, starts] of departures) for (const [weekday, shift] of [[(day.getDay() + 6) % 7, 0], [(day.getDay() + 5) % 7, -1440]]) {
      if (days[weekday] !== "1") continue
      for (const start of starts) {
        const at = start + shift + minutes[board]
        if (at >= 0) out.push({ board: midnight + at * 60_000, arrive: midnight + (start + shift + minutes[alight]) * 60_000, pattern, number })
      }
    }
  }
  return out.sort((a, b) => a.board - b.board || a.arrive - b.arrive)
}

const gapMinutes = (all: Array<{ board: number }>, at: number) => {
  const near = all.filter((d) => Math.abs(d.board - at) <= HOUR * 60_000).length
  return near === 0 ? Infinity : Math.max(2, Math.round((2 * HOUR) / near))
}

/** The stops a leg of ours joins, found again from what the leg says; null when it is not one of ours. */
function legStops(routeId: string, from: Point, to: Point): { from: number; to: number } | null {
  const pattern = network().patterns[Number(ID.exec(routeId)?.[1] ?? -1)]
  if (!pattern) return null
  const at = (p: Point, after: number) => pattern.stops.findIndex((stop, i) => i > after && metres(placeOf(stop), p) < 5)
  const board = at(from, -1)
  const alight = board < 0 ? -1 : at(to, board)
  return alight < 0 ? null : { from: pattern.stops[board], to: pattern.stops[alight] }
}

/** The next buses for a leg: any bus from its first stop to its last. Empty once the last one of the day has gone. */
export function nextFullBuses(routeId: string, from: Point, to: Point, notBefore: Date, count = 3): BusDeparture[] {
  const stops = fullNetworkOn() ? legStops(routeId, from, to) : null
  if (!stops) return []
  return departuresOn(busesBetween(stops.from, stops.to), notBefore)
    .filter((d) => d.board >= notBefore.getTime())
    .slice(0, count)
    .map((d) => ({ board: new Date(d.board), arrive: new Date(d.arrive) }))
}

/** Usual minutes between buses on a leg around a time. */
export function fullHeadway(routeId: string, from: Point, to: Point, at: Date): number | undefined {
  const stops = fullNetworkOn() ? legStops(routeId, from, to) : null
  const gap = stops ? gapMinutes(departuresOn(busesBetween(stops.from, stops.to), at), at.getTime()) : Infinity
  return Number.isFinite(gap) ? gap : undefined
}

/** Whether a leg is exactly what the timetable has: its stops, in the order the bus visits them. */
export function isRealFullLeg(segment: RouteSegment): boolean {
  const pattern = network().patterns[Number(ID.exec(segment.transitDetails?.routeId ?? "")?.[1] ?? -1)]
  const names = segment.transitDetails?.stops ?? []
  if (!pattern || names.length < 2 || names[0] !== segment.from.name || names[names.length - 1] !== segment.to.name) return false
  return pattern.stops.some((_, i) => names.every((name, j) => pattern.stops[i + j] !== undefined && placeOf(pattern.stops[i + j]).name === name))
}

/** One leg from a stop to another for a rider who is at the stop at `ready`; null when no bus comes often enough. */
function legBetween(from: number, to: number, ready: number, avoided: (number: string) => boolean): { segment: RouteSegment; arrive: number } | null {
  const { patterns, routes } = network()
  const buses = busesBetween(from, to, avoided)
  const all = departuresOn(buses, new Date(ready))
  const first = all.find((d) => d.board >= ready)
  if (!first) return null
  const wait = gapMinutes(all, ready)
  if (wait > MAX_WAIT_MIN) return null

  const { board, alight, number } = buses.find((b) => b.pattern === first.pattern)!
  const pattern = patterns[first.pattern]
  const stops = pattern.stops.slice(board, alight + 1).map(placeOf)
  let distance = 0
  for (let i = 1; i < stops.length; i++) distance += metres(stops[i - 1], stops[i])
  distance = Math.round(distance * BUS_DISTANCE_FACTOR)
  const fare = (require("./busNetworkFull") as typeof import("./busNetworkFull")).estimateFare(first.pattern, board, alight)
  // The other numbers that go there within the hour, the most frequent first.
  const others = new Map<string, number>()
  for (const d of all) if (d.number !== number && Math.abs(d.board - ready) <= HOUR * 60_000) others.set(d.number, (others.get(d.number) ?? 0) + 1)
  const place = ({ name, latitude, longitude }: Place): SegmentLocation => ({ name, latitude, longitude })
  const [start, end] = [place(stops[0]), place(stops[stops.length - 1])]
  return {
    arrive: first.arrive,
    segment: {
      id: crypto.randomUUID(),
      mode: "bus",
      from: start,
      to: end,
      distanceMeters: distance,
      durationSeconds: Math.round(wait * 60 + (first.arrive - first.board) / 1000),
      estimatedFare: fare.fare,
      instruction: `Take bus ${number}${pattern.headsign ? ` (towards ${pattern.headsign})` : ""} from ${start.name} to ${end.name}`,
      geometry: { type: "LineString", coordinates: stops.map((s) => [s.longitude, s.latitude]) },
      transitDetails: {
        lineName: routes[pattern.route].name,
        lineColor: "#16a34a",
        stopCount: stops.length - 1,
        stops: stops.map((s) => s.name),
        waitMinutes: wait,
        towards: pattern.headsign || undefined,
        routeNumber: number,
        routeId: `bmtc-${first.pattern}`,
        stopPoints: stops.map(place),
        ...(others.size > 0 ? { alsoBuses: [...others].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => n) } : {}),
        ...(fare.estimated ? { fareEstimated: true as const } : {}),
      },
    },
  }
}

/** The bus legs of each new option for a trip (at most three, with one to three buses), without the walks around them. */
export function fullBusCandidates(origin: Point, destination: Point, when: Date, rules: { avoided: (number: string) => boolean; excluded: ReadonlySet<string> }): RouteSegment[][] {
  const { earliestArrivals, walkMinutes, CHANGE_MINUTES } = require("./raptor") as typeof import("./raptor")
  const full = network()
  const near = (p: Point) => full.stopsNear(p.latitude, p.longitude, MAX_WALK_M)
    .filter(({ stop }) => { const id = placeOf(stop).knownId; return !id || !rules.excluded.has(id) })
    .map(({ stop, metres: away }) => ({ stop, walkSeconds: walkMinutes(away) * 60 }))
  const access = near(origin)
  const midnight = new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime()
  const journeys = earliestArrivals({ access, egress: near(destination), departMinutes: (when.getTime() - midnight) / 60_000, dayOfWeek: when.getDay(), maxRides: 3 }, full)

  const out: RouteSegment[][] = []
  for (const { rides } of journeys) {
    const segments: RouteSegment[] = []
    let at = when.getTime()
    let where = -1
    for (const ride of rides) {
      const { stops } = full.patterns[ride.pattern]
      const [from, to] = [stops[ride.from], stops[ride.to]]
      at += where < 0 ? access.find((a) => a.stop === from)!.walkSeconds * 1000 : (CHANGE_MINUTES + walkMinutes(metres(full.stops[where], full.stops[from]))) * 60_000
      const leg = legBetween(from, to, at, rules.avoided)
      if (!leg) break
      segments.push(leg.segment)
      at = leg.arrive
      where = to
    }
    if (segments.length === rides.length) out.push(segments)
  }
  return out
}
