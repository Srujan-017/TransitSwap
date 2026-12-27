/**
 * The "Accessibility map of Bengaluru": how a wheelchair user gets from each locality to Majestic, beside a standard rider,
 * and what each metro station's lift is worth. The data is written by backend/scripts/build-access-map.ts and shipped with
 * the page, so it works while the server sleeps.
 */
export type AreaKind = "at_destination" | "metro_on_foot" | "metro_and_cab" | "cab_only"
export const AREA_KINDS: AreaKind[] = ["metro_on_foot", "metro_and_cab", "cab_only", "at_destination"]

/** Each kind has its own colour AND shape, on the map and in the key. */
export const AREA_LOOK: Record<AreaKind, { color: string; shape: string }> = {
  metro_on_foot: { color: "#0f766e", shape: "M8 2.2 13.4 12.6H2.6Z" }, // triangle
  metro_and_cab: { color: "#1f5bd8", shape: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z" }, // circle
  cab_only: { color: "#b45309", shape: "M3 3h10v10H3Z" }, // square
  at_destination: { color: "#334155", shape: "M8 1.5 14.5 8 8 14.5 1.5 8Z" }, // diamond
}

export interface AccessArea {
  name: string
  latitude: number
  longitude: number
  kind: AreaKind
  minutes: number | null
  fare: number | null
  standardMinutes: number | null
  standardFare: number | null
  /** Stations where the wheelchair user gets on or off, so where the lift must work. */
  stations: string[]
}
export interface AccessLift { stationId: string; name: string; nameKn?: string; areas: string[]; loseMetro: number; extraMinutes: number | null; extraFare: number | null }
export interface AccessMapData {
  note: string
  builtOn: string
  destination: { stationId: string; name: string; latitude: number; longitude: number }
  areas: AccessArea[]
  lifts: AccessLift[]
}

/** A station with a problem reported by riders right now (GET /accessibility/live-status). */
export interface LiveStation { stationId: string; stationName: string; issues: Array<{ issueType: string; state: string }> }

const middle = (values: Array<number | null>): number => {
  const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/** Areas of each kind, and the middle trip for each rider (areas already at Majestic left out). */
export function summariseAccess(data: AccessMapData) {
  const counts = Object.fromEntries(AREA_KINDS.map((kind) => [kind, data.areas.filter((a) => a.kind === kind).length])) as Record<AreaKind, number>
  const far = data.areas.filter((a) => a.kind !== "at_destination")
  return {
    counts,
    areas: far.length,
    wheelchair: { minutes: middle(far.map((a) => a.minutes)), fare: middle(far.map((a) => a.fare)) },
    standard: { minutes: middle(far.map((a) => a.standardMinutes)), fare: middle(far.map((a) => a.standardFare)) },
  }
}

/** Lifts confirmed broken right now, the repair that helps the most areas first. */
export function repairOrder(data: AccessMapData, live: LiveStation[]): Array<{ stationId: string; name: string; nameKn?: string; areas: number }> {
  return live
    .filter((s) => s.issues.some((i) => i.issueType === "lift_unavailable" && i.state === "active"))
    .map((s) => {
      const lift = data.lifts.find((l) => l.stationId === s.stationId)
      return { stationId: s.stationId, name: s.stationName, ...(lift?.nameKn ? { nameKn: lift.nameKn } : {}), areas: lift?.areas.length ?? 0 }
    })
    .sort((a, b) => b.areas - a.areas || a.name.localeCompare(b.name))
}
