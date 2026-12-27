import { Router } from "express"
import healthRouter from "./health.routes"
import authRouter from "./auth.routes"
import geocodingRouter from "./geocoding.routes"
import routeRouter from "./route.routes"
import multimodalRouter from "./multimodal.routes"
import tripRouter from "./trip.routes"
import weatherRouter from "./weather.routes"
import accessibilityRouter from "./accessibility.routes"
import crowdRouter from "./crowd.routes"
import evaluationRouter from "./evaluation.routes"
import adminRouter from "./admin.routes"
import demoRouter from "./demo.routes"
import floodRouter from "./flood.routes"
import fieldRouter from "./field.routes"
import shareRouter from "./share.routes"

const router = Router()

router.use("/health", healthRouter)
router.use("/auth", authRouter)

router.use("/geocoding", geocodingRouter)
router.use("/routes", routeRouter)
router.use("/routes", multimodalRouter)
router.use("/trips", tripRouter)
router.use("/weather", weatherRouter)
router.use("/accessibility", accessibilityRouter)
router.use("/crowd", crowdRouter)
router.use("/evaluation", evaluationRouter)
router.use("/admin", adminRouter)
// Demo Lab experiments (judge-demo plan): coverage and the in-memory learning lab.
router.use("/demo", demoRouter)
router.use("/flood", floodRouter)
router.use("/field", fieldRouter)
router.use("/share", shareRouter)

export default router

