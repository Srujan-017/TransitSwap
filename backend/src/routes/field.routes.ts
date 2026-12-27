import { Router, type NextFunction, type Response } from "express"
import { body, param } from "express-validator"
import { requireAdmin, requireAuth } from "../middleware/auth"
import { validate } from "../middleware/validate"
import { RIDE_MODES } from "../models/RideLog"
import { SURVEY_ANSWERS, SURVEY_QUESTIONS } from "../models/StopSurvey"
import { photoProblem, stopSurveyService, type SurveyInput } from "../services/stopSurveyService"
import { rideLogService, type RideInput } from "../services/rideLogService"
import type { AuthenticatedRequest } from "../types"
import { sendSuccess } from "../utils/response"

/**
 * What the team measures on the road (upgrade plan, tasks 7 and 8).
 *   POST /api/field/rides          a ride somebody took: planned against real times and fare (signed in)
 *   GET  /api/field/rides/summary  how far off the planner was, over all rides (open: it names no place and no person)
 *   GET  /api/field/rides.csv      every ride, for the report (admins)
 *   POST /api/field/surveys        what somebody saw at a bus stop (signed in); changes nothing until approved
 *   GET  /api/field/surveys        surveys waiting for a decision, and /:id for one with its photo (admins)
 *   POST /api/field/surveys/:id/decision   { approve } — approving updates the stop's record at once (admins)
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

router.post(
  "/surveys",
  requireAuth,
  [
    body("clientId").isString().isLength({ min: 6, max: 60 }),
    body("stopId").isString().isLength({ min: 1, max: 40 }),
    body(SURVEY_QUESTIONS.map((question) => `answers.${question}`)).isIn([...SURVEY_ANSWERS]),
    body("notes").optional().isString().trim().isLength({ max: 300 }),
    body("surveyedAt").isISO8601(),
    body("photo").optional().isString().custom((photo: string) => {
      const problem = photoProblem(photo)
      if (problem) throw new Error(problem)
      return true
    }),
  ],
  validate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await stopSurveyService.save(req.user!.userId, req.body as SurveyInput)
      sendSuccess(res, { saved: true }, "Survey saved. It is used once an admin approves it.", 201)
    } catch (err) {
      next(err)
    }
  },
)

router.get("/surveys", requireAuth, requireAdmin, async (_req, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, await stopSurveyService.waiting())
  } catch (err) {
    next(err)
  }
})

router.get("/surveys/:id", requireAuth, requireAdmin, [param("id").isMongoId()], validate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, await stopSurveyService.one(req.params.id))
  } catch (err) {
    next(err)
  }
})

router.post(
  "/surveys/:id/decision",
  requireAuth,
  requireAdmin,
  [param("id").isMongoId(), body("approve").isBoolean({ strict: true })],
  validate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      sendSuccess(res, await stopSurveyService.decide(req.params.id, req.user!.userId, (req.body as { approve: boolean }).approve))
    } catch (err) {
      next(err)
    }
  },
)

export default router
