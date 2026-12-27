import api from "./api"
import type { User, UserPreferences } from "../types"
import type { CrowdLevel } from "../types/multimodal"
import type { JourneyRecord } from "./tripService"

export interface AccessibilityStation {
  stationId: string
  stationName: string
  transportMode: "metro" | "bus"
  latitude: number | null
  longitude: number | null
  hasLift: boolean | null
  hasRamp: boolean | null
  hasEscalator: boolean | null
  stairCount: number | null
  tactilePaving: boolean | null
  accessibleToilet: boolean | null
  wheelchairAccessible: boolean | null
  stepFreeEntrance: boolean | null
  stepFreePlatform: boolean | null
  lastVerified: string
  verificationSource: string
  status: string
  notes: string | null
}

export interface EvaluationMetrics {
  totalScenariosEvaluated: number
  agreementRateWithShortestTimePercent: number
  agreementRateWithCheapestPercent: number
  // Phase 9 baselines / latency / ablation (computed by the backend since Phase 9,
  // first shown in the UI in completion-phase 3).
  agreementRateWithLeastWalkingPercent: number
  agreementRateWithFewestTransfersPercent: number
  agreementRateWithRandomPercent: number
  latencyP50Ms: number
  latencyP95Ms: number
  ablationDecisionChangeRatePercent: Record<string, number>
  scenarioDatasetNote?: string
  transitSwapAverageReliability: number
  baselineShortestTimeAverageReliability: number
  transitSwapAverageWalkingMeters: number
  baselineShortestTimeAverageWalkingMeters: number
  transitSwapAverageMissedConnectionRiskPercent: number
  baselineShortestTimeMissedConnectionRiskPercent: number
  confidenceIntervalCoveragePercent: number | null
  confidenceIntervalCoverageNote?: string
  averageComputationLatencyMs: number
  isSimulatedBenchmark: boolean
  benchmarkDisclaimer?: string
  evaluatedAt: string
  scenarios: Array<{
    originName: string
    destinationName: string
    transitSwapChosenLabel: string
    shortestTimeChosenLabel: string
    cheapestChosenLabel: string
    durationDifferenceVsShortestMin?: number
    walkingSavingsVsShortestTimeMeters: number
    reliabilityDifferenceVsShortestPercent?: number
    reliabilityImprovementPercent?: number
  }>
}

// Phase 12 — types for the 3 research/diagnostic endpoint groups that were
// built since Phase 8/9 but never had a UI (PROJECT_MASTER_PLAN.md §32
// "research endpoints... unauthenticated; no UI"). Mirrors each backend
// response shape exactly (mlEvaluationService.MLEvaluationReport,
// mlPreferenceService.MLStatusResponse, historicalReliabilityService's
// CoverageEvaluationReport / HistoricalErrorStats) rather than inventing a
// new shape on the frontend.

export interface LogisticModelWeights {
  time: number
  cost: number
  walking: number
  reliability: number
  accessibility: number
  crowd: number
  weather: number
  connectionRisk: number
  transfers: number
}

export interface MLEvaluationReport {
  isSimulatedBenchmark: true
  totalSamplesCount: number
  trainingSamplesCount: number
  testSamplesCount: number
  mlPairwiseAccuracyPercent: number
  baselineRuleAccuracyPercent: number
  accuracyImprovementPercent: number
  /** The model before it started from the rules, on the same samples. */
  previousModelAccuracyPercent?: number
  logLoss: number
  learnedWeights: LogisticModelWeights
  disclaimer: string
  evaluatedAt: string
}

export interface MLStatusResponse {
  isPersonalized: boolean
  sampleCount: number
  statusMessage: string
  weights: LogisticModelWeights
  samplesUntilPersonalized?: number
  choicesUntilPersonalized?: number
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

export interface CoverageEvaluationReport {
  isSimulatedBenchmark: boolean
  dataSource: "real" | "synthetic_demo"
  totalTestJourneys: number
  covered90Count: number
  covered95Count: number
  empiricalCoverage90Percent: number
  empiricalCoverage95Percent: number
  meanObservedError: number
  stdDevObservedError: number
  disclaimer: string
  evaluatedAt: string
}

export interface HistoricalErrorStats {
  sampleSize: number
  meanErrorMinutes: number
  standardDeviationMinutes: number
  varianceMinutes: number
  minErrorMinutes: number
  maxErrorMinutes: number
  isSufficientData: boolean
  groupingLevel: "route_specific" | "mode_specific" | "overall_transit" | "insufficient_data"
  isSyntheticDemoData: boolean
}

export const intelligenceService = {
  async getAccessibilityStations(): Promise<AccessibilityStation[]> {
    const { data } = await api.get<{ success: boolean; data: AccessibilityStation[] }>("/accessibility/stations")
    return data.data
  },

  /** Monsoon mode: "this road / stop is flooded" (or "the water has gone") at a place, for other riders. */
  async reportFlood(input: { latitude: number; longitude: number; placeName?: string; status: "flooded" | "cleared" }): Promise<{ nextStep: string }> {
    const { data } = await api.post<{ success: boolean; data: { nextStep: string } }>("/flood/report", input)
    return { nextStep: data.data.nextStep }
  },

  async reportAccessibilityIssue(input: {
    stationId: string
    stationName: string
    issueType: string
    description: string
  }): Promise<{ nextStep?: string; liveState?: "active" | "unverified" | null }> {
    // The server says what the report does now (unverified until a second rider or an admin confirms; then routes
    // avoid the station for riders who need the facility).
    const { data } = await api.post<{ nextStep?: string; liveState?: "active" | "unverified" | null }>("/accessibility/report", input)
    return { nextStep: data.nextStep, liveState: data.liveState }
  },

  async reportCrowd(input: {
    stationId: string
    stationName: string
    transportMode: "metro" | "bus"
    crowdLevel: CrowdLevel
  }): Promise<void> {
    await api.post("/crowd/report", input)
  },

 async getEvaluationMetrics(): Promise<EvaluationMetrics> {
  const { data } = await api.get<{
    success: boolean
    data: EvaluationMetrics
  }>("/evaluation", {
    timeout: 60000,
  })

  return data.data
},

  async getMLEvaluation(): Promise<MLEvaluationReport> {
    const { data } = await api.get<{ success: boolean; data: MLEvaluationReport }>("/evaluation/ml")
    return data.data
  },

  async getMLStatus(): Promise<MLStatusResponse> {
    const { data } = await api.get<{ success: boolean; data: MLStatusResponse }>("/evaluation/ml/status")
    return data.data
  },

  async getReliabilityCoverageEvaluation(): Promise<CoverageEvaluationReport> {
    const { data } = await api.get<{ success: boolean; data: CoverageEvaluationReport }>("/evaluation/reliability/evaluation")
    return data.data
  },

  async getHistoricalReliabilityStats(): Promise<HistoricalErrorStats> {
    const { data } = await api.get<{ success: boolean; data: HistoricalErrorStats }>("/evaluation/reliability/stats")
    return data.data
  },

  async updateProfile(profileData: { name?: string; accessibilityProfile?: string }): Promise<User> {
    const { data } = await api.put<{ success: boolean; data: User }>("/auth/profile", profileData)
    return data.data
  },

  async updatePreferences(preferences: Partial<UserPreferences>): Promise<User> {
    const { data } = await api.put<{ success: boolean; data: User }>("/auth/preferences", preferences)
    return data.data
  },

  async resetTransitDna(): Promise<User> {
    const { data } = await api.post<{ success: boolean; data: User }>("/auth/transitdna/reset")
    return data.data
  },

  // Problem 15 fix — return the backend's actual result (honest message,
  // whether TransitDNA really updated, and the updated journey record so the
  // caller can update its local state without a full page reload) instead of
  // discarding the response, and accept the optional `issues` tags the
  // feedback UI collects.
  async submitJourneyFeedback(
    journeyId: string,
    // Problem 21 — actualDurationMinutes is optional; omit it entirely (don't
    // send 0/NaN) when the user hasn't entered one.
    feedback: { rating: number; comment?: string; issues?: string[]; actualDurationMinutes?: number },
  ): Promise<{ transitDnaUpdated: boolean; message: string; journey: JourneyRecord }> {
    const { data } = await api.post<{
      success: boolean
      message?: string
      data: { transitDnaUpdated: boolean; journey: JourneyRecord }
    }>(`/trips/${journeyId}/feedback`, feedback)
    return {
      transitDnaUpdated: data.data?.transitDnaUpdated ?? false,
      message: data.message ?? "Feedback submitted.",
      journey: data.data.journey,
    }
  },
}
