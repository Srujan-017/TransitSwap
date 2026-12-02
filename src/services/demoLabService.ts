import api from "./api"
import type { ExcludedRoute, MultimodalRoute, WeatherEffect, WeatherMode, WeatherReport } from "../types/multimodal"

export interface Place { name: string; latitude: number; longitude: number }

export interface CoverageData {
  localities: number
  within1200m: number
  medianNearestM: number
  gaps: Array<{ name: string; nearestBmtcStopM: number }>
  metroStations: number
  busStops: number
  busRoutes: number
  sample: Array<{ name: string; taluk: string; nearestM: number }>
}

export interface LearningLabResult {
  persona: string
  label: string
  description: string
  steps: Array<{ step: number; trip: string; chosen: string[]; alternatives: number; weights: Record<string, number> }>
  defaultWeights: Record<string, number>
  learnedWeights: Record<string, number>
  probe: { trip: string; before: { legs: string[]; order: string[][] }; after: { legs: string[]; order: string[][] } }
  note: string
}

export interface DemoPlan {
  routes: MultimodalRoute[]
  weather?: WeatherReport
  weatherEffect?: WeatherEffect
  excludedRoutes: ExcludedRoute[]
  profileRules: string[]
}

/** The Demo Lab's calls: the real planner (with demo weather, a chosen time, or a what-if outage), coverage, learning lab. */
export const demoLabService = {
  async coverage(): Promise<CoverageData> {
    const { data } = await api.get<{ success: boolean; data: CoverageData }>("/demo/coverage")
    return data.data
  },

  async learning(persona: string, steps = 8): Promise<LearningLabResult> {
    const { data } = await api.post<{ success: boolean; data: LearningLabResult }>("/demo/learning", { persona, steps }, { timeout: 90000 })
    return data.data
  },

  async plan(origin: Place, destination: Place, options: {
    profile?: string
    departureTime?: string
    weather?: WeatherMode
    outages?: Array<{ stationId: string; issue: string }>
  }): Promise<DemoPlan> {
    const { data } = await api.post<{
      success: boolean
      data: MultimodalRoute[]
      weather?: WeatherReport
      weatherEffect?: WeatherEffect
      excludedRoutes?: ExcludedRoute[]
      profileRules?: string[]
    }>(
      "/routes/multimodal",
      {
        origin, destination,
        profile: options.profile ?? "standard",
        departureTime: options.departureTime,
        ...(options.weather && options.weather !== "live" ? { weather: options.weather } : {}),
        ...(options.outages?.length ? { simulate: { outages: options.outages } } : {}),
      },
      { timeout: 60000 },
    )
    return { routes: data.data, weather: data.weather, weatherEffect: data.weatherEffect, excludedRoutes: data.excludedRoutes ?? [], profileRules: data.profileRules ?? [] }
  },
}
