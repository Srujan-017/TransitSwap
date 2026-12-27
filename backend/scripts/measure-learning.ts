/**
 * How well TransitDNA predicts simulated riders after 3 to 40 choices (upgrade plan, task 16): the rules alone, the earlier
 * model, and the model that starts from the rules. Simulated riders, not people.
 *   node node_modules/ts-node/dist/bin.js --transpile-only scripts/measure-learning.ts [--write]
 */
import fs from "fs"
import path from "path"
import { chooseWeights, PairwiseLogisticRegression, RULE_WEIGHTS, type ChoiceSample } from "../src/services/ml/logisticRegression"
import { createSeededRandom, seededGaussianNoise } from "../src/services/ml/seededRandom"

/**
 * What each kind of rider really cares about: time, cost, walking, reliability, accessibility, crowd, weather, connection risk, changes.
 * "near" are the riders the change was planned with: the rules, bent towards one thing. "far" was added when it was built, to see
 * whether the answer depends on the riders. It does, so both are published.
 */
const RIDERS: Array<{ name: string; group: "near" | "far"; weights: number[] }> = [
  { name: "Like the rules", group: "near", weights: RULE_WEIGHTS },
  { name: "Cost first", group: "near", weights: [0.15, 0.55, 0.15, 0.1, 0.1, 0.05, 0.05, 0.1, 0.1] },
  { name: "Time first", group: "near", weights: [0.6, 0.05, 0.1, 0.25, 0.1, 0.05, 0.05, 0.2, 0.1] },
  { name: "Comfort first", group: "near", weights: [0.1, 0.05, 0.4, 0.15, 0.2, 0.3, 0.1, 0.1, 0.3] },
  { name: "Only cost matters", group: "far", weights: [0.1, 0.9, 0.1, 0.1, 0.05, 0.05, 0.05, 0.05, 0.05] },
  { name: "Only time matters", group: "far", weights: [0.9, 0.05, 0.1, 0.25, 0.05, 0.05, 0.05, 0.15, 0.05] },
  { name: "Only walking and access matter", group: "far", weights: [0.1, 0.05, 0.7, 0.1, 0.5, 0.1, 0.1, 0.05, 0.15] },
  { name: "Only crowds and changes matter", group: "far", weights: [0.1, 0.05, 0.2, 0.1, 0.05, 0.7, 0.2, 0.1, 0.4] },
]
const CHOICES = [3, 5, 8, 12, 20, 40]
const ROUTES = 3
const REPEATS = 40
const TEST_TRIPS = 120
/** How consistent a rider is: with 8, the better of two routes is taken most of the time, not always. */
const CONSISTENCY = 8

const dot = (w: number[], x: number[]) => w.reduce((sum, v, i) => sum + v * x[i], 0)
const best = (scores: number[]) => scores.indexOf(Math.max(...scores))
const percent = (right: number, all: number) => Number(((100 * right) / all).toFixed(1))

export function simulateRiders() {
  const tally = new Map<string, { rules: number; earlier: number; anchored: number; all: number }>()
  RIDERS.forEach((rider, r) => {
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const rand = createSeededRandom(1000 * (r + 1) + repeat)
      const routes = () => Array.from({ length: ROUTES }, () => Array.from({ length: 9 }, () => rand()))
      const mood = () => -Math.log(-Math.log(Math.max(1e-9, rand())))
      const past = Array.from({ length: Math.max(...CHOICES) }, () => {
        const options = routes()
        return { options, picked: best(options.map((x) => CONSISTENCY * dot(rider.weights, x) + mood())) }
      })
      const future = Array.from({ length: TEST_TRIPS }, () => {
        const options = routes()
        return { options, right: best(options.map((x) => dot(rider.weights, x))) }
      })
      for (const n of CHOICES) {
        const samples: ChoiceSample[] = past.slice(0, n).flatMap(({ options, picked }, c) => options.flatMap((x, i) => {
          if (i === picked) return []
          const deltaX = options[picked].map((v, k) => v - x[k])
          return [{ deltaX, label: 1, choiceId: `${c}` }, { deltaX: deltaX.map((v) => -v), label: 0, choiceId: `${c}` }]
        }))
        const earlier = new PairwiseLogisticRegression()
        earlier.train(samples)
        const right = (w: number[]) => future.filter((trip) => best(trip.options.map((x) => dot(w, x))) === trip.right).length
        const key = `${rider.name}|${n}`
        const t = tally.get(key) ?? { rules: 0, earlier: 0, anchored: 0, all: 0 }
        t.rules += right(RULE_WEIGHTS)
        t.earlier += right(earlier.getWeightsArray())
        t.anchored += right(chooseWeights(samples).weights)
        t.all += TEST_TRIPS
        tally.set(key, t)
      }
    }
  })
  const row = (keys: string[]) => {
    const sum = keys.map((k) => tally.get(k)!).reduce((a, b) => ({ rules: a.rules + b.rules, earlier: a.earlier + b.earlier, anchored: a.anchored + b.anchored, all: a.all + b.all }))
    return { rules: percent(sum.rules, sum.all), earlier: percent(sum.earlier, sum.all), anchored: percent(sum.anchored, sum.all) }
  }
  const average = (group: "near" | "far") => CHOICES.map((choices) => ({ choices, ...row(RIDERS.filter((r) => r.group === group).map((r) => `${r.name}|${choices}`)) }))
  return {
    near: average("near"),
    far: average("far"),
    riders: RIDERS.map(({ name, group }) => ({ name, group, after: CHOICES.map((choices) => ({ choices, ...row([`${name}|${choices}`]) })) })),
  }
}

if (require.main === module) {
  const study = simulateRiders()
  console.table(study.near)
  console.table(study.far)
  for (const r of study.riders) console.log(r.name, r.after.map((a) => `${a.choices}: ${a.rules}/${a.earlier}/${a.anchored}`).join("  "))
  if (process.argv.includes("--write")) {
    const file = path.join(__dirname, "../../src/data/learningStudy.json")
    fs.writeFileSync(file, `${JSON.stringify({ note: "Simulated riders, not people. Percent of new trips where the rider's own best route is put first. Written by backend/scripts/measure-learning.ts.", simulatedRiders: RIDERS.length * REPEATS, routesPerChoice: ROUTES, ...study }, null, 1)}\n`)
    console.log("written", file)
  }
}
