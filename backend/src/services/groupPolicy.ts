import { ACCESSIBLE_CAB_FARE, CAB_FARE, PROFILE_POLICIES, isPolicyProfile, withFoldingWheelchair, type PolicyProfile, type ProfilePolicy, type StationNeed } from "./profilePolicy"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"

/**
 * Travel Together (5-day plan, phase 4): one route that suits EVERYONE in a group — say you, your grandmother (senior)
 * and a baby in a stroller. Google Maps plans for one person; a family plans for the person who needs the most.
 *
 * The group's rules are the strictest combination of each member's own profile rules (profilePolicy.ts): the shortest
 * walking limits and slowest pace, the largest buffer at changes, the most demanding station need (step-free > lift >
 * lift preferred > lift or escalator), buses only if every member may take one, every member's crowd and seat
 * rules, and the most capable vehicle for the first and last mile. Every rule remembers WHO it is for, so the
 * explanation can say "a lift at every station — for the stroller". The chosen route is also checked against every
 * member's own accessibility rules (tripPlanner runs accessibilityService for each member), so no one is left out.
 *
 * Fares are worked out for the group: metro and bus tickets are per person; an auto or cab is per vehicle (an auto takes
 * 3 passengers, a cab 4 — stated assumptions), so for a family an auto can cost less per head than it looks.
 */

export interface Traveller {
  /** "standard" (an adult with no special needs) or one of the accessibility profiles. */
  profile: string
  count?: number
}

export const MAX_GROUP_SIZE = 6

/** How each kind of traveller is named in the group's explanation. */
export const TRAVELLER_NOUN: Record<string, string> = {
  standard: "you",
  wheelchair: "the wheelchair user",
  senior: "the senior traveller",
  pregnant: "the pregnant traveller",
  stroller: "the stroller",
  luggage: "the heavy luggage",
  reduced_mobility: "the traveller with reduced mobility",
}

const NEED_STRICTNESS: Record<StationNeed, number> = { lift_or_escalator: 0, lift_preferred: 1, lift: 2, step_free: 3 }
const VEHICLE_RANK: Record<ProfilePolicy["firstLastMile"], number> = { auto: 0, cab: 1, accessible_cab: 2 }
// The usual vehicle decides; between equals, the member with the more capable second vehicle (a wheelchair that folds).
const vehicleStrictness = (p: ProfilePolicy) => VEHICLE_RANK[p.firstLastMile] * 3 + VEHICLE_RANK[p.secondVehicle]

export interface GroupRule {
  rule: string
  /** Who the rule is for, e.g. ["the stroller"]. */
  for: string[]
}

export interface GroupPolicy {
  /** The merged rules, or undefined when nobody in the group has an accessibility profile (plain standard planning). */
  policy?: ProfilePolicy
  /** Each member's own accessibility profile (checked one by one, so the route suits every one of them). */
  memberProfiles: PolicyProfile[]
  people: number
  /** "You, the senior traveller and the stroller". */
  description: string
  rules: GroupRule[]
}

function listNames(names: string[]): string {
  const unique = [...new Set(names)]
  if (unique.length <= 1) return unique[0] ?? ""
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`
}

/** Normalises the travellers: known profiles only, counts 1..6, at most 6 people in all. */
export function normaliseTravellers(input: Traveller[] | undefined): Traveller[] {
  const out: Traveller[] = []
  let people = 0
  for (const t of input ?? []) {
    const profile = t.profile === "standard" || isPolicyProfile(t.profile) ? t.profile : null
    if (!profile) continue
    const count = Math.max(1, Math.min(MAX_GROUP_SIZE, Math.floor(t.count ?? 1)))
    const take = Math.min(count, MAX_GROUP_SIZE - people)
    if (take <= 0) break
    const existing = out.find((x) => x.profile === profile)
    if (existing) existing.count = (existing.count ?? 1) + take
    else out.push({ profile, count: take })
    people += take
  }
  return out
}

export function mergePolicies(travellersInput: Traveller[], { wheelchairFolds = false }: { wheelchairFolds?: boolean } = {}): GroupPolicy {
  const travellers = normaliseTravellers(travellersInput)
  const people = travellers.reduce((n, t) => n + (t.count ?? 1), 0)
  const memberProfiles = travellers.map((t) => t.profile).filter(isPolicyProfile)
  const names = travellers.map((t) => TRAVELLER_NOUN[t.profile] ?? t.profile)
  const description = listNames(names).replace(/^you/, "You")
  if (memberProfiles.length === 0) {
    return { memberProfiles, people, description, rules: people > 1 ? [{ rule: `Fares for ${people} people: metro and bus tickets each; an auto or cab is shared.`, for: ["everyone"] }] : [] }
  }
  const policies = memberProfiles.map((p) => (wheelchairFolds ? withFoldingWheelchair(PROFILE_POLICIES[p]) : PROFILE_POLICIES[p]))
  const nounOf = (p: ProfilePolicy) => TRAVELLER_NOUN[p.profile]
  const minBy = <K extends keyof ProfilePolicy>(key: K) => Math.min(...policies.map((p) => p[key] as unknown as number))
  const maxBy = <K extends keyof ProfilePolicy>(key: K) => Math.max(...policies.map((p) => p[key] as unknown as number))
  const whoHas = (test: (p: ProfilePolicy) => boolean) => policies.filter(test).map(nounOf)

  const maxWalkLegM = minBy("maxWalkLegM")
  const maxWalkTotalM = minBy("maxWalkTotalM")
  const walkSpeedMps = minBy("walkSpeedMps")
  const transferBufferMin = maxBy("transferBufferMin")
  const strictNeed = policies.reduce((best, p) => (NEED_STRICTNESS[p.stationNeed] > NEED_STRICTNESS[best.stationNeed] ? p : best), policies[0])
  const vehicle = policies.reduce((best, p) => (vehicleStrictness(p) > vehicleStrictness(best) ? p : best), policies[0])
  const bus: ProfilePolicy["bus"] = policies.some((p) => p.bus === "never") ? "never" : "lowCrowdOnly"
  // The member whose rules represent the group where the code needs one profile: the strictest station need, and a
  // no-bus member when buses are ruled out.
  const representative = policies.find((p) => p.stationNeed === strictNeed.stationNeed && (bus !== "never" || p.bus === "never")) ?? strictNeed
  const cabFromM = Math.min(...policies.filter((p) => p.firstLastMile === vehicle.firstLastMile).map((p) => p.cabFromM))

  const policy: ProfilePolicy = {
    profile: representative.profile,
    noun: "your group",
    label: "Travelling together",
    maxWalkLegM,
    maxWalkTotalM,
    bus,
    packedTrain: policies.some((p) => p.packedTrain === "never") ? "never" : "last",
    walkSpeedMps,
    transferBufferMin,
    stationNeed: strictNeed.stationNeed,
    prefersSeat: policies.some((p) => p.prefersSeat),
    firstLastMile: vehicle.firstLastMile,
    cabFromM,
    secondVehicle: vehicle.secondVehicle,
    // An accessible cab has room for the bags too.
    ...(vehicle.firstLastMile !== "accessible_cab" && policies.some((p) => p.bothVehicles) ? { bothVehicles: true as const } : {}),
  }

  const stationRule = {
    step_free: "A lift and step-free entrance and platform at every metro station",
    lift: "A working lift at every metro station (no escalators with a stroller)",
    lift_preferred: "Stations with a lift first",
    lift_or_escalator: "No stairs-only stations",
  }[strictNeed.stationNeed]
  const rules: GroupRule[] = [
    { rule: `Walks of at most ${maxWalkLegM} m at a time, ${maxWalkTotalM} m in all`, for: whoHas((p) => p.maxWalkLegM === maxWalkLegM) },
    { rule: `Walking times at ${walkSpeedMps} m/s, the group's slowest pace`, for: whoHas((p) => p.walkSpeedMps === walkSpeedMps) },
    { rule: stationRule, for: whoHas((p) => p.stationNeed === policy.stationNeed) },
    bus === "never"
      ? { rule: "No buses", for: whoHas((p) => p.bus === "never") }
      : { rule: "Buses only when they are not crowded", for: whoHas((p) => p.bus === "lowCrowdOnly") },
    { rule: policy.packedTrain === "never" ? "No packed (HIGH-crowd) trains" : "Packed (HIGH-crowd) trains only at the end of the list", for: whoHas((p) => p.packedTrain === policy.packedTrain) },
    { rule: `${transferBufferMin} extra minutes at every change`, for: whoHas((p) => p.transferBufferMin === transferBufferMin) },
    ...(policy.prefersSeat ? [{ rule: "Board where a seat is likely", for: whoHas((p) => p.prefersSeat) }] : []),
    {
      rule: policy.firstLastMile === "accessible_cab"
        ? "A wheelchair-accessible cab for the first and last mile"
        : policy.firstLastMile === "cab" ? "An app cab for the first and last mile" : "An auto when a walk would be too long",
      for: whoHas((p) => p.firstLastMile === policy.firstLastMile),
    },
  ]
  for (const rule of rules) rule.for = [...new Set(rule.for.filter(Boolean))]
  if (people > 1) rules.push({ rule: `Fares for ${people} people: metro and bus tickets each; an auto or cab is shared`, for: ["everyone"] })
  return { policy, memberProfiles, people, description, rules }
}

/**
 * Who a trip is for: the combined rules of a group, or the one rider's own. `policy` is absent when nobody has special needs.
 * (A group of adults has a group fare and no rules.)
 */
export function whoTravels(trip: Pick<MultimodalRequest, "profile" | "travellers" | "wheelchairFolds">): { people: number; group?: GroupPolicy; policy?: ProfilePolicy } {
  const travellers = normaliseTravellers(trip.travellers)
  const people = travellers.reduce((n, t) => n + (t.count ?? 1), 0)
  const group = people > 1 || travellers.some((t) => isPolicyProfile(t.profile)) ? mergePolicies(travellers, { wheelchairFolds: trip.wheelchairFolds }) : undefined
  const single = isPolicyProfile(trip.profile) ? PROFILE_POLICIES[trip.profile] : undefined
  return { people, group, policy: group?.policy ?? (single && trip.wheelchairFolds ? withFoldingWheelchair(single) : single) }
}

/** How many people one vehicle takes (stated assumptions: Bengaluru autos are licensed for 3 passengers; a cab takes 4). */
export const VEHICLE_SEATS = { auto: 3, cab: 4, accessible_cab: 4 } as const

export interface GroupFare {
  people: number
  total: number
  perPerson: number
  /** "1 auto and 3 metro tickets" style breakdown. */
  breakdown: string
}

/**
 * What the whole group pays for a route: metro and bus legs per person; each auto or cab leg per vehicle, with enough
 * vehicles for everyone. A route's own totalFare is one person's fare (one ticket each, one vehicle).
 */
export function groupFare(route: Pick<MultimodalRoute, "segments">, people: number): GroupFare {
  let total = 0
  let tickets = 0
  const vehicles: Record<string, number> = {}
  for (const segment of route.segments) {
    if (segment.mode === "metro" || segment.mode === "bus") {
      total += segment.estimatedFare * people
      tickets += people
    } else if (segment.mode === "auto") {
      const kind = segment.vehicle ?? "auto"
      const count = Math.ceil(people / VEHICLE_SEATS[kind])
      total += segment.estimatedFare * count
      vehicles[kind] = Math.max(vehicles[kind] ?? 0, count)
    }
  }
  const parts: string[] = []
  const vehicleNames: Record<string, [string, string]> = { auto: ["auto", "autos"], cab: ["cab", "cabs"], accessible_cab: ["accessible cab", "accessible cabs"] }
  for (const [kind, count] of Object.entries(vehicles)) parts.push(`${count} ${vehicleNames[kind][count === 1 ? 0 : 1]} per ride`)
  if (tickets > 0) parts.push(`${people} ticket${people === 1 ? "" : "s"} per metro/bus ride`)
  return { people, total: Math.round(total), perPerson: Math.round(total / Math.max(1, people)), breakdown: parts.join(" and ") }
}

/** The assumed cab tariffs, for the explanation. */
export const GROUP_FARE_ASSUMPTIONS = `Autos take 3 passengers and cabs 4 (assumptions). Cab fares are assumed (Rs ${CAB_FARE.base} + Rs ${CAB_FARE.perKm}/km; accessible cab Rs ${ACCESSIBLE_CAB_FARE.base} + Rs ${ACCESSIBLE_CAB_FARE.perKm}/km).`
