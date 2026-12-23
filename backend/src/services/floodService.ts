import floodData from "../data/floodHotspots.json"
import type { MultimodalRoute, RouteSegment } from "../types/multimodal"

/**
 * Monsoon mode (5-day plan, phase 5): where water collects in Bengaluru when it rains hard.
 *
 * Two sources:
 *  - KNOWN SPOTS: BBMP's own list of 191 flood-vulnerable places (Storm Water Drain department, 2020-21), each with its
 *    position and a "vulnerable buffer" radius (floodHotspots.json, built by scripts/build-flood-hotspots.py). They only
 *    matter when it is raining: the list says where water collects, not that it is collecting now.
 *  - RIDER REPORTS: "this road / stop is flooded", live for 3 hours (flood reports, see floodReportService.ts). These apply
 *    whatever the forecast says, because a rider is standing in the water.
 */

export interface FloodSpot {
  id: string
  name: string
  latitude: number
  longitude: number
  radiusM: number
  severity: "severe" | "moderate"
  remarks: string
}

export const FLOOD_SPOTS = (floodData.spots as FloodSpot[]).map((spot) => ({ ...spot }))
export const FLOOD_SOURCE = floodData.source
export const FLOOD_SOURCE_URL = floodData.sourceUrl
export const FLOOD_NOTE = floodData.note

/** A flooded place on a route: a known spot (in rain) or a rider report. */
export interface FloodHit {
  spotId: string
  name: string
  kind: "known_spot" | "rider_report"
  severity: "severe" | "moderate"
  /** Where on the route: the leg's index and its mode. */
  segmentIndex: number
  mode: RouteSegment["mode"]
  /** Plain-language source, shown with the warning. */
  source: string
}

const R = 6371000
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Distance (m) from a point to a straight piece of path (a local flat-earth projection is plenty at city scale). */
function distanceToPiece(lat: number, lng: number, a: [number, number], b: [number, number]): number {
  const kx = Math.cos((lat * Math.PI) / 180) * 111320
  const ky = 110540
  const ax = (a[0] - lng) * kx, ay = (a[1] - lat) * ky
  const bx = (b[0] - lng) * kx, by = (b[1] - lat) * ky
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
  const px = ax + t * dx, py = ay + t * dy
  return Math.sqrt(px * px + py * py)
}

/** True when a path (GeoJSON [lng, lat] points) passes within `radius` metres of a point. */
export function pathPassesNear(coords: Array<[number, number]>, lat: number, lng: number, radius: number): boolean {
  if (coords.length === 0) return false
  if (coords.length === 1) return haversine(coords[0][1], coords[0][0], lat, lng) <= radius
  for (let i = 0; i + 1 < coords.length; i++) {
    if (distanceToPiece(lat, lng, coords[i], coords[i + 1]) <= radius) return true
  }
  return false
}

/** A place riders have reported flooded (from floodReportService), in the same shape as a known spot. */
export interface ReportedFlood {
  id: string
  name: string
  latitude: number
  longitude: number
  radiusM: number
  state: "active" | "unverified"
  reporters: number
  lastReportAt: string
}

/**
 * The flooded places a route passes: known spots only when it is raining, rider reports always (active ones; an
 * unverified single report is a warning too). A metro leg is underground or on a viaduct, so it is never "flooded".
 */
export function floodHitsForRoute(route: Pick<MultimodalRoute, "segments">, raining: boolean, reports: ReportedFlood[] = []): FloodHit[] {
  const hits: FloodHit[] = []
  const seen = new Set<string>()
  route.segments.forEach((segment, segmentIndex) => {
    if (segment.mode === "metro") return
    const coords = segment.geometry?.coordinates ?? []
    const path: Array<[number, number]> = coords.length >= 2 ? coords : [[segment.from.longitude, segment.from.latitude], [segment.to.longitude, segment.to.latitude]]
    if (raining) {
      for (const spot of FLOOD_SPOTS) {
        if (seen.has(spot.id)) continue
        if (pathPassesNear(path, spot.latitude, spot.longitude, spot.radiusM)) {
          seen.add(spot.id)
          hits.push({
            spotId: spot.id, name: spot.name, kind: "known_spot", severity: spot.severity, segmentIndex, mode: segment.mode,
            source: `BBMP list of flood-vulnerable places (2020-21)${spot.remarks ? `; BBMP's note: ${spot.remarks}` : ""}`,
          })
        }
      }
    }
    for (const report of reports) {
      if (seen.has(report.id)) continue
      if (pathPassesNear(path, report.latitude, report.longitude, report.radiusM)) {
        seen.add(report.id)
        hits.push({
          spotId: report.id, name: report.name, kind: "rider_report", severity: report.state === "active" ? "severe" : "moderate", segmentIndex, mode: segment.mode,
          source: report.state === "active"
            ? `Reported flooded by ${report.reporters} riders in the last 3 hours`
            : "Reported flooded by one rider in the last 3 hours (not yet confirmed)",
        })
      }
    }
  })
  return hits
}

/** Known spots near a point (for the map and for the "report flooding" picker). */
export function spotsNear(lat: number, lng: number, withinM: number): FloodSpot[] {
  return FLOOD_SPOTS.filter((spot) => haversine(lat, lng, spot.latitude, spot.longitude) <= withinM + spot.radiusM)
}

// ── Monsoon mode: what the routes do about it ────────────────────────────────────────────────────────────────────────

/** Minutes a bus or auto loses driving through a waterlogged spot in rain — an assumption, stated wherever it is used. */
export const FLOOD_DELAY_MIN = 10

export interface MonsoonReport {
  /** Raining (known spots matter) or riders report flooding somewhere. */
  active: boolean
  raining: boolean
  /** Flooded places the plan steered away from (a route through them was dropped for one that avoids them). */
  avoided: Array<{ name: string; kind: FloodHit["kind"]; source: string }>
  /** What the rider should know when no route avoids every flooded place. */
  note?: string
  /** Places to draw on the map: on or near the routes, and every live report. */
  markers: Array<{ id: string; name: string; latitude: number; longitude: number; radiusM: number; kind: FloodHit["kind"]; severity: "severe" | "moderate" }>
  /** One line for the banner. */
  summary: string
}

/** A hit that should change the plan: a walk through a severe spot in rain, or any non-metro leg through an active report. */
function isBlocking(hit: FloodHit, reports: ReportedFlood[]): boolean {
  if (hit.kind === "rider_report") return reports.find((r) => r.id === hit.spotId)?.state === "active"
  return hit.severity === "severe" && hit.mode === "walking"
}

/**
 * Applies Monsoon mode to candidate routes (before they are ranked): attaches each route's flood warnings, adds the
 * waterlogging delay to bus and auto legs through a severe spot in rain, and drops routes that walk through a severe spot
 * or pass an active flood report whenever another route avoids them. Never leaves a trip without an answer.
 */
export function applyMonsoon<T extends MultimodalRoute & { floodWarnings?: FloodHit[] }>(
  routes: T[],
  raining: boolean,
  reports: ReportedFlood[],
): { routes: T[]; report: MonsoonReport } {
  const active = raining || reports.length > 0
  if (!active) return { routes, report: { active: false, raining: false, avoided: [], markers: [], summary: "" } }

  const withHits = routes.map((route) => {
    const hits = floodHitsForRoute(route, raining, reports)
    let delayed = route
    const slowed = hits.filter((h) => raining && h.kind === "known_spot" && h.severity === "severe" && (h.mode === "bus" || h.mode === "auto"))
    if (slowed.length > 0) {
      const extra = new Set(slowed.map((h) => h.segmentIndex))
      const segments = route.segments.map((segment, i) => (extra.has(i) ? { ...segment, durationSeconds: segment.durationSeconds + FLOOD_DELAY_MIN * 60 } : segment))
      delayed = { ...route, segments, totalDurationSeconds: segments.reduce((sum, s) => sum + s.durationSeconds, 0) }
    }
    return { route: { ...delayed, floodWarnings: hits } as T, hits, blocking: hits.filter((h) => isBlocking(h, reports)) }
  })

  const clear = withHits.filter((entry) => entry.blocking.length === 0)
  const avoidedHits = clear.length > 0 && clear.length < withHits.length ? withHits.filter((e) => e.blocking.length > 0).flatMap((e) => e.blocking) : []
  const kept = clear.length > 0 ? clear : [...withHits].sort((a, b) => a.blocking.length - b.blocking.length)
  const avoided = [...new Map(avoidedHits.map((h) => [h.spotId, { name: h.name, kind: h.kind, source: h.source }])).values()]
  const unavoidable = clear.length === 0 ? [...new Set(withHits.flatMap((e) => e.blocking.map((h) => h.name)))] : []

  const markerFor = (id: string) => {
    const spot = FLOOD_SPOTS.find((s) => s.id === id)
    if (spot) return { id: spot.id, name: spot.name, latitude: spot.latitude, longitude: spot.longitude, radiusM: spot.radiusM, kind: "known_spot" as const, severity: spot.severity }
    const report = reports.find((r) => r.id === id)
    return report ? { id: report.id, name: report.name, latitude: report.latitude, longitude: report.longitude, radiusM: report.radiusM, kind: "rider_report" as const, severity: report.state === "active" ? "severe" as const : "moderate" as const } : null
  }
  const markerIds = new Set([...withHits.flatMap((e) => e.hits.map((h) => h.spotId)), ...reports.map((r) => r.id)])
  const markers = [...markerIds].map(markerFor).filter((m): m is NonNullable<typeof m> => m !== null)

  const onBest = kept[0]?.hits ?? []
  const summary = avoided.length > 0
    ? `Monsoon mode: avoided ${avoided.length} flooding spot${avoided.length === 1 ? "" : "s"} (${avoided.slice(0, 2).map((a) => a.name).join("; ")}${avoided.length > 2 ? "; …" : ""}).`
    : onBest.length > 0
      ? `Monsoon mode: ${onBest.length} known flooding spot${onBest.length === 1 ? " is" : "s are"} near this route — take care (${onBest.slice(0, 2).map((h) => h.name).join("; ")}).`
      : raining
        ? "Monsoon mode: no known flooding spot on this route."
        : "Riders have reported flooding nearby; this route avoids it."
  return {
    routes: kept.map((e) => e.route),
    report: {
      active: true,
      raining,
      avoided,
      markers,
      summary,
      ...(unavoidable.length > 0 ? { note: `No route avoids every flooded place (${unavoidable.slice(0, 3).join("; ")}): the one with the least is shown first. Allow extra time.` } : {}),
    },
  }
}
