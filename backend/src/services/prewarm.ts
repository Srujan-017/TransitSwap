import { planTrip } from "./tripPlanner"
import type { MultimodalRequest } from "../types/multimodal"

/**
 * The trips a demonstration uses (the Plan Trip page's demo trips, the Demo Lab and the exhibition guide), planned once in
 * the background when the server starts. Each plan asks the free community road router for 10-20 walking and driving
 * legs; those answers are kept for six hours (multimodalService's shared road-leg cache), so the first time a judge or a
 * visitor runs one of these trips it answers at once instead of waiting for the router. Planning writes nothing.
 */
export const PREWARM_TRIPS: Array<Pick<MultimodalRequest, "origin" | "destination">> = [
  { origin: { name: "Don Bosco Institute of Technology", latitude: 12.88226, longitude: 77.44494 }, destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 } },
  { origin: { name: "Silk Board Junction", latitude: 12.9172, longitude: 77.6232 }, destination: { name: "Majestic Kempegowda Bus Station", latitude: 12.9767, longitude: 77.5713 } },
  { origin: { name: "Hoodi Metro Station", latitude: 12.9897, longitude: 77.7126 }, destination: { name: "MG Road Metro Station", latitude: 12.9757, longitude: 77.6079 } },
  { origin: { name: "Whitefield Metro Station", latitude: 12.9698, longitude: 77.75 }, destination: { name: "Baiyappanahalli Metro Station", latitude: 12.9906, longitude: 77.653 } },
  { origin: { name: "MG Road Metro Station", latitude: 12.9757, longitude: 77.6079 }, destination: { name: "Majestic Metro Station", latitude: 12.9767, longitude: 77.5713 } },
]

let running: Promise<void> | null = null

/** Plans every demo trip once (standard rider, clear weather), one after another so the router is not flooded. */
export function prewarmDemoTrips(): Promise<void> {
  if (running) return running
  running = (async () => {
    const t0 = Date.now()
    let ok = 0
    for (const trip of PREWARM_TRIPS) {
      try {
        await planTrip({ ...trip, profile: "standard", weather: "clear" }, { skipWeatherEffect: true })
        ok++
      } catch {
        // A trip that cannot be planned right now is simply not pre-warmed.
      }
    }
    console.log(`🔥 Demo trips pre-warmed: ${ok}/${PREWARM_TRIPS.length} in ${Math.round((Date.now() - t0) / 1000)} s`)
  })()
  return running
}
