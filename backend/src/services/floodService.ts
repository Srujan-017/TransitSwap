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

/** Quick check before the exact one: is the point inside the path's bounding box, widened by the radius? */
function boxAround(coords: Array<[number, number]>): (lat: number, lng: number, radius: number) => boolean {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity
  for (const [lng, lat] of coords) {
    west = Math.min(west, lng); east = Math.max(east, lng); south = Math.min(south, lat); north = Math.max(north, lat)
  }
  return (lat, lng, radius) => {
    const margin = (radius * 1.1) / 100000 // over a degree's length in metres here, so the box is never too small
    return lng >= west - margin && lng <= east + margin && lat >= south - margin && lat <= north + margin
  }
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
    const mayPass = boxAround(path)
    if (raining) {
      for (const spot of FLOOD_SPOTS) {
        if (seen.has(spot.id) || !mayPass(spot.latitude, spot.longitude, spot.radiusM)) continue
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

/** What is flooded right now: known spots count when it rains, riders' reports always. */
export interface FloodConditions {
  raining: boolean
  reports: ReportedFlood[]
}

/** The legs that lose time in the water: buses and autos through a severe known spot in rain. */
function slowedLegs(hits: FloodHit[], raining: boolean): Set<number> {
  return new Set(hits.filter((h) => raining && h.kind === "known_spot" && h.severity === "severe" && (h.mode === "bus" || h.mode === "auto")).map((h) => h.segmentIndex))
}

/** What flooding costs a set of legs: the time lost, and the severe spots it passes. */
export function floodCost(segments: RouteSegment[], conditions: FloodConditions): { delaySeconds: number; severeSpotIds: string[] } {
  if (!conditions.raining && conditions.reports.length === 0) return { delaySeconds: 0, severeSpotIds: [] }
  const hits = floodHitsForRoute({ segments }, conditions.raining, conditions.reports)
  return {
    delaySeconds: slowedLegs(hits, conditions.raining).size * FLOOD_DELAY_MIN * 60,
    severeSpotIds: hits.filter((h) => h.severity === "severe").map((h) => h.spotId),
  }
}

/** A route that stays out of the water goes first when it takes at most this much longer. */
export const FLOOD_AVOID_MAX_EXTRA_MIN = 15

type WithFloods = { totalDurationSeconds: number; floodWarnings?: Array<{ spotId: string; name: string; severity: "severe" | "moderate" }> }

/** The severe spots on each route, leaving out those every route passes (nothing can be done about them). */
function avoidableSpots(routes: WithFloods[]): Array<Map<string, string>> {
  const spots = routes.map((route) => new Map((route.floodWarnings ?? []).filter((w) => w.severity === "severe").map((w) => [w.spotId, w.name])))
  const shared = [...(spots[0]?.keys() ?? [])].filter((id) => spots.every((own) => own.has(id)))
  for (const own of spots) for (const id of shared) own.delete(id)
  return spots
}

/**
 * Moves the route that passes the fewest severe flooding spots to the top when it takes at most FLOOD_AVOID_MAX_EXTRA_MIN
 * longer than the one now first. The other routes keep their order.
 */
export function preferFloodFree<T extends MultimodalRoute>(ranked: T[]): T[] {
  if (ranked.length <= 1) return ranked
  const spots = avoidableSpots(ranked)
  const limit = ranked[0].totalDurationSeconds + FLOOD_AVOID_MAX_EXTRA_MIN * 60
  let best = 0
  ranked.forEach((route, i) => {
    if (route.totalDurationSeconds <= limit && spots[i].size < spots[best].size) best = i
  })
  return best === 0 ? ranked : [ranked[best], ...ranked.filter((_, i) => i !== best)]
}

/** The severe spots the first route stays out of although another listed route passes them. */
export function spotsFirstAvoids(routes: WithFloods[]): string[] {
  const [first, ...others] = avoidableSpots(routes)
  return [...new Map(others.flatMap((own) => [...own]).filter(([id]) => !first.has(id))).values()]
}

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
    const extra = slowedLegs(hits, raining)
    if (extra.size > 0) {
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

/** The place in one of BBMP's entries, without its remarks: "SILK BOARD due to choked Rsd and shoulder drain" -> "Silk Board". */
export function floodPlace(name: string): string {
  const place = name.replace(/\s+(due to|lead off|leading to)\b.*$/i, "").trim() || name
  return place === place.toUpperCase() ? place.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : place
}

/**
 * The report for the routes as finally listed: the banner describes the route now first, and the map shows the spots on the
 * listed routes, the ones steered away from, and every live report.
 */
export function describeMonsoon(report: MonsoonReport, listed: WithFloods[]): MonsoonReport {
  const avoided = [...new Set([...report.avoided.map((a) => a.name), ...spotsFirstAvoids(listed)])]
  const passed = [...new Set((listed[0]?.floodWarnings ?? []).map((w) => w.name))]
  const names = (list: string[]) => `${list.slice(0, 2).map(floodPlace).join("; ")}${list.length > 2 ? "; …" : ""}`
  const parts = [
    ...(avoided.length > 0 ? [`avoided ${avoided.length} flooding spot${avoided.length === 1 ? "" : "s"} (${names(avoided)})`] : []),
    ...(passed.length > 0 ? [`${passed.length} known flooding spot${passed.length === 1 ? " is" : "s are"} near this route — take care (${names(passed)})`] : []),
  ]
  const onList = new Set(listed.flatMap((route) => (route.floodWarnings ?? []).map((w) => w.spotId)))
  return {
    ...report,
    markers: report.markers.filter((m) => m.kind === "rider_report" || onList.has(m.id) || avoided.includes(m.name)),
    ...(parts.length > 0 ? { summary: `Monsoon mode: ${parts.join("; ")}.` } : {}),
  }
}
