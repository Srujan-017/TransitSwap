import places from "../data/bengaluruUrbanPlaces.json"
import { METRO_STATIONS, BUS_STOPS } from "../data/transitData"
import type { GeoLocation } from "../types/routing"

/**
 * Offline place search over the Bengaluru Urban gazetteer (221 real localities, names and centres from OpenStreetMap,
 * committed in bengaluruUrbanPlaces.json) plus every metro station and bus stop of the seeded network. It answers
 * without any network call, so every locality of the district — Kumbalagodu, Kengeri, Bagalur, ... — can always be
 * found and routed from, even when the online geocoder is slow, rate-limited or down.
 */
export interface LocalityEntry extends GeoLocation {
  kind: "locality" | "metro" | "bus"
}

const norm = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()

export const LOCALITIES: LocalityEntry[] = [
  ...places.places.map((p) => ({
    name: p.name,
    address: `${p.name}, ${p.taluk}, Bengaluru Urban, Karnataka, India`,
    latitude: p.latitude,
    longitude: p.longitude,
    kind: "locality" as const,
  })),
  ...METRO_STATIONS.map((s) => ({
    name: s.name, address: `${s.name}, Namma Metro (${s.line} line), Bengaluru`, latitude: s.latitude, longitude: s.longitude, kind: "metro" as const,
  })),
  ...BUS_STOPS.map((s) => ({
    name: s.name, address: `${s.name}, BMTC bus stop, Bengaluru`, latitude: s.latitude, longitude: s.longitude, kind: "bus" as const,
  })),
]

const INDEX = LOCALITIES.map((entry) => ({ entry, key: norm(entry.name) }))
const KIND_ORDER: Record<LocalityEntry["kind"], number> = { locality: 0, metro: 1, bus: 2 }

/**
 * How well a locality matched: 0 exact name, 1 name starts with the query, 2 a word starts with it, 3 the query
 * appears inside the name. 0-2 are "strong" matches (listed before online results), 3 is "weak" (listed after).
 */
export type LocalityMatchScore = 0 | 1 | 2 | 3

/** Best matches first: exact name, then names starting with the query, then word-prefix, then substring. */
export function searchLocalitiesScored(query: string, limit = 5): Array<{ entry: LocalityEntry; score: LocalityMatchScore }> {
  const q = norm(query.split(",")[0] ?? query)
  if (q.length < 2) return []
  const scored: { entry: LocalityEntry; score: LocalityMatchScore }[] = []
  for (const { entry, key } of INDEX) {
    let score: LocalityMatchScore | -1 = -1
    if (key === q) score = 0
    else if (key.startsWith(q)) score = 1
    else if (key.split(" ").some((word) => word.startsWith(q))) score = 2
    else if (key.includes(q)) score = 3
    if (score !== -1) scored.push({ entry, score })
  }
  scored.sort((a, b) => a.score - b.score || KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind] || a.entry.name.length - b.entry.name.length)
  return scored.slice(0, limit)
}

/** Best matches first: exact name, then names starting with the query, then word-prefix, then substring. */
export function searchLocalities(query: string, limit = 5): LocalityEntry[] {
  return searchLocalitiesScored(query, limit).map((s) => s.entry)
}

export function toGeoLocation(entry: LocalityEntry): GeoLocation {
  return { name: entry.name, address: entry.address, latitude: entry.latitude, longitude: entry.longitude }
}
