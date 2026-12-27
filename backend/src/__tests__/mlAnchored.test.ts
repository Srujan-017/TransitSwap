process.env.WEATHER_SOURCE = "clear"
import { chooseWeights, PairwiseLogisticRegression, PRIOR_STRENGTH, RULE_WEIGHTS } from "../services/ml/logisticRegression"
import { mlEvaluationService } from "../services/ml/mlEvaluationService"
import { PERSONAS, runLearningLab, type PersonaId } from "../services/learningLabService"
import { setMultimodalRoadLegProviderForTesting, type RoadLegProvider } from "../services/multimodalService"

/** Upgrade plan, task 16: TransitDNA starts from the rules, and is used only when it predicts the rider better than they do. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}
const far = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]))
/** Choices of a rider who only looks at one feature: each has one skipped route. */
const choices = (n: number, delta: (i: number) => number[]) =>
  Array.from({ length: n }, (_, i) => { const d = delta(i); return [{ deltaX: d, label: 1, choiceId: `c${i}` }, { deltaX: d.map((v) => -v), label: 0, choiceId: `c${i}` }] }).flat()
const COST_ONLY = (i: number) => [-0.6, 0.5, 0, -0.3, 0, 0, 0, 0, (i % 3) / 30] // cheaper, but slower: the rules would refuse it
const AS_RULES = (i: number) => [0.4, 0.1, 0.2, 0.2, 0, 0, 0, 0, (i % 3) / 30]

const offline: RoadLegProvider = {
  async getRoute({ origin, destination, mode }) {
    const rad = Math.PI / 180, dLat = (destination.latitude - origin.latitude) * 111_320, dLng = (destination.longitude - origin.longitude) * 111_320 * Math.cos(origin.latitude * rad)
    const d = Math.hypot(dLat, dLng) * 1.3
    return [{ distanceMeters: d, durationSeconds: d / (mode === "walking" ? 1.3 : 7), geometry: { type: "LineString", coordinates: [[origin.longitude, origin.latitude], [destination.longitude, destination.latitude]] } }] as never
  },
}

async function run() {
  console.log("🧪 Running anchored learning tests...\n")
  console.log("1️⃣ Learned weights are pulled towards the rules...")
  assert(PRIOR_STRENGTH === 20, "the pull is as strong as 20 samples")
  const train = (samples: ReturnType<typeof choices>, strength: number) => {
    const model = new PairwiseLogisticRegression(undefined, undefined, undefined, undefined, { weights: RULE_WEIGHTS, strength })
    model.train(samples)
    return model.getWeightsArray()
  }
  const few = train(choices(3, COST_ONLY), PRIOR_STRENGTH), many = train(choices(60, COST_ONLY), PRIOR_STRENGTH)
  assert(far(few, RULE_WEIGHTS) < far(many, RULE_WEIGHTS), "a few choices move them a little, many choices move them more")
  assert(far(few, RULE_WEIGHTS) < far(train(choices(3, COST_ONLY), 0), RULE_WEIGHTS), "and less than without the pull")
  const old = new PairwiseLogisticRegression(), same = new PairwiseLogisticRegression([...RULE_WEIGHTS])
  old.train(choices(5, COST_ONLY)); same.train(choices(5, COST_ONLY))
  assert(JSON.stringify(old.getWeightsArray()) === JSON.stringify(same.getWeightsArray()), "without a prior, training is as it always was")

  console.log("2️⃣ They are used only when they predict the rider's own past choices better than the rules...")
  const cost = chooseWeights(choices(12, COST_ONLY))
  assert(cost.usesLearned && cost.learnedCorrect > cost.rulesCorrect && cost.weights[1] > RULE_WEIGHTS[1], `a cheapest-first rider gets learned weights (${cost.learnedCorrect} against ${cost.rulesCorrect} of 12)`)
  const usual = chooseWeights(choices(12, AS_RULES))
  assert(!usual.usesLearned && usual.rulesCorrect === 12 && JSON.stringify(usual.weights) === JSON.stringify(RULE_WEIGHTS), "a rider the rules already predict keeps the rules: a tie is not enough")
  const four = chooseWeights(choices(4, COST_ONLY))
  assert(!four.usesLearned && JSON.stringify(four.weights) === JSON.stringify(RULE_WEIGHTS), "four choices are too few to test, so the rules stay")
  assert(chooseWeights([]).usesLearned === false, "no choices: the rules")
  assert(JSON.stringify(chooseWeights(choices(12, COST_ONLY))) === JSON.stringify(cost), "the same choices always give the same answer")

  console.log("3️⃣ The benchmark...")
  const report = await mlEvaluationService.runMLEvaluation()
  assert(report.baselineRuleAccuracyPercent === 91.7 && report.mlPairwiseAccuracyPercent >= report.baselineRuleAccuracyPercent, `at least as good as the rules (${report.mlPairwiseAccuracyPercent}% against ${report.baselineRuleAccuracyPercent}%)`)
  assert(report.previousModelAccuracyPercent === 87.5, "and the earlier model's 87.5% is still reported")

  console.log("4️⃣ Simulated riders...")
  type Rows = Array<{ choices: number; rules: number; earlier: number; anchored: number }>
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { simulateRiders } = require("../../scripts/measure-learning") as { simulateRiders: () => { near: Rows; far: Rows; riders: unknown[] } }
  const study = simulateRiders()
  for (const [who, rows] of [["near the rules", study.near], ["far from the rules", study.far]] as const) {
    for (const row of rows) assert(row.anchored >= row.rules, `riders ${who}: after ${row.choices} choices, on average ${row.anchored}% against the rules' ${row.rules}%`)
  }
  assert(study.near.map((r) => r.choices).join() === "3,5,8,12,20,40", "3, 5, 8, 12, 20 and 40 choices")
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const shipped = require("../../../src/data/learningStudy.json")
  assert((["near", "far", "riders"] as const).every((part) => JSON.stringify(shipped[part]) === JSON.stringify(study[part])), "the Research page shows exactly these numbers")

  console.log("5️⃣ Every Learning Lab rider still changes the ranking within 8 choices...")
  setMultimodalRoadLegProviderForTesting(offline)
  for (const persona of Object.keys(PERSONAS) as PersonaId[]) {
    const lab = await runLearningLab(persona, 8)
    assert(lab.reordered!.trips > 0 && lab.reordered!.of >= 5, `${persona}: some of the same trips are ranked differently (${lab.reordered!.trips} of ${lab.reordered!.of})`)
    assert(lab.check!.usesLearned === lab.check!.learnedCorrect > lab.check!.rulesCorrect && lab.check!.choices === lab.steps.length, `${persona}: says whether a real rider would get these weights`)
  }

  console.log(failed === 0 ? `\n🎉 ALL ${passed} ANCHORED LEARNING CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
