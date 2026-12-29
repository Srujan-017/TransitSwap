import api from "./api"
import { weatherFields } from "./riderWeather"
import type { GeoLocation } from "../types/map"
import type { ExcludedRoute, FailSafeReport, GroupInfo, LegPath, MonsoonInfo, MultimodalRoute, NearbyTransitResponse, NoMetro, QuieterTime, ProfileComparison, RiderAnswers, RouteSegment, SwapContext, SwapInfo, SwapReason, Traveller, WeatherEffect, WeatherMode, WeatherReport } from "../types/multimodal"

/** What a set of routes was planned for. */
export interface PlannedTrip extends RiderAnswers {
  origin: GeoLocation
  destination: GeoLocation
  profile?: string
  departureTime?: string
  weather?: WeatherMode
  travellers?: Traveller[]
}

export const multimodalService = {
  async getRoutes(
    origin: GeoLocation,
    destination: GeoLocation,
    profile?: string,
    departureTime?: string,
    weather?: WeatherMode,
    travellers?: Traveller[],
    answers?: RiderAnswers,
  ): Promise<{ routes: MultimodalRoute[]; busAlternativeNote?: string; excludedRoutes?: ExcludedRoute[]; weather?: WeatherReport; profileRules?: string[]; weatherEffect?: WeatherEffect; group?: GroupInfo; monsoon?: MonsoonInfo; noMetro?: NoMetro; quieterTime?: QuieterTime }> {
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
      noMetro?: NoMetro
      quieterTime?: QuieterTime
    }>(
      "/routes/multimodal",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        profile,
        departureTime,
        // The demo condition the rider chose, or else the weather this browser sees (the server uses it if it cannot get its own).
        ...(await weatherFields(weather, departureTime)),
        // Travel Together: everyone in the group (the rider included); sent only when someone comes along.
        ...(travellers && travellers.length > 0 ? { travellers } : {}),
        ...answers,
      },
      // A plan normally takes a few seconds, but the hosted server may first have to wake up (up to half a minute).
      { timeout: 45000 },
    )
    return { routes: data.data, busAlternativeNote: data.busAlternativeNote, excludedRoutes: data.excludedRoutes, weather: data.weather, profileRules: data.profileRules, weatherEffect: data.weatherEffect, group: data.group, monsoon: data.monsoon, noMetro: data.noMetro, quieterTime: data.quieterTime }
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
    answers?: RiderAnswers,
  ): Promise<{ routes: MultimodalRoute[]; swap: SwapInfo; weather?: WeatherReport; profileRules?: string[]; weatherEffect?: WeatherEffect; excludedRoutes?: ExcludedRoute[]; noMetro?: NoMetro }> {
    const { data } = await api.post<{
      success: boolean
      data: MultimodalRoute[]
      swap: SwapInfo
      weather?: WeatherReport
      profileRules?: string[]
      weatherEffect?: WeatherEffect
      excludedRoutes?: ExcludedRoute[]
      noMetro?: NoMetro
    }>(
      "/routes/swap",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        profile,
        departureTime,
        reason,
        context,
        ...(await weatherFields(weather, departureTime)),
        ...(travellers && travellers.length > 0 ? { travellers } : {}),
        ...answers,
      },
      { timeout: 45000 },
    )
    return { routes: data.data, swap: data.swap, weather: data.weather, profileRules: data.profileRules, weatherEffect: data.weatherEffect, excludedRoutes: data.excludedRoutes, noMetro: data.noMetro }
  },

  /** Fail-Safe Routes: what happens to a planned route if the bus does not come, a needed lift is out or heavy rain starts. */
  async failSafe(trip: PlannedTrip, route: MultimodalRoute): Promise<FailSafeReport> {
    const place = (p: { name: string; latitude: number; longitude: number }) => ({ name: p.name, latitude: p.latitude, longitude: p.longitude })
    const { data } = await api.post<{ success: boolean; data: FailSafeReport }>(
      "/routes/fail-safe",
      {
        origin: place(trip.origin),
        destination: place(trip.destination),
        profile: trip.profile,
        departureTime: trip.departureTime,
        ...(await weatherFields(trip.weather, trip.departureTime)),
        ...(trip.travellers && trip.travellers.length > 0 ? { travellers: trip.travellers } : {}),
        busCrowd: trip.busCrowd,
        wheelchairFolds: trip.wheelchairFolds,
        legs: route.segments.map((s) => ({
          mode: s.mode,
          from: place(s.from),
          to: place(s.to),
          durationSeconds: s.durationSeconds,
          estimatedFare: s.estimatedFare,
          ...(s.transitDetails?.routeId ? { routeId: s.transitDetails.routeId } : {}),
          ...(s.transitDetails?.routeNumber ? { routeNumber: s.transitDetails.routeNumber } : {}),
          ...(s.transitDetails?.boardingAtIso ? { boardingAtIso: s.transitDetails.boardingAtIso } : {}),
          ...(s.vehicle ? { vehicle: s.vehicle } : {}),
        })),
      },
      { timeout: 45000 },
    )
    return data.data
  },

  /** The real paths of up to six walking or auto legs that came as straight lines, in the same order; null while the road service has none. */
  async legPaths(legs: RouteSegment[]): Promise<Array<LegPath | null>> {
    const at = ({ latitude, longitude }: { latitude: number; longitude: number }) => ({ latitude, longitude })
    const { data } = await api.post<{ success: boolean; data: { paths: Array<LegPath | null> } }>(
      "/routes/leg-paths",
      { legs: legs.map(({ mode, from, to }) => ({ mode, from: at(from), to: at(to) })) },
      { timeout: 45000 },
    )
    return data.data.paths
  },

  /** The same trip planned for every profile — what each chose and how it differs from Standard. */
  async compareProfiles(origin: GeoLocation, destination: GeoLocation, departureTime?: string, weather?: WeatherMode, answers?: RiderAnswers): Promise<ProfileComparison> {
    const { data } = await api.post<{ success: boolean; data: ProfileComparison }>(
      "/routes/multimodal/compare-profiles",
      {
        origin:      { name: origin.name,      latitude: origin.latitude,      longitude: origin.longitude      },
        destination: { name: destination.name, latitude: destination.latitude, longitude: destination.longitude },
        departureTime,
        ...(await weatherFields(weather, departureTime)),
        ...answers,
      },
      { timeout: 60000 },
    )
    return data.data
  },

  // Problem 11 — Nearby Transit
  async getNearbyTransit(latitude: number, longitude: number): Promise<NearbyTransitResponse> {
    const { data } = await api.get<{ success: boolean; data: NearbyTransitResponse }>(
      "/routes/nearby",
      // Often the first request of a visit, so it may have to wait for the hosted server to wake up.
      { params: { latitude, longitude }, timeout: 45000 },
    )
    return data.data
  },
}
