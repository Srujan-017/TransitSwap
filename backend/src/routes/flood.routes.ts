import { Router, type Request, type Response, type NextFunction } from "express"
import { body } from "express-validator"
import { optionalAuth, requireAuth } from "../middleware/auth"
import { validate } from "../middleware/validate"
import { floodReportService } from "../services/floodReportService"
import { FLOOD_NOTE, FLOOD_SOURCE, FLOOD_SOURCE_URL, FLOOD_SPOTS } from "../services/floodService"
import { sendSuccess } from "../utils/response"
import type { AuthenticatedRequest } from "../types"

/**
 * Monsoon mode (5-day plan, phase 5).
 *   GET  /api/flood/status  — BBMP's known flood-vulnerable places and riders' live flood reports (open to everyone).
 *   POST /api/flood/report  — "this road / stop is flooded" or "the water has gone", where the rider is (signed in:
 *                             a report changes routes for everyone, so it must come from an account).
 */
const router = Router()

router.get("/status", optionalAuth, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, {
      source: FLOOD_SOURCE,
      sourceUrl: FLOOD_SOURCE_URL,
      note: FLOOD_NOTE,
      knownSpots: FLOOD_SPOTS.map(({ id, name, latitude, longitude, radiusM, severity }) => ({ id, name, latitude, longitude, radiusM, severity })),
      reports: await floodReportService.liveFloods(),
    })
  } catch (err) {
    next(err)
  }
})

router.post(
  "/report",
  requireAuth,
  [
    body("latitude").isFloat({ min: 12.6, max: 13.4 }).withMessage("latitude must be inside Bengaluru"),
    body("longitude").isFloat({ min: 77.2, max: 78.0 }).withMessage("longitude must be inside Bengaluru"),
    body("placeName").optional().isString().trim().isLength({ max: 120 }),
    body("status").optional().isIn(["flooded", "cleared"]),
  ],
  validate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { latitude, longitude, placeName, status } = req.body as { latitude: number; longitude: number; placeName?: string; status?: "flooded" | "cleared" }
      const result = await floodReportService.report({ userId: req.user!.userId, latitude: Number(latitude), longitude: Number(longitude), placeName, status })
      sendSuccess(res, result, result.nextStep, 201)
    } catch (err) {
      next(err)
    }
  },
)

export default router
