import api from "./api"
import type { GeoLocation } from "../types/map"
import type { ExcludedRoute, MultimodalRoute, NearbyTransitResponse, ProfileComparison, WeatherEffect, WeatherMode, WeatherReport } from "../types/multimodal"

export const multimodalService = {
  async getRoutes(
    origin: GeoLocation,
    destination: GeoLocation,
    profile?: string,
    departureTime?: string,
    weather?: WeatherMode,
  ): Promise<{ routes: MultimodalRoute[]; busAlternativeNote?: string; excludedRoutes?: ExcludedRoute[]; weather?: WeatherReport; profileRules?: string[]; weatherEffect?: WeatherEffect }> {
    const { data } = await api.post<{
      success: boolean
      data: MultimodalRoute[]
      busAlternativeNote?: string
      excludedRoutes?: ExcludedRoute[]
      weather?: WeatherReport
      profileRules?: string[]
      weatherEffect?: WeatherEffect
    }>(
      "/routes/multimodal",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        profile,
        departureTime,
        // Only the demo conditions are sent; "live" (the default) is what the server does anyway.
        ...(weather && weather !== "live" ? { weather } : {}),
      },
      // A plan normally takes a few seconds, but the hosted server may first have to wake up (up to half a minute).
      { timeout: 45000 },
    )
    return { routes: data.data, busAlternativeNote: data.busAlternativeNote, excludedRoutes: data.excludedRoutes, weather: data.weather, profileRules: data.profileRules, weatherEffect: data.weatherEffect }
  },

  /** The same trip planned for every profile — what each chose and how it differs from Standard. */
  async compareProfiles(origin: GeoLocation, destination: GeoLocation, departureTime?: string, weather?: WeatherMode): Promise<ProfileComparison> {
    const { data } = await api.post<{ success: boolean; data: ProfileComparison }>(
      "/routes/multimodal/compare-profiles",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        departureTime,
        ...(weather && weather !== "live" ? { weather } : {}),
      },
      { timeout: 60000 },
    )
    return data.data
  },

  // Problem 11 — Nearby Transit
  async getNearbyTransit(latitude: number, longitude: number): Promise<NearbyTransitResponse> {
    const { data } = await api.get<{ success: boolean; data: NearbyTransitResponse }>(
      "/routes/nearby",
      { params: { latitude, longitude } },
    )
    return data.data
  },
}
