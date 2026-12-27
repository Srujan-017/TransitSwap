import api from "./api"
import type { MultimodalMode } from "../types/multimodal"
import type { Ride } from "../utils/rideLog"
import type { StopSurvey, WaitingSurvey } from "../types/field"

export interface RideSummary {
  rides: number
  meanAbsErrorMin: number | null
  medianErrorMin: number | null
  within5MinPercent: number | null
  meanFareErrorRs: number | null
  byMode: Partial<Record<MultimodalMode, { legs: number; meanAbsErrorMin: number; medianErrorMin: number }>>
}

/** What the team measures on the road. The hosted server may have to wake up first, so these wait longer than usual. */
const PATIENT = { timeout: 45_000 }

export const fieldService = {
  async saveRide(ride: Ride): Promise<void> {
    await api.post("/field/rides", ride, PATIENT)
  },
  async rideSummary(): Promise<RideSummary> {
    const { data } = await api.get<{ data: RideSummary }>("/field/rides/summary", PATIENT)
    return data.data
  },
  async saveSurvey(survey: StopSurvey): Promise<void> {
    await api.post("/field/surveys", survey, PATIENT)
  },
  async waitingSurveys(): Promise<WaitingSurvey[]> {
    const { data } = await api.get<{ data: WaitingSurvey[] }>("/field/surveys", PATIENT)
    return data.data
  },
  async surveyPhoto(id: string): Promise<string> {
    const { data } = await api.get<{ data: { photo: string } }>(`/field/surveys/${id}`, PATIENT)
    return data.data.photo
  },
  async decideSurvey(id: string, approve: boolean): Promise<void> {
    await api.post(`/field/surveys/${id}/decision`, { approve }, PATIENT)
  },
}
