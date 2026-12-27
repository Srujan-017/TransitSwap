import { gunzipSync } from "node:zlib"
import packed from "../data/bmtcFull.json"
import { haversineDistance } from "../utils/geo"

/**
 * BMTC's whole timetable (upgrade plan, task 18): every stop, bus number, departure and stop-to-stop fare of the community GTFS
 * feed, built by scripts/build-bmtc-full.py. Unpacked on first use only: a server that never asks for it pays nothing.
 */
export interface FullStop { id: string; name: string; latitude: number; longitude: number }
export interface FullPattern {
  route: number
  headsign: string
  /** Places in FullNetwork.stops, in the order the bus visits them. */
  stops: number[]
  /** Minutes from the first stop to each stop. */
  minutes: number[]
  /** Departures from the first stop in minutes after midnight, by the days they run ("1111100" = Monday to Friday). */
  departures: Array<[days: string, starts: number[]]>
  fares: string
}
export interface FullNetwork {
  stops: FullStop[]
  routes: Array<{ id: string; number: string; name: string; description: string }>
  patterns: FullPattern[]
  prices: number[]
  /** Every pattern that visits a stop, with the stop's place on it. */
  patternsAt: Array<Array<[pattern: number, position: number]>>
  /** The stops within `metres` of a point, nearest first. */
  stopsNear(latitude: number, longitude: number, metres: number): Array<{ stop: number; metres: number }>
}

export interface PackedNetwork {
  prices: number[]
  stops: Array<[id: string, name: string, latitudeE5: number, longitudeE5: number]>
  routes: Array<[id: string, number: string, name: string, description: string]>
  patterns: Array<{ r: number; h: string; s: number[]; t: number[]; d: Record<string, number[]>; f: string }>
}

const CELL = 0.005 // degrees: about 550 m
const cellOf = (latitude: number, longitude: number) => `${Math.floor(latitude / CELL)},${Math.floor(longitude / CELL)}`

export function networkFrom(data: PackedNetwork): FullNetwork {
  const stops = data.stops.map(([id, name, lat, lng]) => ({ id, name, latitude: lat / 1e5, longitude: lng / 1e5 }))
  const patternsAt: FullNetwork["patternsAt"] = stops.map(() => [])
  const patterns = data.patterns.map((p, index): FullPattern => {
    let at = 0
    p.s.forEach((stop, position) => patternsAt[stop].push([index, position]))
    return { route: p.r, headsign: p.h, stops: p.s, minutes: p.t.map((tenths) => (at += tenths) / 10), departures: Object.entries(p.d), fares: p.f }
  })
  const cells = new Map<string, number[]>()
  stops.forEach((s, i) => {
    const key = cellOf(s.latitude, s.longitude)
    const cell = cells.get(key)
    if (cell) cell.push(i)
    else cells.set(key, [i])
  })
  return {
    stops, patterns, patternsAt, prices: data.prices,
    routes: data.routes.map(([id, number, name, description]) => ({ id, number, name, description })),
    stopsNear(latitude, longitude, metres) {
      const reach = Math.ceil(metres / 100_000 / CELL) + 1
      const near: Array<{ stop: number; metres: number }> = []
      for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) {
        for (const stop of cells.get(cellOf(latitude + i * CELL, longitude + j * CELL)) ?? []) {
          const away = haversineDistance(latitude, longitude, stops[stop].latitude, stops[stop].longitude)
          if (away <= metres) near.push({ stop, metres: away })
        }
      }
      return near.sort((a, b) => a.metres - b.metres)
    },
  }
}

let loaded: FullNetwork | null = null
export function loadFullNetwork(): FullNetwork {
  loaded ??= networkFrom(JSON.parse(gunzipSync(Buffer.from(packed.data, "base64")).toString("utf8")) as PackedNetwork)
  return loaded
}

const NO_FARE = "!"
const FIRST_CODE = 35

/** BMTC's own fare between two places on a pattern (from before to), or null where its data has none. */
export function fareBetween(pattern: number, from: number, to: number): number | null {
  const { patterns, prices } = loadFullNetwork()
  const { stops, fares } = patterns[pattern]
  const code = fares[from * stops.length - (from * (from + 1)) / 2 + to - from - 1]
  return code === undefined || code === NO_FARE ? null : prices[code.charCodeAt(0) - FIRST_CODE]
}

/** The fare to show: BMTC's own, or the same bus's published fare for the most similar distance, marked as an estimate. */
export function estimateFare(pattern: number, from: number, to: number): { fare: number; estimated: boolean } {
  const known = fareBetween(pattern, from, to)
  if (known !== null) return { fare: known, estimated: false }
  const network = loadFullNetwork()
  const stops = network.patterns[pattern].stops.map((s) => network.stops[s])
  const along = [0]
  for (let i = 1; i < stops.length; i++) along.push(along[i - 1] + haversineDistance(stops[i - 1].latitude, stops[i - 1].longitude, stops[i].latitude, stops[i].longitude))
  const wanted = along[to] - along[from]
  let best = { away: Infinity, fare: 0 }
  for (let a = 0; a < stops.length; a++) for (let b = a + 1; b < stops.length; b++) {
    const away = Math.abs(along[b] - along[a] - wanted)
    if (away >= best.away) continue
    const fare = fareBetween(pattern, a, b)
    if (fare !== null) best = { away, fare }
  }
  // A bus with no published fare at all: BMTC's ordinary stages, roughly Rs 6 to start and Rs 2 a kilometre, at most Rs 32.
  return { fare: best.fare || Math.min(32, Math.round(6 + (wanted / 1000) * 2)), estimated: true }
}
