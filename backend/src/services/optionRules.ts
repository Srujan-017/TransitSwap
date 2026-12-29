import type { CrowdLevel, RouteCrowdSummary } from "../types/intelligence"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"
import { FLOOD_AVOID_MAX_EXTRA_MIN } from "./floodService"
import { coreSignature, countChanges } from "./profilePolicy"

/**
 * Which options a rider is offered, and in what order — for every profile, in one place (profile rules plan, December 2026).
 *
 * What a rider may use at all is decided before this (profilePolicy.ts, accessibilityService.ts). Here every route that is left
 * gets a score in minutes: its travel time, plus its fare turned into minutes, plus points for what is hard for this rider.
 * The lowest score is best. All numbers are design choices, tried on 150 searches; they are not measured on people.
 */
export type RoutingProfile = NonNullable<MultimodalRequest["profile"]>
export type RouteKind = "metro" | "bus+metro" | "bus" | "road" | "walk"

export interface OptionRule {
  /** Fastest and cheapest keep their promise by their own order; everyone else by the score. */
  order: "score" | "minutes" | "fare"
  /** How many rupees this rider would pay to save a minute. */
  rsPerMinute: number
  per100mWalk: number
  /** A change of vehicle, and a change of metro line inside a station. */
  perChange: number
  perLineChange: number
  /** For every metro or bus leg, by how crowded it is. */
  crowd: Record<CrowdLevel, number>
  /** A metro ride that probably means standing. */
  noSeat: number
  /** Any route with a bus. */
  bus: number
  /** A cheaper metro or bus route may go before the ride by road when it is at most this much slower. Below zero: only when it is that much quicker. */
  leadMinutes: number
  /** ... and only when its fullest train is emptier than this (percent). */
  leadBelowFull: number
  /** A likely seat makes up for a fuller train. */
  seatIsEnough?: true
  onlyMetroLeads?: true
  /** The best route without an auto goes first when it is within this many minutes of the quickest. */
  onFootFirstWithinMin?: number
  /** A train that is packed (HIGH): not offered, offered last, or treated like any other. */
  packedTrain: "never" | "last" | "any"
  maxOptions: number
}

const NEVER = 99 // for a crowd level that is not offered at all
const ALL_TRAINS = Infinity

const EVERYONE: Omit<OptionRule, "order" | "maxOptions"> = {
  rsPerMinute: 2, per100mWalk: 1, perChange: 2, perLineChange: 2, crowd: { LOW: 0, MEDIUM: 1, HIGH: 4 }, noSeat: 0, bus: 0,
  leadMinutes: 25, leadBelowFull: ALL_TRAINS, packedTrain: "any",
}

export const OPTION_RULES: Record<RoutingProfile, OptionRule> = {
  wheelchair: { order: "score", rsPerMinute: 6, per100mWalk: 4, perChange: 4, perLineChange: 8, crowd: { LOW: 0, MEDIUM: 4, HIGH: 25 }, noSeat: 0, bus: 0,
    leadMinutes: 25, leadBelowFull: 74, packedTrain: "last", maxOptions: 4 },
  senior: { order: "score", rsPerMinute: 2.5, per100mWalk: 2, perChange: 6, perLineChange: 6, crowd: { LOW: 0, MEDIUM: 4, HIGH: 25 }, noSeat: 5, bus: -6,
    leadMinutes: 25, leadBelowFull: 74, packedTrain: "last", maxOptions: 4 },
  pregnant: { order: "score", rsPerMinute: 6, per100mWalk: 6, perChange: 4, perLineChange: 6, crowd: { LOW: 0, MEDIUM: 8, HIGH: NEVER }, noSeat: 8, bus: 0,
    leadMinutes: 25, leadBelowFull: 60, seatIsEnough: true, packedTrain: "never", maxOptions: 3 },
  stroller: { order: "score", rsPerMinute: 4, per100mWalk: 2, perChange: 5, perLineChange: 10, crowd: { LOW: 0, MEDIUM: 6, HIGH: NEVER }, noSeat: 0, bus: 0,
    leadMinutes: 25, leadBelowFull: 60, packedTrain: "never", maxOptions: 3 },
  reduced_mobility: { order: "score", rsPerMinute: 12, per100mWalk: 8, perChange: 8, perLineChange: 10, crowd: { LOW: 0, MEDIUM: 4, HIGH: 25 }, noSeat: 4, bus: 0,
    leadMinutes: 0, leadBelowFull: 74, packedTrain: "last", maxOptions: 4 },
  // Two are picked here; the cab is always shown right after the auto (withSecondVehicle in profilePolicy.ts).
  luggage: { order: "score", rsPerMinute: 4, per100mWalk: 10, perChange: 8, perLineChange: 12, crowd: { LOW: 0, MEDIUM: 8, HIGH: NEVER }, noSeat: 0, bus: 0,
    leadMinutes: -20, leadBelowFull: 60, packedTrain: "never", maxOptions: 2 },
  comfort: { order: "score", rsPerMinute: 10, per100mWalk: 8, perChange: 2, perLineChange: 4, crowd: { LOW: 0, MEDIUM: 6, HIGH: 30 }, noSeat: 6, bus: 15,
    leadMinutes: 25, leadBelowFull: 74, onlyMetroLeads: true, packedTrain: "last", maxOptions: 4 },
  standard: { ...EVERYONE, order: "score", onFootFirstWithinMin: 25, maxOptions: 10 },
  fastest: { ...EVERYONE, order: "minutes", maxOptions: 4 },
  cheapest: { ...EVERYONE, order: "fare", maxOptions: 4 },
}

/** Comfort: how far to walk at most (less in rain), and from where a cab replaces the auto (in rain always). */
export const COMFORT_LIMITS = { walkLegM: 150, walkTotalM: 300, rainWalkLegM: 100, rainWalkTotalM: 200, cabFromM: 1000 } as const

/** A route as this rider would travel it, with the facts the rules weigh. */
export interface Candidate {
  route: MultimodalRoute
  minutes: number
  fare: number
  walkMeters: number
  changes: number
  lineChanges: number
  /** Metres by auto or cab. */
  roadMeters: number
  /** One entry for every metro and bus leg. */
  crowd: CrowdLevel[]
  /** How full the fullest train gets, in percent; absent without a train or without real numbers. */
  fullest?: number
  seatLikely: boolean
  /** Stations whose needed facilities are not recorded, or only partly there (stationNeedVerdict). */
  stationPenalty: number
  /** Severe flooding spots on the way, in rain. */
  severeSpots: number
}

/** The strictest of several riders' rules, for a group that travels together. */
export function mergeOptionRules(rules: OptionRule[]): OptionRule {
  const highest = (value: (rule: OptionRule) => number) => Math.max(...rules.map(value))
  const lowest = (value: (rule: OptionRule) => number) => Math.min(...rules.map(value))
  return {
    order: "score",
    rsPerMinute: highest((r) => r.rsPerMinute),
    per100mWalk: highest((r) => r.per100mWalk),
    perChange: highest((r) => r.perChange),
    perLineChange: highest((r) => r.perLineChange),
    crowd: { LOW: highest((r) => r.crowd.LOW), MEDIUM: highest((r) => r.crowd.MEDIUM), HIGH: highest((r) => r.crowd.HIGH) },
    noSeat: highest((r) => r.noSeat),
    bus: highest((r) => r.bus),
    leadMinutes: lowest((r) => r.leadMinutes),
    leadBelowFull: lowest((r) => r.leadBelowFull),
    // A likely seat helps only when it is enough for every one of them.
    ...(rules.every((r) => r.seatIsEnough) ? { seatIsEnough: true as const } : {}),
    packedTrain: rules.some((r) => r.packedTrain === "never") ? "never" : "last",
    maxOptions: 4,
  }
}

/** How the list is put in order, in one sentence for the rider. */
export function describeOrder(rule: OptionRule, buses: boolean): string {
  const what = buses && !rule.onlyMetroLeads ? "A metro or bus route" : "A metro route"
  const when =
    rule.leadMinutes > 0 ? `quicker than the ride by road, or cheaper and at most ${rule.leadMinutes} minutes slower`
    : rule.leadMinutes === 0 ? "at least as quick as the ride by road"
    : `at least ${-rule.leadMinutes} minutes quicker than the ride by road`
  const room = Number.isFinite(rule.leadBelowFull) ? `, and its train is less than ${rule.leadBelowFull}% full${rule.seatIsEnough ? " or a seat is likely" : ""}` : ""
  return `${what} is listed first when it is ${when}${room}. Otherwise the ride by road is first. The others follow by time, fare, walking, changes and crowding together.`
}

const STATION_PENALTY_MIN = 3
/** A train without real numbers counts as half full. */
const UNKNOWN_TRAIN_FULL = 50
/** Slower than both of these against the quickest: not worth listing. */
const MUCH_SLOWER = 2
const MUCH_SLOWER_MIN = 45
/** Cheapest lists a dearer route only when it saves this many minutes. */
const DEARER_MUST_SAVE_MIN = 5
/** A detour: still more than this share of the direct ride's kilometres by auto. */
const DETOUR_ROAD_SHARE = 0.9
const CROWD_RANK: Record<CrowdLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 }

/** The facts the rules weigh, read from a route that is already timed for this rider. */
export function toCandidate(route: MultimodalRoute, crowd: RouteCrowdSummary | undefined, { seatLikely = true, stationPenalty = 0 } = {}): Candidate {
  const legOf = (id: string) => crowd?.legs?.find((leg) => leg.segmentId === id)
  const trains = route.segments.filter((segment) => segment.mode === "metro")
  const { vehicles, lines } = countChanges(route.segments)
  return {
    route,
    minutes: route.totalDurationSeconds / 60,
    fare: route.totalFare,
    walkMeters: route.totalWalkingMeters,
    changes: vehicles,
    lineChanges: lines,
    roadMeters: route.segments.reduce((sum, segment) => sum + (segment.mode === "auto" ? segment.distanceMeters : 0), 0),
    // A leg nobody has data for is neither quiet nor packed.
    crowd: route.segments.filter((segment) => segment.mode === "metro" || segment.mode === "bus").map((segment) => legOf(segment.id)?.level ?? "MEDIUM"),
    ...(trains.length > 0 ? { fullest: Math.max(...trains.map((segment) => legOf(segment.id)?.fullPercent ?? UNKNOWN_TRAIN_FULL)) } : {}),
    seatLikely,
    stationPenalty,
    severeSpots: new Set((route.floodWarnings ?? []).filter((spot) => spot.severity === "severe").map((spot) => spot.spotId)).size,
  }
}

export function routeKind(route: MultimodalRoute): RouteKind {
  const uses = (mode: string) => route.segments.some((segment) => segment.mode === mode)
  if (uses("metro")) return uses("bus") ? "bus+metro" : "metro"
  return uses("bus") ? "bus" : uses("auto") ? "road" : "walk"
}

/** What this route costs this rider, in minutes. */
export function optionScore(c: Candidate, rule: OptionRule): number {
  const kind = routeKind(c.route)
  return (
    c.minutes + c.fare / rule.rsPerMinute + (c.walkMeters / 100) * rule.per100mWalk + c.changes * rule.perChange + c.lineChanges * rule.perLineChange +
    c.crowd.reduce((sum, level) => sum + rule.crowd[level], 0) +
    (kind.includes("metro") && !c.seatLikely ? rule.noSeat : 0) + (kind.includes("bus") ? rule.bus : 0) + c.stationPenalty * STATION_PENALTY_MIN
  )
}

const worstCrowd = (c: Candidate) => Math.max(0, ...c.crowd.map((level) => CROWD_RANK[level]))
const isPacked = (c: Candidate) => c.crowd.includes("HIGH")

/** No worse in anything that counts, and better in something. In rain, staying dry is worth a limited number of minutes. */
function beats(a: Candidate, b: Candidate): boolean {
  const noWorse =
    a.minutes <= b.minutes && a.fare <= b.fare && a.walkMeters <= b.walkMeters && worstCrowd(a) <= worstCrowd(b) &&
    (a.severeSpots <= b.severeSpots || b.minutes > a.minutes + FLOOD_AVOID_MAX_EXTRA_MIN)
  const better = a.minutes < b.minutes || a.fare < b.fare || a.walkMeters < b.walkMeters || worstCrowd(a) < worstCrowd(b) || a.severeSpots < b.severeSpots
  return noWorse && better
}

/** Slower and dearer than the direct ride, with nearly as many kilometres by auto: the train in the middle gains nothing. */
const isPointlessDetour = (c: Candidate, ride: Candidate) =>
  c.minutes >= ride.minutes && c.fare >= ride.fare && c.roadMeters > ride.roadMeters * DETOUR_ROAD_SHARE && c.severeSpots >= ride.severeSpots

/** The options for this rider, best first. Every step keeps at least one route, so a rider who can travel at all gets an answer. */
export function pickOptions(all: Candidate[], rule: OptionRule): Candidate[] {
  const facts = new Map(all.map((c) => [c, {
    kind: routeKind(c.route),
    rank: rule.order === "minutes" ? [Math.round(c.minutes), c.fare] : rule.order === "fare" ? [c.fare, c.minutes] : [optionScore(c, rule)],
    legs: c.route.segments.map((s) => `${s.mode}:${s.from.name}>${s.to.name}`).join("|"),
  }]))
  const kindOf = (c: Candidate) => facts.get(c)!.kind
  // Equal routes need an order too: the same search must always give the same list.
  const byRank = (a: Candidate, b: Candidate) => {
    const x = facts.get(a)!, y = facts.get(b)!
    for (const [p, q] of x.rank.map((value, i) => [value, y.rank[i]])) if (p !== q) return p - q
    return a.minutes - b.minutes || a.fare - b.fare || a.walkMeters - b.walkMeters || (x.legs < y.legs ? -1 : x.legs > y.legs ? 1 : 0)
  }

  // 1. A route goes only when another of the same kind is better. A cab never removes a metro route.
  const offered = rule.packedTrain === "never" ? all.filter((c) => !isPacked(c)) : all
  const kept = offered.filter((c) => !offered.some((other) => kindOf(other) === kindOf(c) && beats(other, c))).sort(byRank)
  // 2. A train in the middle of a long ride by auto.
  const direct = kept.find((c) => kindOf(c) === "road")
  const useful = kept.filter((c) => !direct || kindOf(c) === "road" || kindOf(c) === "walk" || !isPointlessDetour(c, direct))
  // 3. The same trains and buses with another first or last mile are one option.
  const options = [...new Map([...useful].reverse().map((c) => [coreSignature(c.route), c])).values()].sort(byRank)

  if (rule.order === "minutes") return options.slice(0, rule.maxOptions)
  if (rule.order === "fare") {
    const ladder: Candidate[] = []
    for (const c of options) if (ladder.length === 0 || c.minutes <= ladder[ladder.length - 1].minutes - DEARER_MUST_SAVE_MIN) ladder.push(c)
    return ladder.slice(0, rule.maxOptions)
  }

  // 4. Nothing far slower than the quickest.
  const quickest = Math.min(...options.map((c) => c.minutes))
  const inTime = options.filter((c) => c.minutes <= Math.max(quickest * MUCH_SLOWER, quickest + MUCH_SLOWER_MIN))
  // 5. The best of each kind, so there is a real choice; then the next best. Packed trains last.
  const bestOfKind = inTime.filter((c, i) => inTime.findIndex((other) => kindOf(other) === kindOf(c)) === i)
  const list = [...bestOfKind, ...inTime.filter((c) => !bestOfKind.includes(c))].slice(0, rule.maxOptions).sort(byRank)
  if (rule.packedTrain === "last") list.sort((a, b) => Number(isPacked(a)) - Number(isPacked(b)))

  // 6. First place.
  const ride = list.find((c) => kindOf(c) === "road")
  const shortest = Math.min(...list.map((c) => c.minutes))
  const withoutAuto = rule.onFootFirstWithinMin === undefined ? undefined : list.find((c) => c.roadMeters === 0 && c.minutes <= shortest + rule.onFootFirstWithinMin!)
  const roomOnBoard = (c: Candidate) =>
    !kindOf(c).includes("metro") || (c.fullest ?? UNKNOWN_TRAIN_FULL) < rule.leadBelowFull || Boolean(rule.seatIsEnough && c.seatLikely)
  const mayLead = (c: Candidate) =>
    kindOf(c) !== "road" && kindOf(c) !== "walk" && (!rule.onlyMetroLeads || kindOf(c).includes("metro")) && !isPacked(c) && roomOnBoard(c) &&
    (!ride || (c.minutes <= ride.minutes + rule.leadMinutes && (c.fare < ride.fare || c.minutes <= ride.minutes)))
  // A walk that scores best needs no ride at all.
  const walk = list[0] && kindOf(list[0]) === "walk" ? list[0] : undefined
  const first = withoutAuto ?? walk ?? list.find(mayLead) ?? ride ?? list[0]
  return first ? [first, ...list.filter((c) => c !== first)] : []
}
