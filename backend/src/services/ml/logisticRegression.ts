/**
 * Pairwise Logistic Regression Engine for Learning-to-Rank.
 *
 * Implements mathematical binary logistic regression trained on pairwise difference vectors:
 * Delta_X = X_preferred - X_rejected
 * Target: y = 1 for preferred > rejected
 *
 * Probability formula:
 * P(A > B) = sigmoid(w · (X_A - X_B)) = 1 / (1 + e^(-w · Delta_X))
 */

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

export interface TrainingSample {
  deltaX: number[] // 9-D difference vector: X_preferred - X_rejected
  label: number    // 1 for preferred > rejected
}

/** One comparison, with the choice it came from: a choice is kept whole when the model is tested. */
export type ChoiceSample = TrainingSample & { choiceId: string }

/** The rules' weights for a standard rider: time, cost, walking, reliability, accessibility, crowd, weather, connection risk, changes. */
export const RULE_WEIGHTS: number[] = [0.25, 0.15, 0.20, 0.25, 0.15, 0.10, 0.10, 0.15, 0.10]
/** How strongly learning is pulled towards the rules: as much as this many samples. A few choices then move them only a little. */
export const PRIOR_STRENGTH = 20

export interface TrainingResult {
  weights: LogisticModelWeights
  weightsArray: number[]
  iterations: number
  finalLoss: number
  pairwiseAccuracy: number
  sampleCount: number
}

export class PairwiseLogisticRegression {
  private weights: number[]
  private learningRate: number
  private maxIterations: number
  private l2Penalty: number
  private prior?: { weights: number[]; strength: number }

  constructor(
    initialWeights: number[] = RULE_WEIGHTS,
    learningRate = 0.05,
    maxIterations = 200,
    l2Penalty = 0.01,
    prior?: { weights: number[]; strength: number },
  ) {
    this.prior = prior
    this.weights = [...initialWeights]
    this.learningRate = learningRate
    this.maxIterations = maxIterations
    this.l2Penalty = l2Penalty
  }

  /**
   * Sigmoid activation function: 1 / (1 + e^-z)
   * Bounds input z to [-20, 20] to avoid floating point underflow/overflow.
   */
  public static sigmoid(z: number): number {
    const boundedZ = Math.max(-20, Math.min(20, z))
    return 1 / (1 + Math.exp(-boundedZ))
  }

  /**
   * Computes dot product between weight vector w and difference vector deltaX.
   * A deltaX shorter than w (e.g. a pre-Phase-7, 7-D legacy sample scored
   * against today's 9-D weights) contributes 0 for each missing index, rather
   * than throwing — the documented migration path for existing PairwisePreference rows.
   */
  public static dot(w: number[], deltaX: number[]): number {
    return w.reduce((sum, val, idx) => sum + val * (deltaX[idx] ?? 0), 0)
  }

  /**
   * Predicts preference probability P(A > B) given feature difference deltaX = X_A - X_B
   */
  public predictProbability(deltaX: number[]): number {
    const z = PairwiseLogisticRegression.dot(this.weights, deltaX)
    return PairwiseLogisticRegression.sigmoid(z)
  }

  /**
   * Computes Binary Cross-Entropy Loss with L2 Regularization
   */
  public computeLoss(samples: TrainingSample[]): number {
    if (samples.length === 0) return 0
    let totalLoss = 0

    for (const sample of samples) {
      const p = this.predictProbability(sample.deltaX)
      // Clamp p to [1e-7, 1 - 1e-7] for log safety
      const clampedP = Math.max(1e-7, Math.min(1 - 1e-7, p))
      const loss = -(sample.label * Math.log(clampedP) + (1 - sample.label) * Math.log(1 - clampedP))
      totalLoss += loss
    }

    const bce = totalLoss / samples.length
    const l2Norm = this.weights.reduce((sum, w) => sum + w * w, 0)
    return bce + 0.5 * this.l2Penalty * l2Norm
  }

  /**
   * Computes pairwise classification accuracy (%) on a sample set
   */
  public evaluateAccuracy(samples: TrainingSample[]): number {
    if (samples.length === 0) return 0
    let correct = 0

    for (const sample of samples) {
      const p = this.predictProbability(sample.deltaX)
      const pred = p >= 0.5 ? 1 : 0
      if (pred === sample.label) {
        correct++
      }
    }

    return Number(((correct / samples.length) * 100).toFixed(1))
  }

  /**
   * Trains the pairwise logistic regression model via Batch Gradient Descent
   */
  public train(samples: TrainingSample[]): TrainingResult {
    if (samples.length === 0) {
      return {
        weights: this.getWeightsObject(),
        weightsArray: [...this.weights],
        iterations: 0,
        finalLoss: 0,
        pairwiseAccuracy: 0,
        sampleCount: 0,
      }
    }

    const numFeatures = this.weights.length
    const N = samples.length

    for (let iter = 0; iter < this.maxIterations; iter++) {
      const gradients = new Array(numFeatures).fill(0)

      for (const sample of samples) {
        const p = this.predictProbability(sample.deltaX)
        const error = p - sample.label // (hat{y} - y)

        for (let j = 0; j < numFeatures; j++) {
          gradients[j] += error * (sample.deltaX[j] ?? 0)
        }
      }

      // Update weights with gradient step & L2 regularization
      for (let j = 0; j < numFeatures; j++) {
        // With a prior the weights are pulled towards it (less and less as choices add up), otherwise towards zero.
        const pull = this.prior ? (this.prior.strength / N) * (this.weights[j] - (this.prior.weights[j] ?? 0)) : this.l2Penalty * this.weights[j]
        const grad = gradients[j] / N + pull
        this.weights[j] -= this.learningRate * grad
        // Ensure non-negative feature weight constraint so higher feature values correlate with preference
        this.weights[j] = Math.max(0.01, this.weights[j])
      }
    }

    const finalLoss = this.computeLoss(samples)
    const accuracy = this.evaluateAccuracy(samples)

    return {
      weights: this.getWeightsObject(),
      weightsArray: [...this.weights],
      iterations: this.maxIterations,
      finalLoss: Number(finalLoss.toFixed(4)),
      pairwiseAccuracy: accuracy,
      sampleCount: N,
    }
  }

  public getWeightsArray(): number[] {
    return [...this.weights]
  }

  public getWeightsObject(): LogisticModelWeights {
    return {
      time: Number((this.weights[0] ?? 0).toFixed(4)),
      cost: Number((this.weights[1] ?? 0).toFixed(4)),
      walking: Number((this.weights[2] ?? 0).toFixed(4)),
      reliability: Number((this.weights[3] ?? 0).toFixed(4)),
      accessibility: Number((this.weights[4] ?? 0).toFixed(4)),
      crowd: Number((this.weights[5] ?? 0).toFixed(4)),
      weather: Number((this.weights[6] ?? 0).toFixed(4)),
      connectionRisk: Number((this.weights[7] ?? 0).toFixed(4)),
      transfers: Number((this.weights[8] ?? 0).toFixed(4)),
    }
  }

  public setWeights(w: number[] | LogisticModelWeights): void {
    if (Array.isArray(w)) {
      this.weights = [...w]
    } else {
      this.weights = [
        w.time,
        w.cost,
        w.walking,
        w.reliability,
        w.accessibility,
        w.crowd,
        w.weather,
        w.connectionRisk,
        w.transfers,
      ]
    }
  }
}

const FOLDS = 5
/** Fewer choices than this cannot be tested fairly, so the rules stay. */
const FEWEST_CHOICES = 5
export const trainFromRules = (samples: TrainingSample[]): PairwiseLogisticRegression => {
  const model = new PairwiseLogisticRegression(RULE_WEIGHTS, undefined, undefined, undefined, { weights: RULE_WEIGHTS, strength: PRIOR_STRENGTH })
  model.train(samples)
  return model
}

/**
 * The weights to rank a rider's routes with. Learning starts from the rules, and what it learned is used only when it predicts at
 * least one more of the rider's own past choices than the rules do. That is tested on choices left out of training, in five parts,
 * each choice kept whole. A choice counts as predicted when the route taken scores above every route that was skipped.
 */
export function chooseWeights(samples: ChoiceSample[]): { weights: number[]; usesLearned: boolean; learnedCorrect: number; rulesCorrect: number } {
  const byChoice = new Map<string, ChoiceSample[]>()
  for (const sample of samples) byChoice.set(sample.choiceId, [...(byChoice.get(sample.choiceId) ?? []), sample])
  const choices = [...byChoice.values()]
  const rules = { weights: [...RULE_WEIGHTS], usesLearned: false, learnedCorrect: 0, rulesCorrect: 0 }
  if (choices.length < FEWEST_CHOICES) return rules

  const predicts = (weights: number[], choice: ChoiceSample[]) =>
    choice.every(({ deltaX, label }) => PairwiseLogisticRegression.dot(weights, deltaX) * (label === 1 ? 1 : -1) > 0)
  let learnedCorrect = 0
  let rulesCorrect = 0
  for (let fold = 0; fold < FOLDS; fold++) {
    const weights = trainFromRules(choices.filter((_, i) => i % FOLDS !== fold).flat()).getWeightsArray()
    for (const choice of choices.filter((_, i) => i % FOLDS === fold)) {
      if (predicts(weights, choice)) learnedCorrect++
      if (predicts(RULE_WEIGHTS, choice)) rulesCorrect++
    }
  }
  if (learnedCorrect <= rulesCorrect) return { ...rules, learnedCorrect, rulesCorrect }
  return { weights: trainFromRules(samples).getWeightsArray(), usesLearned: true, learnedCorrect, rulesCorrect }
}
