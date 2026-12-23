import { Router } from "express"
import { searchLocations, reverseGeocode } from "../controllers/geocodingController"
import { optionalAuth } from "../middleware/auth"

const router = Router()

// GET /api/geocoding/search?q=<query>
// Proxies Nominatim (cached, with an offline gazetteer first). Open to guests so a trip can be planned without an
// account; the planning rate limit in app.ts keeps it from being used as a free geocoding proxy.
router.get("/search", optionalAuth, searchLocations)

// GET /api/geocoding/reverse?lat=<lat>&lng=<lng>
// "What's here?" — resolves a clicked map coordinate to a real place name.
router.get("/reverse", optionalAuth, reverseGeocode)

export default router
