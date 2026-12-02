import type { Request, Response, NextFunction } from "express"
import places from "../data/bengaluruUrbanPlaces.json"
import { BUS_ROUTES, BUS_STOPS, METRO_STATIONS } from "../data/transitData"
import { BMTC_LOCALITIES_WITHOUT_STOP } from "../data/transitDataBmtc"
import { PERSONAS, runLearningLab, type PersonaId } from "../services/learningLabService"
import { sendSuccess } from "../utils/response"

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

let coverageCache: unknown
/** Coverage numbers for the Demo Lab: every locality, how close its nearest stop/station is, and the honest gaps. */
export function getCoverage(_req: Request, res: Response) {
  if (!coverageCache) {
    const points = [...METRO_STATIONS, ...BUS_STOPS]
    const nearest = places.places.map((p) => ({
      name: p.name,
      taluk: p.taluk,
      nearestM: Math.round(Math.min(...points.map((s) => haversine(p.latitude, p.longitude, s.latitude, s.longitude)))),
    }))
    coverageCache = {
      localities: nearest.length,
      within1200m: nearest.filter((n) => n.nearestM <= 1200).length,
      medianNearestM: [...nearest].sort((a, b) => a.nearestM - b.nearestM)[Math.floor(nearest.length / 2)].nearestM,
      gaps: BMTC_LOCALITIES_WITHOUT_STOP,
      metroStations: METRO_STATIONS.length,
      busStops: BUS_STOPS.length,
      busRoutes: BUS_ROUTES.length,
      sample: nearest.filter((n) => ["Kumbalagodu", "Kengeri", "Yelahanka", "Whitefield", "Electronic City", "Anekal", "Bagalur", "Hebbal"].includes(n.name)),
    }
  }
  sendSuccess(res, coverageCache)
}

/** The learning lab: a simulated rider's choices train TransitDNA in memory (nothing stored). */
export async function postLearningLab(req: Request, res: Response, next: NextFunction) {
  try {
    const persona = req.body.persona as PersonaId
    const steps = Math.max(2, Math.min(12, Number(req.body.steps ?? 8)))
    sendSuccess(res, await runLearningLab(persona, steps))
  } catch (err) {
    next(err)
  }
}

export const PERSONA_IDS = Object.keys(PERSONAS)
