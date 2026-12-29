import { metroOnboardCrowd } from "../data/crowdData"
import type { MultimodalRoute } from "../types/multimodal"
import { currentTime } from "../utils/clock"
import { localDateTime } from "../utils/dateTime"
import { dayTypeOf, resolveStationId } from "./crowdService"
import { metroOpenAt } from "./profilePolicy"

export interface QuieterTime {
  /** Local, like every departure time: "2026-12-28T17:45:00". */
  leaveAtIso: string
  /** How full the fullest train on the way gets then, and at the time asked for (BMRCL's hourly loads). */
  fullPercent: number
  nowPercent: number
}

const MINUTE = 60_000
const QUARTER = 15 * MINUTE
/** An auto can be slow and a train can be missed: the quieter time must also hold for boarding this much earlier or later. */
const MARGIN_MIN = 10

/** Undefined without a train, without numbers for one of them, or when the metro is closed by then. */
function fullestTrain(route: Pick<MultimodalRoute, "segments">, leaveAt: number, shiftMin = 0): number | undefined {
  let arrive = leaveAt + shiftMin * MINUTE
  let fullest: number | undefined
  for (const { mode, from, to, durationSeconds } of route.segments) {
    if (mode === "metro") {
      const boarding = new Date(arrive)
      const [fromId, toId] = [resolveStationId(from.name), resolveStationId(to.name)]
      const train = metroOpenAt(boarding) && fromId && toId ? metroOnboardCrowd(fromId, toId, dayTypeOf(boarding), boarding.getHours()) : undefined
      if (!train) return undefined
      fullest = Math.max(fullest ?? 0, Math.round(train.load * 100))
    }
    arrive += durationSeconds * 1000
  }
  return fullest
}

/**
 * A metro route is too full for this rider (`limit`, in percent): the quarter hour nearest to `leaveAt` when each of its
 * trains is emptier than that. Earlier times count too, but none that is already gone.
 */
export function quieterTime(route: Pick<MultimodalRoute, "segments">, leaveAt: Date, limit: number, withinMinutes = 120): QuieterTime | undefined {
  const asked = leaveAt.getTime()
  const nowPercent = fullestTrain(route, asked)
  if (nowPercent === undefined || nowPercent < limit) return undefined

  const quarters: number[] = []
  for (let t = Math.ceil((asked - withinMinutes * MINUTE) / QUARTER) * QUARTER; t <= asked + withinMinutes * MINUTE; t += QUARTER) {
    if (t >= currentTime().getTime()) quarters.push(t)
  }
  // The nearest first; of two that are as near, the later one.
  quarters.sort((a, b) => Math.abs(a - asked) - Math.abs(b - asked) || b - a)
  for (const t of quarters) {
    const fullest = [0, -MARGIN_MIN, MARGIN_MIN].map((shift) => fullestTrain(route, t, shift) ?? Infinity)
    if (fullest.every((full) => full < limit)) return { leaveAtIso: localDateTime(new Date(t)), fullPercent: Math.max(...fullest), nowPercent }
  }
  return undefined
}
