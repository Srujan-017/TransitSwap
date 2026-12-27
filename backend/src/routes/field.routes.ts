import { Router, type NextFunction, type Response } from "express"
import { body } from "express-validator"
import { requireAdmin, requireAuth } from "../middleware/auth"
import { validate } from "../middleware/validate"
import { RIDE_MODES } from "../models/RideLog"
import { rideLogService, type RideInput } from "../services/rideLogService"
import type { AuthenticatedRequest } from "../types"
import { sendSuccess } from "../utils/response"

/**
 * What the team measures on the road (upgrade plan, tasks 7 and 8).
 *   POST /api/field/rides          a ride somebody took: planned against real times and fare (signed in)
 *   GET  /api/field/rides/summary  how far off the planner was, over all rides (open: it names no place and no person)
 *   GET  /api/field/rides.csv      every ride, for the report (admins)
 */
const router = Router()
const MAX_MINUTES = 600

router.post(
  "/rides",
  requireAuth,
  [
    body("clientId").isString().isLength({ min: 6, max: 60 }),
    body("from").isString().trim().isLength({ min: 1, max: 160 }),
    body("to").isString().trim().isLength({ min: 1, max: 160 }),
    body("leftAt").isISO8601(),
    body(["plannedMinutes", "actualMinutes"]).isFloat({ min: 1, max: MAX_MINUTES }).toFloat(),
    body(["plannedFare", "actualFare"]).isFloat({ min: 0, max: 5000 }).toFloat(),
    body("legs").isArray({ min: 1, max: 12 }),
    body("legs.*.mode").isIn([...RIDE_MODES]),
    body(["legs.*.plannedMinutes", "legs.*.actualMinutes"]).isFloat({ min: 0, max: MAX_MINUTES }).toFloat(),
    body("legs.*.name").optional().isString().trim().isLength({ max: 80 }),
  ],
  validate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await rideLogService.save(req.user!.userId, req.body as RideInput)
      sendSuccess(res, { saved: true }, "Ride saved.", 201)
    } catch (err) {
      next(err)
    }
  },
)

router.get("/rides/summary", async (_req, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, await rideLogService.summary())
  } catch (err) {
    next(err)
  }
})

router.get("/rides.csv", requireAuth, requireAdmin, async (_req, res: Response, next: NextFunction) => {
  try {
    res.type("text/csv").attachment("transitswap-test-rides.csv").send(await rideLogService.csv())
  } catch (err) {
    next(err)
  }
})

export default router
