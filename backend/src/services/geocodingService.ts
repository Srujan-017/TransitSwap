import axios from "axios"
import type { GeoLocation, NominatimResult } from "../types/routing"
import { AppError } from "../middleware/errorHandler"
import { createTtlCache } from "../utils/ttlCache"
import { searchLocalities, toGeoLocation } from "./localityService"

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org"
// left,top,right,bottom (lon/lat) around Bengaluru and its metro/bus corridors.
const BENGALURU_VIEWBOX = "77.30,13.25,77.95,12.60"
const USER_AGENT = "TransitSwap/2.0 (final-year-engineering-project)"

// Phase 11 (P9) — every keystroke past the frontend's debounce previously
// reached Nominatim with no server-side cache at all (PROJECT_MASTER_PLAN.md
// §26 P9). A short TTL is enough to absorb retyping/backspacing the same
// query within one search session, without serving stale geocodes for long.
// Bounded size so distinct queries across many users/sessions can't grow
// this without limit.
const searchCache = createTtlCache<GeoLocation[]>({ ttlMs: 5 * 60 * 1000, maxEntries: 500 })
// Same reasoning as searchCache — a map click near the same spot (or the
// same spot clicked twice) shouldn't re-hit Nominatim within a short window.
const reverseCache = createTtlCache<GeoLocation>({ ttlMs: 5 * 60 * 1000, maxEntries: 500 })

function normalizeQueryKey(query: string): string {
  return query.trim().toLowerCase()
}

// Rounds to ~11m precision — enough to dedupe repeat clicks near the same
// spot without needing exact floating-point equality for a cache hit.
function reverseCacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`
}

export const geocodingService = {
  // "What's here?" — resolves a clicked map coordinate to a real place name,
  // the same way Google Maps' click-for-address popup works. Reuses the
  // same Nominatim provider, User-Agent and error-handling pattern as
  // search() above rather than introducing a second geocoding path.
  async reverse(lat: number, lng: number): Promise<GeoLocation> {
    const cacheKey = reverseCacheKey(lat, lng)
    const cached = reverseCache.get(cacheKey)
    if (cached) return cached

    let response
    try {
      response = await axios.get<NominatimResult>(`${NOMINATIM_BASE}/reverse`, {
        params: {
          lat,
          lon: lng,
          format: "json",
          addressdetails: 1,
          zoom: 18,
        },
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        timeout: 8000,
      })
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        if (err.code === "ECONNABORTED") {
          throw new AppError("Reverse geocoding timed out. Please try again.", 504)
        }
        throw new AppError("Reverse geocoding service unavailable. Please try again.", 502)
      }
      throw err
    }

    if (!response.data || !response.data.display_name) {
      throw new AppError("No address found for this location.", 404)
    }

    const result: GeoLocation = {
      name: extractShortName(response.data),
      address: response.data.display_name,
      latitude: lat,
      longitude: lng,
    }

    reverseCache.set(cacheKey, result)
    return result
  },

  async search(query: string): Promise<GeoLocation[]> {
    const cacheKey = normalizeQueryKey(query)
    const cached = searchCache.get(cacheKey)
    if (cached) return cached

    // The offline gazetteer (all Bengaluru Urban localities + every station/stop) answers first; Nominatim adds
    // street-level and out-of-district places after it, and if Nominatim is unavailable the local matches still return.
    const local = searchLocalities(query, 5).map(toGeoLocation)

    let remote: GeoLocation[] = []
    let remoteError: unknown = null
    try {
      const response = await axios.get<NominatimResult[]>(`${NOMINATIM_BASE}/search`, {
        params: {
          q: query,
          format: "json",
          limit: 5,
          addressdetails: 1,
          // Prefer Bengaluru: results inside this box rank first (bounded=0 keeps
          // places elsewhere in India available, just lower down).
          countrycodes: "in",
          viewbox: BENGALURU_VIEWBOX,
          bounded: 0,
        },
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        timeout: 8000,
      })
      remote = response.data.map((result) => ({
        name: extractShortName(result),
        address: result.display_name,
        latitude: parseFloat(result.lat),
        longitude: parseFloat(result.lon),
      }))
    } catch (err: unknown) {
      remoteError = err
    }

    if (remoteError && local.length === 0) {
      const err = remoteError
      if (axios.isAxiosError(err)) {
        if (err.code === "ECONNABORTED") {
          throw new AppError("Location search timed out. Please try again.", 504)
        }
        throw new AppError("Location search service unavailable. Please try again.", 502)
      }
      throw err
    }

    // Local matches first; drop a remote hit that is the same spot (within ~150 m) as one already listed.
    const results = [...local]
    for (const hit of remote) {
      const duplicate = results.some((r) => Math.abs(r.latitude - hit.latitude) < 0.0014 && Math.abs(r.longitude - hit.longitude) < 0.0014)
      if (!duplicate) results.push(hit)
    }
    const limited = results.slice(0, 8)

    // Only cache a complete result set — never cache a result that is missing the online half because of a failure.
    if (!remoteError) searchCache.set(cacheKey, limited)
    return limited
  },
}

function extractShortName(result: NominatimResult): string {
  const addr = result.address
  if (!addr) return result.display_name.split(",")[0].trim()
  const name =
    addr.road ??
    addr.suburb ??
    addr.city ??
    addr.town ??
    addr.village ??
    result.display_name.split(",")[0]
  return name.trim()
}
