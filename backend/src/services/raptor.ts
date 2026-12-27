import { loadFullNetwork, type FullNetwork } from "./busNetworkFull"
import { haversineDistance } from "../utils/geo"

/**
 * The earliest bus journeys over the whole timetable, one more bus at a time (RAPTOR: Delling, Pajor and Werneck, 2012).
 * Round n finds the earliest arrival at every stop with n buses, using only what round n-1 reached.
 */
export interface StopWalk { stop: number; walkSeconds: number }
export interface BusRide {
  pattern: number
  /** Where the rider gets on and off: places along the pattern, not stops of the network. */
  from: number
  to: number
  /** Minutes after midnight of the day asked about (over 1440 is the next day). */
  board: number
  alight: number
}
export interface BusJourney { rides: BusRide[]; arriveMinutes: number }

/** Time kept free for every change of bus, before any walk to another stop. */
export const CHANGE_MINUTES = 2
export const MAX_CHANGE_WALK_M = 400
/** Streets are taken as 1.3 times the straight line, at 1.2 metres a second. */
export const walkMinutes = (straightMetres: number) => (straightMetres * 1.3) / 1.2 / 60

type Walks = Array<Array<[stop: number, minutes: number]> | undefined>
const walksOf = new WeakMap<FullNetwork, Walks>()

/** The stops a rider can walk to from a stop to change bus; worked out once for each stop. */
function walksFrom(network: FullNetwork, stop: number): Array<[number, number]> {
  let walks = walksOf.get(network)
  if (!walks) walksOf.set(network, (walks = []))
  return (walks[stop] ??= network.stopsNear(network.stops[stop].latitude, network.stops[stop].longitude, MAX_CHANGE_WALK_M)
    .filter((n) => n.stop !== stop)
    .map((n): [number, number] => [n.stop, walkMinutes(haversineDistance(network.stops[stop].latitude, network.stops[stop].longitude, network.stops[n.stop].latitude, network.stops[n.stop].longitude))]))
}

/** The first bus of a pattern that leaves its place `position` at or after `ready`: its start, in minutes of the day asked about. */
function nextStart(pattern: FullNetwork["patterns"][number], position: number, ready: number, day: number): number {
  const from = ready - pattern.minutes[position] - 1e-9
  const today = (day + 6) % 7, yesterday = (day + 5) % 7
  let best = Infinity
  for (const [days, starts] of pattern.departures) {
    if (days[today] === "1") best = Math.min(best, firstAtOrAfter(starts, from))
    // A bus that left yesterday evening may still be running after midnight.
    if (from < 0 && days[yesterday] === "1") best = Math.min(best, firstAtOrAfter(starts, from + 1440) - 1440)
  }
  return best
}

function firstAtOrAfter(starts: number[], from: number): number {
  let low = 0, high = starts.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (starts[middle] >= from) high = middle
    else low = middle + 1
  }
  return low < starts.length ? starts[low] : Infinity
}

export function earliestArrivals(
  query: { access: StopWalk[]; egress: StopWalk[]; departMinutes: number; dayOfWeek: number; maxRides: 1 | 2 | 3 },
  network: FullNetwork = loadFullNetwork(),
): BusJourney[] {
  const { access, egress, departMinutes, dayOfWeek, maxRides } = query
  const { patterns, patternsAt } = network
  const count = network.stops.length
  const lastWalk = new Float64Array(count).fill(Infinity)
  // The last bus must reach the destination, so the last round looks at the buses that go there and at no others.
  const goesThere = new Uint8Array(patterns.length)
  for (const e of egress) {
    lastWalk[e.stop] = Math.min(lastWalk[e.stop], e.walkSeconds / 60)
    for (const [pattern] of patternsAt[e.stop]) goesThere[pattern] = 1
  }

  // When the rider can board at each stop, after the last round and at best so far.
  let ready = new Float64Array(count).fill(Infinity)
  const bestReady = new Float64Array(count).fill(Infinity)
  const bestArrival = new Float64Array(count).fill(Infinity)
  let reached: number[] = []
  for (const a of access) {
    const at = departMinutes + a.walkSeconds / 60
    if (at >= ready[a.stop]) continue
    if (ready[a.stop] === Infinity) reached.push(a.stop)
    ready[a.stop] = bestReady[a.stop] = at
  }

  // For each round: the ride that reached a stop, and the stop a rider walked from to be ready at a stop.
  const newRound = () => ({
    pattern: new Int32Array(count).fill(-1), from: new Int16Array(count), to: new Int16Array(count),
    board: new Float64Array(count), alight: new Float64Array(count), walkedFrom: new Int32Array(count),
  })
  const rounds: Array<ReturnType<typeof newRound>> = []
  const journeys: BusJourney[] = []
  let bestEnd = Infinity

  for (let round = 0; round < maxRides && reached.length > 0; round++) {
    const last = round === maxRides - 1
    const firstPosition = new Map<number, number>()
    for (const stop of reached) for (const [pattern, position] of patternsAt[stop]) {
      if (last && !goesThere[pattern]) continue
      const seen = firstPosition.get(pattern)
      if (seen === undefined || position < seen) firstPosition.set(pattern, position)
    }

    const rides = newRound()
    rounds.push(rides)
    const arrivedAt: number[] = []
    for (const [index, first] of firstPosition) {
      const pattern = patterns[index]
      const { stops, minutes } = pattern
      let start = Infinity
      let boarded = -1
      for (let position = first; position < stops.length; position++) {
        const stop = stops[position]
        const at = start + minutes[position]
        if (at < bestArrival[stop] && at < bestEnd) {
          bestArrival[stop] = at
          if (rides.pattern[stop] < 0) arrivedAt.push(stop)
          rides.pattern[stop] = index
          rides.from[stop] = boarded
          rides.to[stop] = position
          rides.board[stop] = start + minutes[boarded]
          rides.alight[stop] = at
        }
        if (ready[stop] < Infinity && ready[stop] <= at + 1e-9) {
          const next = nextStart(pattern, position, ready[stop], dayOfWeek)
          if (next < start) { start = next; boarded = position }
        }
      }
    }

    let end = -1
    for (const stop of arrivedAt) {
      const arrive = rides.alight[stop] + lastWalk[stop]
      if (arrive < bestEnd - 1e-9) { bestEnd = arrive; end = stop }
    }
    if (end >= 0) {
      const taken: BusRide[] = []
      for (let r = round, stop = end; r >= 0; r--) {
        const { pattern, from, to, board, alight } = rounds[r]
        taken.unshift({ pattern: pattern[stop], from: from[stop], to: to[stop], board: board[stop], alight: alight[stop] })
        const boardedAt = patterns[pattern[stop]].stops[from[stop]]
        stop = r > 0 ? rounds[r - 1].walkedFrom[boardedAt] : boardedAt
      }
      journeys.push({ rides: taken, arriveMinutes: bestEnd })
    }
    if (last) break

    // Where the next bus can be boarded: here, or after a short walk.
    ready = new Float64Array(count).fill(Infinity)
    reached = []
    const reach = (stop: number, at: number, cameFrom: number) => {
      if (at >= bestReady[stop] || at >= bestEnd) return
      if (ready[stop] === Infinity) reached.push(stop)
      bestReady[stop] = ready[stop] = at
      rides.walkedFrom[stop] = cameFrom
    }
    for (const stop of arrivedAt) {
      const free = rides.alight[stop] + CHANGE_MINUTES
      reach(stop, free, stop)
      for (const [other, minutes] of walksFrom(network, stop)) reach(other, free + minutes, stop)
    }
  }
  return journeys
}
