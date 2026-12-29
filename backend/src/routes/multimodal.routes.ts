import { Router } from "express"
import { body, query } from "express-validator"
import { calculateFailSafe, calculateMultimodalRoute, calculateSwap, compareMultimodalProfiles, getLegPaths, getNearbyTransit } from "../controllers/multimodalController"
import { SERVICE_AREA } from "../services/multimodalService"
import { SWAP_REASONS } from "../services/swapService"
import { optionalAuth } from "../middleware/auth"
import { validate } from "../middleware/validate"
import { WEATHER_MODES } from "../services/weatherService"

const router = Router()

const multimodalValidation = [
  // What-if outages for demonstrations: applied to this one search only (never stored).
  body("simulate").optional().isObject(),
  body("simulate.outages").optional().isArray({ max: 5 }),
  body("simulate.outages.*.stationId").optional().isString().trim().isLength({ min: 2, max: 20 }),
  body("simulate.outages.*.issue").optional().isIn(["lift_unavailable", "ramp_blocked", "escalator_not_working", "stairs_issue", "entrance_blocked", "tactile_paving_damaged", "accessible_toilet_unavailable", "station_accessibility_issue", "other"]),
  // Swap Now: what this one search must not use (never stored).
  body("avoid").optional().isObject(),
  body("avoid.busRoutes").optional().isArray({ max: 5 }),
  body("avoid.busRoutes.*").optional().isString().trim().isLength({ min: 1, max: 30 }),
  body("avoid.stations").optional().isArray({ max: 5 }),
  body("avoid.stations.*").optional().isString().trim().isLength({ min: 2, max: 20 }),
  // Travel Together: everyone in the group (at most six people; extra people beyond six are ignored by the planner).
  body("travellers").optional().isArray({ max: 7 }),
  body("travellers.*.profile").optional().isIn(["standard", "wheelchair", "senior", "pregnant", "stroller", "luggage", "reduced_mobility"]),
  body("travellers.*.count").optional().isInt({ min: 1, max: 6 }),
  // The rider's own answers for this search: are the buses crowded, and does the wheelchair fold (types/multimodal.ts).
  body("busCrowd").optional().isIn(["quiet", "crowded"]).withMessage("busCrowd must be quiet or crowded"),
  body("wheelchairFolds").optional().isBoolean({ strict: true }).withMessage("wheelchairFolds must be true or false"),
  body("origin.latitude")
    .isFloat({ min: -90, max: 90 })
    .withMessage("Origin latitude must be between -90 and 90"),
  body("origin.longitude")
    .isFloat({ min: -180, max: 180 })
    .withMessage("Origin longitude must be between -180 and 180"),
  body("destination.latitude")
    .isFloat({ min: -90, max: 90 })
    .withMessage("Destination latitude must be between -90 and 90"),
  body("destination.longitude")
    .isFloat({ min: -180, max: 180 })
    .withMessage("Destination longitude must be between -180 and 180"),
  body("profile")
    .optional()
    .isString()
    .isLength({ max: 40 })
    .withMessage("Profile must be a string"),
  body("weatherSeen").optional().isObject(),
  body("weather")
    .optional()
    .isIn([...WEATHER_MODES])
    .withMessage(`weather must be one of: ${WEATHER_MODES.join(", ")}`),
]

// Problem 11 — Nearby Transit validation
const nearbyTransitValidation = [
  query("latitude")
    .isFloat({ min: -90, max: 90 })
    .withMessage("latitude must be between -90 and 90"),
  query("longitude")
    .isFloat({ min: -180, max: 180 })
    .withMessage("longitude must be between -180 and 180"),
]

// POST /api/routes/multimodal  — Phase 3 multimodal route generation
// Open to everyone: planning needs no account (a signed-in rider's profile and learned preferences are used when a
// valid token is sent). Saving, reporting and history stay behind requireAuth.
router.post("/multimodal", optionalAuth, multimodalValidation, validate, calculateMultimodalRoute)
// The same trip planned for every profile, with what each chose and why it differs (judge-demo plan, phase 3).
router.post("/multimodal/compare-profiles", optionalAuth, multimodalValidation, validate, compareMultimodalProfiles)

// POST /api/routes/swap — Swap Now (5-day plan, phase 3): the plan broke (the bus did not come, too crowded, rain...);
// plan again from where the rider is, avoiding exactly that problem, and say what changed. Open to guests; stores nothing.
router.post(
  "/swap",
  optionalAuth,
  [
    ...multimodalValidation,
    body("reason").isIn([...SWAP_REASONS]).withMessage(`reason must be one of: ${SWAP_REASONS.join(", ")}`),
    body("context").optional().isObject(),
    body("context.busRouteId").optional().isString().trim().isLength({ max: 30 }),
    body("context.busNumber").optional().isString().trim().isLength({ max: 30 }),
    body("context.stationId").optional().isString().trim().isLength({ max: 20 }),
    body("context.stationName").optional().isString().trim().isLength({ max: 120 }),
    body("context.current").optional().isObject(),
  ],
  validate,
  calculateSwap,
)

// POST /api/routes/fail-safe — Fail-Safe Routes (upgrade plan, task 10): what happens to a planned route if the bus does not
// come, a needed lift is out or heavy rain starts, with a Plan B for each. Open to guests; stores nothing.
const point = (field: string) => [
  body(`${field}.name`).isString().isLength({ min: 1, max: 200 }),
  body(`${field}.latitude`).isFloat({ min: -90, max: 90 }),
  body(`${field}.longitude`).isFloat({ min: -180, max: 180 }),
]
router.post(
  "/fail-safe",
  optionalAuth,
  [
    ...multimodalValidation,
    body("departureTime").optional().isString().isLength({ max: 40 }),
    body("legs").isArray({ min: 1, max: 12 }).withMessage("legs must be the 1 to 12 legs of a planned route"),
    body("legs.*.mode").isIn(["walking", "metro", "bus", "auto"]),
    ...point("legs.*.from"),
    ...point("legs.*.to"),
    body("legs.*.durationSeconds").isFloat({ min: 0, max: 86_400 }),
    body("legs.*.estimatedFare").isFloat({ min: 0, max: 100_000 }),
    body("legs.*.routeId").optional().isString().isLength({ max: 60 }),
    body("legs.*.routeNumber").optional().isString().isLength({ max: 60 }),
    body("legs.*.boardingAtIso").optional().isISO8601({ strict: true }),
    body("legs.*.headwayMinutes").optional().isFloat({ min: 0, max: 1440 }),
    body("legs.*.vehicle").optional().isIn(["auto", "cab", "accessible_cab"]),
  ],
  validate,
  calculateFailSafe,
)

// POST /api/routes/leg-paths — the real paths of up to six walking or auto legs that a plan drew as straight lines, because
// the road service was slow. In the same order, with null where there is none yet. Open to guests; stores nothing.
router.post(
  "/leg-paths",
  [
    body("legs").isArray({ min: 1, max: 6 }).withMessage("legs must be 1 to 6 walking or auto legs"),
    body("legs.*.mode").isIn(["walking", "auto"]),
    ...["from", "to"].flatMap((end) => [
      body(`legs.*.${end}.latitude`).isFloat({ min: SERVICE_AREA.minLat, max: SERVICE_AREA.maxLat }).toFloat(),
      body(`legs.*.${end}.longitude`).isFloat({ min: SERVICE_AREA.minLng, max: SERVICE_AREA.maxLng }).toFloat(),
    ]),
  ],
  validate,
  getLegPaths,
)

// GET /api/routes/nearby — Problem 11 nearby transit discovery. Open like the sibling /multimodal endpoint above.
router.get("/nearby", optionalAuth, nearbyTransitValidation, validate, getNearbyTransit)

export default router
