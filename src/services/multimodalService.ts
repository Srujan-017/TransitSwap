import api from "./api"
import type { GeoLocation } from "../types/map"
import type { ExcludedRoute, GroupInfo, MonsoonInfo, MultimodalRoute, NearbyTransitResponse, ProfileComparison, SwapContext, SwapInfo, SwapReason, Traveller, WeatherEffect, WeatherMode, WeatherReport } from "../types/multimodal"

export const multimodalService = {
  async getRoutes(
    origin: GeoLocation,
    destination: GeoLocation,
    profile?: string,
    departureTime?: string,
    weather?: WeatherMode,
    travellers?: Traveller[],
  ): Promise<{ routes: MultimodalRoute[]; busAlternativeNote?: string; excludedRoutes?: ExcludedRoute[]; weather?: WeatherReport; profileRules?: string[]; weatherEffect?: WeatherEffect; group?: GroupInfo; monsoon?: MonsoonInfo }> {
    const { data } = await api.post<{
      success: boolean
      data: MultimodalRoute[]
      busAlternativeNote?: string
      excludedRoutes?: ExcludedRoute[]
      weather?: WeatherReport
      profileRules?: string[]
      weatherEffect?: WeatherEffect
      group?: GroupInfo
      monsoon?: MonsoonInfo
    }>(
      "/routes/multimodal",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        profile,
        departureTime,
        // Only the demo conditions are sent; "live" (the default) is what the server does anyway.
        ...(weather && weather !== "live" ? { weather } : {}),
        // Travel Together: everyone in the group (the rider included); sent only when someone comes along.
        ...(travellers && travellers.length > 0 ? { travellers } : {}),
      },
      // A plan normally takes a few seconds, but the hosted server may first have to wake up (up to half a minute).
      { timeout: 45000 },
    )
    return { routes: data.data, busAlternativeNote: data.busAlternativeNote, excludedRoutes: data.excludedRoutes, weather: data.weather, profileRules: data.profileRules, weatherEffect: data.weatherEffect, group: data.group, monsoon: data.monsoon }
  },

  /**
   * Swap Now: the plan broke (the bus did not come, too crowded, rain...). Plans again from `origin` (usually where the
   * rider is now), avoiding exactly that problem, and says what changed.
   */
  async swap(
    origin: GeoLocation,
    destination: GeoLocation,
    profile: string | undefined,
    reason: SwapReason,
    context: SwapContext,
    departureTime?: string,
    weather?: WeatherMode,
    travellers?: Traveller[],
  ): Promise<{ routes: MultimodalRoute[]; swap: SwapInfo; weather?: WeatherReport; profileRules?: string[]; weatherEffect?: WeatherEffect; excludedRoutes?: ExcludedRoute[] }> {
    const { data } = await api.post<{
      success: boolean
      data: MultimodalRoute[]
      swap: SwapInfo
      weather?: WeatherReport
      profileRules?: string[]
      weatherEffect?: WeatherEffect
      excludedRoutes?: ExcludedRoute[]
    }>(
      "/routes/swap",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        profile,
        departureTime,
        reason,
        context,
        ...(weather && weather !== "live" ? { weather } : {}),
        ...(travellers && travellers.length > 0 ? { travellers } : {}),
      },
      { timeout: 45000 },
    )
    return { routes: data.data, swap: data.swap, weather: data.weather, profileRules: data.profileRules, weatherEffect: data.weatherEffect, excludedRoutes: data.excludedRoutes }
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
