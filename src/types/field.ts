/** Bus-stop surveys (upgrade plan, task 8); the same names as the server's models/StopSurvey.ts. */
export type SurveyAnswer = "yes" | "no" | "unsure"
export type SurveyQuestion = "ramp" | "stepFree" | "shelter" | "seating" | "footpath" | "tactilePaving"

export const SURVEY_QUESTIONS: Array<{ id: SurveyQuestion; question: string; short: string }> = [
  { id: "ramp", question: "Is there a ramp?", short: "Ramp" },
  { id: "stepFree", question: "Can you reach the stop without a step?", short: "Step-free" },
  { id: "shelter", question: "Is there a shelter?", short: "Shelter" },
  { id: "seating", question: "Is there a place to sit?", short: "Seating" },
  { id: "footpath", question: "Is there a usable footpath to the stop?", short: "Footpath" },
  { id: "tactilePaving", question: "Is there tactile paving (raised guide tiles)?", short: "Tactile paving" },
]

export interface StopSurvey {
  clientId: string
  stopId: string
  answers: Record<SurveyQuestion, SurveyAnswer>
  notes: string
  photo?: string
  surveyedAt: string
}

/** A survey waiting for an admin; its photo is fetched only when asked for. */
export interface WaitingSurvey {
  _id: string
  stopId: string
  stopName: string
  answers: Record<SurveyQuestion, SurveyAnswer>
  notes: string
  surveyedAt: string
  hasPhoto: boolean
}
