import type { WeatherMode } from "../types/multimodal"

/**
 * The weather as this browser sees it, sent along with a search. The server asks Open-Meteo itself, but the free host shares its
 * address with many other sites and is often over Open-Meteo's daily limit; then the server uses this reading instead.
 * It is read for central Bengaluru, so where the rider is or goes is never sent to the weather service.
 */
const FIELDS = ["temperature_2m", "apparent_temperature", "precipitation", "weather_code", "wind_speed_10m", "relative_humidity_2m"] as const
type Block = Record<(typeof FIELDS)[number], number>
interface Forecast { current?: Block; hourly?: { time: string[] } & Record<(typeof FIELDS)[number], number[]> }
export type WeatherSeen = Block & { forecastFor?: string }

const URL = `https://api.open-meteo.com/v1/forecast?latitude=12.97&longitude=77.59&current=${FIELDS.join(",")}&hourly=${FIELDS.join(",")}&forecast_days=3&timezone=Asia%2FKolkata`
const KEEP_MS = 10 * 60_000
const REST_MS = 60_000
/** A search waits at most this long for the weather. */
const WAIT_MS = 1_000

let asked: { until: number; forecast: Promise<Forecast | null> } | null = null

/** For tests. */
export function forgetWeather(): void { asked = null }

/** Asks for the forecast if there is no recent one. A failure is left alone for a minute. */
export function loadWeather(): Promise<Forecast | null> {
  if (asked && asked.until > Date.now()) return asked.forecast
  const mine = { until: Date.now() + KEEP_MS, forecast: Promise.resolve<Forecast | null>(null) }
  mine.forecast = (async () => {
    try {
      const response = await fetch(URL)
      if (!response.ok) throw new Error(String(response.status))
      return (await response.json()) as Forecast
    } catch {
      mine.until = Date.now() + REST_MS
      return null
    }
  })()
  asked = mine
  return mine.forecast
}

function pick(forecast: Forecast | null, departureTime?: string): WeatherSeen | null {
  if (!forecast) return null
  const at = (value: (field: (typeof FIELDS)[number]) => number | undefined) => {
    const block = Object.fromEntries(FIELDS.map((field) => [field, value(field)])) as Block
    return FIELDS.every((field) => typeof block[field] === "number") ? block : null
  }
  if (!departureTime) return forecast.current ? at((field) => forecast.current![field]) : null
  const hour = `${departureTime.slice(0, 13)}:00`
  const index = forecast.hourly?.time.indexOf(hour) ?? -1
  const block = index >= 0 ? at((field) => forecast.hourly![field]?.[index]) : null
  return block && { ...block, forecastFor: hour }
}

/** What a search sends about the weather: the demo condition the rider chose, or the weather this browser sees. */
export async function weatherFields(weather?: WeatherMode, departureTime?: string): Promise<{ weather?: WeatherMode; weatherSeen?: WeatherSeen }> {
  if (weather && weather !== "live") return { weather }
  const forecast = await Promise.race([loadWeather(), new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT_MS))])
  const seen = pick(forecast, departureTime)
  return seen ? { weatherSeen: seen } : {}
}
