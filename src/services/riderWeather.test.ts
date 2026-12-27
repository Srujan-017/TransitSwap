import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { forgetWeather, weatherFields } from "./riderWeather"

const block = { temperature_2m: 24.1, apparent_temperature: 25, precipitation: 0, weather_code: 2, wind_speed_10m: 8, relative_humidity_2m: 60 }
const answer = {
  current: { time: "2026-12-28T08:30", interval: 900, ...block },
  hourly: { time: ["2026-12-28T08:00", "2026-12-28T09:00"], ...Object.fromEntries(Object.entries(block).map(([k, v]) => [k, [v, k === "precipitation" ? 6 : v]])) },
}
const online = () => vi.fn(async (_url: string) => ({ ok: true, json: async () => answer }) as unknown as Response)

describe("the weather as the rider's browser sees it", () => {
  beforeEach(() => { forgetWeather(); vi.useRealTimers() })
  afterEach(() => vi.unstubAllGlobals())

  it("asks once for central Bengaluru, never for where the rider is", async () => {
    const fetching = online()
    vi.stubGlobal("fetch", fetching)
    expect(await weatherFields("live", undefined)).toEqual({ weatherSeen: block })
    await weatherFields(undefined, undefined)
    expect(fetching).toHaveBeenCalledTimes(1)
    expect(fetching.mock.calls[0][0]).toContain("latitude=12.97&longitude=77.59")
  })

  it("sends that hour's forecast for a later departure, and nothing for a day it does not know", async () => {
    vi.stubGlobal("fetch", online())
    expect(await weatherFields("live", "2026-12-28T09:20")).toEqual({ weatherSeen: { ...block, precipitation: 6, forecastFor: "2026-12-28T09:00" } })
    expect(await weatherFields("live", "2027-02-01T09:20")).toEqual({})
  })

  it("leaves a demo condition alone and asks nothing", async () => {
    const fetching = online()
    vi.stubGlobal("fetch", fetching)
    expect(await weatherFields("heavy_rain", undefined)).toEqual({ weather: "heavy_rain" })
    expect(fetching).not.toHaveBeenCalled()
  })

  it("never holds up or breaks a search", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline") }))
    expect(await weatherFields("live", undefined)).toEqual({})
    forgetWeather()
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    const started = Date.now()
    expect(await weatherFields("live", undefined)).toEqual({})
    expect(Date.now() - started).toBeLessThan(1500)
  })
})
