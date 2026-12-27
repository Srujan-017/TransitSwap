import { planTrip, describeLegs } from "./tripPlanner"
import { extractRouteFeatures } from "./ml/featureExtractor"
import { chooseWeights, trainFromRules, type ChoiceSample } from "./ml/logisticRegression"
import { getProfileWeights, scoreCandidates } from "./ml/mlPreferenceService"
import type { EnrichedRoute } from "../types/intelligence"
import type { MultimodalRequest } from "../types/multimodal"

/**
 * The learning lab (judge-demo plan, phase 6): a simulated rider — a "persona" — makes route choices on real
 * TransitSwap plans, and TransitDNA's pairwise logistic regression learns from them exactly as it does for a real rider
 * (chosen route ≻ each skipped route, Joachims 2002). Everything happens in memory: nothing is stored, no real user is
 * touched (the data source is DEMO_SYNTHETIC_DATA). The result shows the weights after every choice and how the same
 * probe trip is ranked before and after learning.
 */

export type PersonaId = "cost_saver" | "time_saver" | "comfort_first"

const CROWD_RANK: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }

export const PERSONAS: Record<PersonaId, { label: string; description: string; pick: (routes: EnrichedRoute[]) => EnrichedRoute }> = {
  cost_saver: {
    label: "Cost-saver",
    description: "always takes the cheapest option",
    pick: (routes) => [...routes].sort((a, b) => a.totalFare - b.totalFare || a.totalDurationSeconds - b.totalDurationSeconds)[0],
  },
  time_saver: {
    label: "Time-saver",
    description: "always takes the quickest option",
    pick: (routes) => [...routes].sort((a, b) => a.totalDurationSeconds - b.totalDurationSeconds || a.totalFare - b.totalFare)[0],
  },
  comfort_first: {
    label: "Comfort-first",
    description: "takes the least crowded option, then the fewest changes, then the least walking",
    pick: (routes) => [...routes].sort((a, b) =>
      (CROWD_RANK[a.crowd?.level ?? "LOW"] - CROWD_RANK[b.crowd?.level ?? "LOW"]) || a.transferCount - b.transferCount ||
      a.totalWalkingMeters - b.totalWalkingMeters || a.totalDurationSeconds - b.totalDurationSeconds)[0],
  },
}

const P = (name: string, latitude: number, longitude: number) => ({ name, latitude, longitude })
// Real Bengaluru trips the persona "takes" one after another (times alternate morning / afternoon).
const TRIPS: Array<{ label: string; origin: ReturnType<typeof P>; destination: ReturnType<typeof P> }> = [
  { label: "Indiranagar → Jayanagar", origin: P("Indiranagar", 12.9784, 77.6408), destination: P("Jayanagar", 12.9293, 77.583) },
  { label: "Hebbal → Electronic City", origin: P("Hebbal", 13.0358, 77.597), destination: P("Electronic City", 12.8452, 77.6602) },
  { label: "Kengeri → MG Road", origin: P("Kengeri", 12.9077, 77.4826), destination: P("MG Road", 12.9756, 77.6068) },
  { label: "Yelahanka → Koramangala", origin: P("Yelahanka", 13.1007, 77.5963), destination: P("Koramangala", 12.9352, 77.6245) },
  { label: "Banashankari → Majestic", origin: P("Banashankari", 12.9255, 77.5468), destination: P("Majestic", 12.9767, 77.5713) },
  { label: "Whitefield → Indiranagar", origin: P("Whitefield", 12.9698, 77.75), destination: P("Indiranagar", 12.9784, 77.6408) },
]
export const PROBE_TRIP = { label: "Don Bosco Institute of Technology → Majestic", origin: P("Don Bosco Institute of Technology", 12.88226, 77.44494), destination: P("Majestic", 12.9767, 77.5713) }

export interface LearningStep {
  step: number
  trip: string
  chosen: string[]
  alternatives: number
  weights: Record<string, number>
}

export interface LearningLabResult {
  persona: PersonaId
  label: string
  description: string
  steps: LearningStep[]
  defaultWeights: Record<string, number>
  learnedWeights: Record<string, number>
  probe: { trip: string; before: { legs: string[]; order: string[][] }; after: { legs: string[]; order: string[][] } }
  /** How many of the trips planned here are put in another order by the learned weights. */
  reordered?: { trips: number; of: number }
  /** The test a real rider's weights must pass before they are used: past choices predicted, on choices left out of training. */
  check?: { usesLearned: boolean; learnedCorrect: number; rulesCorrect: number; choices: number }
  note: string
}

async function candidatesFor(trip: { origin: MultimodalRequest["origin"]; destination: MultimodalRequest["destination"] }, departureTime: string): Promise<EnrichedRoute[]> {
  const plan = await planTrip({ origin: trip.origin, destination: trip.destination, profile: "standard", departureTime, weather: "clear" }, { skipWeatherEffect: true })
  return plan.rankedRoutes
}

const round = (w: Record<string, number>) => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Math.round(v * 1000) / 1000]))

/** Runs fn over items, at most `limit` at a time, keeping the order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

// Trips planned at the same time. One after another, the nine plans took about 50 s on the live server — too long to
// wait for in a demonstration; a few at a time keeps within what the free road router allows.
const PLANS_AT_ONCE = 4

export async function runLearningLab(persona: PersonaId, steps = 8, day = "2026-12-07"): Promise<LearningLabResult> {
  const who = PERSONAS[persona]
  const samples: ChoiceSample[] = []
  const out: LearningStep[] = []
  let model = trainFromRules([])
  // Every step's trip and the probe trip are planned first; the rider then "chooses" step by step, as before.
  const stepTrips = Array.from({ length: steps }, (_, i) => ({ trip: TRIPS[i % TRIPS.length], departureTime: `${day}T${i % 2 === 0 ? "08:45" : "14:30"}` }))
  const planned = await mapLimit([...stepTrips, { trip: PROBE_TRIP, departureTime: `${day}T08:45` }], PLANS_AT_ONCE, (job) => candidatesFor(job.trip, job.departureTime))
  const probeRoutes = planned[steps]
  for (let i = 0; i < steps; i++) {
    const trip = stepTrips[i].trip
    const routes = planned[i]
    if (routes.length < 2) continue
    const chosen = who.pick(routes)
    const chosenVector = extractRouteFeatures(chosen, routes).featureArray
    for (const other of routes) {
      if (other.id === chosen.id) continue
      const otherVector = extractRouteFeatures(other, routes).featureArray
      // As for a real rider: chosen ≻ skipped (label 1) and its mirror (label 0).
      samples.push({ deltaX: chosenVector.map((v, k) => v - otherVector[k]), label: 1, choiceId: `${i}` })
      samples.push({ deltaX: otherVector.map((v, k) => v - chosenVector[k]), label: 0, choiceId: `${i}` })
    }
    model = trainFromRules(samples)
    out.push({ step: out.length + 1, trip: trip.label, chosen: describeLegs(chosen), alternatives: routes.length - 1, weights: round(model.getWeightsObject() as unknown as Record<string, number>) })
  }
  const defaults = getProfileWeights("standard") as unknown as Record<string, number>
  const learned = model.getWeightsObject() as unknown as Record<string, number>
  const orderOf = (routes: EnrichedRoute[], weights: Record<string, number>) => scoreCandidates(routes, weights).sort((a, b) => b.score - a.score).map((s) => describeLegs(s.route))
  const before = orderOf(probeRoutes, defaults)
  const after = orderOf(probeRoutes, learned)
  const trips = planned.filter((routes) => routes.length > 1)
  const changed = trips.filter((routes) => JSON.stringify(orderOf(routes, defaults)) !== JSON.stringify(orderOf(routes, learned))).length
  const { usesLearned, learnedCorrect, rulesCorrect } = chooseWeights(samples)
  return {
    persona, label: who.label, description: who.description, steps: out,
    defaultWeights: round(defaults), learnedWeights: round(learned),
    probe: { trip: PROBE_TRIP.label, before: { legs: before[0] ?? [], order: before }, after: { legs: after[0] ?? [], order: after } },
    reordered: { trips: changed, of: trips.length },
    check: { usesLearned, learnedCorrect, rulesCorrect, choices: out.length },
    note: "In-memory demonstration (DEMO_SYNTHETIC_DATA): a simulated rider's choices train TransitDNA exactly as a real rider's would; nothing is stored.",
  }
}
