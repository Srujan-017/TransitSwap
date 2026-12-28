import type { ScoreContribution } from "../../types/intelligence"
import mongoose from "mongoose"
import { oncePerPlan } from "../../utils/planScope"
import { PairwisePreference } from "../../models/PreferencePair"
import { UserPreferenceModel } from "../../models/UserPreferenceModel"
import { extractRouteFeatures, FEATURE_NAMES, type RouteFeatureVector } from "./featureExtractor"
import { chooseWeights, LogisticModelWeights, PairwiseLogisticRegression, type ChoiceSample } from "./logisticRegression"
import type { EnrichedRoute } from "../../types/intelligence"
import type { UserPreferences } from "../../types"
import { getPreferenceAdjustedWeights, calculatePreferenceAdjustment, PREFERRED_MODE_BONUS } from "../transitDnaService"

/** Choices needed before what was learned can be tested against the rules (see chooseWeights). */
const CHOICES_NEEDED = 5

export interface PairwiseDocInput {
  userId: string
  originName: string
  destinationName: string
  chosenRouteId: string
  rejectedRouteId: string
  chosenFeatures: RouteFeatureVector["features"]
  rejectedFeatures: RouteFeatureVector["features"]
  deltaX: number[]
  label: 0 | 1
  source: "USER_CHOICE" | "USER_FEEDBACK" | "DEMO_SYNTHETIC_DATA"
}

/**
 * Phase 8 fix — builds BOTH directions of each pairwise comparison:
 * {chosen - rejected, label: 1} AND its mirror {rejected - chosen, label: 0}.
 * Previously only the first was stored, so every real training sample had
 * label 1 — a single-class dataset on which a constant "always predict 1"
 * classifier trivially scores 100%, making the reported accuracy meaningless.
 * chosenRouteId/chosenFeatures always describe the real-world chosen route
 * regardless of which direction a given deltaX/label row represents, so the
 * ground truth stays legible; only deltaX and label flip for the mirror.
 * Pulled out as a pure, DB-free function so it can be unit tested directly.
 */
export function buildPairwiseDocs(
  userId: string,
  chosenRoute: EnrichedRoute,
  chosenVector: RouteFeatureVector,
  alternativeVectors: RouteFeatureVector[],
  source: "USER_CHOICE" | "USER_FEEDBACK" | "DEMO_SYNTHETIC_DATA",
): PairwiseDocInput[] {
  const docs: PairwiseDocInput[] = []

  for (const altVector of alternativeVectors) {
    const base = {
      userId,
      originName: chosenRoute.segments[0]?.from?.name ?? "Origin",
      destinationName: chosenRoute.segments[chosenRoute.segments.length - 1]?.to?.name ?? "Destination",
      chosenRouteId: chosenRoute.id,
      rejectedRouteId: altVector.routeId,
      chosenFeatures: chosenVector.features,
      rejectedFeatures: altVector.features,
      source,
    }

    const chosenMinusRejected = chosenVector.featureArray.map((val, idx) => val - altVector.featureArray[idx])
    const rejectedMinusChosen = chosenMinusRejected.map((val) => -val)

    docs.push({ ...base, deltaX: chosenMinusRejected, label: 1 })
    docs.push({ ...base, deltaX: rejectedMinusChosen, label: 0 })
  }

  return docs
}

export interface MLStatusResponse {
  isPersonalized: boolean
  sampleCount: number
  statusMessage: string
  weights: LogisticModelWeights
  /** Pairwise samples still needed before the personal model is used (one route choice gives several). */
  samplesUntilPersonalized?: number
  /** Route choices still needed before the learned weights can be tested against the rules. */
  choicesUntilPersonalized?: number
  /** How the learned weights moved, one snapshot per retraining (phase 6). */
  history?: Array<{ at: string; sampleCount: number; weights: Record<string, number>; trainAccuracy?: number; testAccuracy?: number }>
  /** The weights learning started from (the profile's defaults with the rider's stated preferences). */
  startingWeights?: Record<string, number>
  modelMetrics?: {
    trainAccuracy: number
    testAccuracy?: number
    logLoss?: number
    lastTrainedAt?: string
  }
}

const DEFAULT_WEIGHTS: LogisticModelWeights = {
  time: 0.25,
  cost: 0.15,
  walking: 0.20,
  reliability: 0.25,
  accessibility: 0.15,
  crowd: 0.10,
  weather: 0.10,
  connectionRisk: 0.15,
  transfers: 0.10,
}

// Phase 7 — connectionRisk and transfers added to every profile. Risk is
// weighted alongside reliability (same "will I actually get there" signal);
// transfers is weighted higher for profiles where physical transfer effort
// matters most (senior, pregnant, luggage, reduced_mobility) and lower for
// profiles that are indifferent to it (fastest, cheapest).
export function getProfileWeights(profile?: string): LogisticModelWeights {
  switch (profile) {
    case "wheelchair":
      return { accessibility: 0.50, walking: 0.20, reliability: 0.15, time: 0.05, cost: 0.05, crowd: 0.025, weather: 0.025, connectionRisk: 0.05, transfers: 0.05 }
    case "senior":
      return { walking: 0.30, reliability: 0.25, accessibility: 0.20, time: 0.10, cost: 0.05, crowd: 0.05, weather: 0.05, connectionRisk: 0.15, transfers: 0.15 }
    case "pregnant":
      return { walking: 0.35, crowd: 0.15, accessibility: 0.20, time: 0.10, reliability: 0.10, cost: 0.05, weather: 0.05, connectionRisk: 0.10, transfers: 0.15 }
    case "luggage":
      return { walking: 0.30, accessibility: 0.30, time: 0.10, cost: 0.05, reliability: 0.10, crowd: 0.05, weather: 0.10, connectionRisk: 0.05, transfers: 0.15 }
    case "reduced_mobility":
      return { accessibility: 0.35, walking: 0.30, reliability: 0.15, time: 0.10, cost: 0.05, crowd: 0.025, weather: 0.025, connectionRisk: 0.05, transfers: 0.15 }
    case "stroller":
      // Fix — crowd was previously 0.05, LOWER than the generic standard
      // profile's own 0.10, meaning selecting "stroller" made a route's
      // crowding matter *less* than selecting no profile at all. A parent
      // maneuvering a stroller genuinely cannot navigate a dense crowd the
      // way an unencumbered rider can, so this needs to be at least on par
      // with standard — raised to 0.12 (reduced weather/connectionRisk
      // slightly to compensate, both lower-priority axes for this profile).
      return { accessibility: 0.40, walking: 0.25, time: 0.10, cost: 0.05, reliability: 0.10, crowd: 0.12, weather: 0.03, connectionRisk: 0.03, transfers: 0.10 }
    case "fastest":
      return { time: 0.60, cost: 0.10, walking: 0.10, reliability: 0.10, accessibility: 0.05, crowd: 0.025, weather: 0.025, connectionRisk: 0.05, transfers: 0.05 }
    case "cheapest":
      return { cost: 0.60, time: 0.10, walking: 0.10, reliability: 0.10, accessibility: 0.05, crowd: 0.025, weather: 0.025, connectionRisk: 0.05, transfers: 0.05 }
    case "comfort":
      // Comfort: crowd, changes and walking matter most, but time is not ignored (it was 0.05, which let a 173-minute
      // five-bus trip win). Same total weight as before.
      return { crowd: 0.25, weather: 0.15, walking: 0.15, reliability: 0.10, accessibility: 0.10, time: 0.15, cost: 0.05, connectionRisk: 0.10, transfers: 0.15 }
    case "standard":
    default:
      return DEFAULT_WEIGHTS
  }
}

// Bug fix — confirmed by manually testing every profile: once a logged-in
// user has enough pairwise history to personalize (getModelStatus's
// "stored.isPersonalized" branch below), that single learned weight vector
// completely replaced the profile preset from getProfileWeights(), with
// nothing re-applying it afterward (unlike explicit UserPreferences, which
// getPreferenceAdjustedWeights() already re-applies on both paths). So a
// pregnant or stroller profile selected by a user with any route-choice
// history stopped affecting crowd/walking weighting at all — the learned
// model could (and did) end up less crowd/walking-sensitive than even the
// standard profile, silently, with no warning anywhere.
//
// This floors each profile's safety-relevant weights (crowd, walking,
// accessibility) at that profile's own preset value, on top of whatever the
// learned model or preference adjustments produced, then renormalizes —
// so personalization can still sharpen a route ranking, but a profile's own
// stated minimum sensitivity can never be diluted away by it. Applied on
// both getModelStatus() return paths (not just the personalized one) since
// getPreferenceAdjustedWeights() can itself shrink crowd/walking via a
// prioritize/walkingTolerance preference even on the cold-start path.
function applyProfileFloor(weights: LogisticModelWeights, profile?: string): LogisticModelWeights {
  if (!profile || profile === "standard") return weights
  const preset = getProfileWeights(profile)
  const floored: LogisticModelWeights = { ...weights }
  const FLOORED_KEYS: Array<keyof LogisticModelWeights> = ["crowd", "walking", "accessibility"]

  let changed = false
  for (const key of FLOORED_KEYS) {
    const presetValue = preset[key] ?? 0
    const currentValue = floored[key] ?? 0
    if (presetValue > currentValue) {
      floored[key] = presetValue
      changed = true
    }
  }
  if (!changed) return weights

  const total = Object.values(floored).reduce((sum, value) => sum + (value ?? 0), 0)
  if (total > 0) {
    for (const key of Object.keys(floored) as Array<keyof LogisticModelWeights>) {
      if (floored[key] !== undefined) floored[key] = Number((floored[key]! / total).toFixed(4))
    }
  }
  return floored
}

// In-memory model cache for offline/unauthenticated demo mode
const memoryModelCache = new Map<string, { weights: LogisticModelWeights; sampleCount: number }>()

const FEATURE_KEYS = ["time", "cost", "walking", "reliability", "accessibility", "crowd", "weather", "connectionRisk", "transfers"] as const
const DEFAULT_FEATURE_WEIGHT: Record<string, number> = { time: 0.25, cost: 0.15, walking: 0.2, reliability: 0.25, accessibility: 0.15, crowd: 0.1, weather: 0.1, connectionRisk: 0.15, transfers: 0.1 }

/** Scores every candidate (S = w · x + preference adjustment), keeping each feature's contribution. */
export function scoreCandidates<T extends EnrichedRoute>(candidates: T[], weights: Partial<LogisticModelWeights>, preferences?: UserPreferences): Array<{ route: T; score: number; breakdown: ScoreContribution[] }> {
  return candidates.map((route) => {
    const vector = extractRouteFeatures(route, candidates)
    const breakdown = FEATURE_KEYS.map((feature) => {
      const weight = (weights as Record<string, number | undefined>)[feature] ?? DEFAULT_FEATURE_WEIGHT[feature]
      const value = vector.features[feature]
      return { feature, weight: Math.round(weight * 1000) / 1000, value: Math.round(value * 1000) / 1000, contribution: Math.round(weight * value * 1000) / 1000 }
    })
    const score = breakdown.reduce((sum, b) => sum + (b.weight * b.value), 0) + calculatePreferenceAdjustment(route, preferences)
    return { route, score, breakdown }
  })
}

/**
 * A score as a share of the best score these weights can give, from 0 to 100: the "TransitDNA Match" on the card. The
 * weights do not add up to 1 (Standard's add up to 1.45, learned ones can add up to more), so score x 100 on its own can
 * pass 100%.
 */
export function matchPercent(score: number, weights: Partial<LogisticModelWeights>, preferences?: UserPreferences): number {
  const hasPreferredMode = Boolean(preferences?.preferredMode) && preferences?.preferredMode !== "any"
  const best = FEATURE_KEYS.reduce((sum, feature) => sum + Math.max(0, weights[feature] ?? DEFAULT_FEATURE_WEIGHT[feature]), hasPreferredMode ? PREFERRED_MODE_BONUS : 0)
  return best > 0 ? Math.round(100 * Math.max(0, Math.min(1, score / best))) : 0
}

const FEATURE_WORDS: Record<string, string> = {
  time: "travel time", cost: "fare", walking: "walking", reliability: "reliability", accessibility: "accessibility",
  crowd: "crowding", weather: "weather exposure", connectionRisk: "missed-connection risk", transfers: "changes",
}

/** Plain-language reasons the first route beat the second: the features that gave it the biggest lead. */
export function explainFirst(first: EnrichedRoute, second: EnrichedRoute, personalized: boolean): string[] {
  const a = first.scoreBreakdown ?? []
  const b = second.scoreBreakdown ?? []
  const facts: Record<string, string> = {
    time: `${Math.round((second.totalDurationSeconds - first.totalDurationSeconds) / 60)} min quicker`,
    cost: `Rs ${Math.round(second.totalFare - first.totalFare)} cheaper`,
    walking: `${Math.round(second.totalWalkingMeters - first.totalWalkingMeters)} m less walking`,
    transfers: `${second.transferCount - first.transferCount} fewer change${second.transferCount - first.transferCount === 1 ? "" : "s"}`,
    crowd: `${first.crowd?.level ?? "?"} crowd instead of ${second.crowd?.level ?? "?"}`,
    reliability: `more reliable (${first.reliability?.score ?? "?"} vs ${second.reliability?.score ?? "?"})`,
    connectionRisk: `lower missed-connection risk (${first.missedConnectionRisk?.overallRiskPercent ?? "?"}% vs ${second.missedConnectionRisk?.overallRiskPercent ?? "?"}%)`,
    accessibility: "more accessible stations",
    weather: "less exposure to the weather",
  }
  const leads = a
    .map((c) => ({ c, lead: c.contribution - (b.find((x) => x.feature === c.feature)?.contribution ?? 0) }))
    .filter((x) => x.lead > 0.005)
    .sort((x, y) => y.lead - x.lead)
    .slice(0, 3)
  const who = personalized ? "you" : "this profile"
  return leads.map(({ c }) => `${facts[c.feature]} — ${FEATURE_WORDS[c.feature]} weighs ${c.weight.toFixed(2)} for ${who}.`)
}

export const mlPreferenceService = {
  /**
   * Records a user's route selection, generates pairwise preference samples (Chosen vs Alternatives),
   * stores them in MongoDB, and triggers model retraining when enough samples exist.
   */
  async recordRouteChoice(
    userId: string,
    chosenRoute: EnrichedRoute,
    alternativeRoutes: EnrichedRoute[],
    source: "USER_CHOICE" | "USER_FEEDBACK" | "DEMO_SYNTHETIC_DATA" = "USER_CHOICE",
  ): Promise<{ pairsCreated: number; modelRetrained: boolean; status: MLStatusResponse }> {
    if (!chosenRoute || !Array.isArray(alternativeRoutes) || alternativeRoutes.length === 0) {
      const status = await this.getModelStatus(userId)
      return { pairsCreated: 0, modelRetrained: false, status }
    }

    const allCandidates = [chosenRoute, ...alternativeRoutes]
    const chosenVector = extractRouteFeatures(chosenRoute, allCandidates)
    const alternativeVectors = alternativeRoutes.map((r) => extractRouteFeatures(r, allCandidates))

    let pairsCreated = 0

    // Phase 8 — each alternative now yields 2 documents (chosen>rejected,
    // label 1, AND its mirror rejected>chosen, label 0), not 1.
    const docs = buildPairwiseDocs(userId, chosenRoute, chosenVector, alternativeVectors, source)

    if (mongoose.connection.readyState === 1 && userId) {
      try {
        // Problem 8 hardening — insert with ordered:false so a retry of the same
        // journey-save operation (which re-sends identical chosen/rejected route
        // ids) hits the unique index on (userId, chosenRouteId, rejectedRouteId,
        // source, label) and is silently skipped as a duplicate, rather than
        // creating a second pairwise sample or aborting the whole batch.
        try {
          const result = await PairwisePreference.insertMany(docs, { ordered: false })
          pairsCreated = result.length
        } catch (bulkErr) {
          const err = bulkErr as { insertedDocs?: unknown[]; writeErrors?: unknown[]; code?: number }
          if (err?.insertedDocs || err?.writeErrors) {
            // Some documents were duplicates (already recorded from a prior attempt)
            // and were skipped; the rest were inserted successfully.
            pairsCreated = err.insertedDocs?.length ?? 0
          } else {
            throw bulkErr
          }
        }
      } catch (err) {
        console.warn("⚠️ Failed to store pairwise preferences in DB:", err)
      }
    } else {
      // Offline / Unauthenticated fallback cache
      const cached = memoryModelCache.get(userId) ?? { weights: { ...DEFAULT_WEIGHTS }, sampleCount: 0 }
      cached.sampleCount += docs.length
      memoryModelCache.set(userId, cached)
      pairsCreated = docs.length
    }

    // Retrain model if sample threshold met
    const retrainResult = await this.trainUserModel(userId)
    const status = await this.getModelStatus(userId)

    return {
      pairsCreated,
      modelRetrained: retrainResult.retrained,
      status,
    }
  },

  /**
   * Trains Pairwise Logistic Regression model on the user's recorded preference samples.
   */
  async trainUserModel(userId: string): Promise<{ retrained: boolean; metrics?: unknown }> {
    if (mongoose.connection.readyState !== 1 || !userId) {
      return { retrained: false }
    }

    try {
      const samplesDocs = await PairwisePreference.find({ userId }).sort({ createdAt: -1 }).limit(500)
      if (samplesDocs.length < 5) {
        // Cold start — insufficient data to train personalized model
        return { retrained: false }
      }

      // Oldest first, so the same choices always fall in the same test part. A choice is known by the route that was taken.
      const samples: ChoiceSample[] = samplesDocs.reverse().map((doc) => ({ deltaX: doc.deltaX, label: doc.label, choiceId: doc.chosenRouteId }))
      const choices = new Set(samples.map((s) => s.choiceId)).size

      // Learning starts from the rules, and is used only when it predicts the rider's own left-out choices better.
      const { weights, usesLearned, learnedCorrect, rulesCorrect } = chooseWeights(samples)
      const model = new PairwiseLogisticRegression(weights)
      const trainResult = {
        weights: model.getWeightsObject(), pairwiseAccuracy: model.evaluateAccuracy(samples), finalLoss: Number(model.computeLoss(samples).toFixed(4)),
      }
      const testAccuracy = choices >= CHOICES_NEEDED ? Number(((100 * (usesLearned ? learnedCorrect : rulesCorrect)) / choices).toFixed(1)) : undefined

      // Persist model in MongoDB, with a history snapshot (last 50) so the rider can see how it learned them.
      const now = new Date()
      await UserPreferenceModel.findOneAndUpdate(
        { userId },
        {
          $set: {
            userId,
            weights: trainResult.weights,
            sampleCount: samples.length,
            trainAccuracy: trainResult.pairwiseAccuracy,
            testAccuracy,
            logLoss: trainResult.finalLoss,
            isPersonalized: usesLearned,
            choices,
            learnedCorrect,
            rulesCorrect,
            modelVersion: "v2.0-from-rules",
            lastTrainedAt: now,
          },
          $push: {
            history: {
              $each: [{ at: now, sampleCount: samples.length, weights: { ...trainResult.weights }, trainAccuracy: trainResult.pairwiseAccuracy, testAccuracy }],
              $slice: -50,
            },
          },
        },
        { upsert: true, new: true },
      )

      return { retrained: true, metrics: trainResult }
    } catch (err) {
      console.warn("⚠️ Model training error:", err)
      return { retrained: false }
    }
  },

  /**
   * Ranks candidate routes using learned ML pairwise logistic regression weights + explicit user preferences.
   * If the user doesn't have custom trained ML weights yet, uses profile-specific default weights.
   */
  async rankRoutes(
    userId: string | undefined,
    candidateRoutes: EnrichedRoute[],
    profile?: string,
    preferences?: UserPreferences,
  ): Promise<{ rankedRoutes: EnrichedRoute[]; isPersonalized: boolean; statusMessage: string }> {
    if (candidateRoutes.length <= 1) {
      return {
        rankedRoutes: candidateRoutes,
        isPersonalized: false,
        statusMessage: "Single route available.",
      }
    }

    const status = await this.getModelStatus(userId, profile, preferences)
    const weights = status.weights

    // Score routes using ML weights (personalized or profile-specific) + preference adjustments, keeping each
    // feature's contribution so the ranking can be explained.
    const scored = scoreCandidates(candidateRoutes, weights, preferences).map(({ route, score, breakdown }) => ({
      rank: Math.round(score * 100),
      route: { ...route, transitDnaScore: matchPercent(score, weights, preferences), scoreBreakdown: breakdown },
    }))

    // Best score first, compared to two decimals; the match percentage is only for the rider to read.
    scored.sort((a, b) => b.rank - a.rank)

    const rankedRoutes = scored.map((s) => s.route)

    // Where each route would rank with the profile's default weights (no personal history), and why #1 beat #2.
    const defaults = applyProfileFloor(getPreferenceAdjustedWeights(getProfileWeights(profile) as any, preferences) as LogisticModelWeights, profile)
    const defaultOrder = scoreCandidates(candidateRoutes, defaults, preferences).sort((a, b) => b.score - a.score).map((s) => s.route.id)
    for (const route of rankedRoutes) route.defaultRank = defaultOrder.indexOf(route.id) + 1
    if (rankedRoutes.length >= 2) rankedRoutes[0].whyFirst = explainFirst(rankedRoutes[0], rankedRoutes[1], status.isPersonalized)

    return {
      rankedRoutes,
      isPersonalized: status.isPersonalized,
      statusMessage: status.statusMessage,
    }
  },

  /**
   * Fetches ML model status and learned weights for a given user, profile, and explicit preferences.
   */
  async getModelStatus(
    userId: string | undefined,
    profile?: string,
    preferences?: UserPreferences,
  ): Promise<MLStatusResponse> {
    const baseWeights = getProfileWeights(profile)
    const profileWeights = applyProfileFloor(
      getPreferenceAdjustedWeights(baseWeights as any, preferences) as LogisticModelWeights,
      profile,
    )

    if (!userId || mongoose.connection.readyState !== 1) {
      return {
        isPersonalized: false,
        sampleCount: 0,
        statusMessage: `Building your travel preference profile (Profile: ${profile ?? "standard"} active)`,
        weights: profileWeights,
        samplesUntilPersonalized: 5,
      }
    }

    try {
      const stored = await oncePerPlan(`model ${userId}`, () => UserPreferenceModel.findOne({ userId }).exec())
      if (stored && stored.isPersonalized && stored.sampleCount >= 5) {
        // Phase 7 fix (P1-6) — explicit preferences (prioritize, walkingTolerance,
        // budgetPreference) were previously applied only on the non-personalized
        // baseline path below; once a user's model personalized, this branch
        // returned the learned weights untouched, silently dropping every
        // explicit preference the user had set. getPreferenceAdjustedWeights()
        // now runs on both paths, exactly like it already did for profile weights.
        const personalizedWeights = applyProfileFloor(
          getPreferenceAdjustedWeights(
            stored.weights as unknown as import("../transitDnaService").LearnedWeights,
            preferences,
          ) as LogisticModelWeights,
          profile,
        )
        return {
          isPersonalized: true,
          sampleCount: stored.sampleCount,
          statusMessage: `Personalized ML Model Active (Trained on ${stored.sampleCount} pairwise choices)`,
          weights: personalizedWeights,
          samplesUntilPersonalized: 0,
          history: (stored.history ?? []).map((h) => ({ at: new Date(h.at).toISOString(), sampleCount: h.sampleCount, weights: h.weights, trainAccuracy: h.trainAccuracy, testAccuracy: h.testAccuracy })),
          // A model trained before history was recorded has no snapshots yet; the starting weights still show how far it moved.
          startingWeights: { ...profileWeights },
          modelMetrics: {
            trainAccuracy: stored.trainAccuracy,
            testAccuracy: stored.testAccuracy,
            logLoss: stored.logLoss,
            lastTrainedAt: stored.lastTrainedAt?.toISOString(),
          },
        }
      }
    } catch {
      // Fallback
    }

    // Not personalised yet: say how far along the rider is.
    let collected = 0
    let choices = 0
    try {
      ;[collected, choices] = await oncePerPlan(`choices ${userId}`, () => Promise.all([
        PairwisePreference.countDocuments({ userId }).exec(),
        PairwisePreference.distinct("chosenRouteId", { userId }).exec().then((routes) => routes.length),
      ]))
    } catch {
      collected = 0
    }
    const choicesLeft = Math.max(0, CHOICES_NEEDED - choices)
    const remaining = choicesLeft === 0 ? 0 : Math.max(1, 2 * choicesLeft) // each choice gives at least two
    return {
      isPersonalized: false,
      sampleCount: collected,
      statusMessage: choices >= CHOICES_NEEDED
        ? `The ${profile ?? "standard"} rules still predict your ${choices} choices at least as well as what was learned from them, so they are used. This is checked again after every choice.`
        : collected > 0
        ? `Learning your preferences: ${choices} route choice${choices === 1 ? "" : "s"} so far, ${choicesLeft} more needed.`
        : `Building your travel preference profile (${profile ?? "standard"} profile baseline active)`,
      weights: profileWeights,
      samplesUntilPersonalized: remaining,
      choicesUntilPersonalized: choicesLeft,
    }
  },
}
