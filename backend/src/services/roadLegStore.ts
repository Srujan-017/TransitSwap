import savedLegs from "../data/roadLegs.json"
import type { RouteSegment, TurnStep } from "../types/multimodal"
import type { TransportMode } from "../types/routing"
import { decodePolyline, encodePolyline } from "../utils/polyline"
import { createTtlCache } from "../utils/ttlCache"

/**
 * Walking and driving legs, shared by every search on this server so the free road router is asked as little as possible:
 *  - legs saved in the repo (data/roadLegs.json, scripts/build-road-legs.ts): the walks between stops and stations that lie
 *    close together, and every leg of the demo trips. Streets do not move, so these never need the router;
 *  - legs fetched since the server started, kept for six hours;
 *  - one request serves everyone asking for the same leg at the same time;
 *  - a leg that failed is left alone for a minute (with one retry, for a route about to be shown). The ten profiles of
 *    "compare all" used to repeat each other's failed requests.
 */
export interface RoadLegEstimate {
  distanceMeters: number
  durationSeconds: number
  geometry: RouteSegment["geometry"]
  // Turn-by-turn steps, when the road router supplied them (absent for the straight-line fallback).
  steps?: TurnStep[]
  // Measured by the router, but its path has not been asked for: the line is straight (see routingService.measure).
  undrawn?: true
  // The router did not answer, or gave a walk shorter than the straight line: distance and time are worked out from the straight line.
  estimated?: true
  // Walking only: the router's path was an implausible detour, so this leg is a straight-line estimate (isImplausibleWalk).
  noFootpathFound?: { routedMeters: number; straightMeters: number }
}

export const FAILED_LEG_REST_MS = 60_000

type Place = { latitude: number; longitude: number }
export function legKey(mode: TransportMode, from: Place, to: Place): string {
  return `${mode}:${from.latitude.toFixed(6)},${from.longitude.toFixed(6)}>${to.latitude.toFixed(6)},${to.longitude.toFixed(6)}`
}

// ── Legs saved in the repo, kept small: the line as an encoded polyline, the steps as short lists ────────────────────
type SavedStep = [instruction: string, metres: number, seconds: number, type: string, modifier: string, street: string, lng: number, lat: number]
export interface SavedLeg { m: number; s: number; line: string; steps?: SavedStep[]; noPath?: [routed: number, straight: number]; est?: 1 }

export function packLeg(leg: RoadLegEstimate): SavedLeg {
  return {
    m: leg.distanceMeters,
    s: leg.durationSeconds,
    line: encodePolyline(leg.geometry.coordinates),
    ...(leg.steps ? { steps: leg.steps.map((t): SavedStep => [t.instruction, t.distanceMeters, t.durationSeconds, t.type, t.modifier ?? "", t.street ?? "", ...t.location]) } : {}),
    ...(leg.noFootpathFound ? { noPath: [leg.noFootpathFound.routedMeters, leg.noFootpathFound.straightMeters] } : {}),
    ...(leg.estimated ? { est: 1 } : {}),
  }
}

export function unpackLeg(saved: SavedLeg): RoadLegEstimate {
  return {
    distanceMeters: saved.m,
    durationSeconds: saved.s,
    geometry: { type: "LineString", coordinates: decodePolyline(saved.line) },
    ...(saved.steps
      ? {
          steps: saved.steps.map(([instruction, distanceMeters, durationSeconds, type, modifier, street, lng, lat]) => ({
            instruction, distanceMeters, durationSeconds, type, ...(modifier ? { modifier } : {}), ...(street ? { street } : {}), location: [lng, lat] as [number, number],
          })),
        }
      : {}),
    ...(saved.noPath ? { noFootpathFound: { routedMeters: saved.noPath[0], straightMeters: saved.noPath[1] } } : {}),
    ...(saved.est ? { estimated: true as const } : {}),
  }
}

const SAVED = savedLegs.legs as unknown as Record<string, SavedLeg>
const unpacked = new Map<string, RoadLegEstimate>()

// ── Legs fetched since the start ─────────────────────────────────────────────────────────────────────────────────────
function savedLeg(key: string): RoadLegEstimate | undefined {
  const known = unpacked.get(key)
  if (known || !Object.prototype.hasOwnProperty.call(SAVED, key)) return known
  const leg = unpackLeg(SAVED[key])
  unpacked.set(key, leg)
  return leg
}

const newCache = () => createTtlCache<RoadLegEstimate>({ ttlMs: 6 * 60 * 60 * 1000, maxEntries: 2000 })

function createLegStore(saved: (key: string) => RoadLegEstimate | undefined) {
  let fetched = newCache()
  const inFlight = new Map<string, Promise<RoadLegEstimate | null>>()
  const resting = new Map<string, { failedAt: number; retried: boolean }>()
  const get = (key: string) => saved(key) ?? fetched.get(key)
  return {
    get,
    reset(): void {
      fetched = newCache()
      inFlight.clear()
      resting.clear()
    },

    /**
     * The leg, from the store or from `load`; null when the router has no answer. `load` runs once however many ask at the same
     * time, and not again within a minute (or `restMs`) of failing, except once for a caller that says `retry`.
     */
    async share(key: string, load: () => Promise<RoadLegEstimate | null>, options: { retry?: boolean; restMs?: number } = {}): Promise<RoadLegEstimate | null> {
      const known = get(key)
      if (known) return known
      const running = inFlight.get(key)
      if (running) return running
      const rest = resting.get(key)
      const sinceFailure = rest ? Date.now() - rest.failedAt : Infinity
      if (sinceFailure < (options.restMs ?? FAILED_LEG_REST_MS) && !(options.retry && !rest?.retried)) return null

      const request = (async () => {
        const leg = await load().catch(() => null)
        if (leg) {
          fetched.set(key, leg)
          resting.delete(key)
        } else {
          // Forget old failures now and then, so the list cannot grow without end.
          if (resting.size > 2000) for (const [old, { failedAt }] of resting) if (Date.now() - failedAt >= FAILED_LEG_REST_MS) resting.delete(old)
          resting.set(key, { failedAt: Date.now(), retried: sinceFailure < FAILED_LEG_REST_MS })
        }
        return leg
      })()
      inFlight.set(key, request)
      try {
        return await request
      } finally {
        inFlight.delete(key)
      }
    },
  }
}

/** Legs with their real path. */
export const roadLegStore = createLegStore(savedLeg)
/** Legs the router has only measured, for options still being compared. */
export const measuredLegStore = createLegStore(() => undefined)

export function resetRoadLegStoreForTesting(): void {
  roadLegStore.reset()
  measuredLegStore.reset()
}
