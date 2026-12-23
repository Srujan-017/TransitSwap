import { Router } from "express"
import { body } from "express-validator"
import { getCoverage, postLearningLab, PERSONA_IDS } from "../controllers/demoController"
import { optionalAuth } from "../middleware/auth"
import { validate } from "../middleware/validate"

// Demo Lab (judge-demo plan): experiments that show each feature working. Nothing here writes to the database, so it is
// open to visitors without an account.
const router = Router()

router.get("/coverage", optionalAuth, getCoverage)
router.post(
  "/learning",
  optionalAuth,
  [
    body("persona").isIn(PERSONA_IDS).withMessage(`persona must be one of ${PERSONA_IDS.join(", ")}`),
    body("steps").optional().isInt({ min: 2, max: 12 }),
  ],
  validate,
  postLearningLab,
)

export default router
