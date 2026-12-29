process.env.WEATHER_SOURCE = "clear"
import { OPTION_RULES, describeOrder, explainPlace, inAHurry, mergeOptionRules, optionScore, pickOptions, routeKind, type Candidate, type RouteKind, type RoutingProfile } from "../services/optionRules"
import type { MultimodalMode, MultimodalRoute, RouteSegment } from "../types/multimodal"

/**
 * Profile rules plan, task 4: how the list of options is made from every route that suits a rider. The old way removed a metro
 * route whenever a cab was better on time, fare, walking and crowding, so many riders were offered nothing but autos.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

const MODES: Record<RouteKind, MultimodalMode[]> = { metro: ["metro"], bus: ["bus"], "bus+metro": ["bus", "metro"], road: ["auto"], walk: ["walking"] }
let n = 0
/** A route as the rules see it. Each has stops of its own, so no two are the same option unless `stops` says so. */
function option(kind: RouteKind, minutes: number, fare: number, more: Partial<Candidate> & { stops?: string } = {}): Candidate {
  const { stops = `S${++n}`, ...facts } = more
  const modes = [...MODES[kind], ...(facts.roadMeters && kind !== "road" ? (["auto"] as const) : [])]
  const segments = modes.map((mode, i) => ({ mode, from: { name: `${stops}-${i}` }, to: { name: `${stops}-${i + 1}` } }) as unknown as RouteSegment)
  const rides = MODES[kind].filter((m) => m === "metro" || m === "bus").length
  return {
    route: { id: `r${++n}`, segments } as unknown as MultimodalRoute, minutes, fare, walkMeters: kind === "walk" ? 600 : 100, changes: 0, lineChanges: 0,
    roadMeters: kind === "road" ? 10_000 : 0, crowd: Array(rides).fill("LOW"), seatLikely: true, stationPenalty: 0, severeSpots: 0, ...facts,
  }
}
const pick = (profile: RoutingProfile, ...all: Candidate[]) => pickOptions(all, OPTION_RULES[profile])
const kinds = (list: Candidate[]) => list.map((c) => routeKind(c.route)).join()
const cab = (minutes = 50, fare = 400) => option("road", minutes, fare)

function run() {
  console.log("🧪 Running option-rule tests...\n")

  console.log("1️⃣ Only a route of the same kind can push one out...")
  const train = option("metro", 60, 350, { walkMeters: 200, crowd: ["MEDIUM"] }), quickCab = option("road", 40, 300, { walkMeters: 0 })
  assert(kinds(pick("wheelchair", train, quickCab)) === "road,metro", "a cab that is better on time, fare, walking and crowding does not remove the metro")
  const worse = option("metro", 65, 360, { walkMeters: 210, crowd: ["MEDIUM"] })
  assert(!pick("wheelchair", train, worse, quickCab).includes(worse), "a better metro route removes a worse metro route")
  const quieter = option("metro", 65, 360, { walkMeters: 210, crowd: ["LOW"] })
  assert(pick("wheelchair", train, quieter, quickCab).includes(quieter), "but not one that is less crowded")
  const dry = option("metro", 70, 355, { walkMeters: 200, crowd: ["MEDIUM"] }), wet = { ...train, severeSpots: 1 }
  assert(pick("wheelchair", wet, dry, quickCab).includes(dry), "in rain, a route that keeps out of a severe flood spot stays, up to 15 minutes later")
  assert(!pick("wheelchair", wet, { ...dry, minutes: 76 }, quickCab).some((c) => c.minutes === 76), "at 16 minutes later it goes")

  console.log("2️⃣ First place: metro or bus when it is quicker, or cheaper and not much slower...")
  assert(kinds(pick("wheelchair", option("metro", 75, 250), cab())) === "metro,road", "wheelchair: a cheaper metro 25 minutes slower than the cab is first")
  assert(kinds(pick("wheelchair", option("metro", 76, 250), cab())) === "road,metro", "at 26 minutes the cab is first")
  assert(kinds(pick("wheelchair", option("metro", 55, 450), cab())) === "road,metro", "a slower and dearer metro is never first, but stays on the list")
  assert(kinds(pick("wheelchair", option("metro", 70, 380), cab())) === "metro,road", "20 minutes more for Rs 20 less: a rupee for every extra minute is enough")
  assert(kinds(pick("wheelchair", option("metro", 70, 381), cab())) === "road,metro", "for Rs 19 less it is not worth it")
  assert(/a rupee or more for every extra minute/.test(describeOrder(OPTION_RULES.wheelchair, false)), "and the rider is told so")
  assert(kinds(pick("wheelchair", option("metro", 45, 450), cab())) === "metro,road", "a quicker metro is first even when it costs more")
  assert(kinds(pick("luggage", option("metro", 30, 150), cab())) === "metro,road", "luggage: a metro 20 minutes quicker than the auto is first")
  assert(kinds(pick("luggage", option("metro", 31, 150), cab())) === "road,metro", "at 19 minutes the auto is first")
  assert(kinds(pick("reduced_mobility", option("metro", 51, 100), cab())) === "road,metro", "reduced mobility: no metro that is slower than the auto goes first")
  assert(kinds(pick("comfort", option("bus", 45, 20), cab())) === "road,bus", "comfort: a bus is never first")
  assert(kinds(pick("comfort", option("metro", 60, 60), cab())) === "metro,road", "but a metro can be")

  console.log("3️⃣ A detour with no point...")
  const ride = option("road", 25, 200, { roadMeters: 7_100 })
  const detour = option("metro", 55, 260, { roadMeters: 8_800 })
  assert(kinds(pick("wheelchair", ride, detour)) === "road", "slower, dearer and 8.8 km by auto instead of 7.1 km: removed")
  assert(kinds(pick("wheelchair", ride, { ...detour, roadMeters: 6_000 })) === "road,metro", "with 6.0 km by auto it stays")
  assert(kinds(pick("wheelchair", ride, { ...detour, fare: 190 })).includes("metro"), "a cheaper one stays")
  assert(kinds(pick("wheelchair", { ...ride, severeSpots: 1 }, detour)).includes("metro"), "and so does one that keeps out of a severe flood spot")

  console.log("   For riders who can use anything, a route that needs an auto anyway has to be better in something...")
  const byMetro = option("metro", 40, 60, { walkMeters: 300 }), busAndAuto = option("bus", 60, 160, { walkMeters: 300, roadMeters: 5_000 })
  assert(kinds(pick("standard", byMetro, busAndAuto)) === "metro", "standard: a bus with an auto that the metro beats in everything goes")
  assert(kinds(pick("standard", byMetro, { ...busAndAuto, walkMeters: 299 })).includes("bus"), "with less walking it stays")
  assert(kinds(pick("standard", byMetro, { ...busAndAuto, roadMeters: 0 })).includes("bus"), "and so does a bus without an auto: it is another way to go")
  assert(kinds(pick("senior", byMetro, busAndAuto)).includes("bus"), "for a senior the bus stays too")
  const both = option("bus+metro", 60, 80, { walkMeters: 400 })
  assert(kinds(pick("standard", byMetro, both)) === "metro", "a bus and a metro where the metro alone is better in everything: goes")
  assert(kinds(pick("standard", { ...byMetro, roadMeters: 2_000 }, both)).includes("bus+metro"), "but not when the better one needs an auto")

  console.log("   Why the first is first...")
  const why = (profile: RoutingProfile, ...all: Candidate[]) => explainPlace(pick(profile, ...all), OPTION_RULES[profile], profile === "standard" ? "Standard" : profile)
  assert(why("standard", option("bus", 48, 27, { crowd: ["HIGH"] }), option("metro", 43, 60), cab(43, 188)) === "Listed first because it is Rs 33 cheaper than the metro, for 5 min more.", why("standard", option("bus", 48, 27, { crowd: ["HIGH"] }), option("metro", 43, 60), cab(43, 188)))
  assert(/route without an auto first when it takes at most 25 min longer/.test(why("standard", option("bus", 60, 40), cab(50, 60))), "standard: only an auto is quicker, so the rule itself is the reason")
  assert(/quickest option, and it needs no auto/.test(why("standard", option("metro", 30, 60), cab(45, 200))), "standard: the quickest of all")
  assert(why("wheelchair", option("metro", 60, 250), cab(50, 400)) === "Listed first because it is Rs 150 cheaper than the ride by road, for 10 min more.", why("wheelchair", option("metro", 60, 250), cab(50, 400)))
  assert(why("wheelchair", option("metro", 60, 395), cab(50, 400)) === "Listed first because the metro saves only Rs 5 and takes 10 min longer.", why("wheelchair", option("metro", 60, 395), cab(50, 400)))
  assert(why("comfort", option("metro", 33, 181, { changes: 2, roadMeters: 1_400, walkMeters: 0 }), option("metro", 33, 96, { changes: 1, roadMeters: 200, walkMeters: 146 }), cab(56, 335)).includes("Rs 239 cheaper"), "comfort: a two-minute walk instead of getting off early for a cab of Rs 85")

  console.log("   A bus for a trip that is a short walk...")
  const nearby = option("walk", 3, 0, { walkMeters: 200 })
  assert(kinds(pick("standard", nearby, option("bus", 12, 10, { walkMeters: 120 }))) === "walk", "200 m: no bus")
  assert(kinds(pick("standard", nearby, option("metro", 15, 130, { walkMeters: 0, roadMeters: 900 }))) === "walk", "and no auto to a station")
  assert(kinds(pick("standard", option("walk", 15, 0, { walkMeters: 1_100 }), option("bus", 19, 10, { walkMeters: 700 }))) === "walk,bus", "a bus that spares 400 m of walking is offered")

  console.log("4️⃣ How full the train is...")
  const full = (percent: number, seatLikely = false) => option("metro", 40, 100, { fullest: percent, seatLikely, crowd: [percent >= 74 ? "HIGH" : percent >= 40 ? "MEDIUM" : "LOW"] })
  assert(kinds(pick("stroller", full(59), cab())) === "metro,road", "stroller: a train 59% full can lead")
  assert(kinds(pick("stroller", full(60), cab())) === "road,metro", "60% cannot")
  assert(kinds(pick("pregnant", full(65, true), cab())) === "metro,road", "pregnant: 65% full with a likely seat can lead")
  assert(kinds(pick("pregnant", full(65), cab())) === "road,metro", "65% full without one cannot")
  assert(kinds(pick("stroller", { ...full(50), fullest: undefined }, cab())) === "metro,road", "a train without real numbers counts as half full")
  assert(kinds(pick("senior", full(81), cab(), option("bus", 70, 20))) === "bus,road,metro", "a packed train is last for a senior")
  assert(kinds(pick("stroller", full(81), cab())) === "road", "and missing for a stroller")
  assert(kinds(pick("standard", { ...full(81), minutes: 38, fare: 40 }, cab())) === "metro,road", "a standard rider decides for themself")

  console.log("5️⃣ Cheapest, fastest and standard...")
  const fares = pick("cheapest", option("bus", 86, 30), option("metro", 34, 35), option("bus+metro", 33, 38))
  assert(fares.map((c) => c.fare).join() === "30,35", `cheapest: a dearer route is listed only when it saves 5 minutes (${fares.map((c) => c.fare)})`)
  const speeds = pick("fastest", option("road", 34.3, 290), option("metro", 34.4, 35), option("bus", 60, 20))
  assert(speeds.map((c) => c.fare).join() === "35,290,20", `fastest: by minutes, and in the same minute by fare (${speeds.map((c) => c.fare)})`)
  // One trip as the planner finds it: the same metro ride with an auto at both ends, at one end and on foot; the metro from
  // another station; the bus; and the ride by road.
  const trip = [
    option("metro", 38, 132, { stops: "SB", roadMeters: 700, walkMeters: 0 }), option("metro", 40, 96, { stops: "SB", roadMeters: 400, walkMeters: 264 }),
    option("metro", 44.4, 60, { stops: "SB", walkMeters: 646 }), option("metro", 45, 124, { stops: "BTM", roadMeters: 3_600, walkMeters: 0 }),
    option("bus", 48.6, 27, { walkMeters: 866 }), option("road", 46, 203, { roadMeters: 11_300, walkMeters: 0 }),
  ]
  const fareOf = (list: Candidate[]) => list.map((c) => c.fare).join()
  assert(fareOf(pick("fastest", ...trip)) === "132,96,60,203", `fastest: every further option is cheaper than the one before, and the ride by road is always there (${fareOf(pick("fastest", ...trip))})`)
  assert(fareOf(pick("cheapest", ...trip)) === "27,60,132", `cheapest: every further option saves 5 of the minutes the cards show (${fareOf(pick("cheapest", ...trip))})`)
  assert(pick("standard", ...trip).length === 6, `standard: an auto or a walk to the same train is a choice of its own (${fareOf(pick("standard", ...trip))})`)
  assert(pick("senior", ...trip).filter((c) => c.route.segments[0].from.name.startsWith("SB")).length === 1, "for a senior, who sees four options, it is one")
  assert(fareOf(pick("cheapest", option("bus", 108, 55), option("bus+metro", 60, 58), option("metro", 35, 60))) === "55,60", "cheapest: no step that Rs 2 more would make far better")
  assert(fareOf(pick("fastest", option("metro", 40, 60), option("bus", 200, 20))) === "60", "fastest: nothing far slower, however cheap")
  const wetTrain = option("metro", 30, 100, { severeSpots: 2 }), dryTrain = option("metro", 40, 120), wetBus = option("bus", 60, 20, { severeSpots: 2 })
  assert(fareOf(pick("fastest", wetTrain, dryTrain, wetBus)) === "100,120,20", `fastest: in rain, the quickest way past the fewest flooding spots is listed too (${fareOf(pick("fastest", wetTrain, dryTrain, wetBus))})`)
  assert(fareOf(pick("cheapest", wetBus, option("metro", 58, 45), option("metro", 57, 90))) === "20,45", "and so is the cheapest one")
  assert(fareOf(pick("fastest", { ...wetTrain, severeSpots: 0 }, dryTrain)) === "100", "in dry weather a slower and dearer one is not")
  assert(kinds(pick("standard", option("bus", 74, 20), option("road", 49, 400))) === "bus,road", "standard: a route without an auto within 25 minutes of the quickest is first")
  assert(kinds(pick("standard", option("bus", 90, 20), option("metro", 60, 150, { roadMeters: 4_000 }), option("road", 49, 400))) === "metro,bus,road", "beyond that, the usual rule")
  const many = Array.from({ length: 14 }, (_, i) => option("metro", 40 + i, 60 - i))
  assert(pick("standard", ...many, cab()).length === 10 && pick("senior", ...many, cab()).length === 4 && pick("stroller", ...many, cab()).length === 3, "standard shows up to ten options, a senior four, a stroller three")
  assert(kinds(pick("senior", ...many, cab(), option("bus", 80, 15))).split(",").filter((k) => k !== "metro").sort().join() === "bus,road", "with the best of each kind among them")

  console.log("6️⃣ A walk that needs no ride...")
  const stroll = option("walk", 5, 0, { walkMeters: 260 }), hop = option("road", 2, 36, { roadMeters: 300, walkMeters: 0 })
  for (const profile of ["standard", "senior", "comfort"] as const) {
    assert(pick(profile, stroll, hop)[0] === (profile === "comfort" ? hop : stroll), `${profile}: a 260 m walk against an auto for 300 m`)
  }

  console.log("7️⃣ Always an answer, always the same one...")
  const slow = option("bus", 200, 20)
  assert(!pick("standard", slow, cab(40)).includes(slow), "a route far slower than the quickest is not listed")
  assert(pick("standard", option("bus", 84, 20), cab(40)).length === 2, "up to 45 minutes more is fine")
  const all = [option("metro", 60, 60), option("metro", 60, 60), option("bus", 60, 60), option("bus+metro", 62, 55, { crowd: ["LOW", "MEDIUM"] }), cab(), option("metro", 66, 50, { lineChanges: 1 })]
  for (const profile of Object.keys(OPTION_RULES) as RoutingProfile[]) {
    for (const one of ["metro", "bus", "road", "walk"] as const) assert(pick(profile, option(one, 60, 60)).length === 1, `${profile}: one candidate (${one}) gives one option`)
    assert(pick(profile).length === 0, `${profile}: no candidate gives none`)
    const names = (list: Candidate[]) => list.map((c) => c.route.segments[0].from.name).join()
    const usual = names(pick(profile, ...all))
    const orders = Array.from({ length: 12 }, (_, turn) => names(pick(profile, ...[...all.slice(turn % 6), ...all.slice(0, turn % 6)].sort(() => (turn > 5 ? -1 : 0)))))
    assert(orders.every((o) => o === usual), `${profile}: the order they are found in does not matter (${usual} | ${orders.find((o) => o !== usual)})`)
  }
  assert(pick("wheelchair", option("metro", 50, 90, { stops: "X" }), option("metro", 55, 80, { stops: "X" }), cab()).length === 2, "the same trains with another first mile are one option")

  console.log("8️⃣ The score...")
  const c = option("bus+metro", 40, 60, { walkMeters: 250, changes: 2, lineChanges: 1, crowd: ["LOW", "MEDIUM"], seatLikely: false, stationPenalty: 2 })
  assert(Math.abs(optionScore(c, OPTION_RULES.senior) - (40 + 24 + 5 + 12 + 6 + 4 + 5 - 6 + 6)) < 1e-9, `senior: 40 min + Rs 60 at 2.5 + walk 5 + changes 12 + line 6 + crowd 4 + no seat 5 - bus 6 + stations 6 (${optionScore(c, OPTION_RULES.senior)})`)

  console.log("9️⃣ Several riders' rules in one, for a group...")
  const rules = (...profiles: RoutingProfile[]) => mergeOptionRules(profiles.map((profile) => OPTION_RULES[profile]))
  const bags = rules("wheelchair", "luggage")
  assert(bags.leadMinutes === -20 && bags.leadBelowFull === 60 && bags.packedTrain === "never" && bags.maxOptions === 4,
    "wheelchair and luggage: the metro first only 20 minutes quicker and under 60% full, no packed train, up to four options")
  assert(bags.rsPerMinute === 6 && bags.per100mWalk === 10 && bags.perChange === 8 && bags.perLineChange === 12 && bags.crowd.MEDIUM === 8 && bags.crowd.HIGH === 99,
    "and the highest points of the two for everything that is hard")
  const family = rules("senior", "stroller")
  assert(family.leadMinutes === 25 && family.leadBelowFull === 60 && family.packedTrain === "never" && family.noSeat === 5 && family.bus === 0, "senior and stroller: the stroller's 60%, the senior's seat")
  const trainAt = (fullest: number) => option("metro", 45, 100, { crowd: ["MEDIUM"], fullest, seatLikely: false })
  assert(kinds(pickOptions([trainAt(59), cab()], family)) === "metro,road" && kinds(pickOptions([trainAt(60), cab()], family)) === "road,metro", "a train that is 59% full goes first, one that is 60% full does not")
  assert(rules("pregnant", "pregnant").seatIsEnough === true && rules("pregnant", "senior").seatIsEnough === undefined, "a likely seat makes up for a full train only when it does for everyone")
  assert(rules("senior", "reduced_mobility").packedTrain === "last", "packed trains stay on the list, last, when nobody rules them out")

  console.log("🔟 Running late: the quickest option that keeps to the rider's own rules...")
  const late = (profile: RoutingProfile, ...all: Candidate[]) => pickOptions(all, inAHurry(OPTION_RULES[profile]))
  const slowMetro = option("metro", 42, 60, { fullest: 30 }), quickRide = cab(26, 200)
  assert(kinds(pick("stroller", slowMetro, quickRide)) === "metro,road" && kinds(late("stroller", slowMetro, quickRide)) === "road,metro", "a cheaper but slower metro is first on a normal day, and second when late")
  const tenQuicker = option("metro", 40, 150, { fullest: 30 })
  assert(kinds(pick("luggage", tenQuicker, cab())) === "road,metro" && kinds(late("luggage", tenQuicker, cab())) === "metro,road", "luggage: a metro 10 minutes quicker than the auto is first when late")
  const easy = option("metro", 45, 60, { fullest: 30 }), quick = option("metro", 38, 260, { fullest: 30, changes: 2, lineChanges: 1 })
  assert(late("wheelchair", easy, quick, cab())[0] === quick, "of two metro routes the quicker one, not the one with the better score")
  const packedTrain = option("metro", 30, 60, { crowd: ["HIGH"], fullest: 97 })
  assert(kinds(late("senior", packedTrain, cab(45, 200), option("bus", 60, 25))) === "road,bus,metro", "a packed train is still last, however quick it is")
  const fullTrain = option("metro", 30, 60, { crowd: ["MEDIUM"], fullest: 65 })
  assert(kinds(late("stroller", fullTrain, cab(45, 200))) === "road,metro", "and one that is too full to go first still does not")
  assert(kinds(late("comfort", option("bus", 20, 25), cab(45, 200))) === "road,bus", "comfort: a bus is never first, late or not")
  assert(late("reduced_mobility", packedTrain).length === 1, "and there is always an answer")
  assert(explainPlace(late("stroller", slowMetro, quickRide), inAHurry(OPTION_RULES.stroller), "Stroller") === "Listed first because it is the quickest option.", "the reason: it is the quickest")
  const beforeFull = explainPlace(late("stroller", fullTrain, cab(45, 200)), inAHurry(OPTION_RULES.stroller), "Stroller")
  assert(beforeFull === "Listed first because the quicker metro is too full to put it first: 65% full.", `or what is wrong with the quicker one ("${beforeFull}")`)
  const beforePacked = explainPlace(late("senior", packedTrain, cab(45, 200)), inAHurry(OPTION_RULES.senior), "Senior")
  assert(beforePacked === "Listed first because the quicker metro is very crowded at that time: 97% full.", `("${beforePacked}")`)

  console.log("🔎 A crowded bus is not blamed on the train it leads to...")
  const crowdedBus = option("bus+metro", 45, 40, { crowd: ["HIGH", "MEDIUM"], fullest: 64 }), crowdedMetro = option("bus+metro", 45, 40, { crowd: ["LOW", "HIGH"], fullest: 88 })
  for (const [name, route, usual, late] of [
    ["the bus is packed, its train is not", crowdedBus, "the bus is very crowded at that time", "the quicker bus is very crowded at that time"],
    ["the train is packed", crowdedMetro, "the metro is very crowded at that time: 88% full", "the quicker metro is very crowded at that time: 88% full"],
  ] as const) {
    const said = explainPlace([cab(50, 200), route], OPTION_RULES.senior, "Senior"), saidLate = explainPlace([cab(50, 200), route], inAHurry(OPTION_RULES.senior), "Senior")
    assert(said === `Listed first because ${usual}.`, `${name} ("${said}")`)
    assert(saidLate === `Listed first because ${late}.`, `${name}, running late ("${saidLate}")`)
  }
  assert(/^The quickest option is listed first, because you are running late/.test(describeOrder(inAHurry(OPTION_RULES.stroller), false)) && /less than 60% full/.test(describeOrder(inAHurry(OPTION_RULES.stroller), false)), "and the rules say so")

  console.log(failed === 0 ? `\n🎉 ALL ${passed} OPTION-RULE CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run()
