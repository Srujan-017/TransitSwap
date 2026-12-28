// First: every Date in the server uses India Standard Time, whatever the host's own zone (see config/timezone.ts).
import "./config/timezone"
import express, { type Request, type Response } from "express"
import cors from "cors"
import helmet from "helmet"
import morgan from "morgan"
import rateLimit from "express-rate-limit"
import { env } from "./config/env"
import router from "./routes"
import { errorHandler } from "./middleware/errorHandler"
import { hasValidToken } from "./middleware/auth"

const app = express()

// Trust proxy (for deployment behind Vercel/Render)
app.set("trust proxy", 1)

// Phase 11 (S7) — security headers (X-Content-Type-Options, HSTS, frame
// deny, etc.). This API serves JSON only — no HTML templates or inline
// scripts of its own — so helmet's default CSP (meant for HTML responses)
// is left at its default rather than hand-tuned for a page that doesn't exist.
app.use(helmet())

// CORS
// In development we allow any localhost/127.0.0.1 origin (any port) so switching the
// frontend dev server port never silently breaks requests with a confusing CORS error.
// In production we only trust the configured FRONTEND_URL.
const localhostOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1):\d+$/
app.use(
  cors({
    origin(origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) {
      if (!origin) return callback(null, true) // same-origin / curl / server-to-server
      if (origin === env.FRONTEND_URL) return callback(null, true)
      if (env.NODE_ENV !== "production" && localhostOriginPattern.test(origin)) return callback(null, true)
      callback(new Error(`Not allowed by CORS: ${origin}`))
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  }),
)

// Request logging
if (env.NODE_ENV !== "production") {
  app.use(morgan("dev"))
}

// Body parsing. Only a bus-stop survey carries a photo (300 KB at most, a third more as text), so only it may be larger.
app.use("/api/field/surveys", express.json({ limit: "600kb" }))
app.use(express.json({ limit: "200kb" }))
app.use(express.urlencoded({ extended: true }))

// Rate limiting. Generous per address, because at an exhibition or on a college network many people share one public IP
// (and place search asks as you type); route planning by visitors without an account has its own, tighter limit, since
// each plan asks the road router many questions. Signed-in riders are not held by the planning limit.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 600,
  message: { success: false, message: "Too many requests. Please try again in 15 minutes." },
})
app.use("/api", limiter)
const guestPlanningLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 80,
  skip: (req) => req.method !== "POST" || ["/fail-safe", "/leg-paths"].includes(req.path) || hasValidToken(req),
  message: { success: false, message: "Too many trip searches from this network. Sign in, or try again in a few minutes." },
})
app.use("/api/routes", guestPlanningLimiter)
// Fail-Safe Routes checks what a guest has already planned, on its own limit, so it never uses up their trip searches.
app.use("/api/routes/fail-safe", rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 80,
  skip: hasValidToken,
  message: { success: false, message: "Too many route checks from this network. Try again in a few minutes." },
}))
// The same for the real road of a leg that was drawn as a straight line.
app.use("/api/routes/leg-paths", rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 120,
  skip: hasValidToken,
  message: { success: false, message: "Too many map requests from this network. Try again in a few minutes." },
}))

// API routes
app.use("/api", router)

// Root
app.get("/", (_req: Request, res: Response) => {
  res.json({
    success: true,
    name: "TransitSwap API",
    version: "3.0.0",
    phase: "TransitSwap — AI-assisted Urban Mobility Intelligence Platform",
    description: "Multi-criteria intelligent routing: weighted scoring, rule-based accessibility, prototype reliability estimates, simulation-based connection risk, and TransitDNA adaptive preference learning.",
    docs: "/api/health",
  })
})

// 404 handler
app.use("*", (req: Request, res: Response) => {
  res.status(404).json({ success: false, message: `Route ${req.method} ${req.originalUrl} not found` })
})

// Central error handler
app.use(errorHandler)

export default app
