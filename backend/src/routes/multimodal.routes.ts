import { Router } from "express"
import { body, query } from "express-validator"
import { calculateMultimodalRoute, compareMultimodalProfiles, getNearbyTransit } from "../controllers/multimodalController"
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

// GET /api/routes/nearby — Problem 11 nearby transit discovery. Open like the sibling /multimodal endpoint above.
router.get("/nearby", optionalAuth, nearbyTransitValidation, validate, getNearbyTransit)

export default router
