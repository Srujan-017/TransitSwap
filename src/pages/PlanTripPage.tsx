import { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import {
  ArrowRight, ArrowLeftRight, AlertTriangle, Navigation,
  FlaskConical, Layers, Settings, Map as MapIcon,
} from "lucide-react"
import Button from "../components/ui/Button"
import Badge from "../components/ui/Badge"
import SegmentedControl from "../components/ui/SegmentedControl"
import PlannerSheet, { atLeast, type SheetSnap } from "../components/planner/PlannerSheet"
import ProfilePicker from "../components/planner/ProfilePicker"
import ProfileQuestions, { answersFor } from "../components/planner/ProfileQuestions"
import TravellersPicker, { type Companion } from "../components/planner/TravellersPicker"
import DepartureControl from "../components/planner/DepartureControl"
import DemoTrips from "../components/planner/DemoTrips"
import TalkToPlan from "../components/planner/TalkToPlan"
import DemoOptions from "../components/planner/DemoOptions"
import ResultsSkeleton from "../components/planner/ResultsSkeleton"
import LocationSearch from "../components/routing/LocationSearch"
import RouteSummary from "../components/routing/RouteSummary"
import RouteInstructions from "../components/routing/RouteInstructions"
import TransportModeSelector from "../components/routing/TransportModeSelector"
import MultimodalResults from "../components/multimodal/MultimodalResults"
import NearbyTransit from "../components/multimodal/NearbyTransit"
import WhyNoRoute from "../components/multimodal/WhyNoRoute"
import ExcludedRoutes from "../components/multimodal/ExcludedRoutes"
import ActiveNavigationView from "../components/navigation/ActiveNavigationView"
import SwapSheet, { type SwapOutcome } from "../components/multimodal/SwapSheet"
import { routingService } from "../services/routingService"
import { multimodalService, type PlannedTrip } from "../services/multimodalService"
import { loadWeather } from "../services/riderWeather"
import { useFailSafe } from "../hooks/useFailSafe"
import { useLegPaths } from "../hooks/useLegPaths"
import { tripService } from "../services/tripService"
import { useGeolocation } from "../hooks/useGeolocation"
import { useAuthContext } from "../context/AuthContext"
import { buildLocalDepartureDateTime } from "../utils/formatters"
import type { GeoLocation, RouteResult, RouteStatus, TransportMode } from "../types/map"
import type { ExcludedRoute, GroupInfo, MonsoonInfo, MultimodalRoute, NoMetro, QuieterTime, RiderAnswers, SwapContext, SwapReason, Traveller, WeatherEffect } from "../types/multimodal"
import { intelligenceService } from "../services/intelligenceService"
import type { TextKey } from "../i18n/en"
import { useT } from "../i18n/I18nProvider"
import { excludedRoutesFromError } from "../utils/excludedRoutes"
import { FIRST_SHOWN } from "../utils/routeList"
import type { AccessibilityProfile } from "../types"
import type { WeatherMode, WeatherReport } from "../types/multimodal"

// Lazy-load MapView so Leaflet doesn't bloat the initial bundle
const MapView = lazy(() => import("../components/map/MapView"))

type RoutingMode = "road" | "multimodal"

// Phase 4 fix — matches the backend's MultimodalRequest.profile shape
// (backend/src/types/multimodal.ts). Without this, PROFILES.id below widened
// to plain `string`, which setProfile(p.id) couldn't accept (tsc TS2345);
// `npm run build` never caught it because `vite build` doesn't type-check.
type RoutingProfile = AccessibilityProfile | "fastest" | "cheapest" | "comfort"

const WEATHER_MODES: WeatherMode[] = ["live", "clear", "rain", "heavy_rain", "heat"]

// What each one does is the text `profile.<id>.hint`.
const PROFILES: Array<{ id: RoutingProfile; label: string }> = [
  { id: "standard",         label: "Standard" },
  { id: "wheelchair",       label: "Wheelchair" },
  { id: "senior",           label: "Senior" },
  { id: "pregnant",         label: "Pregnant" },
  { id: "stroller",         label: "Stroller" },
  { id: "luggage",          label: "Luggage" },
  { id: "reduced_mobility", label: "Reduced Mobility" },
  { id: "fastest",          label: "Fastest" },
  { id: "cheapest",         label: "Cheapest" },
  { id: "comfort",          label: "Comfort" },
]

const PREFERRED_MODE_LABELS: Record<string, TextKey> = {
  any: "pref.any", metro: "mode.metro", bus: "mode.bus", auto: "mode.auto", walking: "pref.walk",
}
const WALK_TOLERANCE_LABELS: Record<string, TextKey> = { low: "pref.low", medium: "pref.medium", high: "pref.high" }
const BUDGET_LABELS: Record<string, TextKey> = { cheapest: "profile.cheapest", balanced: "pref.balanced", comfort: "profile.comfort" }
const PRIORITY_LABELS: Record<string, TextKey> = {
  speed: "pref.speed", reliability: "pref.reliability", comfort: "profile.comfort", accessibility: "pref.access",
}
const ACCESSIBILITY_LABELS: Record<string, TextKey> = {
  standard: "profile.standard", wheelchair: "profile.wheelchair", senior: "profile.senior", pregnant: "profile.pregnant",
  stroller: "profile.stroller", luggage: "pref.heavyLuggage", reduced_mobility: "profile.reduced_mobility",
}

// Phase 12 — carried over from the landing page's search box (see
// LandingPage.tsx's handleSearch). Read synchronously via a lazy useState
// initializer (runs once, during the component's first render, before
// LocationSearch ever mounts) rather than a useEffect — a useEffect-based
// read happens AFTER the first render, by which point LocationSearch has
// already mounted with an empty `initialQuery` and captured that into its
// own internal state; a later prop change doesn't retroactively seed it.
//
// This is a PURE read with no side effect — React.StrictMode (see main.tsx)
// double-invokes lazy useState initializers in development specifically to
// catch side effects during render. An earlier version of this function
// also called sessionStorage.removeItem() here; the first of the two
// StrictMode invocations removed it, so the second saw it already gone and
// the whole feature silently did nothing. The removal now happens in a
// separate useEffect below, which is where side effects belong.
function readLandingSearch(): { origin?: string; destination?: string; profile?: string } | null {
  try {
    const raw = sessionStorage.getItem("ts_landing_search")
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export default function PlanTripPage() {
  const { user, isAuthenticated } = useAuthContext()
  const { t } = useT()
  const wordFor = (labels: Record<string, TextKey>, value: string) => (labels[value] ? t(labels[value]) : value)
  const navigate = useNavigate()

  const [landingSearch] = useState(readLandingSearch)

  const [origin, setOrigin]           = useState<GeoLocation | null>(null)
  const [destination, setDestination] = useState<GeoLocation | null>(null)
  const [routingMode, setRoutingMode] = useState<RoutingMode>("multimodal")
  const [transportMode, setTransportMode] = useState<TransportMode>("driving")
  // Problem 23 — initialize from the user's saved accessibility profile instead
  // of always defaulting to "standard". Phase 12 — a carried-over landing-page
  // profile selection takes priority when present and valid.
  const [profile, setProfile]         = useState<RoutingProfile>(() => {
    if (landingSearch?.profile && PROFILES.some((p) => p.id === landingSearch.profile)) {
      return landingSearch.profile as RoutingProfile
    }
    return user?.accessibilityProfile || "standard"
  })
  // Travel Together: who is coming along (the rider is always in the group, with the profile chosen above).
  const [companions, setCompanions]   = useState<Companion[]>([])
  // What the rider said about the buses and the wheelchair (only the answers to questions on screen are sent).
  const [answers, setAnswers]         = useState<RiderAnswers>({})
  const [group, setGroup]             = useState<GroupInfo | undefined>(undefined)
  // Monsoon mode: what the rain or riders' flood reports changed, and the flooding spots to draw.
  const [monsoon, setMonsoon]         = useState<MonsoonInfo | undefined>(undefined)
  const [date, setDate]               = useState("")
  const [time, setTime]               = useState("")

  // Problem 23 — reflects the user's saved travel preferences (display + used
  // for route requests). Safe defaults when the user has no saved preferences.
  const [preferredMode]     = useState(user?.preferences?.preferredMode || "any")
  const [walkingTolerance]  = useState(user?.preferences?.walkingTolerance || "medium")
  const [budgetPreference]  = useState(user?.preferences?.budgetPreference || "balanced")
  const [prioritize]        = useState(user?.preferences?.prioritize || "reliability")

  // Road routing state
  const [routes, setRoutes]               = useState<RouteResult[]>([])
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0)
  const [routeStatus, setRouteStatus]     = useState<RouteStatus>("idle")
  const [routeError, setRouteError]       = useState("")

  // Multimodal routing state
  const [multimodalRoutes, setMultimodalRoutes]           = useState<MultimodalRoute[]>([])
  const [selectedMultimodalIndex, setSelectedMultimodalIndex] = useState(0)
  const [multimodalStatus, setMultimodalStatus]           = useState<RouteStatus>("idle")
  const [multimodalError, setMultimodalError]             = useState("")
  const [busAlternativeNote, setBusAlternativeNote]       = useState("")
  const [noMetro, setNoMetro]                             = useState<NoMetro | undefined>(undefined)
  const [quieterTime, setQuieterTime]                     = useState<QuieterTime | undefined>(undefined)
  // Demo weather chosen by the rider ("live" = the real weather/forecast), and what the planner reported.
  const [weatherMode, setWeatherMode]                     = useState<WeatherMode>("live")
  const [weatherReport, setWeatherReport]                 = useState<WeatherReport | undefined>(undefined)
  // The rules the current results were planned with ("How this profile was planned").
  const [profileRules, setProfileRules]                   = useState<string[]>([])
  // What the weather changed for the current results, and a pending "try another time" re-plan.
  const [weatherEffect, setWeatherEffect]                 = useState<WeatherEffect | undefined>(undefined)
  const [retimeTo, setRetimeTo]                           = useState<string | null>(null)
  // Candidate routes ruled out for the selected profile, with typed reasons (B3).
  const [excludedRoutes, setExcludedRoutes]               = useState<ExcludedRoute[]>([])
  const [activeNavRoute, setActiveNavRoute]               = useState<MultimodalRoute | null>(null)
  // Swap Now: the route the rider says went wrong (opens the Plan B sheet), and the Plan B that was taken.
  const [swapFor, setSwapFor]                             = useState<MultimodalRoute | null>(null)
  const [swapNotice, setSwapNotice]                       = useState("")
  // What the routes on screen were planned for (the form may have changed since), for the Fail-Safe checks.
  const [plannedTrip, setPlannedTrip]                     = useState<PlannedTrip | null>(null)
  const chosenRouteId = multimodalRoutes[selectedMultimodalIndex]?.id
  const failSafe = useFailSafe(multimodalRoutes, chosenRouteId, plannedTrip)
  // What is drawn: the same routes, with the real road where the planner could only draw a straight line in time.
  const drawnRoutes = useLegPaths(multimodalRoutes, chosenRouteId)
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const [saveMessage, setSaveMessage] = useState("")
  const [destinationSaveName, setDestinationSaveName] = useState("")
  // Problem 10 — Save Route (reusable snapshot), distinct from Save Journey above.
  const [saveRouteStatus, setSaveRouteStatus] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const [saveRouteMessage, setSaveRouteMessage] = useState("")

  const { location: geoLocation, isLoading: geoLoading, error: geoError, requestLocation } = useGeolocation()
  const routerLocation = useLocation()

  // The journey panel's height on a phone (a column on a desktop, where this does nothing), and the two scroll targets.
  const [snap, setSnap] = useState<SheetSnap>("half")
  const scrollRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  // Read the weather while the rider fills the form, so a search never waits for it.
  useEffect(() => { void loadWeather() }, [])

  // Problem 10 — "Use Route" from Saved Routes navigates here with origin/destination
  // in router state; prefill the search form. Live routing is still recalculated via
  // the normal search flow rather than assuming the saved route data is still live.
  useEffect(() => {
    const state = routerLocation.state as { useRouteOrigin?: GeoLocation; useRouteDestination?: GeoLocation } | null
    if (state?.useRouteOrigin && state?.useRouteDestination) {
      setOrigin(state.useRouteOrigin)
      setDestination(state.useRouteDestination)
      setRoutingMode("multimodal")
    } else if (state?.useRouteDestination) {
      // A place chosen elsewhere (a saved destination or a transit hub on the dashboard): just the destination; the start is
      // the visitor's own location or a search.
      setDestination(state.useRouteDestination)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Phase 12 — the side-effecting half of the landingSearch pickup above:
  // clears the sessionStorage entry so it's only ever consumed once. Safe
  // to no-op on StrictMode's extra dev effect invocation (removeItem on an
  // already-removed key does nothing).
  useEffect(() => {
    if (landingSearch) {
      try {
        sessionStorage.removeItem("ts_landing_search")
      } catch {
        // ignore
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (geoLocation) {
      setOrigin(geoLocation)
      clearResults()
    }
  }, [geoLocation])

  function clearResults() {
    setSwapNotice("")
    setRoutes([])
    setSelectedRouteIndex(0)
    setRouteStatus("idle")
    setRouteError("")
    setMultimodalRoutes([])
    setSelectedMultimodalIndex(0)
    setMultimodalStatus("idle")
    setMultimodalError("")
    setBusAlternativeNote("")
    setSaveStatus("idle")
    setSaveMessage("")
    setSaveRouteStatus("idle")
    setSaveRouteMessage("")
  }

  const handleSwap = () => {
    setOrigin(destination)
    setDestination(origin)
    clearResults()
  }

  const handleModeChange = (mode: TransportMode) => {
    setTransportMode(mode)
    setRoutes([])
    setSelectedRouteIndex(0)
    if (routeStatus === "success") setRouteStatus("idle")
  }

  const travellers = (): Traveller[] | undefined => {
    if (companions.length === 0) return undefined
    const me = ["fastest", "cheapest", "comfort"].includes(profile) ? "standard" : profile
    return [{ profile: me, count: 1 }, ...companions]
  }

  const riderAnswers = () => answersFor(profile, companions, answers)

  const validate = (): string => {
    if (!origin) return t("plan.needOrigin")
    if (!destination) return t("plan.needDestination")
    if (origin.latitude === destination.latitude && origin.longitude === destination.longitude) {
      return t("plan.samePlace")
    }
    return ""
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const err = validate()
    if (err) {
      if (routingMode === "road") setRouteError(err)
      else setMultimodalError(err)
      return
    }

    if (routingMode === "road") {
      setRouteStatus("loading")
      setRouteError("")
      setRoutes([])
      setSelectedRouteIndex(0)
      try {
        const result = await routingService.getRoute(origin!, destination!, transportMode)
        setRoutes(result)
        setRouteStatus("success")
      } catch (err: unknown) {
        setRouteStatus("error")
        setRouteError(err instanceof Error ? err.message : "Route calculation failed. Please try again.")
      }
    } else {
      setMultimodalStatus("loading")
      setMultimodalError("")
      setSwapNotice("")
      setMultimodalRoutes([])
      setExcludedRoutes([])
      setSelectedMultimodalIndex(0)
      try {
        // Problem 13 — combine date + time into one local datetime; undefined
        // (not "now") when the user hasn't picked a time yet.
        const departureTime = buildLocalDepartureDateTime(date, time)
        const result = await multimodalService.getRoutes(origin!, destination!, profile, departureTime, weatherMode, travellers(), riderAnswers())
        setMultimodalRoutes(result.routes)
        setPlannedTrip({ origin: origin!, destination: destination!, profile, departureTime, weather: weatherMode, travellers: travellers(), ...riderAnswers() })
        setGroup(result.group)
        setMonsoon(result.monsoon)
        setWeatherReport(result.weather)
        setProfileRules(result.profileRules ?? [])
        setWeatherEffect(result.weatherEffect)
        setBusAlternativeNote(result.busAlternativeNote ?? "")
        setNoMetro(result.noMetro)
        setQuieterTime(result.quieterTime)
        setExcludedRoutes(result.excludedRoutes ?? [])
        setMultimodalStatus("success")
      } catch (err: unknown) {
        setMultimodalStatus("error")
        setExcludedRoutes(excludedRoutesFromError(err))
        setMultimodalError(
          err instanceof Error ? err.message : "Multimodal route calculation failed. Please try again.",
        )
      }
    }
  }

  const handleSaveJourney = async (route: MultimodalRoute) => {
    if (!origin || !destination) return
    setSaveStatus("saving")
    setSaveMessage("")
    try {
      // Problem 21 — thread through the real departure date/time the user
      // picked (if any) so later feedback can honestly compute a reliability
      // observation. Recomputed from the same date/time state used for search.
      const departureTime = buildLocalDepartureDateTime(date, time)
      await tripService.saveJourney(origin, destination, route, multimodalRoutes, departureTime)
      setSaveStatus("saved")
      setSaveMessage("Journey saved to your history.")
    } catch (err) {
      setSaveStatus("error")
      setSaveMessage(err instanceof Error ? err.message : "Could not save journey.")
    }
  }

  const handleSaveRoute = async (route: MultimodalRoute) => {
    if (!origin || !destination) return
    setSaveRouteStatus("saving")
    setSaveRouteMessage("")
    try {
      const name = `${origin.name.split(",")[0]} → ${destination.name.split(",")[0]}`
      await tripService.saveRoute({
        name,
        origin,
        destination,
        selectedRoute: route,
        accessibilityProfile: profile,
      })
      setSaveRouteStatus("saved")
      setSaveRouteMessage("Route saved. View it under Saved Routes.")
    } catch (err) {
      setSaveRouteStatus("error")
      setSaveRouteMessage(err instanceof Error ? err.message : "Could not save route.")
    }
  }

  const handleSaveDestination = async () => {
    if (!destination) {
      setSaveStatus("error")
      setSaveMessage("Select a destination before saving it.")
      return
    }
    const name = destinationSaveName.trim() || destination.name.split(",")[0]
    setSaveStatus("saving")
    setSaveMessage("")
    try {
      await tripService.saveDestination({
        name,
        address: destination.name,
        latitude: destination.latitude,
        longitude: destination.longitude,
      })
      setSaveStatus("saved")
      setSaveMessage(`Saved destination "${name}".`)
      setDestinationSaveName("")
    } catch (err) {
      setSaveStatus("error")
      setSaveMessage(err instanceof Error ? err.message : "Could not save destination.")
    }
  }

  const handleLoadDemoRoadRoute = () => {
    const demoRoutes = routingService.getDemoRoutes(transportMode)
    setRoutes(demoRoutes)
    setSelectedRouteIndex(0)
    setRouteStatus("success")
    setRouteError("")
  }

  const isLoading = routingMode === "road" ? routeStatus === "loading" : multimodalStatus === "loading"
  const selectedRoadRoute       = routes[selectedRouteIndex] ?? null
  const selectedMultimodalRoute = drawnRoutes[selectedMultimodalIndex] ?? null
  const activeError             = routingMode === "road" ? routeError : multimodalError

  // The rider left the route during live navigation: plan again from where they are, leaving now (or at the
  // simulated time), with the same profile, companions and weather, and carry on with the best new route.
  const handleReroute = useCallback(
    async (from: { latitude: number; longitude: number }, at: Date): Promise<boolean> => {
      if (!destination) return false
      const pad = (n: number) => String(n).padStart(2, "0")
      const departureTime = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:00`
      try {
        const result = await multimodalService.getRoutes(
          { name: "Your location", address: "Your location", latitude: from.latitude, longitude: from.longitude },
          destination,
          profile,
          departureTime,
          weatherMode,
          travellers(),
          riderAnswers(),
        )
        const next = result.routes[0]
        if (!next) return false
        setActiveNavRoute(next)
        return true
      } catch {
        return false
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [destination, profile, weatherMode, companions, answers],
  )

  // Swap Now: a Plan B from `from` (the trip's start, or where the rider is during a journey), leaving at `at`.
  const planSwap = useCallback(
    async (reason: SwapReason, context: SwapContext, from: GeoLocation, at?: string): Promise<SwapOutcome> => {
      if (!destination) throw new Error("Choose a destination first.")
      const result = await multimodalService.swap(from, destination, profile, reason, context, at, weatherMode, travellers(), riderAnswers())
      return { routes: result.routes, swap: result.swap, noMetro: result.noMetro }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [destination, profile, weatherMode, companions, answers],
  )
  const localDateTime = (at: Date) => {
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:00`
  }

  // "Find routes" in the talk box: once the spoken trip is in the form, the same search as the button's.
  const [searchSpoken, setSearchSpoken] = useState(false)
  useEffect(() => {
    if (!searchSpoken || !origin || !destination) return
    setSearchSpoken(false)
    void handleSearch({ preventDefault() {} } as React.FormEvent)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchSpoken, origin, destination])

  // "Try another time": once the new time is in state, run the same search again.
  useEffect(() => {
    if (retimeTo && time === retimeTo && date) {
      setRetimeTo(null)
      void handleSearch({ preventDefault() {} } as React.FormEvent)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retimeTo, time, date])

  // A search that starts or finishes makes sure the panel is at least half open (it never closes itself), and a finished
  // search scrolls the panel down to its results.
  useEffect(() => {
    if (isLoading || multimodalStatus === "success" || routeStatus === "success") setSnap((s) => atLeast(s, "half"))
  }, [isLoading, multimodalStatus, routeStatus])
  useEffect(() => {
    if (multimodalStatus !== "success" && routeStatus !== "success") return
    // Scroll the panel only. (scrollIntoView would also scroll the whole page, pushing the header off screen.)
    const box = scrollRef.current
    const target = resultsRef.current
    if (!box || !target) return
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    const top = target.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8
    box.scrollTo?.({ top, behavior: reduce ? "auto" : "smooth" })
  }, [multimodalStatus, routeStatus])

  // How much of the bottom of the map the sheet covers on a phone, so a new route is fitted into the part still visible.
  const mapBottomInset = (() => {
    if (typeof window === "undefined" || window.matchMedia?.("(min-width: 1024px)").matches) return 0
    const mapHeight = Math.max(window.innerHeight - 128, 300)
    return snap === "peek" ? 216 : Math.round(mapHeight * (snap === "half" ? 0.58 : 0.94))
  })()

  if (activeNavRoute && origin && destination) {
    return (
      <ActiveNavigationView
        route={activeNavRoute}
        origin={origin}
        destination={destination}
        profile={profile}
        onExit={() => setActiveNavRoute(null)}
        failSafe={(() => { const check = failSafe.checks[activeNavRoute.id]; return check?.status === "done" ? check.report : undefined })()}
        onReroute={handleReroute}
        onPlanSwap={(reason, context, from, at) =>
          planSwap(reason, context, { name: "Your location", address: "Your location", latitude: from.latitude, longitude: from.longitude }, localDateTime(at))}
        onUseSwap={(outcome) => { if (outcome.routes[0]) setActiveNavRoute(outcome.routes[0]) }}
      />
    )
  }

  return (
    <div className="relative h-[calc(100dvh-8rem)] lg:grid lg:h-[calc(100dvh-4rem)] lg:grid-cols-[minmax(24rem,28rem)_minmax(0,1fr)]">
      {/* ── The journey panel: a column beside the map on a desktop, a sheet over it on a phone ── */}
      <PlannerSheet snap={snap} onSnapChange={setSnap} scrollRef={scrollRef}>
        <div className="space-y-5 px-4 pb-8 pt-1 sm:px-5 lg:pt-5" onFocusCapture={() => setSnap((s) => atLeast(s, "half"))}>
          <header className="space-y-3">
            <h1 className="font-display text-xl font-bold text-navy-900">{t("plan.title")}</h1>
            <SegmentedControl
              ariaLabel={t("plan.routingMode")}
              value={routingMode}
              onChange={(mode) => { setRoutingMode(mode); clearResults() }}
              className="w-full [&>button]:flex-1"
              options={[
                { value: "multimodal", label: t("plan.multimodal"), icon: <Layers className="h-4 w-4" aria-hidden="true" /> },
                { value: "road", label: t("plan.road"), icon: <MapIcon className="h-4 w-4" aria-hidden="true" /> },
              ]}
            />
            <p className="text-xs text-navy-500">
              {routingMode === "multimodal" ? t("plan.aboutTransit") : t("plan.aboutRoad")}
            </p>
          </header>

          <form onSubmit={handleSearch} className="space-y-5">
            {/* Transport mode (road only) */}
            {routingMode === "road" && (
              <TransportModeSelector value={transportMode} onChange={handleModeChange} />
            )}

            {/* One sentence, spoken or typed, in English or Kannada; the form changes only when the rider confirms. */}
            {routingMode === "multimodal" && (
              <TalkToPlan
                origin={origin}
                onFill={(trip, searchNow) => {
                  if (trip.origin) setOrigin(trip.origin)
                  setDestination(trip.destination)
                  if (trip.companions.length > 0) setCompanions(trip.companions)
                  if (trip.profile) setProfile(trip.profile)
                  if (trip.date) {
                    const now = new Date()
                    setDate(trip.date)
                    setTime(trip.time ?? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`)
                  }
                  clearResults()
                  if (searchNow) setSearchSpoken(true)
                  // Only the start is missing: put the rider there.
                  else if (!trip.origin && !origin) requestAnimationFrame(() => document.querySelector<HTMLInputElement>("form [role=combobox]")?.focus())
                }}
              />
            )}

            {/* Where from, where to: one card, with the swap button beside it */}
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 rounded-panel border border-navy-200 bg-white shadow-card focus-within:border-brand-500">
                <LocationSearch
                  label={t("plan.origin")}
                  kind="origin"
                  placeholder={t("plan.originPlaceholder")}
                  value={origin}
                  onSelect={setOrigin}
                  onClear={() => { setOrigin(null); clearResults() }}
                  iconColor="#1f5bd8"
                  showLocateButton
                  onLocate={requestLocation}
                  locating={geoLoading}
                  initialQuery={landingSearch?.origin ?? ""}
                />
                <div className="mx-3 border-t border-navy-100" aria-hidden="true" />
                <LocationSearch
                  label={t("plan.destination")}
                  kind="destination"
                  placeholder={t("plan.destinationPlaceholder")}
                  value={destination}
                  onSelect={setDestination}
                  onClear={() => { setDestination(null); clearResults() }}
                  initialQuery={landingSearch?.destination ?? ""}
                />
              </div>
              <button
                type="button"
                onClick={handleSwap}
                disabled={!origin && !destination}
                title={t("plan.swapPlaces")}
                aria-label={t("plan.swapPlaces")}
                className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-navy-200 bg-white text-navy-600 shadow-card transition-colors hover:bg-brand-50 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* With nothing chosen yet: one-tap demo trips (they also make a demonstration independent of the place-search service). */}
            {!origin && !destination && (
              <DemoTrips
                onPick={(trip) => {
                  setOrigin(trip.origin)
                  setDestination(trip.destination)
                  clearResults()
                }}
              />
            )}

            <DepartureControl date={date} time={time} onChange={({ date: d, time: t }) => { setDate(d); setTime(t) }} />

            <ProfilePicker profiles={PROFILES.map((p) => ({ ...p, description: t(`profile.${p.id}.hint`) }))} value={profile} onChange={(id) => setProfile(id as RoutingProfile)} />

            {routingMode === "multimodal" && (
              <ProfileQuestions profile={profile} companions={companions} answers={answers} onChange={setAnswers} />
            )}

            {/* Travel Together: one route that suits everyone coming along */}
            {routingMode === "multimodal" && (
              <details className="group rounded-panel border border-navy-200 bg-white px-3.5 py-3" open={companions.length > 0 ? true : undefined}>
                <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-navy-800 [&::-webkit-details-marker]:hidden">
                  <span>{t("plan.together")}{companions.length > 0 ? ` · ${t("plan.people", { n: 1 + companions.reduce((n, c) => n + c.count, 0) })}` : ""}</span>
                  <span className="text-xs font-medium text-brand-700 group-open:hidden">{t("plan.addPeople")}</span>
                </summary>
                <div className="mt-3">
                  <TravellersPicker companions={companions} onChange={(next) => { setCompanions(next); clearResults() }} />
                </div>
              </details>
            )}

            {/* The action bar sticks to the bottom of the panel, so Find Routes is always reachable, even in a half-open sheet. */}
            <div className="sticky bottom-0 z-10 -mx-4 space-y-3 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-5 sm:px-5">
            {/* Validation / geo errors */}
            {(activeError || geoError) && !isLoading &&
              multimodalStatus !== "error" && routeStatus !== "error" && (
              <div role="alert" className="flex items-start gap-2 rounded-control border border-red-200 bg-red-50 px-4 py-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-danger" aria-hidden="true" />
                <p className="text-sm text-red-800">{activeError || geoError}</p>
              </div>
            )}

            <Button
              type="submit"
              loading={isLoading}
              fullWidth
              size="lg"
              icon={<ArrowRight className="h-4 w-4" />}
              iconPosition="right"
              disabled={isLoading}
            >
              {isLoading
                ? routingMode === "multimodal" ? t("plan.finding") : t("plan.calculating")
                : routingMode === "multimodal" ? t("plan.findRoutes") : t("plan.getDirections")}
            </Button>
            </div>

            {/* Demo weather: shows how routes change in rain or heat even on a sunny day */}
            {routingMode === "multimodal" && (
              <DemoOptions options={WEATHER_MODES.map((id) => ({ id, label: t(`weather.${id}`) }))} value={weatherMode} onChange={setWeatherMode} />
            )}

            {/* Planning needs no account; saving places, routes and journeys does. */}
            {!isAuthenticated && (
              <p className="rounded-panel bg-navy-50 px-3.5 py-3 text-xs text-navy-600">
                {t("plan.guest")}{" "}
                <button type="button" onClick={() => navigate("/login")} className="font-semibold text-brand-700 underline underline-offset-2 hover:text-brand-800">
                  {t("plan.guestSignIn")}
                </button>{" "}
                {t("plan.guestRest")}
              </p>
            )}

            {/* Problem 23 — Active Preferences (display-only; edited on Profile) */}
            {isAuthenticated && (<>
            <div className="space-y-2 rounded-panel bg-navy-50 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-navy-500">{t("pref.title")}</p>
                <button
                  type="button"
                  onClick={() => navigate("/profile")}
                  className="inline-flex min-h-9 flex-shrink-0 items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-800"
                >
                  <Settings className="h-3 w-3" aria-hidden="true" /> {t("pref.edit")}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-navy-600">
                <div><span className="text-navy-500">{t("pref.accessibility")}</span> <span className="font-medium text-navy-800">{wordFor(ACCESSIBILITY_LABELS, profile)}</span></div>
                <div><span className="text-navy-500">{t("pref.mode")}</span> <span className="font-medium text-navy-800">{wordFor(PREFERRED_MODE_LABELS, preferredMode)}</span></div>
                <div><span className="text-navy-500">{t("pref.walking")}</span> <span className="font-medium text-navy-800">{wordFor(WALK_TOLERANCE_LABELS, walkingTolerance)}</span></div>
                <div><span className="text-navy-500">{t("pref.budget")}</span> <span className="font-medium text-navy-800">{wordFor(BUDGET_LABELS, budgetPreference)}</span></div>
                <div><span className="text-navy-500">{t("pref.priority")}</span> <span className="font-medium text-navy-800">{wordFor(PRIORITY_LABELS, prioritize)}</span></div>
              </div>
            </div>

            <div className="space-y-2 border-t border-navy-100 pt-4">
              <label htmlFor="save-destination-name" className="text-xs font-semibold uppercase tracking-wider text-navy-500">
                {t("plan.saveDestination")}
              </label>
              <div className="flex gap-2">
                <input
                  id="save-destination-name"
                  type="text"
                  value={destinationSaveName}
                  onChange={(event) => setDestinationSaveName(event.target.value)}
                  placeholder={t("plan.saveNames")}
                  className="min-h-11 min-w-0 flex-1 rounded-control border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900 placeholder-navy-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"
                />
                <Button type="button" variant="outline" size="sm" onClick={() => void handleSaveDestination()}>
                  {t("plan.save")}
                </Button>
              </div>
            </div>
            </>)}
          </form>

          {/* Problem 11 — Nearby Transit (uses origin coordinates already entered) */}
          <NearbyTransit origin={origin} />

          {/* ── Results ─────────────────────────────────────────── */}
          <div ref={resultsRef} className="scroll-mt-4 space-y-4">
            {/* While a search runs */}
            {isLoading && <ResultsSkeleton mode={routingMode} />}

            {/* Empty state */}
            {routingMode === "multimodal" && multimodalStatus === "idle" && !origin && !destination && (
              <div className="flex flex-col items-center justify-center py-6 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-panel bg-navy-100">
                  <Layers className="h-6 w-6 text-navy-500" aria-hidden="true" />
                </div>
                <p className="font-display text-sm font-semibold text-navy-700">{t("plan.startTransit")}</p>
                <p className="mt-1 text-xs text-navy-500">{t("plan.startTransitHow")}</p>
              </div>
            )}
            {routingMode === "road" && routeStatus === "idle" && !origin && !destination && (
              <div className="flex flex-col items-center justify-center py-6 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-panel bg-navy-100">
                  <Navigation className="h-6 w-6 text-navy-500" aria-hidden="true" />
                </div>
                <p className="font-display text-sm font-semibold text-navy-700">{t("plan.startRoad")}</p>
                <p className="mt-1 text-xs text-navy-500">{t("plan.startRoadHow")}</p>
              </div>
            )}

            {/* Road route results */}
            {routingMode === "road" && routeStatus === "success" && routes.length > 0 && origin && destination && (
              <>
                <RouteSummary
                  routes={routes}
                  selectedIndex={selectedRouteIndex}
                  onSelectRoute={setSelectedRouteIndex}
                  origin={origin}
                  destination={destination}
                />
                <RouteInstructions route={routes[selectedRouteIndex]} />
              </>
            )}

            {/* Multimodal results */}
            {routingMode === "multimodal" && multimodalStatus === "success" && multimodalRoutes.length > 0 && origin && destination && (
              <MultimodalResults
                routes={drawnRoutes}
                selectedIndex={selectedMultimodalIndex}
                onSelectRoute={setSelectedMultimodalIndex}
                origin={origin}
                destination={destination}
                busAlternativeNote={busAlternativeNote}
                noMetro={noMetro}
                quieterTime={quieterTime}
                leavingNow={!plannedTrip?.departureTime}
                weatherReport={weatherReport}
                onStartNavigation={setActiveNavRoute}
                onSaveJourney={isAuthenticated ? handleSaveJourney : undefined}
                saveStatus={saveStatus}
                saveMessage={saveMessage}
                onSaveRoute={isAuthenticated ? handleSaveRoute : undefined}
                onSignInToSave={isAuthenticated ? undefined : () => navigate("/login")}
                saveRouteStatus={saveRouteStatus}
                saveRouteMessage={saveRouteMessage}
                profileRules={profileRules}
                weatherEffect={weatherEffect}
                onRetime={(t) => {
                  // Same trip, another departure time: today (or the chosen day) at t, then search again.
                  if (!date) {
                    const now = new Date()
                    setDate(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`)
                  }
                  setTime(t)
                  setRetimeTo(t)
                }}
                onCompareProfiles={() => multimodalService.compareProfiles(origin, destination, buildLocalDepartureDateTime(date, time), weatherMode, riderAnswers())}
                excludedRoutes={excludedRoutes}
                profileLabel={PROFILES.find((p) => p.id === profile)?.label ?? profile}
                onSwap={(route) => setSwapFor(route)}
                notice={swapNotice}
                group={group}
                monsoon={monsoon}
                onReportFlood={isAuthenticated ? async (status) => {
                  const { nextStep } = await intelligenceService.reportFlood({ latitude: origin.latitude, longitude: origin.longitude, placeName: origin.name.split(",")[0], status })
                  return nextStep
                } : undefined}
                failSafe={failSafe.checks}
                onRetryFailSafe={failSafe.retry}
                groupFares={Object.fromEntries(multimodalRoutes.filter((r) => r.groupFare).map((r) => [r.id, r.groupFare!]))}
              />
            )}

            {/* Swap Now: what went wrong, and the Plan B from the trip's start */}
            {swapFor && origin && (
              <SwapSheet
                open
                onClose={() => setSwapFor(null)}
                route={swapFor}
                fromLabel={origin.name.split(",")[0]}
                onPlan={(reason, context) => planSwap(reason, context, origin, buildLocalDepartureDateTime(date, time))}
                onUse={(outcome) => {
                  setMultimodalRoutes(outcome.routes)
                  setNoMetro(outcome.noMetro)
                  setQuieterTime(undefined) // it was for the whole trip, before leaving
                  setSelectedMultimodalIndex(0)
                  setSwapNotice(`${outcome.swap.applied} ${outcome.swap.summary}`)
                }}
              />
            )}

            {/* Road error state */}
            {routingMode === "road" && routeStatus === "error" && (
              <div className="space-y-3 rounded-panel border border-red-200 bg-red-50 px-5 py-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-danger" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-red-800">{t("plan.noRoad")}</p>
                    <p className="mt-0.5 text-sm text-navy-600">{routeError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLoadDemoRoadRoute}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-control border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100"
                >
                  <FlaskConical className="h-4 w-4" aria-hidden="true" />
                  {t("plan.demoRoad")}
                </button>
              </div>
            )}

            {/* Multimodal error state */}
            {routingMode === "multimodal" && multimodalStatus === "error" && (
              <div className="space-y-3 rounded-panel border border-red-200 bg-red-50 px-5 py-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-danger" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-red-800">{t("plan.noTransit")}</p>
                    <p className="mt-0.5 text-sm text-navy-600">{multimodalError}</p>
                  </div>
                </div>
                {/* Phase 12 — "why no route?" (see WhyNoRoute.tsx): a real,
                    data-driven answer instead of a generic "try Road Routing"
                    hint, using the actual nearby-transit lookup for both points. */}
                {excludedRoutes.length > 0 ? (
                  // Routes DID exist but none was usable for this profile — say which and why,
                  // instead of WhyNoRoute's "outside the network" explanation, which would be wrong here.
                  <ExcludedRoutes
                    routes={excludedRoutes}
                    profileLabel={PROFILES.find((p) => p.id === profile)?.label ?? profile}
                    variant="none-left"
                  />
                ) : origin && destination ? (
                  <WhyNoRoute origin={origin} destination={destination} />
                ) : (
                  <p className="px-1 text-xs text-navy-500">
                    {t("plan.outside")}
                  </p>
                )}
              </div>
            )}
          </div>

          <p className="text-center text-xs text-navy-500">
            {routingMode === "multimodal" ? t("plan.dataTransit") : t("plan.dataRoad")}
          </p>
        </div>
      </PlannerSheet>

      {/* ── The map: fills the screen behind the sheet on a phone, the rest of the page beside the panel on a desktop ── */}
      <section aria-label={t("plan.map")} className="absolute inset-0 isolate z-0 lg:relative lg:inset-auto lg:h-full">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center bg-navy-100">
              <div className="space-y-2 text-center">
                <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent motion-reduce:animate-none" />
                <p className="text-sm text-navy-600">{t("plan.loadingMap")}</p>
              </div>
            </div>
          }
        >
          <MapView
            origin={origin}
            destination={destination}
            route={routingMode === "road" ? selectedRoadRoute : null}
            multimodalRoute={routingMode === "multimodal" ? selectedMultimodalRoute : null}
            otherRoutes={routingMode === "multimodal" ? drawnRoutes.slice(0, FIRST_SHOWN).flatMap((r, index) => (index === selectedMultimodalIndex ? [] : [{ index, route: r }])) : undefined}
            onSelectOtherRoute={setSelectedMultimodalIndex}
            bottomInset={mapBottomInset}
            onSetOrigin={setOrigin}
            onSetDestination={setDestination}
            floodMarkers={routingMode === "multimodal" && multimodalStatus === "success" ? monsoon?.markers : undefined}
          />
        </Suspense>

        {/* Map badge */}
        <div className="absolute left-3 top-3 z-10">
          {selectedMultimodalRoute ? (
            <Badge variant="info" dot>{t("plan.badgeData")}</Badge>
          ) : selectedRoadRoute?.isDemoData ? (
            <Badge variant="warning" dot>{t("plan.badgeDemo")}</Badge>
          ) : (
            <Badge
              variant={routeStatus === "success" || multimodalStatus === "success" ? "success" : "info"}
              dot
            >
              {routeStatus === "success" || multimodalStatus === "success" ? t("plan.badgeFound") : "OpenStreetMap"}
            </Badge>
          )}
        </div>
      </section>
    </div>
  )
}
