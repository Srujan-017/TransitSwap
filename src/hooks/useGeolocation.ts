import { useState, useCallback } from "react"
import { en, type TextKey } from "../i18n/en"
import { useT } from "../i18n/I18nProvider"
import type { GeoLocation } from "../types/map"

interface GeolocationState {
  location: GeoLocation | null
  error: string | null
  isLoading: boolean
}

// Exported so useNavigationSession.ts (continuous watchPosition, used by live
// navigation) can reuse the exact same error messages instead of duplicating
// them — this one-shot hook's own behavior is unchanged.
export const GEO_ERROR_MESSAGES: Record<number, string> = { 1: en["geo.1"], 2: en["geo.2"], 3: en["geo.3"] }

export function useGeolocation() {
  const { t } = useT()
  const [state, setState] = useState<GeolocationState>({
    location: null,
    error: null,
    isLoading: false,
  })

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setState((s) => ({ ...s, error: t("geo.unsupported") }))
      return
    }

    setState({ location: null, error: null, isLoading: true })

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setState({
          location: {
            name: "Current Location",
            address: "Your current location",
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
          error: null,
          isLoading: false,
        })
      },
      (err) => {
        setState({
          location: null,
          error: t(err.code in GEO_ERROR_MESSAGES ? (`geo.${err.code}` as TextKey) : "geo.failed"),
          isLoading: false,
        })
      },
      { timeout: 10000, maximumAge: 60000, enableHighAccuracy: false },
    )
  }, [t])

  const clearError = useCallback(() => setState((s) => ({ ...s, error: null })), [])

  return { ...state, requestLocation, clearError }
}
