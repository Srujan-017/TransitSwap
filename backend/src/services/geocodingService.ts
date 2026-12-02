import axios from "axios"
import type { GeoLocation, NominatimResult } from "../types/routing"
import { AppError } from "../middleware/errorHandler"
import { createTtlCache } from "../utils/ttlCache"
import { searchLocalitiesScored, toGeoLocation } from "./localityService"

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
      name: extractReverseName(response.data),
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

    // The offline gazetteer (all Bengaluru Urban localities + every station/stop) answers first when it matches the
    // name strongly (exact / starts with / a word starts with); Nominatim's places (colleges, buildings, streets, places
    // outside the district) come next; weak local matches (the text only appears inside a name) come last. If Nominatim
    // is unavailable the local matches still return.
    const scoredLocal = searchLocalitiesScored(query, 5)
    const local = scoredLocal.filter((s) => s.score <= 2).map((s) => toGeoLocation(s.entry))
    const weakLocal = scoredLocal.filter((s) => s.score === 3).map((s) => toGeoLocation(s.entry))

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

    if (remoteError && local.length === 0 && weakLocal.length === 0) {
      const err = remoteError
      if (axios.isAxiosError(err)) {
        if (err.code === "ECONNABORTED") {
          throw new AppError("Location search timed out. Please try again.", 504)
        }
        throw new AppError("Location search service unavailable. Please try again.", 502)
      }
      throw err
    }

    // Strong local matches, then online places, then weak local matches; a hit that is the same spot (within
    // ~150 m) as one already listed is dropped.
    const results = [...local]
    for (const hit of [...remote, ...weakLocal]) {
      const duplicate = results.some((r) => Math.abs(r.latitude - hit.latitude) < 0.0014 && Math.abs(r.longitude - hit.longitude) < 0.0014)
      if (!duplicate) results.push(hit)
    }
    const limited = results.slice(0, 8)

    // Only cache a complete result set — never cache a result that is missing the online half because of a failure.
    if (!remoteError) searchCache.set(cacheKey, limited)
    return limited
  },
}

// The matched object's own OSM key, where Nominatim puts its name inside `address` (e.g. amenity: "Don Bosco
// Institute of Technology"). Checked before the surrounding areas so a college, station or shop is called by its name.
const POI_KEYS = [
  "amenity", "building", "shop", "office", "tourism", "leisure", "railway", "aeroway", "historic",
  "man_made", "healthcare", "craft", "club", "emergency",
] as const
// The surrounding areas, smallest first.
const AREA_KEYS = ["neighbourhood", "quarter", "hamlet", "suburb", "village", "town", "city_district", "city"] as const

function isRoadHit(result: NominatimResult): boolean {
  return result.class === "highway" || result.category === "highway" || result.addresstype === "road"
}

function firstOf(address: NominatimResult["address"], keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = address?.[key]?.trim()
    if (value) return value
  }
  return undefined
}

/**
 * The short name shown for a search result: the place the rider searched for, never the road it stands on. Searching
 * "Don Bosco" returns the college with `name: "Don Bosco Institute of Technology"` and `address.road:
 * "Bengaluru-Mysuru Expressway"` — the college's own name is the answer. A road is only used when the result IS a road,
 * or when nothing else is known.
 */
export function extractShortName(result: NominatimResult): string {
  const own = result.name?.trim()
  if (own && !isRoadHit(result)) return own
  const poi = firstOf(result.address, POI_KEYS)
  if (poi) return poi
  if (own) return own
  const area = firstOf(result.address, AREA_KEYS)
  if (area) return area
  return (result.address?.road ?? result.display_name.split(",")[0]).trim()
}

/**
 * The name for a clicked map point: a named place if the point is one, otherwise "Near <road>, <area>" — honest that the
 * point is on (or near) that road rather than pretending the road is the destination.
 */
// Names that say what a thing is but not where it is — "Platform 1", "Gate 2", "Entrance B" — or are only a code ("A",
// "12"). A map click on one gives the name with its road or area, e.g. "Platform 1, Mahatma Gandhi Road".
const GENERIC_NAME = /^(platform|gate|entrance|entry|exit|parking|car park|lift|elevator|escalator|toilet|stairs?|staircase|bay|block|wing|tower|building|shed|shelter)\b/i

function withWhere(name: string, result: NominatimResult): string {
  if (!GENERIC_NAME.test(name) && !/^[\p{L}\p{N}]{1,3}$/u.test(name)) return name
  const where = result.address?.road?.trim() ?? firstOf(result.address, AREA_KEYS)
  return where && !name.includes(where) ? `${name}, ${where}` : name
}

export function extractReverseName(result: NominatimResult): string {
  const own = result.name?.trim()
  if (own && !isRoadHit(result)) return withWhere(own, result)
  const poi = firstOf(result.address, POI_KEYS)
  if (poi) return withWhere(poi, result)
  const road = result.address?.road?.trim() ?? (own && isRoadHit(result) ? own : undefined)
  const area = firstOf(result.address, AREA_KEYS)
  if (road && area) return `Near ${road}, ${area}`
  if (road) return `Near ${road}`
  if (area) return area
  return result.display_name.split(",")[0].trim()
}
