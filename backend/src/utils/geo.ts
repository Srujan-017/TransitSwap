/** Straight-line distance between two places, in metres. */
export function haversineDistance(latitude1: number, longitude1: number, latitude2: number, longitude2: number): number {
  const rad = Math.PI / 180
  const a = Math.sin(((latitude2 - latitude1) * rad) / 2) ** 2 + Math.cos(latitude1 * rad) * Math.cos(latitude2 * rad) * Math.sin(((longitude2 - longitude1) * rad) / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a))
}
