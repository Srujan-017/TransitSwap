import mongoose from "mongoose"
import { BUS_STOPS } from "../data/transitData"
import { AppError } from "../middleware/errorHandler"
import { StopSurvey, type SurveyAnswer, type SurveyAnswers } from "../models/StopSurvey"
import type { AccessibilityRecord } from "../types/intelligence"
import { adminService } from "./adminService"

export type { SurveyAnswers } from "../models/StopSurvey"

/**
 * Bus-stop surveys (upgrade plan, task 8). Every bus stop's accessibility values were made up; an approved survey replaces
 * them with what somebody saw. "Not sure" stays unknown: it is never turned into a yes.
 */
export const SURVEY_PHOTO_MAX_BYTES = 300 * 1024
/** More than any one person can walk to before an admin looks; keeps a mistake or a prank from filling the database. */
const MAX_WAITING_PER_PERSON = 60

const known = (answer: SurveyAnswer): boolean | null => (answer === "unsure" ? null : answer === "yes")

type SurveyedFields = Pick<
  AccessibilityRecord,
  "hasLift" | "hasRamp" | "hasEscalator" | "stairCount" | "tactilePaving" | "accessibleToilet" | "wheelchairAccessible" | "stepFreeEntrance" | "stepFreePlatform" | "status" | "notes"
>

export function recordFromSurvey(answers: SurveyAnswers, surveyedAt: Date, notes = ""): SurveyedFields {
  const ramp = known(answers.ramp), stepFree = known(answers.stepFree), footpath = known(answers.footpath)
  // A wheelchair gets to the stop without a step, or over a ramp.
  const reachable = stepFree === true || ramp === true ? true : stepFree === false && ramp === false ? false : null
  const status = reachable === false ? "not_accessible" : reachable === null ? "unknown" : footpath === true ? "accessible" : "partially_accessible"
  const day = surveyedAt.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })
  const seen = [["ramp", ramp], ["step-free", stepFree], ["shelter", known(answers.shelter)], ["seating", known(answers.seating)], ["footpath", footpath], ["tactile paving", known(answers.tactilePaving)]] as const
  const words = seen.map(([name, value]) => `${name} ${value === null ? "not sure" : value ? "yes" : "no"}`).join(", ")
  return {
    hasRamp: ramp,
    stepFreeEntrance: stepFree,
    tactilePaving: known(answers.tactilePaving),
    wheelchairAccessible: reachable,
    status,
    stairCount: stepFree === true ? 0 : null,
    // Not things a bus stop has: whatever was made up for them goes.
    hasLift: null, hasEscalator: null, accessibleToilet: null, stepFreePlatform: null,
    notes: `Surveyed by our team on ${day}: ${words}.${notes ? ` ${notes}` : ""}`.slice(0, 500),
  }
}

/** Null when the photo is a small enough JPEG; otherwise what is wrong with it. The bytes are checked, not just the label. */
export function photoProblem(photo: string): string | null {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo)
  if (!match || !match[1].startsWith("/9j/")) return "The photo must be a JPEG."
  if ((match[1].length * 3) / 4 > SURVEY_PHOTO_MAX_BYTES) return "The photo is over 300 KB."
  return null
}

export interface SurveyInput { clientId: string; stopId: string; answers: SurveyAnswers; notes?: string; photo?: string; surveyedAt: string }

const needDb = () => {
  if (mongoose.connection.readyState !== 1) throw new AppError("Surveys need the database, which is not connected right now. Your survey stays on this phone.", 503)
}

export const stopSurveyService = {
  async save(userId: string, input: SurveyInput): Promise<void> {
    needDb()
    const stop = BUS_STOPS.find((s) => s.id === input.stopId)
    if (!stop) throw new AppError("That bus stop is not in our network.", 400)
    const { ramp, stepFree, shelter, seating, footpath, tactilePaving } = input.answers
    if (!(await StopSurvey.exists({ userId, clientId: input.clientId })) && (await StopSurvey.countDocuments({ userId, status: "pending" })) >= MAX_WAITING_PER_PERSON) {
      throw new AppError(`You have ${MAX_WAITING_PER_PERSON} surveys waiting. Ask an admin to approve them first.`, 429)
    }
    const kept = {
      stopId: stop.id, stopName: stop.name, answers: { ramp, stepFree, shelter, seating, footpath, tactilePaving },
      notes: input.notes ?? "", surveyedAt: new Date(input.surveyedAt), status: "pending" as const, ...(input.photo ? { photo: input.photo } : {}),
    }
    await StopSurvey.updateOne({ userId, clientId: input.clientId }, { $setOnInsert: kept }, { upsert: true, runValidators: true })
  },

  /** Surveys waiting for a decision, oldest first, without their photos. */
  async waiting() {
    needDb()
    return StopSurvey.aggregate([
      { $match: { status: "pending" } },
      { $sort: { createdAt: 1 } },
      { $limit: 200 },
      { $project: { stopId: 1, stopName: 1, answers: 1, notes: 1, surveyedAt: 1, status: 1, hasPhoto: { $eq: [{ $type: "$photo" }, "string"] } } },
    ])
  },

  async one(id: string) {
    needDb()
    const survey = await StopSurvey.findById(id).select("stopId stopName answers notes surveyedAt status photo").lean()
    if (!survey) throw new AppError("Survey not found.", 404)
    return survey
  },

  /** Approving writes the stop's record at once, so the next route search uses it. */
  async decide(id: string, adminId: string, approve: boolean): Promise<{ status: "approved" | "rejected"; stopName: string }> {
    needDb()
    const status = approve ? "approved" : "rejected"
    // Taken in one step, so two admins cannot both decide it.
    const survey = await StopSurvey.findOneAndUpdate({ _id: id, status: "pending" }, { $set: { status, decidedBy: adminId } }).select("stopId stopName answers notes surveyedAt").lean()
    if (!survey) throw new AppError((await StopSurvey.exists({ _id: id })) ? "This survey has already been decided." : "Survey not found.", (await StopSurvey.exists({ _id: id })) ? 409 : 404)
    if (approve) {
      const { status: stopStatus, ...fields } = recordFromSurvey(survey.answers, survey.surveyedAt, survey.notes)
      try {
        await adminService.updateAccessibility(survey.stopId, fields, { source: "field_survey", status: stopStatus, seenAt: survey.surveyedAt })
      } catch (err) {
        await StopSurvey.updateOne({ _id: id }, { $set: { status: "pending" }, $unset: { decidedBy: 1 } })
        throw err
      }
    }
    return { status, stopName: survey.stopName }
  },
}
