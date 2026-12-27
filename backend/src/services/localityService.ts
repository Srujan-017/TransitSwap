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
  kind: "landmark" | "locality" | "metro" | "bus"
  /** Other names riders type for the place, e.g. "DBIT". */
  aliases?: string[]
  /** The official Kannada name (metro stations, BMTC stops). */
  nameKn?: string
}

/**
 * Places OpenStreetMap's search cannot find from the short name riders type. It answers "Don Bosco" with a single
 * building in Cooke Town, so the team's own college — where the demo trip starts — only appeared for its full name.
 * Name, address and position are OpenStreetMap's own (way 984140511, amenity=college).
 */
const LANDMARKS: LocalityEntry[] = [
  {
    name: "Don Bosco Institute of Technology",
    aliases: ["DBIT", "Don Bosco IT", "Don Bosco College Kumbalagodu"],
    address: "Don Bosco Institute of Technology, Bengaluru-Mysuru Expressway, Gerupalya, Kumbalagodu, Bangalore South, Bengaluru Urban, Karnataka, 560074, India",
    latitude: 12.8822649,
    longitude: 77.4449417,
    kind: "landmark",
  },
]

const norm = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()

export const LOCALITIES: LocalityEntry[] = [
  ...LANDMARKS,
  ...places.places.map((p) => ({
    name: p.name,
    address: `${p.name}, ${p.taluk}, Bengaluru Urban, Karnataka, India`,
    latitude: p.latitude,
    longitude: p.longitude,
    kind: "locality" as const,
  })),
  ...METRO_STATIONS.map((s) => ({
    name: s.name, address: `${s.name}, Namma Metro (${s.line} line), Bengaluru`, latitude: s.latitude, longitude: s.longitude, kind: "metro" as const, nameKn: s.nameKn,
  })),
  ...BUS_STOPS.map((s) => ({
    name: s.name, address: `${s.name}, BMTC bus stop, Bengaluru`, latitude: s.latitude, longitude: s.longitude, kind: "bus" as const, nameKn: s.nameKn,
  })),
]

const KANNADA = /[\u0c80-\u0cff]/
/**
 * Kannada spelling varies in ways a rider does not notice, and speech recognition picks one: the virama and the invisible
 * joiners, long or short e and o, one word or two, with or without "metro". All of that is taken out before comparing.
 */
const normKannada = (text: string) => {
  const plain = text.normalize("NFC").replace(/[\u200b-\u200d\ufeff]/g, "")
  const withoutMetro = plain.replace(/ಮೆಟ್ರ[ೋೊ]( ನಿಲ್ದಾಣ)?/g, " ")
  // One bus stop is called just "Metro": then the word is the name.
  return (KANNADA.test(withoutMetro) ? withoutMetro : plain)
    .replace(/\u0ccd/g, "")
    .replace(/ೇ/g, "ೆ").replace(/ೋ/g, "ೊ").replace(/ೀ/g, "ಿ")
    .replace(/[^\u0c80-\u0cff0-9]+/g, " ")
    .trim()
}
/** The whole name, and the name from each later word on, all written without spaces. */
const kannadaKeys = (name: string) => {
  const words = normKannada(name).split(" ")
  return words.map((_, i) => words.slice(i).join(""))
}

/** Short names people say in Kannada where the official name is the long one. */
const KANNADA_SHORT: Record<string, string[]> = { "MG Road Metro": ["ಎಂ ಜಿ ರಸ್ತೆ", "ಎಂ ಜಿ ರೋಡ್"] }

const INDEX = LOCALITIES.map((entry) => ({ entry, keys: [entry.name, ...(entry.aliases ?? [])].map(norm), kannada: [entry.nameKn, ...(KANNADA_SHORT[entry.name] ?? [])].flatMap((name) => (name ? [kannadaKeys(name)] : [])) }))

function kannadaScore(keys: string[], q: string): LocalityMatchScore | -1 {
  if (keys[0] === q) return 0
  if (keys[0].startsWith(q)) return 1
  if (keys.some((key) => key.startsWith(q))) return 2
  return keys[0].includes(q) ? 3 : -1
}
const KIND_ORDER: Record<LocalityEntry["kind"], number> = { landmark: 0, locality: 1, metro: 2, bus: 3 }

function matchScore(key: string, q: string): LocalityMatchScore | -1 {
  if (key === q) return 0
  if (key.startsWith(q)) return 1
  if (key.split(" ").some((word) => word.startsWith(q))) return 2
  if (key.includes(q)) return 3
  return -1
}

/**
 * How well a locality matched: 0 exact name, 1 name starts with the query, 2 a word starts with it, 3 the query
 * appears inside the name. 0-2 are "strong" matches (listed before online results), 3 is "weak" (listed after).
 */
export type LocalityMatchScore = 0 | 1 | 2 | 3

const bestScore = (scores: Array<LocalityMatchScore | -1>) =>
  scores.reduce<LocalityMatchScore | -1>((best, s) => (s !== -1 && (best === -1 || s < best) ? s : best), -1)

/** Best matches first: exact name, then names starting with the query, then word-prefix, then substring. */
export function searchLocalitiesScored(query: string, limit = 5): Array<{ entry: LocalityEntry; score: LocalityMatchScore }> {
  const inKannada = KANNADA.test(query)
  const q = inKannada ? normKannada(query).replace(/ /g, "") : norm(query.split(",")[0] ?? query)
  if (q.length < 2) return []
  const scored: { entry: LocalityEntry; score: LocalityMatchScore }[] = []
  for (const { entry, keys, kannada } of INDEX) {
    // The best of the place's name and its aliases.
    const score = inKannada ? bestScore(kannada.map((name) => kannadaScore(name, q))) : keys.reduce<LocalityMatchScore | -1>((best, key) => {
      const s = matchScore(key, q)
      return s !== -1 && (best === -1 || s < best) ? s : best
    }, -1)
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
