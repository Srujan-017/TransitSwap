process.env.WEATHER_SOURCE = "clear"
import mongoose from "mongoose"
import { runLearningLab } from "../services/learningLabService"
import { explainFirst, scoreCandidates } from "../services/ml/mlPreferenceService"
import { planTrip } from "../services/tripPlanner"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"
import type { NormalizedRoute } from "../types/routing"

/**
 * Judge-demo plan, phase 6 — learning made visible. The score of every route is explained feature by feature, the
 * first route says why it beat the second, and the learning lab shows a simulated rider's choices moving TransitDNA's
 * weights and re-ranking a probe trip — all in memory.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}
const offline: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const d = haversine(origin.latitude, origin.longitude, destination.latitude, destination.longitude) * 1.3
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 7), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as unknown as NormalizedRoute[]
  },
}

async function run() {
  console.log("🧪 Running learning-visibility tests (phase 6)...\n")
  setMultimodalRoadLegProviderForTesting(offline)

  console.log("1️⃣ Every ranked route explains its score...")
  const plan = await planTrip({ origin: { name: "DBIT", latitude: 12.88226, longitude: 77.44494 }, destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 }, profile: "standard", departureTime: "2026-12-07T08:45", weather: "clear" })
  const first = plan.rankedRoutes[0]
  assert((first.scoreBreakdown?.length ?? 0) === 9, "nine feature contributions")
  assert(first.scoreBreakdown!.every((c) => Math.abs(c.contribution - c.weight * c.value) < 0.002), "contribution = weight x value")
  assert(plan.rankedRoutes.every((r) => typeof r.defaultRank === "number" && r.defaultRank >= 1), "every route has its default rank")
  assert((first.whyFirst?.length ?? 0) >= 1 && first.whyFirst!.every((w) => /weighs \d\.\d\d for this profile|^Listed first/.test(w)), `the first route says why it beat the second (${first.whyFirst?.[0]})`)
  assert(plan.rankedRoutes.slice(1).every((r) => !r.whyFirst), "only the first route carries the explanation")
  const scored = scoreCandidates(plan.rankedRoutes, { cost: 2, time: 0.01, walking: 0.01, reliability: 0.01, accessibility: 0.01, crowd: 0.01, weather: 0.01, connectionRisk: 0.01, transfers: 0.01 })
  const cheapest = [...plan.rankedRoutes].sort((a, b) => a.totalFare - b.totalFare)[0]
  assert(scored.sort((a, b) => b.score - a.score)[0].route.id === cheapest.id, "weights that value only cost put the cheapest route first")
  assert(explainFirst(first, plan.rankedRoutes[1], true).every((w) => /for you\.$/.test(w)), "personalised wording says 'for you'")
  console.log("   ✅ breakdown\n")

  console.log("2️⃣ The learning lab: a simulated rider's choices move the weights...")
  const readyBefore = mongoose.connection.readyState
  const cost = await runLearningLab("cost_saver", 8)
  assert(cost.steps.length >= 6, `the cost-saver made ${cost.steps.length} choices`)
  assert(cost.learnedWeights.cost > cost.defaultWeights.cost, `cost weight rises (${cost.defaultWeights.cost} -> ${cost.learnedWeights.cost})`)
  const strongest = (w: Record<string, number>) => Object.entries(w).sort((a, b) => b[1] - a[1])[0][0]
  assert(strongest(cost.learnedWeights) === "cost", `cost becomes the cost-saver's strongest weight (${JSON.stringify(cost.learnedWeights)})`)
  assert(cost.probe.after.legs.some((l) => l.startsWith("Bus")) && !cost.probe.before.legs.some((l) => l.startsWith("Bus")), "after learning, the cost-saver's probe trip is topped by the cheap bus")
  assert(cost.probe.after.order.length >= 2 && cost.probe.before.order.length === cost.probe.after.order.length, "the probe trip is ranked before and after")
  const time = await runLearningLab("time_saver", 8)
  assert(time.learnedWeights.time > time.defaultWeights.time && time.learnedWeights.time > time.learnedWeights.cost, `the time-saver learns to value time over cost (${time.learnedWeights.time} vs ${time.learnedWeights.cost})`)
  assert(JSON.stringify(cost.probe.after.legs) !== JSON.stringify(time.probe.after.legs), "different riders end up with different top routes for the same probe trip")
  assert(mongoose.connection.readyState === readyBefore && /nothing is stored/.test(cost.note), "nothing is stored")
  console.log(`   ✅ cost weight ${cost.defaultWeights.cost} -> ${cost.learnedWeights.cost}; time weight ${time.defaultWeights.time} -> ${time.learnedWeights.time}\n`)

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} LEARNING-VISIBILITY TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
