process.env.WEATHER_SOURCE = "clear"
import { getStation, METRO_LINES, METRO_STATIONS, stationsOnPath } from "../data/transitData"
import { Accessibility } from "../models/Accessibility"
import { CrowdReport } from "../models/CrowdReport"
import { crowdService } from "../services/crowdService"
import { checkFailSafe } from "../services/failSafeService"
import { multimodalService, setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import { applySwapReason } from "../services/swapService"
import { planTrip } from "../services/tripPlanner"
import type { MultimodalRequest, MultimodalRoute } from "../types/multimodal"
import { setTimeForTesting } from "../utils/clock"
import { ensureDbConnected } from "./helpers/testApp"

/**
 * Profile rules plan, task 11: found while the studies were measured again. Between 1,750 of the 7,656 pairs of stations
 * (Purple to Yellow, say) the train needs two or three changes, and the planner knew no such journey: a wheelchair user
 * from Indiranagar to Electronic City was offered nothing but cabs. The free search sometimes found one, but charged a new
 * ticket and a new wait for every line. And nobody checked the lift at the station where the rider changes.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const at = (name: string) => {
  const station = METRO_STATIONS.find((s) => s.name === `${name} Metro`)!
  return { name: station.name, latitude: station.latitude, longitude: station.longitude }
}
const idOf = (name: string) => METRO_STATIONS.find((s) => s.name === `${name} Metro`)!.id
const MAJESTIC = idOf("Majestic"), RV_ROAD = idOf("RV Road")
const MONDAY = "2026-12-28T14:30"

function metres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
const offline: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const d = metres(origin, destination) * 1.2
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 8), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } } as never]
  },
}

const plan = (from: string, to: string, profile: string, extra: Partial<MultimodalRequest> = {}) =>
  planTrip({ origin: at(from), destination: at(to), profile: profile as MultimodalRequest["profile"], departureTime: MONDAY, weather: "clear", ...extra }, { skipWeatherEffect: true, skipPaths: true })
const metroLegs = (route: MultimodalRoute) => route.segments.filter((s) => s.mode === "metro")
const changesAt = (route: MultimodalRoute, station: string) => metroLegs(route).some((s) => s.transitDetails?.lineChanges?.some((c) => c.station === `${station} Metro`))
const changes = (route: MultimodalRoute) => metroLegs(route).flatMap((s) => s.transitDetails?.lineChanges ?? []).map((c) => `${c.toLine} at ${c.station}`).join(", ")

async function run() {
  console.log("🧪 Metro journeys with changes of line\n")
  setTimeForTesting(new Date("2026-12-28T06:00:00"))
  setMultimodalRoadLegProviderForTesting(offline)
  try {
    console.log("1️⃣ The metro joins every station to every other...")
    const neighbours = new Set(METRO_LINES.flatMap((line) => line.stations.slice(1).flatMap((id, i) => [`${line.stations[i]}>${id}`, `${id}>${line.stations[i]}`])))
    let missing = 0, broken = 0
    for (const a of METRO_STATIONS) for (const b of METRO_STATIONS) {
      if (a.id === b.id) continue
      const path = stationsOnPath(a.id, b.id)
      if (!path) { missing++; continue }
      const rides = path.slice(1).every((id, i) => neighbours.has(`${path[i]}>${id}`))
      const sameLine = METRO_LINES.find((line) => line.stations.includes(a.id) && line.stations.includes(b.id))
      const straight = !sameLine || path.length === Math.abs(sameLine.stations.indexOf(a.id) - sameLine.stations.indexOf(b.id)) + 1
      if (path[0] !== a.id || path[path.length - 1] !== b.id || !rides || new Set(path).size !== path.length || !straight) broken++
    }
    assert(missing === 0, `a way between all ${METRO_STATIONS.length * (METRO_STATIONS.length - 1)} pairs (${missing} missing)`)
    assert(broken === 0, `each from station to neighbouring station, none twice, and no change where one line goes all the way (${broken} broken)`)
    const far = stationsOnPath(idOf("Whitefield"), METRO_LINES.find((l) => l.id === "PINK")!.stations[0]) ?? []
    assert([MAJESTIC, RV_ROAD, idOf("Jayadeva Hospital")].every((id) => far.includes(id)), "Purple to Pink: by way of Majestic, RV Road and Jayadeva Hospital")

    console.log("2️⃣ One journey, one ticket...")
    const back = await plan("Electronic City", "MG Road", "standard")
    const byMetro = back.rankedRoutes.find((r) => r.segments.every((s) => s.mode === "metro" || s.mode === "walking"))
    if (assert(Boolean(byMetro), "Electronic City to MG Road can be made by metro alone")) {
      assert(metroLegs(byMetro!).length === 1 && byMetro!.totalFare === 90, `for one fare, at most the metro's highest, Rs 90 (${metroLegs(byMetro!).length} legs, Rs ${byMetro!.totalFare})`)
      assert(changes(byMetro!) === "Green Line at RV Road Metro, Purple Line at Majestic Metro" && byMetro!.transferCount === 2, `with both changes named and counted (${changes(byMetro!)}; ${byMetro!.transferCount})`)
      assert(/^Take Metro from Electronic City Metro to MG Road Metro \(\d+ stops\)$/.test(metroLegs(byMetro!)[0].instruction), "in one instruction")
    }
    const split: string[] = []
    for (const [from, to] of [["Indiranagar", "Electronic City"], ["Electronic City", "MG Road"], ["Whitefield", "Jayanagar"], ["Madavara", "Bommasandra"], ["Vidhana Soudha", "Silk Board"], ["Yeshwanthpur", "Hoodi"]]) {
      const pool = await multimodalService.generateRoutes({ origin: at(from), destination: at(to), profile: "standard", departureTime: MONDAY }, { pool: true, withAccessOptions: true })
      for (const route of pool) {
        if (route.segments.some((s, i) => s.mode === "metro" && route.segments[i + 1]?.mode === "metro")) split.push(`${from} to ${to}: ${route.segments.map((s) => `${s.mode} ${s.from.name}`).join(" > ")}`)
        if (metroLegs(route).some((s) => s.estimatedFare > 90)) split.push(`${from} to ${to}: a ride for Rs ${Math.max(...metroLegs(route).map((s) => s.estimatedFare))}`)
      }
    }
    assert(split.length === 0, `no train ride is cut into tickets by line in any possible route (${split.slice(0, 3).join("; ")})`)

    // Published: the whole Purple Line in 82 minutes (Oct 2023), the whole Yellow Line in 32 to 35 (Aug 2025).
    const ride = async (from: string, to: string) => {
      const pool = await multimodalService.generateRoutes({ origin: at(from), destination: at(to), profile: "standard", departureTime: MONDAY }, { pool: true })
      const legs = pool.filter((r) => metroLegs(r).length === 1).map((r) => metroLegs(r)[0]).filter((s) => s.from.name === `${from} Metro` && s.to.name === `${to} Metro`)
      const details = legs[0]?.transitDetails
      return { minutes: legs[0] ? legs[0].durationSeconds / 60 - details!.waitMinutes : 0, stops: details?.stopCount ?? 0, changes: details?.lineChanges ?? [], times: new Set(legs.map((s) => s.durationSeconds)).size }
    }
    const purple = await ride("Whitefield", "Challaghatta"), yellow = await ride("RV Road", "Bommasandra")
    assert(purple.stops === 36 && Math.abs(purple.minutes - 82) <= 2, `end to end on the Purple Line: about 82 minutes on the train (${purple.minutes.toFixed(1)})`)
    assert(yellow.stops === 15 && yellow.minutes >= 32 && yellow.minutes <= 35, `end to end on the Yellow Line: 32 to 35 (${yellow.minutes.toFixed(1)})`)
    // A change: about 3 minutes from platform to platform, then on average half the gap until the next train of that line.
    const one = await ride("Whitefield", "Jayanagar"), two = await ride("Vidhana Soudha", "Silk Board")
    const perStop = purple.minutes / 36
    assert(one.changes.length === 1 && Math.abs(one.minutes - one.stops * perStop - 6) < 0.6 && one.changes[0].minutes === 6, `a change to the Green Line, a train every 6 minutes, takes 3 + 3 (${(one.minutes - one.stops * perStop).toFixed(1)}, said: ${one.changes[0]?.minutes})`)
    assert(two.changes.length === 2 && Math.abs(two.minutes - two.stops * perStop - 13) < 0.6 && two.changes[1].minutes === 7, `Green and then Yellow, every 8 minutes: 6 + 7 (${(two.minutes - two.stops * perStop).toFixed(1)}, said: ${two.changes.map((c) => c.minutes).join(" + ")})`)
    assert(one.times === 1 && two.times === 1, "however the journey was found, it takes the same time")

    console.log("3️⃣ Riders who avoid buses get those journeys...")
    for (const profile of ["wheelchair", "stroller", "comfort", "senior"]) {
      const { rankedRoutes } = await plan("Indiranagar", "Electronic City", profile)
      const whole = rankedRoutes.find((r) => changesAt(r, "Majestic") && changesAt(r, "RV Road"))
      assert(Boolean(whole), `${profile}: Indiranagar to Electronic City lists the train, not only rides by road (${rankedRoutes.map((r) => r.summary).join(" / ")})`)
    }

    console.log("4️⃣ The lift counts where the rider changes, too...")
    const names = (r: MultimodalRoute) => ((r as { accessibility?: { checkedStations?: Array<{ stationName: string }> } }).accessibility?.checkedStations ?? []).map((s) => s.stationName)
    const works = await plan("Whitefield", "Jayanagar", "wheelchair")
    const train = works.rankedRoutes.find((r) => changesAt(r, "Majestic"))
    assert(Boolean(train) && names(train!).includes("Majestic Metro"), `Majestic is one of the stations checked (${train ? names(train).join(", ") : "no train"})`)
    const outages = [{ stationId: MAJESTIC, issue: "lift_unavailable" as const }]
    const out = await plan("Whitefield", "Jayanagar", "wheelchair", { simulate: { outages } })
    assert(out.rankedRoutes.length > 0 && !out.rankedRoutes.some((r) => changesAt(r, "Majestic")), "with that lift out, nobody in a wheelchair is told to change there")
    assert(out.excludedRoutes.some((e) => /^Whitefield Metro → Jayanagar Metro/.test(e.summary) && /Majestic Metro has no step-free access/.test(e.reason)), `and the list says why (${out.excludedRoutes.map((e) => e.reason).slice(0, 2).join(" | ")})`)
    const standard = await plan("Whitefield", "Jayanagar", "standard", { simulate: { outages } })
    assert(standard.rankedRoutes.some((r) => changesAt(r, "Majestic")), "a rider who can take the stairs still changes there")

    console.log("5️⃣ Fail-Safe Routes tries that lift as well...")
    const leg = metroLegs(train!)[0]
    const report = await checkFailSafe({ origin: at("Whitefield"), destination: at("Jayanagar"), profile: "wheelchair", departureTime: MONDAY, weather: "clear", legs: [{ mode: "metro", from: leg.from, to: leg.to, durationSeconds: leg.durationSeconds, estimatedFare: leg.estimatedFare }] } as never)
    const lifts = report.plans.filter((p) => p.kind === "lift_broken")
    assert(lifts.map((p) => p.stationName).join() === "Whitefield Metro,Majestic Metro,Jayanagar Metro", `one check for each station with a lift to use, in the order of the trip (${lifts.map((p) => p.stationName).join()})`)
    const majestic = lifts.find((p) => p.stationName === "Majestic Metro")
    assert(!majestic?.route || !changesAt(majestic.route, "Majestic"), "and its Plan B does not change there")

    console.log("6️⃣ Swap Now: a platform too full to board is no place to change; a flooded road outside is no matter...")
    const trip = { origin: at("Whitefield"), destination: at("Jayanagar"), profile: "standard" as const, departureTime: MONDAY, weather: "clear" as const }
    const full = await planTrip(applySwapReason({ ...trip, reason: "too_crowded", context: { stationId: MAJESTIC } }).request, { skipWeatherEffect: true, skipPaths: true })
    assert(full.rankedRoutes.length > 0 && !full.rankedRoutes.some((r) => changesAt(r, "Majestic")), "too crowded at Majestic: no change there")
    const wet = await planTrip(applySwapReason({ ...trip, reason: "road_flooded", context: { stationId: MAJESTIC } }).request, { skipWeatherEffect: true, skipPaths: true })
    assert(wet.rankedRoutes.some((r) => changesAt(r, "Majestic")), "water on the road at Majestic: changing trains inside is still fine")
    assert(!wet.rankedRoutes.some((r) => r.segments.some((s) => s.mode !== "walking" && (s.from.name === "Majestic Metro" || s.to.name === "Majestic Metro"))), "but nobody gets in or out there")

    console.log("7️⃣ A closed station, and what riders report, at the station of the change...")
    if (!(await ensureDbConnected())) {
      console.log("   ⚠️  SKIPPED — MONGODB_URI is not configured")
    } else {
      const before = await Accessibility.findOne({ stationId: MAJESTIC }).lean()
      const { latitude, longitude } = getStation(MAJESTIC)!
      await Accessibility.updateOne({ stationId: MAJESTIC }, { $set: { active: false }, $setOnInsert: { stationName: "Majestic Metro", transportMode: "metro", latitude, longitude, lastVerified: new Date(), verificationSource: "synthetic_demo", status: "unknown" } }, { upsert: true })
      try {
        const closed = await plan("Whitefield", "Jayanagar", "standard")
        assert(closed.rankedRoutes.length > 0 && !closed.rankedRoutes.some((r) => changesAt(r, "Majestic")), "nobody changes at a station an admin has switched off")
      } finally {
        if (before) await Accessibility.updateOne({ stationId: MAJESTIC }, { $set: { active: before.active } })
        else await Accessibility.deleteOne({ stationId: MAJESTIC })
      }
      // A Monday far ahead: reports that other test files leave behind are too old to count then.
      setTimeForTesting(new Date("2027-06-07T06:00:00"))
      const packed = await CrowdReport.create({ userId: "000000000000000000000001", stationId: MAJESTIC, stationName: "Majestic Metro", transportMode: "metro", crowdLevel: "HIGH", reportedAt: new Date("2027-06-07T05:50:00"), source: "RECENT_USER_REPORT", status: "accepted" })
      try {
        const now = await crowdService.routeSummary(train!, new Date("2027-06-07T06:00:00"))
        assert(now.legs?.[0]?.source === "RECENT_USER_REPORT" && now.level === "HIGH", `a rider's report from Majestic counts for a journey that changes there (${now.level}, ${now.legs?.[0]?.source})`)
        assert(Boolean(now.stations?.some((s) => s.stationId === MAJESTIC)), "and the station is on the crowd list")
      } finally {
        await CrowdReport.deleteOne({ _id: packed._id })
      }
      const quiet = await crowdService.routeSummary(train!, new Date("2027-06-07T06:00:00"))
      assert(quiet.legs?.[0]?.source === "HISTORICAL_DATA", "without a report the ride is as full as its trains")
    }
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
    setTimeForTesting(null)
  }
  console.log(`\n${failed === 0 ? `🎉 ALL ${passed} METRO CHANGE CHECKS PASSED!` : `❌ ${failed} FAILED, ${passed} passed`}`)
  process.exit(failed === 0 ? 0 : 1)
}

void run().catch((error) => { console.error(error); process.exit(1) })
