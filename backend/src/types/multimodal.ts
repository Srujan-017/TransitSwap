import type { AccessibilityProfile } from "./index"

export type MultimodalMode = "walking" | "metro" | "bus" | "auto"

export interface SegmentLocation {
  name: string
  latitude: number
  longitude: number
  /** The place's official name in Kannada, for metro stations and BMTC stops (shown when the app is in Kannada). */
  nameKn?: string
}

export interface TransitDetails {
  lineName: string
  lineColor: string
  stopCount: number
  stops: string[]
  // Minutes the rider should expect to wait at the stop before boarding,
  // derived from the line/route's own scheduled frequency — not a live
  // GPS-tracked arrival, and labelled as such wherever it's shown.
  waitMinutes: number
  // The route number riders look for on the bus itself (e.g. "5"), separate
  // from the descriptive `lineName`. Buses only — metro already identifies
  // itself unambiguously by line name/colour.
  routeNumber?: string
  // Buses: the BMTC service type ("Ordinary", "AC (Vajra)", "Airport (Vayu Vajra)").
  serviceType?: string
  // Clock time ("8:42 AM") the rider should expect to board this leg,
  // computed from the request's departureTime plus the cumulative duration
  // of every prior segment. Omitted (not fabricated) when no departureTime
  // was supplied — same honesty rule as calculateSmartDeparture.
  estimatedBoardingTime?: string
  // The next couple of departures after estimatedBoardingTime, spaced by
  // the same scheduled frequency — in case the rider misses the first one.
  // Omitted under the same rule as estimatedBoardingTime.
  upcomingBoardingTimes?: string[]
  // The route's real terminus in this boarding direction (e.g. "Shivajinagar
  // Bus Stand") — what the rider should look for on the bus's own headboard,
  // since the same physical stop serves both directions. Buses only.
  towards?: string
  // Buses only: the route this leg rides (BUS_ROUTES id), so the timetable can be looked up.
  routeId?: string
  /** Whole BMTC timetable only: other bus numbers that make this same ride, and whether BMTC gave no fare for it. */
  alsoBuses?: string[]
  fareEstimated?: true
  // Buses only, set with estimatedBoardingTime: when the same bus reaches the stop where the rider
  // gets off ("9:31 AM"), from the route's timetable.
  estimatedArrivalTime?: string
  // Where each stop on this leg is (same order as `stops`), so a navigation screen can tell how many stops
  // are left from the rider's position. Buses and metro.
  stopPoints?: Array<{ name: string; latitude: number; longitude: number }>
  // Metro only: where the rider changes to another line, e.g. at Majestic to the Green Line, and about how long that takes.
  lineChanges?: Array<{ station: string; toLine: string; minutes?: number }>
  // The same boarding/arrival times as estimatedBoardingTime/estimatedArrivalTime, as ISO timestamps,
  // so a live screen can count down to the bus. Set together with them.
  boardingAtIso?: string
  arrivalAtIso?: string
  // Buses only: minutes between buses at the time of travel (shorter in the weekday peaks). Set with
  // estimatedBoardingTime; waitMinutes is left as the conservative figure the route totals use.
  headwayMinutes?: number
}

// One manoeuvre of a walking or auto leg, from the road router: "Turn right onto 80 Feet Road".
export interface TurnStep {
  instruction: string
  distanceMeters: number
  durationSeconds: number
  type: string // "depart" | "turn" | "new name" | "continue" | "roundabout" | "arrive" ...
  modifier?: string // "left" | "right" | "slight left" | "sharp right" | "straight" | "uturn"
  street?: string
  location: [number, number] // [longitude, latitude] where the manoeuvre happens
}

export interface RouteSegment {
  id: string
  mode: MultimodalMode
  from: SegmentLocation
  to: SegmentLocation
  distanceMeters: number
  durationSeconds: number
  estimatedFare: number
  instruction: string
  geometry: { type: "LineString"; coordinates: [number, number][] }
  transitDetails?: TransitDetails
  // Auto legs: which vehicle the rider takes — an auto-rickshaw, an app cab, or a wheelchair-accessible cab (profile rule).
  vehicle?: "auto" | "cab" | "accessible_cab"
  // Turn-by-turn steps for walking and auto legs, when the road router supplied them.
  steps?: TurnStep[]
  // Walking legs: the map's footpath data had no sensible way here (a flyover, an expressway or a railway in between), so
  // the walk is an estimate from the straight-line distance instead of a mapped path. Explains itself to the rider.
  pathNote?: string
  // Walking and auto legs: the road router did not answer, so distance and time are worked out from the straight line.
  estimated?: true
  // Walking and auto legs: the router measured this leg but its path was not fetched, so the line is straight.
  undrawn?: true
}

export type RouteLabel = "FASTEST" | "CHEAPEST" | "MIN_WALKING" | "BALANCED"

// How the rider's profile shaped this route (phase 3), for the explanation.
export interface ProfileInsights {
  walkSpeedMps: number
  transferBufferMin: number
  seatLikely?: boolean
  seatReason?: string
  stationFacts?: string[]
}

export interface MultimodalRoute {
  id: string
  /** Monsoon mode: flooding spots this route passes (BBMP's known spots in rain, riders' live reports). */
  floodWarnings?: Array<{ spotId: string; name: string; kind: "known_spot" | "rider_report"; severity: "severe" | "moderate"; segmentIndex: number; mode: MultimodalMode; source: string }>
  /** Travel Together: what the whole group pays for this route (tickets each; autos and cabs shared). */
  groupFare?: { people: number; total: number; perPerson: number; breakdown: string }
  /** This is the ride by road just above it on the list, in this other vehicle. */
  sameRideBy?: NonNullable<RouteSegment["vehicle"]>
  /** That ride was by accessible cab: this one needs a wheelchair that folds and a rider who can move to a seat. */
  onlyIfWheelchairFolds?: true
  /** This route takes the metro and there are heavy bags: the screen says what BMRCL allows on board. */
  bagRule?: true
  profileInsights?: ProfileInsights
  label: RouteLabel
  labelDisplay: string
  labelColor: string
  segments: RouteSegment[]
  totalDistanceMeters: number
  totalDurationSeconds: number
  totalWalkingMeters: number
  totalFare: number
  transferCount: number
  modes: MultimodalMode[]
  summary: string
  isDemoData: true
  // When the journey starts (ISO), set only when the rider chose a departure time.
  departureAt?: string
}

/** A what-if outage for demonstrations: applied to this one search only, never stored. */
export interface SimulatedOutage {
  stationId: string
  issue: string
}

/** One hour of Open-Meteo weather, in its own field names. */
export interface WeatherSeen {
  temperature_2m: number
  apparent_temperature: number
  precipitation: number
  weather_code: number
  wind_speed_10m: number
  relative_humidity_2m: number
  forecastFor?: string
}

/** The rider's answer to "Are the buses crowded?". Left out: the app predicts from sample data. */
export type BusCrowdAnswer = "quiet" | "crowded"

export interface MultimodalRequest {
  simulate?: { outages?: SimulatedOutage[] }
  /**
   * Swap Now (5-day plan, phase 3): what this one search must not use — a bus route the rider waited for in vain (route id
   * or the number on the bus), or a station they cannot board at (too crowded, flooded). Never stored. `roadOnly`: those of
   * the stations where only the road outside is the problem, so that changing trains inside is still possible.
   */
  avoid?: { busRoutes?: string[]; stations?: string[]; roadOnly?: string[] }
  /**
   * Travel Together (5-day plan, phase 4): everyone in the group, the rider included — "standard" (an adult) or an
   * accessibility profile, with how many. The route then suits every one of them, and fares are for the whole group.
   */
  travellers?: Array<{ profile: string; count?: number }>
  busCrowd?: BusCrowdAnswer
  /** The wheelchair folds and its user can sit in an auto, so autos replace the accessible cabs. */
  wheelchairFolds?: boolean
  origin: { name?: string; latitude: number; longitude: number }
  destination: { name?: string; latitude: number; longitude: number }
  profile?: AccessibilityProfile | "fastest" | "cheapest" | "comfort"
  departureTime?: string // e.g. "08:30" – used for confidence interval & smart departure calculation
  // Demo weather chosen by the rider ("live" or absent = the real forecast/current weather).
  weather?: "live" | "clear" | "rain" | "heavy_rain" | "heat"
  // The weather as the rider's browser read it from Open-Meteo; used only when this server cannot get it (weatherService).
  weatherSeen?: WeatherSeen
}
