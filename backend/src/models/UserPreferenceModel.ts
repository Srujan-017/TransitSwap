import mongoose, { type Document, type Model, Schema } from "mongoose"

export interface IUserPreferenceModel extends Document {
  userId: mongoose.Types.ObjectId
  weights: {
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
  weightsArray: number[]
  featureNames: string[]
  sampleCount: number
  trainAccuracy: number
  testAccuracy?: number
  logLoss?: number
  /** Whether what was learned is used: only when it predicts the rider's own past choices better than the rules do. */
  isPersonalized: boolean
  /** How that was tested: past choices predicted by each, on choices left out of training. */
  choices?: number
  learnedCorrect?: number
  rulesCorrect?: number
  modelVersion: string
  lastTrainedAt: Date
  history?: Array<{ at: Date; sampleCount: number; weights: Record<string, number>; trainAccuracy?: number; testAccuracy?: number }>
  createdAt: Date
  updatedAt: Date
}

const userPreferenceModelSchema = new Schema<IUserPreferenceModel>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    weights: {
      time: { type: Number, required: true, default: 0.25 },
      cost: { type: Number, required: true, default: 0.15 },
      walking: { type: Number, required: true, default: 0.20 },
      reliability: { type: Number, required: true, default: 0.25 },
      accessibility: { type: Number, required: true, default: 0.15 },
      crowd: { type: Number, required: true, default: 0.10 },
      weather: { type: Number, required: true, default: 0.10 },
      // Phase 7 additions — defaults let pre-Phase-7 documents hydrate and
      // validate without a migration, same pattern used for crowd/weather above.
      connectionRisk: { type: Number, required: true, default: 0.15 },
      transfers: { type: Number, required: true, default: 0.10 },
    },
    weightsArray: [{ type: Number }],
    featureNames: [{ type: String }],
    sampleCount: { type: Number, default: 0 },
    trainAccuracy: { type: Number, default: 0 },
    testAccuracy: { type: Number },
    logLoss: { type: Number },
    isPersonalized: { type: Boolean, default: false },
    choices: { type: Number },
    learnedCorrect: { type: Number },
    rulesCorrect: { type: Number },
    modelVersion: { type: String, default: "v2.0-from-rules" },
    lastTrainedAt: { type: Date, default: Date.now },
    // One snapshot per retraining (last 50): how the learned weights moved as the rider made choices.
    history: [{
      at: { type: Date, required: true },
      sampleCount: { type: Number, required: true },
      weights: { type: Schema.Types.Mixed, required: true },
      trainAccuracy: { type: Number },
      testAccuracy: { type: Number },
    }],
  },
  { timestamps: true },
)

export const UserPreferenceModel: Model<IUserPreferenceModel> = mongoose.model<IUserPreferenceModel>(
  "UserPreferenceModel",
  userPreferenceModelSchema,
)
