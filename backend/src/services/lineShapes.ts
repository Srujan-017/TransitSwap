import shapeData from "../data/lineShapes.json"
import { BUS_ROUTES } from "../data/transitData"

/**
 * The road a bus really follows and the track a metro line really follows, as [longitude, latitude] points
 * (built by scripts/build-line-shapes.py from BMTC's GTFS shapes and OpenStreetMap's track).
 */
type Point = [number, number]
const BUS = shapeData.bus as unknown as Record<string, { legs: Array<string | null> }>
const METRO = shapeData.metro as Record<string, string>
const routeStops = new Map(BUS_ROUTES.map((route) => [route.id, route.stops]))
const decoded = new Map<string, Point[]>()

/** Reads Google's encoded-polyline format (5 decimals). */
function decode(encoded: string): Point[] {
  const known = decoded.get(encoded)
  if (known) return known
  const points: Point[] = []
  let lat = 0, lng = 0, i = 0
  const next = () => {
    let shift = 0, value = 0, byte: number
    do {
      byte = encoded.charCodeAt(i++) - 63
      value |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    return value & 1 ? ~(value >> 1) : value >> 1
  }
  while (i < encoded.length) {
    lat += next()
    lng += next()
    points.push([lng / 1e5, lat / 1e5])
  }
  decoded.set(encoded, points)
  return points
}

/** Legs end to end; a leg starts where the one before it ended, so that shared point is kept once. */
function join(legs: Point[][]): Point[] {
  return legs.flatMap((leg, i) => {
    const before = i > 0 ? legs[i - 1][legs[i - 1].length - 1] : null
    return before && before[0] === leg[0][0] && before[1] === leg[0][1] ? leg.slice(1) : leg
  }).map(([lng, lat]) => [lng, lat] as Point)
}

/** The road between two stops of a bus route, in the direction of travel; null when we have no trustworthy shape. */
export function busShape(routeId: string, fromStopId: string, toStopId: string): Point[] | null {
  const stops = routeStops.get(routeId)
  const legs = BUS[routeId]?.legs
  if (!stops || !legs) return null
  const from = stops.indexOf(fromStopId), to = stops.indexOf(toStopId)
  if (from < 0 || to < 0 || from === to) return null
  const part = legs.slice(Math.min(from, to), Math.max(from, to))
  if (part.some((leg) => leg === null)) return null
  const shape = join(part.map((leg) => decode(leg!)))
  return from < to ? shape : shape.reverse()
}

/** The track through a list of neighbouring stations; null when two of them are not neighbours on a line. */
export function metroShape(stationIds: string[]): Point[] | null {
  if (stationIds.length < 2) return null
  const legs: Point[][] = []
  for (let i = 0; i + 1 < stationIds.length; i++) {
    const [from, to] = [stationIds[i], stationIds[i + 1]]
    const forward = METRO[`${from}>${to}`], backward = METRO[`${to}>${from}`]
    if (!forward && !backward) return null
    legs.push(forward ? decode(forward) : [...decode(backward)].reverse())
  }
  return join(legs)
}
