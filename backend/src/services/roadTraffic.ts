/**
 * How fast autos and cabs really move on Bengaluru's roads, hour by hour.
 *
 * The road router (OSRM on OpenStreetMap) returns empty-road times: Don Bosco Institute of Technology → Majestic,
 * 20.9 km, in 23 minutes — 55 km/h at 08:45, which no auto manages in the morning rush. With times like that a
 * door-to-door auto beat every bus and metro option and every profile ended up with the same auto. So an auto or cab
 * leg takes the LONGER of the router's time and its road distance at the city's typical speed for that hour.
 *
 * Measured (TomTom Traffic Index 2025, Bengaluru): morning rush 14.6 km/h (41 min 6 s per 10 km), evening rush
 * 13.2 km/h (45 min 27 s per 10 km), average over the year 16.6 km/h (36 min 9 s per 10 km).
 * Assumed (labelled): night and shoulder hours. Roads are far freer at night — an Ola study across Indian cities found
 * the highest speeds, about 33 km/h, between 3 and 6 am — so nights use 30 km/h and the hours either side of the rushes
 * sit in between.
 */
import { currentTime } from "../utils/clock"
export const ROAD_SPEED_SOURCE = "TomTom Traffic Index 2025 (Bengaluru)"

const MORNING_RUSH_KMH = 14.6
const EVENING_RUSH_KMH = 13.2
const DAYTIME_KMH = 16.6
const SHOULDER_KMH = 20 // assumption: 07:00 and 21:00, while the rush builds or clears
const EARLY_LATE_KMH = 24 // assumption: 06:00, 22:00 and 23:00
const NIGHT_KMH = 30 // assumption: midnight to 06:00

/** Typical road speed (km/h) for each hour of the day, 0-23, India Standard Time. */
export const ROAD_SPEED_KMH_BY_HOUR: readonly number[] = [
  NIGHT_KMH, NIGHT_KMH, NIGHT_KMH, NIGHT_KMH, NIGHT_KMH, NIGHT_KMH, // 00-05
  EARLY_LATE_KMH, SHOULDER_KMH, // 06, 07
  MORNING_RUSH_KMH, MORNING_RUSH_KMH, MORNING_RUSH_KMH, // 08-10
  DAYTIME_KMH, DAYTIME_KMH, DAYTIME_KMH, DAYTIME_KMH, DAYTIME_KMH, DAYTIME_KMH, // 11-16
  EVENING_RUSH_KMH, EVENING_RUSH_KMH, EVENING_RUSH_KMH, EVENING_RUSH_KMH, // 17-20
  SHOULDER_KMH, EARLY_LATE_KMH, EARLY_LATE_KMH, // 21-23
]

/** Which part of the day an hour falls in, for explanations. */
export function roadPeriod(hour: number): "morning rush" | "evening rush" | "daytime" | "night" | "early morning or late evening" {
  if (hour >= 8 && hour <= 10) return "morning rush"
  if (hour >= 17 && hour <= 20) return "evening rush"
  if (hour >= 11 && hour <= 16) return "daytime"
  if (hour < 6) return "night"
  return "early morning or late evening"
}

/** Typical auto/cab speed in metres per second at the given time (India Standard Time). */
export function roadSpeedMps(when: Date = currentTime()): number {
  const hour = when.getHours()
  return (ROAD_SPEED_KMH_BY_HOUR[hour] ?? DAYTIME_KMH) / 3.6
}

/**
 * The time an auto or cab really takes for a road leg: the router's empty-road time, or the leg's distance at the
 * typical speed for the hour, whichever is longer.
 */
export function trafficAdjustedSeconds(routerSeconds: number, distanceMeters: number, when: Date = currentTime()): number {
  return Math.max(Math.round(routerSeconds), Math.round(distanceMeters / roadSpeedMps(when)))
}
