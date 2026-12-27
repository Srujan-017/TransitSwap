import { Router, type NextFunction, type Request, type Response } from "express"
import rateLimit from "express-rate-limit"
import { body } from "express-validator"
import { validate } from "../middleware/validate"
import { RIDE_MODES } from "../models/RideLog"
import { shareService, type NewShare, type ShareUpdate } from "../services/shareService"
import { sendSuccess } from "../utils/response"

/**
 * Family link (upgrade plan, task 15). Open to guests, like navigation itself; the link's own secret is the permission.
 *   POST /api/share                  starts sharing one journey → { token, ownerKey, expiresAt }
 *   PUT  /api/share/:token/position  where the rider is now       (needs x-owner-key)
 *   POST /api/share/:token/stop      ends it and deletes it       (needs x-owner-key)
 *   GET  /api/share/:token           what the family sees; 404 "This link has ended." for anything else
 */
const router = Router()

const steps = (optional: boolean) => {
  const list = body("steps")
  return [
    (optional ? list.optional() : list).isArray({ min: 1, max: 12 }),
    body("steps.*.mode").isIn([...RIDE_MODES]),
    body(["steps.*.from", "steps.*.to"]).isString().trim().isLength({ min: 1, max: 160 }),
    body("steps.*.minutes").isFloat({ min: 0, max: 600 }).toFloat(),
    body("steps.*.path").optional().isArray({ max: 80 }).custom((path: unknown[]) =>
      path.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Math.abs(n) <= 180))),
  ]
}
const journey = [body("arriveAt").isISO8601(), body("simulated").isBoolean({ strict: true })]
const place = (at: string) => [body(`${at}latitude`).isFloat({ min: -90, max: 90 }).toFloat(), body(`${at}longitude`).isFloat({ min: -180, max: 180 }).toFloat()]

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store")
  next()
})

const makingLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 40,
  message: { success: false, message: "Too many shared journeys from this network. Try again in a few minutes." },
})

router.post("/", makingLimiter, [body("to").isString().trim().isLength({ min: 1, max: 160 }), ...place("destination."), ...steps(false), ...journey], validate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      sendSuccess(res, await shareService.create(req.body as NewShare), "Sharing started.", 201)
    } catch (err) {
      next(err)
    }
  })

router.put("/:token/position", [...place(""), body("legIndex").isInt({ min: 0, max: 12 }).toInt(), body("done").isBoolean({ strict: true }), ...steps(true), ...journey], validate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      sendSuccess(res, await shareService.move(req.params.token, req.get("x-owner-key"), req.body as ShareUpdate))
    } catch (err) {
      next(err)
    }
  })

router.post("/:token/stop", async (req: Request, res: Response, next: NextFunction) => {
  try {
    await shareService.stop(req.params.token, req.get("x-owner-key"))
    sendSuccess(res, { stopped: true }, "Sharing stopped.")
  } catch (err) {
    next(err)
  }
})

router.get("/:token", async (req: Request, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, await shareService.see(req.params.token))
  } catch (err) {
    next(err)
  }
})

export default router
