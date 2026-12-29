import { levelFromLoad } from "../data/crowdData"
import type { CrowdLevel, RouteCrowdSummary } from "../types/intelligence"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"
import { FLOOD_AVOID_MAX_EXTRA_MIN } from "./floodService"
import { groupFare } from "./groupPolicy"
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
  /**
   * A cheaper metro or bus route may go before the ride by road when it is at most this much slower (and saves a rupee or
   * more for every extra minute). Below zero: only when it is that much quicker.
   */
  leadMinutes: number
  /** ... and only when its fullest train is emptier than this (percent). */
  leadBelowFull: number
  /** A likely seat makes up for a fuller train. */
  seatIsEnough?: true
  onlyMetroLeads?: true
  /** The best route without an auto goes first when it is within this many minutes of the quickest. */
  onFootFirstWithinMin?: number
  /**
   * For riders who can use anything. A metro or bus route that needs an auto anyway is listed only when no other route beats
   * it, whatever its kind. (Riders with special needs may prefer the metro to a cab that is better in every number.) And a
   * walk or an auto to the same train are two choices; the others, who see three or four options, get the better one.
   */
  usesAnything?: true
  /** A train that is packed (HIGH): not offered, offered last, or treated like any other. */
  packedTrain: "never" | "last" | "any"
  maxOptions: number
  /** Running late (inAHurry). */
  hurry?: true
}

const NEVER = 99 // for a crowd level that is not offered at all
const ALL_TRAINS = Infinity

const EVERYONE: Omit<OptionRule, "order" | "maxOptions"> = {
  rsPerMinute: 2, per100mWalk: 1, perChange: 2, perLineChange: 2, crowd: { LOW: 0, MEDIUM: 1, HIGH: 4 }, noSeat: 0, bus: 0,
  leadMinutes: 25, leadBelowFull: ALL_TRAINS, usesAnything: true, packedTrain: "any",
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
  comfort: { order: "score", rsPerMinute: 10, per100mWalk: 8, perChange: 4, perLineChange: 4, crowd: { LOW: 0, MEDIUM: 6, HIGH: 30 }, noSeat: 6, bus: 15,
    leadMinutes: 25, leadBelowFull: 74, onlyMetroLeads: true, packedTrain: "last", maxOptions: 4 },
  standard: { ...EVERYONE, order: "score", onFootFirstWithinMin: 25, maxOptions: 10 },
  fastest: { ...EVERYONE, order: "minutes", maxOptions: 4 },
  cheapest: { ...EVERYONE, order: "fare", maxOptions: 4 },
}

/** A route as this rider would travel it, with the facts the rules weigh. */
export interface Candidate {
  route: MultimodalRoute
  minutes: number
  /** What each person pays: a group shares its autos and cabs. */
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

/** The same rules for a rider who is running late: nothing more is allowed, but the quickest option comes first. */
export const inAHurry = (rule: OptionRule): OptionRule => ({ ...rule, hurry: true })

/** How the list is put in order, in one sentence for the rider. */
export function describeOrder(rule: OptionRule, buses: boolean): string {
  if (rule.hurry) {
    const room = Number.isFinite(rule.leadBelowFull) ? `; a train only when it is less than ${rule.leadBelowFull}% full${rule.seatIsEnough ? " or a seat is likely" : ""}` : ""
    return `The quickest option is listed first, because you are running late${room}. The others follow by time.`
  }
  const what = buses && !rule.onlyMetroLeads ? "A metro or bus route" : "A metro route"
  const when =
    rule.leadMinutes > 0 ? `quicker than the ride by road, or cheaper (by a rupee or more for every extra minute) and at most ${rule.leadMinutes} minutes slower`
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
/** Cheapest lists a dearer route only when it saves this many minutes, fastest a slower one when it saves this many rupees. */
export const DEARER_MUST_SAVE_MIN = 5
export const SLOWER_MUST_SAVE_RS = 10
/** No step on cheapest's list when this little more saves at least as many minutes again. */
const A_FEW_RS = 5
/** A detour: still more than this share of the direct ride's kilometres by auto. */
const DETOUR_ROAD_SHARE = 0.9
/** A bus or metro for a trip that can be walked: only when it is quicker or spares this much walking. */
const SPARES_WALKING_M = 300
/** A slower route goes first only when it is really cheaper: so many rupees for every extra minute. */
const LEAD_SAVES_RS_PER_MIN = 1
const CROWD_RANK: Record<CrowdLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 }

/** The facts the rules weigh, read from a route that is already timed for this rider. */
export function toCandidate(route: MultimodalRoute, crowd: RouteCrowdSummary | undefined, { seatLikely = true, stationPenalty = 0, people = 1 } = {}): Candidate {
  const legOf = (id: string) => crowd?.legs?.find((leg) => leg.segmentId === id)
  const trains = route.segments.filter((segment) => segment.mode === "metro")
  const { vehicles, lines } = countChanges(route.segments)
  return {
    route,
    minutes: route.totalDurationSeconds / 60,
    fare: people > 1 ? groupFare(route, people).total / people : route.totalFare,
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

const isTransit = (c: Candidate) => routeKind(c.route) !== "road" && routeKind(c.route) !== "walk"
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

/** Slower and dearer than going there directly, with nearly as many kilometres by auto: the train in the middle gains nothing. */
const isPointlessDetour = (c: Candidate, ride: Candidate) =>
  c.minutes >= ride.minutes && c.fare >= ride.fare && c.roadMeters > ride.roadMeters * DETOUR_ROAD_SHARE && c.severeSpots >= ride.severeSpots
/** ... or the whole trip is a short walk. */
const isLongerThanWalking = (c: Candidate, walk: Candidate) =>
  c.minutes >= walk.minutes && (c.roadMeters > 0 || c.walkMeters > walk.walkMeters - SPARES_WALKING_M) && c.severeSpots >= walk.severeSpots

/** Why this metro or bus route may not go before the ride by road; nothing when it may. */
function leadBlock(c: Candidate, ride: Candidate | undefined, rule: OptionRule): "bus" | "packed" | "full" | "slower" | "no gain" | undefined {
  const metro = routeKind(c.route).includes("metro")
  if (rule.onlyMetroLeads && !metro) return "bus"
  if (isPacked(c)) return "packed"
  if (metro && (c.fullest ?? UNKNOWN_TRAIN_FULL) >= rule.leadBelowFull && !(rule.seatIsEnough && c.seatLikely)) return "full"
  if (!ride) return undefined
  if (c.minutes > ride.minutes + rule.leadMinutes) return "slower"
  return c.minutes > ride.minutes && ride.fare - c.fare < (c.minutes - ride.minutes) * LEAD_SAVES_RS_PER_MIN ? "no gain" : undefined
}

/**
 * Would this metro route be first, before the ride by road, if its fullest train were only so full? `slowerRoads`: how much
 * longer rides by road take at that hour than now.
 */
export function leadsWhenQuieter(c: Candidate, ride: Candidate, rule: OptionRule, fullPercent: number, slowerRoads = 1): boolean {
  const then = (at: Candidate): Candidate => {
    const byRoad = at.route.segments.reduce((seconds, s) => seconds + (s.mode === "auto" ? s.durationSeconds : 0), 0) / 60
    return { ...at, minutes: at.minutes + byRoad * (slowerRoads - 1) }
  }
  const level = levelFromLoad(fullPercent / 100)
  return !leadBlock({ ...then(c), fullest: fullPercent, crowd: c.crowd.map(() => level) }, then(ride), rule)
}

/** The best route without an auto, for a rider who gets it first when it is not much slower than the quickest. */
function withoutAuto(list: Candidate[], rule: OptionRule): Candidate | undefined {
  if (rule.onFootFirstWithinMin === undefined) return undefined
  const quickest = Math.min(...list.map((c) => c.minutes))
  return list.find((c) => c.roadMeters === 0 && c.minutes <= quickest + rule.onFootFirstWithinMin!)
}

/** For a rider who is late: the quickest option whose bus or train may go first at all. `list` is in order of time. */
function quickestFirst(list: Candidate[], rule: OptionRule): Candidate[] {
  const first = list.find((c) => !isTransit(c) || !leadBlock(c, undefined, rule)) ?? list[0]
  return first ? [first, ...list.filter((c) => c !== first)] : []
}

function notFarSlower(list: Candidate[]): Candidate[] {
  const quickest = Math.min(...list.map((c) => c.minutes))
  return list.filter((c) => c.minutes <= Math.max(quickest * MUCH_SLOWER, quickest + MUCH_SLOWER_MIN))
}

/**
 * Fastest and cheapest: what they promise first, and then only routes that buy something. Fastest: every further one costs
 * less than the one before it. Cheapest: every further one is quicker. Always listed too: for fastest the ride by road, the
 * one choice every rider knows, and in rain the best way past the fewest flooding spots. `options` are in the rider's order.
 */
function ladder(options: Candidate[], rule: OptionRule): Candidate[] {
  const byMinutes = rule.order === "minutes"
  const list = byMinutes ? notFarSlower(options) : options
  const minutes = (c: Candidate) => Math.round(c.minutes) // as the cards show them
  const steps = list.slice(0, 1)
  list.forEach((c, i) => {
    const last = steps[steps.length - 1]
    if (byMinutes ? c.fare > last.fare - SLOWER_MUST_SAVE_RS : minutes(c) > minutes(last) - DEARER_MUST_SAVE_MIN) return
    if (!byMinutes && list.slice(i + 1).some((next) => next.fare <= c.fare + A_FEW_RS && minutes(next) <= minutes(c) - DEARER_MUST_SAVE_MIN)) return
    steps.push(c)
  })
  const fewestSpots = Math.min(...list.map((c) => c.severeSpots))
  const always = [
    list[0],
    byMinutes ? list.find((c) => routeKind(c.route) === "road") : undefined,
    fewestSpots < list[0]?.severeSpots ? list.find((c) => c.severeSpots === fewestSpots) : undefined,
  ]
  const listed = [...new Set([...always, ...steps])].filter((c): c is Candidate => Boolean(c)).slice(0, rule.maxOptions)
  return list.filter((c) => listed.includes(c))
}

/** The options for this rider, best first. Every step keeps at least one route, so a rider who can travel at all gets an answer. */
export function pickOptions(all: Candidate[], rule: OptionRule): Candidate[] {
  const facts = new Map(all.map((c) => [c, {
    kind: routeKind(c.route),
    rank: rule.order === "minutes" || rule.hurry ? [Math.round(c.minutes), c.fare] : rule.order === "fare" ? [c.fare, c.minutes] : [optionScore(c, rule)],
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
  // (Riders who can use anything: without an auto, a bus and metro route also gives way to a better bus or metro route.)
  const mayReplace = (other: Candidate, c: Candidate) =>
    kindOf(other) === kindOf(c) || (rule.usesAnything && isTransit(c) && (c.roadMeters > 0 || (kindOf(c) === "bus+metro" && other.roadMeters === 0)))
  const kept = offered.filter((c) => !offered.some((other) => mayReplace(other, c) && beats(other, c))).sort(byRank)
  // 2. A train in the middle of a long ride by auto, and a bus or metro for a short walk.
  const direct = kept.find((c) => kindOf(c) === "road"), onFoot = kept.find((c) => kindOf(c) === "walk")
  const useful = kept.filter((c) => !isTransit(c) || !((direct && isPointlessDetour(c, direct)) || (onFoot && isLongerThanWalking(c, onFoot))))
  // 3. The same trains and buses with another first or last mile are one option (not for riders who can use anything).
  const options = rule.usesAnything ? useful : [...new Map([...useful].reverse().map((c) => [coreSignature(c.route), c])).values()].sort(byRank)
  if (rule.order !== "score") return ladder(options, rule)

  // 4. Nothing far slower than the quickest.
  const inTime = notFarSlower(options)
  // 5. The best of each kind, so there is a real choice; then the next best. Packed trains last.
  const bestOfKind = inTime.filter((c, i) => inTime.findIndex((other) => kindOf(other) === kindOf(c)) === i)
  const list = [...bestOfKind, ...inTime.filter((c) => !bestOfKind.includes(c))].slice(0, rule.maxOptions).sort(byRank)
  if (rule.packedTrain === "last") list.sort((a, b) => Number(isPacked(a)) - Number(isPacked(b)))

  // 6. First place.
  if (rule.hurry) return quickestFirst(list, rule)
  const ride = list.find((c) => kindOf(c) === "road")
  // A walk that scores best needs no ride at all.
  const walk = list[0] && kindOf(list[0]) === "walk" ? list[0] : undefined
  const first = withoutAuto(list, rule) ?? walk ?? list.find((c) => isTransit(c) && !leadBlock(c, ride, rule)) ?? ride ?? list[0]
  return first ? [first, ...list.filter((c) => c !== first)] : []
}

const howFull = (c: Candidate) => (c.fullest === undefined ? "" : `: ${c.fullest}% full`)

/** What is packed on a route: the train, and how full it is, or the bus. */
function whatIsPacked(c: Candidate): string {
  const rides = c.route.segments.filter((segment) => segment.mode === "metro" || segment.mode === "bus")
  const train = rides.some((ride, i) => ride.mode === "metro" && c.crowd[i] === "HIGH")
  return train ? `metro is very crowded at that time${howFull(c)}` : "bus is very crowded at that time"
}

/**
 * Why the first route is first, in one sentence, for when the rules decided it (not what was learned about the rider). It is
 * compared with the ride by road, the one choice every rider knows. `noMetro`: why the list has no metro route.
 */
export function explainPlace(shown: Candidate[], rule: OptionRule, profile: string, noMetro?: string): string {
  const because = (reason: string) => `Listed first because ${reason}.`
  if (rule.order === "minutes") return because("it is the quickest option")
  if (rule.order === "fare") return because("it has the lowest fare")

  const allInAll = "it comes out best on time, fare, walking, changes and crowding together"
  const against = (first: Candidate, other: Candidate, name: string) => {
    const quicker = Math.round(other.minutes - first.minutes)
    const cheaper = Math.round(other.fare - first.fare)
    if (quicker < 0) return because(cheaper > 0 ? `it is Rs ${cheaper} cheaper than ${name}, for ${-quicker} min more` : allInAll)
    return because(`${quicker > 0 ? `it is ${quicker} min quicker` : "it takes no longer"} than ${name}${cheaper > 0 ? ` and Rs ${cheaper} cheaper` : ""}`)
  }

  const [first] = shown
  if (rule.hurry) {
    const quicker = shown.find((c) => Math.round(c.minutes) < Math.round(first.minutes))
    if (!quicker) return because("it is the quickest option")
    const what = routeKind(quicker.route).includes("metro") ? "metro" : "bus"
    return because(`the quicker ${isPacked(quicker) ? whatIsPacked(quicker) : what === "bus" ? "bus is not as comfortable" : `metro is too full to put it first${howFull(quicker)}`}`)
  }
  const ride = shown.find((c) => routeKind(c.route) === "road")
  if (first === withoutAuto(shown, rule)) {
    const quicker = shown.filter((c) => c.minutes < first.minutes)
    if (quicker.length === 0) return because("it is the quickest option, and it needs no auto")
    const rival = quicker.find((c) => c.roadMeters === 0)
    return rival ? against(first, rival, `the ${routeKind(rival.route).replace("+", " and ")}${routeKind(rival.route) === routeKind(first.route) ? " route after it" : ""}`)
      : because(`${profile} puts a route without an auto first when it takes at most ${rule.onFootFirstWithinMin} min longer than the quickest`)
  }
  if (routeKind(first.route) === "walk") return because("it is a short walk: nothing to pay and nothing to wait for")
  if (isTransit(first)) return ride ? against(first, ride, "the ride by road") : because(allInAll)

  const other = shown.find((c) => routeKind(c.route).includes("metro")) ?? shown.find(isTransit)
  if (!other) return because(noMetro ?? allInAll)
  const what = routeKind(other.route).includes("metro") ? "metro" : "bus"
  const slower = Math.round(other.minutes - first.minutes)
  switch (leadBlock(other, first, rule)) {
    case "packed": return because(`the ${whatIsPacked(other)}`)
    case "full": return because(`the train is too full to put it first${howFull(other)}`)
    case "slower": return because(rule.leadMinutes < 0
      ? `the ${what} goes first only when it saves at least ${-rule.leadMinutes} min, and here it ${slower < 0 ? `saves ${-slower}` : `takes ${slower} min longer`}`
      : `the ${what} takes ${slower} min longer`)
    case "no gain": {
      const cheaper = Math.round(first.fare - other.fare)
      return because(cheaper > 0 ? `the ${what} saves only Rs ${cheaper} and takes ${slower} min longer` : `the ${what} is slower and no cheaper`)
    }
    default: return because(allInAll)
  }
}
