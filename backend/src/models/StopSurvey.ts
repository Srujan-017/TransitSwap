import mongoose, { type Document, type Model, Schema } from "mongoose"

/** What one of the team saw at a bus stop. It changes nothing until an admin approves it (stopSurveyService). */
export const SURVEY_QUESTIONS = ["ramp", "stepFree", "shelter", "seating", "footpath", "tactilePaving"] as const
export const SURVEY_ANSWERS = ["yes", "no", "unsure"] as const
export type SurveyAnswer = (typeof SURVEY_ANSWERS)[number]
export type SurveyAnswers = Record<(typeof SURVEY_QUESTIONS)[number], SurveyAnswer>

export interface IStopSurvey extends Document {
  userId: mongoose.Types.ObjectId
  /** Made on the phone, so a survey sent twice over a bad connection is kept once. */
  clientId: string
  stopId: string
  stopName: string
  answers: SurveyAnswers
  notes: string
  /** A shrunken JPEG as a data address; the browser's redrawing drops the place and time the camera wrote into it. */
  photo?: string
  surveyedAt: Date
  status: "pending" | "approved" | "rejected"
  decidedBy?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const answer = { type: String, enum: SURVEY_ANSWERS, required: true }
const stopSurveySchema = new Schema<IStopSurvey>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    clientId: { type: String, required: true, maxlength: 60 },
    stopId: { type: String, required: true },
    stopName: { type: String, required: true },
    answers: { ramp: answer, stepFree: answer, shelter: answer, seating: answer, footpath: answer, tactilePaving: answer },
    notes: { type: String, default: "", trim: true, maxlength: 300 },
    photo: { type: String },
    surveyedAt: { type: Date, required: true },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
)
stopSurveySchema.index({ userId: 1, clientId: 1 }, { unique: true })
stopSurveySchema.index({ status: 1, createdAt: 1 })

export const StopSurvey: Model<IStopSurvey> = mongoose.model<IStopSurvey>("StopSurvey", stopSurveySchema)
