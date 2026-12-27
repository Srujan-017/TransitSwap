import request from "supertest"
import { app, registerTestUser, authHeader, ensureDbConnected } from "../helpers/testApp"
import { setMultimodalRoadLegProviderForTesting } from "../../services/multimodalService"
import { UserPreferenceModel } from "../../models/UserPreferenceModel"
import { PairwisePreference } from "../../models/PreferencePair"
import { mlPreferenceService } from "../../services/ml/mlPreferenceService"
import { planTrip } from "../../services/tripPlanner"

/**
 * Judge-demo plan, phases 6-7 — through the real API and database: the Demo Lab endpoints (coverage, learning lab;
 * auth required, nothing stored), the learning history in the ML status, and personalisation INSIDE an accessibility
 * profile's safe set (the rules choose the routes, the rider's learned weights only reorder them).
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

async function run() {
  console.log("🧪 Running API tests — Demo Lab and visible learning...\n")
  if (!(await ensureDbConnected())) {
    console.log("⚠️  SKIPPED — MONGODB_URI is not configured. This is an honest skip, not a pass.\n")
    return
  }
  setMultimodalRoadLegProviderForTesting({ async getRoute() { throw new Error("offline test provider") } })
  try {
    const user = await registerTestUser({ accessibilityProfile: "standard" })

    console.log("1️⃣ Demo Lab endpoints...")
    const coverage = await request(app).get("/api/demo/coverage").set(...authHeader(user.token))
    assert(coverage.status === 200 && coverage.body.data.localities === 221 && coverage.body.data.within1200m >= 219, "coverage: 221 localities, nearly all within 1.2 km")
    assert((await request(app).get("/api/demo/coverage")).status === 200, "coverage is open to guests (the Demo Lab needs no account)")
    const before = await UserPreferenceModel.countDocuments()
    const lab = await request(app).post("/api/demo/learning").set(...authHeader(user.token)).send({ persona: "cost_saver", steps: 6 })
    assert(lab.status === 200 && lab.body.data.learnedWeights.cost > lab.body.data.defaultWeights.cost, "learning lab: the cost-saver's cost weight rises")
    assert((await UserPreferenceModel.countDocuments()) === before, "learning lab stores nothing")
    assert((await request(app).post("/api/demo/learning").set(...authHeader(user.token)).send({ persona: "robot" })).status === 400, "an unknown persona is rejected")
    console.log("   ✅ endpoints\n")

    console.log("2️⃣ A personalised rider: history, and reordering inside the safe set...")
    const now = new Date()
    await UserPreferenceModel.create({
      userId: user.userId, isPersonalized: true, sampleCount: 12, trainAccuracy: 100, lastTrainedAt: now,
      weights: { time: 0.01, cost: 2.0, walking: 0.01, reliability: 0.05, accessibility: 0.05, crowd: 0.01, weather: 0.01, connectionRisk: 0.01, transfers: 0.01 },
      history: [
        { at: new Date(now.getTime() - 60000), sampleCount: 6, weights: { time: 0.2, cost: 0.9 }, trainAccuracy: 100 },
        { at: now, sampleCount: 12, weights: { time: 0.01, cost: 2.0 }, trainAccuracy: 100 },
      ],
    })
    const status = await mlPreferenceService.getModelStatus(user.userId, "standard")
    assert(status.isPersonalized && status.history?.length === 2 && status.history[1].weights.cost === 2, "ML status returns the learning history")
    const trip = { origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 }, destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }, departureTime: "2026-12-07T14:30", weather: "clear" as const }
    const rulesOnly = await planTrip({ ...trip, profile: "senior" })
    const personal = await planTrip({ ...trip, profile: "senior" }, { userId: user.userId })
    const ids = (p: typeof rulesOnly) => p.rankedRoutes.map((r) => `${r.totalFare}|${r.totalDurationSeconds}`).sort().join(",")
    assert(ids(rulesOnly) === ids(personal), "personalisation never adds or removes a route: same suitable set")
    if (personal.rankedRoutes.length > 1) {
      assert(personal.isPersonalized && /learned preferences/.test(personal.statusMessage), "the senior plan says the rules chose the routes and the learned weights ordered them")
      const cheapest = Math.min(...personal.rankedRoutes.map((r) => r.totalFare))
      assert(personal.rankedRoutes[0].totalFare === cheapest, "a rider who values cost gets the cheapest suitable route first")
      assert(personal.rankedRoutes.every((r) => typeof r.defaultRank === "number"), "each route keeps its rule-based rank for comparison")
    }
    await UserPreferenceModel.deleteMany({ userId: user.userId })
    console.log("   ✅ visible learning\n")

    console.log("3️⃣ A model trained before history existed shows its starting weights...")
    await UserPreferenceModel.create({
      userId: user.userId, isPersonalized: true, sampleCount: 9, trainAccuracy: 100, lastTrainedAt: new Date(),
      weights: { time: 0.6, cost: 0.01, walking: 0.8, reliability: 0.01, accessibility: 0.3, crowd: 0.1, weather: 0.1, connectionRisk: 0.01, transfers: 0.1 },
    })
    const noHistory = await mlPreferenceService.getModelStatus(user.userId, "standard")
    assert((noHistory.history ?? []).length === 0 && typeof noHistory.startingWeights?.time === "number", "no snapshots yet, but the starting weights are returned")
    await UserPreferenceModel.deleteMany({ userId: user.userId })
    console.log("   ✅ starting weights\n")

    console.log("4️⃣ When Standard's rule (not the score) puts bus and metro first, the reason says so...")
    // A rider whose model only values speed: at 06:30 an auto (24 km/h then) beats every bus/metro option on the score,
    // but Standard still lists bus and metro first. That is the rule's doing, and must not be credited to TransitDNA.
    await UserPreferenceModel.create({
      userId: user.userId, isPersonalized: true, sampleCount: 12, trainAccuracy: 100, lastTrainedAt: new Date(),
      weights: { time: 3.0, cost: 0.01, walking: 0.01, reliability: 0.01, accessibility: 0.01, crowd: 0.01, weather: 0.01, connectionRisk: 0.01, transfers: 0.01 },
    })
    const early = await planTrip({ ...trip, profile: "standard", departureTime: "2026-12-07T06:30" }, { userId: user.userId })
    const usesAuto = (r: (typeof early.rankedRoutes)[number]) => r.segments.some((s) => s.mode === "auto")
    const first = early.rankedRoutes[0]
    const autoScoredHigher = early.rankedRoutes.some((r) => usesAuto(r) && (r.transitDnaScore ?? 0) > (first?.transitDnaScore ?? 0))
    assert(Boolean(first) && !usesAuto(first), "Standard lists a bus/metro route first")
    assert(autoScoredHigher, "the speed-only model scored the auto higher (so the rule decided the order)")
    assert(/^Listed first because Standard/.test(first?.whyFirst?.[0] ?? ""), `the reason is Standard's rule (got ${first?.whyFirst?.[0]})`)
    assert(first?.defaultRank === undefined || first.defaultRank === 1, `no "TransitDNA moved it up" claim for a place the rule gave (defaultRank ${first?.defaultRank})`)
    await UserPreferenceModel.deleteMany({ userId: user.userId })
    console.log("   ✅ honest reasons\n")

    console.log("5️⃣ What was learned is used only when it predicts the rider better than the rules (upgrade plan, task 16)...")
    const keys = ["time", "cost", "walking", "reliability", "accessibility", "crowd", "weather", "connectionRisk", "transfers"]
    const features = Object.fromEntries(keys.map((k) => [k, 0.5]))
    const choose = async (from: number, to: number, delta: (i: number) => number[]) => {
      for (let i = from; i < to; i++) {
        await PairwisePreference.insertMany([1, 0].map((label) => ({
          userId: user.userId, originName: "A", destinationName: "B", chosenRouteId: `route-${i}`, rejectedRouteId: `other-${i}`,
          chosenFeatures: features, rejectedFeatures: features, deltaX: delta(i).map((v) => (label === 1 ? v : -v)), label, source: "USER_CHOICE",
        })))
      }
      await mlPreferenceService.trainUserModel(user.userId)
      return mlPreferenceService.getModelStatus(user.userId, "standard")
    }
    await PairwisePreference.deleteMany({ userId: user.userId })
    const like = (i: number) => [0.4, 0.1, 0.2, 0.2, 0, 0, 0, 0, i / 100]          // what the rules would pick too
    const cheap = (i: number) => [-0.6, 0.5, 0, -0.3, 0, 0, 0, 0, i / 100]         // cheaper but slower: the rules would not
    const three = await choose(0, 3, like)
    assert(!three.isPersonalized && three.choicesUntilPersonalized === 2 && /3 route choices so far, 2 more needed/.test(three.statusMessage), `three choices: two more needed (${three.statusMessage})`)
    const usual = await choose(3, 8, like)
    assert(!usual.isPersonalized && usual.choicesUntilPersonalized === 0 && /rules still predict your 8 choices/.test(usual.statusMessage), `a rider the rules predict keeps them, and is told why (${usual.statusMessage})`)
    assert(JSON.stringify(usual.weights) === JSON.stringify(three.weights), "with the rules' own weights")
    await PairwisePreference.deleteMany({ userId: user.userId })
    const saver = await choose(0, 12, cheap)
    assert(saver.isPersonalized && saver.weights.cost > usual.weights.cost, "a cheapest-first rider gets learned weights")
    const kept = await UserPreferenceModel.findOne({ userId: user.userId }).lean()
    assert(kept?.choices === 12 && (kept.learnedCorrect ?? 0) > (kept.rulesCorrect ?? 0) && saver.modelMetrics?.testAccuracy === Number(((100 * kept.learnedCorrect!) / 12).toFixed(1)), "and the test that decided it is kept")
    await PairwisePreference.deleteMany({ userId: user.userId })
    await UserPreferenceModel.deleteMany({ userId: user.userId })
    console.log("   ✅ used only when better\n")
  } finally {
    setMultimodalRoadLegProviderForTesting(null)
  }
  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} DEMO/LEARNING API TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
