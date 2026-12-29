import api from "./api"
import type { ExcludedRoute, GroupInfo, MonsoonInfo, MultimodalRoute, QuieterTime, SwapContext, SwapInfo, SwapReason, Traveller, WeatherEffect, WeatherMode, WeatherReport } from "../types/multimodal"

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
  reordered?: { trips: number; of: number }
  check?: { usesLearned: boolean; learnedCorrect: number; rulesCorrect: number; choices: number }
  note: string
}

export interface DemoPlan {
  routes: MultimodalRoute[]
  weather?: WeatherReport
  weatherEffect?: WeatherEffect
  excludedRoutes: ExcludedRoute[]
  profileRules: string[]
  group?: GroupInfo
  monsoon?: MonsoonInfo
  quieterTime?: QuieterTime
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
    travellers?: Traveller[]
  }): Promise<DemoPlan> {
    const { data } = await api.post<{
      success: boolean
      data: MultimodalRoute[]
      weather?: WeatherReport
      weatherEffect?: WeatherEffect
      excludedRoutes?: ExcludedRoute[]
      profileRules?: string[]
      group?: GroupInfo
      monsoon?: MonsoonInfo
      quieterTime?: QuieterTime
    }>(
      "/routes/multimodal",
      {
        origin, destination,
        profile: options.profile ?? "standard",
        departureTime: options.departureTime,
        ...(options.weather && options.weather !== "live" ? { weather: options.weather } : {}),
        ...(options.outages?.length ? { simulate: { outages: options.outages } } : {}),
        ...(options.travellers?.length ? { travellers: options.travellers } : {}),
      },
      { timeout: 60000 },
    )
    return { routes: data.data, weather: data.weather, weatherEffect: data.weatherEffect, excludedRoutes: data.excludedRoutes ?? [], profileRules: data.profileRules ?? [], group: data.group, monsoon: data.monsoon, quieterTime: data.quieterTime }
  },

  /** Swap Now: a Plan B after something went wrong (nothing is stored). */
  async swap(origin: Place, destination: Place, options: { profile?: string; departureTime?: string; weather?: WeatherMode }, reason: SwapReason, context: SwapContext): Promise<{ routes: MultimodalRoute[]; swap: SwapInfo }> {
    const { data } = await api.post<{ success: boolean; data: MultimodalRoute[]; swap: SwapInfo }>(
      "/routes/swap",
      {
        origin, destination,
        profile: options.profile ?? "standard",
        departureTime: options.departureTime,
        reason, context,
        ...(options.weather && options.weather !== "live" ? { weather: options.weather } : {}),
      },
      { timeout: 60000 },
    )
    return { routes: data.data, swap: data.swap }
  },
}
