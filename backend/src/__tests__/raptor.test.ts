import { BMTC_BUS_ROUTES, BMTC_BUS_STOPS } from "../data/transitDataBmtc"
import { estimateFare, fareBetween, loadFullNetwork, networkFrom, type FullNetwork } from "../services/busNetworkFull"
import { CHANGE_MINUTES, earliestArrivals, MAX_CHANGE_WALK_M, walkMinutes, type BusJourney, type StopWalk } from "../services/raptor"
import { createSeededRandom } from "../services/ml/seededRandom"
import { haversineDistance } from "../utils/geo"

/** Upgrade plan, task 18: BMTC's whole timetable, and a search engine over it (not connected to the planner here). */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

// ── A small made-up city, searched by trying every option ──────────────────────────────────────────────────────────
function smallCity(seed: number): FullNetwork {
  const rand = createSeededRandom(seed)
  const stops = Array.from({ length: 14 }, (_, i) => [`s${i}`, `Stop ${i}`, Math.round((12.95 + rand() * 0.02) * 1e5), Math.round((77.55 + rand() * 0.02) * 1e5)] as [string, string, number, number])
  const patterns = Array.from({ length: 9 }, (_, p) => {
    const order = stops.map((_, i) => i).sort(() => rand() - 0.5).slice(0, 3 + Math.floor(rand() * 4))
    const days = p % 4 === 0 ? "1111100" : "1111111"
    return { r: p, h: "", s: order, t: order.map((_, i) => (i === 0 ? 0 : 20 + Math.floor(rand() * 80))), d: { [days]: Array.from({ length: 5 }, () => (p === 1 ? 1380 : 480) + Math.floor(rand() * 59)).sort((a, b) => a - b) }, f: "!".repeat((order.length * (order.length - 1)) / 2) }
  })
  return networkFrom({ prices: [6], stops, routes: patterns.map((_, i) => [`r${i}`, `${i}`, "", ""]), patterns })
}

/** The earliest arrival with at most `rides` buses, by trying every bus from every stop. */
function tryEverything(network: FullNetwork, access: StopWalk[], egress: StopWalk[], departMinutes: number, dayOfWeek: number, rides: number): number {
  let ready = new Map(access.map((a) => [a.stop, departMinutes + a.walkSeconds / 60]))
  let best = Infinity
  const runs = (days: string, day: number) => days[(day + 6) % 7] === "1"
  for (let ride = 0; ride < rides; ride++) {
    const arrived = new Map<number, number>()
    network.patterns.forEach((pattern) => {
      for (const [days, departures] of pattern.departures) for (const [day, shift] of [[dayOfWeek, 0], [(dayOfWeek + 6) % 7, -1440]] as const) {
        if (!runs(days, day)) continue
        for (const start of departures) for (let i = 0; i < pattern.stops.length; i++) {
          if ((ready.get(pattern.stops[i]) ?? Infinity) > start + shift + pattern.minutes[i] + 1e-6) continue
          for (let j = i + 1; j < pattern.stops.length; j++) {
            const at = start + shift + pattern.minutes[j]
            if (at < (arrived.get(pattern.stops[j]) ?? Infinity)) arrived.set(pattern.stops[j], at)
          }
        }
      }
    })
    for (const e of egress) best = Math.min(best, (arrived.get(e.stop) ?? Infinity) + e.walkSeconds / 60)
    const next = new Map<number, number>()
    for (const [stop, at] of arrived) for (let other = 0; other < network.stops.length; other++) {
      const metres = haversineDistance(network.stops[stop].latitude, network.stops[stop].longitude, network.stops[other].latitude, network.stops[other].longitude)
      if (other !== stop && metres > MAX_CHANGE_WALK_M) continue
      const t = at + CHANGE_MINUTES + (other === stop ? 0 : walkMinutes(metres))
      if (t < (next.get(other) ?? Infinity)) next.set(other, t)
    }
    ready = next
  }
  return best
}

/** A journey must be one a rider could really make. */
function believable(network: FullNetwork, journey: BusJourney, access: StopWalk[], egress: StopWalk[], departMinutes: number): boolean {
  let at = departMinutes
  let where = -1
  for (const [n, ride] of journey.rides.entries()) {
    const pattern = network.patterns[ride.pattern]
    const from = pattern.stops[ride.from], to = pattern.stops[ride.to]
    const walk = n === 0 ? access.find((a) => a.stop === from)!.walkSeconds / 60
      : CHANGE_MINUTES + (from === where ? 0 : walkMinutes(haversineDistance(network.stops[where].latitude, network.stops[where].longitude, network.stops[from].latitude, network.stops[from].longitude)))
    if (ride.from >= ride.to || ride.board + 1e-6 < at + walk || Math.abs(ride.alight - ride.board - (pattern.minutes[ride.to] - pattern.minutes[ride.from])) > 1e-6) return false
    at = ride.alight
    where = to
  }
  return Math.abs(journey.arriveMinutes - at - egress.find((e) => e.stop === where)!.walkSeconds / 60) < 1e-6
}

function run() {
  console.log("🧪 Running the full bus network tests...\n")
  console.log("1️⃣ On small made-up cities, the engine finds what trying every option finds...")
  let found = 0
  for (let seed = 1; seed <= 60; seed++) {
    const city = smallCity(seed)
    for (const [departMinutes, dayOfWeek] of [[470, 1], [500, 0], [1400, 2], [5, 3]]) {
      const access = [{ stop: 0, walkSeconds: 120 }, { stop: 1, walkSeconds: 30 }], egress = [{ stop: 12, walkSeconds: 60 }, { stop: 13, walkSeconds: 200 }]
      const journeys = earliestArrivals({ access, egress, departMinutes, dayOfWeek, maxRides: 3 }, city)
      for (const rides of [1, 2, 3]) {
        const best = Math.min(Infinity, ...journeys.filter((j) => j.rides.length <= rides).map((j) => j.arriveMinutes))
        const expected = tryEverything(city, access, egress, departMinutes, dayOfWeek, rides)
        if (expected < Infinity) found++
        assert(best === expected || Math.abs(best - expected) < 1e-6, `city ${seed}, leaving ${departMinutes} on day ${dayOfWeek}, up to ${rides} buses: ${best} against ${expected}`)
      }
      assert(journeys.every((j) => believable(city, j, access, egress, departMinutes)), `city ${seed}: every journey can really be made`)
      assert(journeys.every((j, i) => i === 0 || (j.rides.length > journeys[i - 1].rides.length && j.arriveMinutes < journeys[i - 1].arriveMinutes)), `city ${seed}: one more bus only when it arrives earlier`)
    }
  }
  assert(found > 200, `most of these have an answer (${found} of 720)`)

  console.log("2️⃣ The whole BMTC timetable...")
  global.gc?.()
  const before = process.memoryUsage()
  const started = Date.now()
  const full = loadFullNetwork()
  const loadMs = Date.now() - started
  global.gc?.()
  const after = process.memoryUsage()
  const extra = (after.heapUsed + after.external - before.heapUsed - before.external) / 1e6
  assert(full.stops.length === 9936 && full.patterns.length === 8972 && loadFullNetwork() === full, `${full.stops.length} stops, ${full.patterns.length} patterns, loaded once`)
  assert(!global.gc || extra < 120, `extra memory under 120 MB (${extra.toFixed(0)} MB)`)

  const stopAt = new Map(full.stops.map((s, i) => [s.id, i]))
  const gtfs = new Map(BMTC_BUS_STOPS.map((s) => [s.id, s.gtfsStopId!]))
  let routesOk = 0, same = 0, compared = 0
  for (const route of BMTC_BUS_ROUTES) {
    const wanted = route.stops.map((s) => stopAt.get(gtfs.get(s)!)!)
    const candidates = full.patterns.map((p, i) => ({ p, i })).filter(({ p }) => full.routes[p.route].id === route.gtfsRouteId)
    const fits = candidates.find(({ p }) => { let at = -1; return wanted.every((s) => (at = p.stops.indexOf(s, at + 1)) >= 0) })
    if (!fits) { assert(false, `${route.number}: its stops, in order, are in the full timetable`); continue }
    routesOk++
    for (const [pair, fare] of Object.entries(route.fares ?? {})) {
      const [a, b] = pair.split(">").map((s) => fits.p.stops.indexOf(stopAt.get(gtfs.get(s)!)!))
      if (a > b) continue // the bus back
      compared++
      if (fareBetween(fits.i, a, b) === fare) same++
    }
  }
  assert(routesOk === BMTC_BUS_ROUTES.length, `today's ${BMTC_BUS_ROUTES.length} routes are all there`)
  assert(compared > 2000 && same === compared, `with the same fares (${same} of ${compared})`)

  console.log("3️⃣ Fares BMTC does not give are estimated from the same route...")
  let estimated = 0
  for (let p = 0; p < full.patterns.length; p += 97) {
    const last = full.patterns[p].stops.length - 1
    for (let to = 1; to <= last; to++) {
      const fare = fareBetween(p, 0, to), guess = estimateFare(p, 0, to)
      if (fare !== null) assert(guess.fare === fare && !guess.estimated, "a published fare is never replaced")
      else { estimated++; assert(guess.estimated && guess.fare > 0, `pattern ${p}: an estimate, and marked (${guess.fare})`) }
    }
  }
  assert(estimated > 50, `(${estimated} estimated)`)

  console.log("4️⃣ Searches on it...")
  const near = (latitude: number, longitude: number): StopWalk[] => full.stopsNear(latitude, longitude, 900).map(({ stop, metres }) => ({ stop, walkSeconds: walkMinutes(metres) * 60 }))
  const places: Array<[string, number, number]> = [["Majestic", 12.9767, 77.5713], ["Silk Board", 12.9172, 77.6232], ["Hebbal", 13.0358, 77.597], ["Whitefield", 12.9698, 77.75], ["Kengeri", 12.9077, 77.4826], ["Yelahanka", 13.1007, 77.5963], ["Electronic City", 12.8452, 77.6602], ["Anekal", 12.7111, 77.6957]]
  const times: number[] = []
  let answered = 0
  for (const from of places) for (const to of places) {
    if (from === to) continue
    const query = { access: near(from[1], from[2]), egress: near(to[1], to[2]), departMinutes: 525, dayOfWeek: 1, maxRides: 3 as const }
    const t0 = performance.now()
    const journeys = earliestArrivals(query)
    times.push(performance.now() - t0)
    if (journeys.length) answered++
    assert(journeys.every((j) => believable(full, j, query.access, query.egress, 525)), `${from[0]} → ${to[0]}: every journey can really be made`)
  }
  times.sort((a, b) => a - b)
  const middle = times[Math.floor(times.length / 2)]
  assert(answered === times.length, `every pair has a bus journey (${answered} of ${times.length})`)
  assert(middle < 150, `a search takes under 150 ms (middle ${middle.toFixed(0)}, slowest ${times[times.length - 1].toFixed(0)} ms)`)
  console.log(`   loaded in ${loadMs} ms, ${extra.toFixed(0)} MB; searches: middle ${middle.toFixed(0)} ms, slowest ${times[times.length - 1].toFixed(0)} ms`)

  console.log(failed === 0 ? `\n🎉 ALL ${passed} FULL NETWORK CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run()
