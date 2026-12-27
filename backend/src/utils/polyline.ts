/** Google's encoded-polyline format (5 decimals, about 1 m), for lines kept in the repo's data files. */
export type LngLat = [number, number]

export function decodePolyline(encoded: string): LngLat[] {
  const points: LngLat[] = []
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
  return points
}

export function encodePolyline(points: LngLat[]): string {
  let out = "", lastLat = 0, lastLng = 0
  const put = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1
    while (value >= 0x20) {
      out += String.fromCharCode((0x20 | (value & 0x1f)) + 63)
      value >>= 5
    }
    out += String.fromCharCode(value + 63)
  }
  for (const [lngDeg, latDeg] of points) {
    const lat = Math.round(latDeg * 1e5), lng = Math.round(lngDeg * 1e5)
    put(lat - lastLat)
    put(lng - lastLng)
    lastLat = lat
    lastLng = lng
  }
  return out
}
