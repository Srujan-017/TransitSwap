import type { MultimodalMode, MultimodalRoute } from "../types/multimodal"

/**
 * A test ride, as the phone records it (upgrade plan, task 7). The rider taps when they leave, board, get off and arrive;
 * everything else is worked out from those times. A ride's leg includes the walk to it and the wait for it, because the
 * phone does not know when the rider reached the stop.
 */
export interface PlannedLeg { mode: MultimodalMode; name: string; plannedMinutes: number; from: string; to: string }
export interface RidePlan { minutes: number; fare: number; legs: PlannedLeg[] }
export interface RideDraft {
  clientId: string
  from: string
  to: string
  plan: RidePlan
  /** ISO times, one per finished step. */
  taps: string[]
  /** As typed. */
  fare: string
}
export interface Ride {
  clientId: string
  from: string
  to: string
  leftAt: string
  plannedMinutes: number
  actualMinutes: number
  plannedFare: number
  actualFare: number
  legs: Array<{ mode: MultimodalMode; name: string; plannedMinutes: number; actualMinutes: number }>
}

const round1 = (n: number) => Math.round(n * 10) / 10
const RIDE_NAME: Record<MultimodalMode, string> = { walking: "Walk", bus: "bus", metro: "metro", auto: "auto" }

export function planOf(route: MultimodalRoute): RidePlan {
  const legs: PlannedLeg[] = []
  let walked = 0
  let walkFrom = ""
  for (const segment of route.segments) {
    if (segment.mode === "walking") {
      if (walked === 0) walkFrom = segment.from.name
      walked += segment.durationSeconds
      continue
    }
    const details = segment.transitDetails
    const name = (segment.mode === "bus" ? details?.routeNumber : undefined) ?? details?.lineName ?? RIDE_NAME[segment.mode]
    legs.push({ mode: segment.mode, name, plannedMinutes: round1((walked + segment.durationSeconds) / 60), from: segment.from.name, to: segment.to.name })
    walked = 0
  }
  const last = route.segments[route.segments.length - 1]
  if (walked > 0) legs.push({ mode: "walking", name: RIDE_NAME.walking, plannedMinutes: round1(walked / 60), from: walkFrom, to: last.to.name })
  return { minutes: round1(route.totalDurationSeconds / 60), fare: Math.round(route.totalFare), legs }
}

export function rideSteps(draft: RideDraft): Array<{ label: string; hint: string }> {
  return [
    { label: "Left", hint: `Tap when you leave ${draft.from}.` },
    ...draft.plan.legs.filter((leg) => leg.mode !== "walking").flatMap((leg) => [
      { label: `Boarded ${leg.name}`, hint: `Tap when it moves off from ${leg.from}.` },
      { label: `Got off ${leg.name}`, hint: `Tap when you step off at ${leg.to}.` },
    ]),
    { label: "Arrived", hint: `Tap when you reach ${draft.to}.` },
  ]
}

const minutesBetween = (a: string, b: string) => round1((Date.parse(b) - Date.parse(a)) / 60_000)

/** The finished ride, or null while a tap or the fare is missing. */
export function toRide(draft: RideDraft): Ride | null {
  const { taps, plan } = draft
  const fare = Number(draft.fare)
  if (taps.length !== rideSteps(draft).length || draft.fare.trim() === "" || !Number.isFinite(fare) || fare < 0) return null
  const arrived = taps[taps.length - 1]
  let since = taps[0]
  let next = 1
  const legs = plan.legs.map((leg) => {
    // Taps come in the order Left, (Boarded, Got off) for each ride, Arrived.
    const end = leg.mode === "walking" ? arrived : taps[next + 1]
    if (leg.mode !== "walking") next += 2
    const actualMinutes = minutesBetween(since, end)
    since = end
    return { mode: leg.mode, name: leg.name, plannedMinutes: leg.plannedMinutes, actualMinutes }
  })
  return {
    clientId: draft.clientId, from: draft.from, to: draft.to, leftAt: taps[0],
    plannedMinutes: plan.minutes, actualMinutes: minutesBetween(taps[0], arrived), plannedFare: plan.fare, actualFare: fare, legs,
  }
}
