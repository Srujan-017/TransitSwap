import { planTrip, compareRoute, type ComparedRoute, type TripPlan } from "./tripPlanner"
import { whoTravels } from "./groupPolicy"
import { getStation, getStop, BUS_ROUTES, BUS_STOPS, METRO_STATIONS } from "../data/transitData"
import type { MultimodalRequest } from "../types/multimodal"

/**
 * Swap Now (5-day plan, phase 3): one tap when the plan breaks. The rider says what went wrong — the bus did not come,
 * the train is too packed to board, it started raining, a lift is out, the road is flooded, they are running late, they
 * missed their stop — and TransitSwap plans again FROM WHERE THEY ARE, avoiding exactly that problem, and says what
 * changed. Google Maps re-plans when you leave the route; it cannot be told "this bus is not coming".
 *
 * Nothing is stored here: the problem shapes this one search only. (Reporting a broken lift or a flooded road for other
 * riders is a separate, signed-in action — see accessibility and flood reports.)
 */

export const SWAP_REASONS = ["bus_no_show", "too_crowded", "raining", "lift_broken", "road_flooded", "running_late", "missed_stop"] as const
export type SwapReason = (typeof SWAP_REASONS)[number]

export interface SwapContext {
  /** The bus the rider was waiting for (route id or the number on the bus). */
  busRouteId?: string
  busNumber?: string
  /** The station or stop where the problem is (too crowded to board, lift out, flooded): its id, or its name as shown. */
  stationId?: string
  stationName?: string
  /** The plan the rider was following, for "what changed". */
  current?: ComparedRoute & { arriveAt?: string }
}

export interface SwapRequest extends MultimodalRequest {
  reason: SwapReason
  context?: SwapContext
}

export interface SwapResult {
  plan: TripPlan
  swap: {
    reason: SwapReason
    /** What the re-plan did about the problem, in plain words. */
    applied: string
    before?: ComparedRoute
    after?: ComparedRoute
    /** "Plan B: Metro (Yellow Line) ... — 6 min longer, Rs 20 more than your plan." */
    summary: string
  }
}

function stationName(id: string | undefined): string | undefined {
  if (!id) return undefined
  return (getStation(id)?.name ?? getStop(id)?.name)?.replace(/ Metro$/, "")
}

function busLabel(context: SwapContext | undefined): string {
  const number = context?.busNumber ?? BUS_ROUTES.find((route) => route.id === context?.busRouteId)?.number
  return number ? `bus ${number}` : "that bus"
}

/** A station or stop id from the name the app shows ("Majestic Metro", "Kumbalagodu"). */
export function idForName(name: string | undefined): string | undefined {
  if (!name) return undefined
  const wanted = name.trim().toLowerCase()
  return METRO_STATIONS.find((s) => s.name.toLowerCase() === wanted || s.name.replace(/ Metro$/, "").toLowerCase() === wanted)?.id ??
    BUS_STOPS.find((s) => s.name.toLowerCase() === wanted)?.id
}

/** The same trip, re-shaped by what went wrong. `hurry`: the quickest option first, within the rider's own rules. */
export function applySwapReason(request: SwapRequest): { request: MultimodalRequest; applied: string; hurry?: true } {
  const { reason, context: given, ...base } = request
  const context: SwapContext | undefined = given ? { ...given, stationId: given.stationId ?? idForName(given.stationName) } : undefined
  const avoid = { ...base.avoid, busRoutes: [...(base.avoid?.busRoutes ?? [])], stations: [...(base.avoid?.stations ?? [])] }
  const station = stationName(context?.stationId)
  // The rules of the rider, or of everyone in the group.
  const { group, policy } = whoTravels(base)
  switch (reason) {
    case "bus_no_show": {
      const ids = [context?.busRouteId, context?.busNumber].filter((x): x is string => Boolean(x))
      avoid.busRoutes.push(...ids)
      return {
        request: { ...base, avoid },
        applied: ids.length > 0 ? `Planned without ${busLabel(context)} (it did not come).` : "Planned again from where you are.",
      }
    }
    case "too_crowded": {
      if (context?.stationId) avoid.stations.push(context.stationId)
      return {
        request: { ...base, avoid },
        applied: station ? `Planned without boarding at ${station} (too crowded to get on).` : "Planned again from where you are.",
      }
    }
    case "raining":
      return {
        request: { ...base, weather: base.weather === "heavy_rain" ? "heavy_rain" : "rain" },
        applied: "Planned for rain: no walk over 300 m, an auto or cab for the first and last mile, known flooding spots avoided.",
      }
    case "lift_broken": {
      const outages = [...(base.simulate?.outages ?? [])]
      if (context?.stationId) outages.push({ stationId: context.stationId, issue: "lift_unavailable" })
      return {
        request: { ...base, simulate: { ...base.simulate, outages } },
        applied: station
          ? `Planned as if the lift at ${station} is out of service${policy ? " — routes that need it are avoided" : " (stairs and escalators still work for you)"}.`
          : "Planned again from where you are.",
      }
    }
    case "road_flooded": {
      if (context?.stationId) avoid.stations.push(context.stationId)
      return {
        request: { ...base, avoid: { ...avoid, ...(context?.stationId ? { roadOnly: [...(avoid.roadOnly ?? []), context.stationId] } : {}) }, weather: "heavy_rain" },
        applied: station
          ? `Planned around the flooding: not getting on or off at ${station}, no long walks, flooding spots avoided.`
          : "Planned around the flooding: no long walks, known flooding spots avoided.",
      }
    }
    case "running_late":
      // Being late does not make a crowded train or a flight of stairs possible: riders with limits keep them.
      return policy || base.profile === "comfort"
        ? { request: base, hurry: true, applied: `Planned the quickest option that still keeps ${group?.policy ? "everyone's" : "your profile's"} rules.` }
        : { request: { ...base, profile: "fastest" }, applied: "Planned the quickest option, autos allowed." }
    case "missed_stop":
    default:
      return { request: { ...base, avoid }, applied: "Planned again from where you are now." }
  }
}

function signed(n: number, unit: string, more: string, less: string): string {
  if (n === 0) return `same ${unit}`
  return `${Math.abs(n)} ${unit} ${n > 0 ? more : less}`
}

export async function planSwap(request: SwapRequest, options: { userId?: string } = {}): Promise<SwapResult> {
  const { request: shaped, applied, hurry } = applySwapReason(request)
  const plan = await planTrip(shaped, { ...options, hurry })
  const best = plan.rankedRoutes[0]
  const after = best ? compareRoute(best) : undefined
  const before = request.context?.current
  let summary = applied
  if (after) {
    const route = after.legs.filter((leg) => !leg.startsWith("Walk")).join(", then ") || after.legs.join(", then ")
    summary = `Plan B: ${route} — ${after.durationMinutes} min, Rs ${after.fare}.`
    if (before) {
      const minutes = signed(after.durationMinutes - before.durationMinutes, "min", "longer", "shorter")
      const money = after.fare - before.fare
      const rupees = money === 0 ? "the same fare" : `Rs ${Math.abs(money)} ${money > 0 ? "more" : "less"}`
      summary += ` Compared with your plan: ${minutes}, ${rupees}.`
    }
  }
  return { plan, swap: { reason: request.reason, applied, ...(before ? { before } : {}), ...(after ? { after } : {}), summary } }
}
