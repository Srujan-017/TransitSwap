import { extractRouteFeatures } from "../services/ml/featureExtractor"
import { PairwiseLogisticRegression, type LogisticModelWeights } from "../services/ml/logisticRegression"
import { matchPercent, mlPreferenceService, scoreCandidates } from "../services/ml/mlPreferenceService"
import type { UserPreferences } from "../types"
import type { EnrichedRoute } from "../types/intelligence"

// Bug fix — this file used bare console.assert, which logs a failure
// message but never sets a failing exit code (Node's console.assert never
// throws or touches process.exitCode). That let every assertion below be
// silently false while `npm test` still reported this file as a pass.
// Replaced with the same counted assert()+process.exit(1) pattern every
// other test file in this suite already uses.
let passed = 0
let failed = 0

function assert(condition: boolean, msg: string) {
  if (condition) {
    passed++
  } else {
    failed++
    console.error(`   ❌ FAILED: ${msg}`)
  }
}

function createMockRoute(
  id: string,
  duration: number,
  fare: number,
  walking: number,
  reliability: number,
): EnrichedRoute {
  return {
    id,
    label: "FASTEST",
    labelDisplay: "Fastest",
    labelColor: "emerald",
    segments: [
      {
        id: "s1",
        mode: "metro",
        from: { name: "Station A", latitude: 19.1, longitude: 72.8 },
        to: { name: "Station B", latitude: 19.2, longitude: 72.9 },
        distanceMeters: 5000,
        durationSeconds: duration,
        estimatedFare: fare,
        instruction: "Take Metro Line 1",
        geometry: { type: "LineString", coordinates: [] },
      },
    ],
    totalDistanceMeters: 5000,
    totalDurationSeconds: duration,
    totalWalkingMeters: walking,
    totalFare: fare,
    transferCount: 0,
    modes: ["metro"],
    summary: "Mock Route",
    isDemoData: true,
    reliability: {
      score: reliability,
      level: reliability >= 80 ? "HIGH" : "MEDIUM",
      summary: "Good reliability",
      delayVarianceMinutes: 2,
      factors: [],
    },
  }
}

async function runUnitTests() {
  console.log("🧪 Running Pairwise Logistic Regression ML Unit Tests...\n")

  // Test 1: Feature Extraction & Normalization
  console.log("1️⃣ Testing Feature Extraction & Normalization...")
  const routeA = createMockRoute("r1", 1800, 40, 500, 90) // 30 min, Rs 40, 500m walk, 90 rel
  const routeB = createMockRoute("r2", 2400, 20, 1000, 70) // 40 min, Rs 20, 1000m walk, 70 rel

  const featA = extractRouteFeatures(routeA, [routeA, routeB])
  const featB = extractRouteFeatures(routeB, [routeA, routeB])

  assert(featA.features.time === 1.0, "Route A should have optimal time norm (1.0)")
  assert(featB.features.time === 0.0, "Route B should have worst time norm (0.0)")
  assert(featA.features.cost === 0.0, "Route A should have worst cost norm (0.0)")
  assert(featB.features.cost === 1.0, "Route B should have optimal cost norm (1.0)")
  console.log("   ✅ Feature normalization passed.")

  // Test 2: Logistic Sigmoid Activation
  console.log("\n2️⃣ Testing Sigmoid Activation...")
  assert(Math.abs(PairwiseLogisticRegression.sigmoid(0) - 0.5) < 1e-5, "sigmoid(0) must equal 0.5")
  assert(PairwiseLogisticRegression.sigmoid(10) > 0.99, "sigmoid(10) must be ~1.0")
  assert(PairwiseLogisticRegression.sigmoid(-10) < 0.01, "sigmoid(-10) must be ~0.0")
  console.log("   ✅ Sigmoid activation passed.")

  // Test 3: Training Pairwise Logistic Regression Model
  console.log("\n3️⃣ Testing Gradient Descent Training on Synthetic Preference Pairs...")
  // Preference data: User consistently prefers lower cost (delta_cost > 0)
  const trainingData = [
    { deltaX: [-0.1, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0], label: 1 },
    { deltaX: [-0.2, 0.6, 0.1, 0.0, 0.0, 0.0, 0.0], label: 1 },
    { deltaX: [-0.1, 0.4, 0.0, 0.0, 0.0, 0.0, 0.0], label: 1 },
    { deltaX: [-0.3, 0.7, -0.1, 0.0, 0.0, 0.0, 0.0], label: 1 },
  ]

  const model = new PairwiseLogisticRegression()
  const initialCostWeight = model.getWeightsObject().cost

  const trainResult = model.train(trainingData)

  console.log("   Initial Cost Weight:", initialCostWeight)
  console.log("   Learned Cost Weight:", trainResult.weights.cost)
  console.log("   Pairwise Accuracy:  ", trainResult.pairwiseAccuracy + "%")
  console.log("   Final Loss:         ", trainResult.finalLoss)

  assert(trainResult.weights.cost > initialCostWeight, "Cost weight must increase after training on cost-preferring choices")
  assert(trainResult.pairwiseAccuracy === 100, "Pairwise accuracy on clean dataset must be 100%")
  console.log("   ✅ Model training & preference learning passed.")

  // Test 4: the "TransitDNA Match" on the card is a percentage of the best possible score. The weights do not add up to 1
  // (Standard's add up to 1.45), so score x 100 on its own showed guests a match above 100%.
  console.log("\n4️⃣ Testing the match shown on the card...")
  const best = createMockRoute("best", 1200, 20, 100, 95) // quickest, cheapest, least walking, most reliable
  const middle = createMockRoute("middle", 1500, 30, 400, 85)
  const worst = createMockRoute("worst", 3600, 80, 1500, 50)
  const likesMetro = { preferredMode: "metro" } as UserPreferences
  for (const profile of ["standard", "fastest", "cheapest", "comfort"]) {
    for (const preferences of [undefined, likesMetro]) {
      const { rankedRoutes } = await mlPreferenceService.rankRoutes(undefined, [worst, best, middle], profile, preferences)
      const shown = rankedRoutes.map((r) => r.transitDnaScore ?? -1)
      assert(rankedRoutes.map((r) => r.id).join() === "best,middle,worst", `${profile}: the order is still decided by the score`)
      assert(shown.every((s) => s >= 0 && s <= 100) && shown[0] > shown[1] && shown[1] > shown[2], `${profile}: matches are between 0 and 100%, best first (got ${shown.join(", ")})`)
    }
  }
  const learned: LogisticModelWeights = { time: 0.4, cost: 1.7, walking: 0.3, reliability: 0.2, accessibility: 0.1, crowd: -0.1, weather: 0.1, connectionRisk: 0.1, transfers: 0.1 }
  const shares = scoreCandidates([best, worst], learned).map(({ score }) => matchPercent(score, learned))
  assert(shares.every((s) => s >= 0 && s <= 100) && shares[0] > shares[1], `large and negative learned weights stay between 0 and 100% too (got ${shares.join(", ")})`)
  assert(matchPercent(1.45, { time: 0.25, cost: 0.15, walking: 0.2, reliability: 0.25, accessibility: 0.15, crowd: 0.1, weather: 0.1, connectionRisk: 0.15, transfers: 0.1 }) === 100, "a route that is best at everything is a 100% match")
  console.log("   ✅ Match percentage passed.")

  console.log("═══════════════════════════════════════════════════════")
  if (failed === 0) {
    console.log(`🎉 ALL ${passed} ML UNIT TESTS PASSED!`)
  } else {
    console.log(`⚠️  ${passed} PASSED, ${failed} FAILED`)
  }
  console.log("═══════════════════════════════════════════════════════\n")

  if (failed > 0) process.exit(1)
}

runUnitTests().catch((err) => {
  console.error("❌ Test failure:", err)
  process.exit(1)
})
