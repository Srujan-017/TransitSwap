import { describe, it, expect } from "vitest"
import type { MultimodalRoute } from "../types/multimodal"
import { planOf, rideSteps, toRide, type RideDraft } from "./rideLog"

const place = (name: string) => ({ name, latitude: 12.97, longitude: 77.59 })
const seg = (mode: string, minutes: number, from: string, to: string, transitDetails?: object) => ({ id: from, mode, from: place(from), to: place(to), durationSeconds: minutes * 60, distanceMeters: 100, estimatedFare: 0, transitDetails })
const ROUTE = {
  id: "r1", totalDurationSeconds: 47 * 60, totalFare: 45,
  segments: [
    seg("walking", 5, "Home", "Silk Board"), seg("bus", 20, "Silk Board", "Jayanagar", { routeNumber: "360-K", lineName: "360-K" }),
    seg("walking", 2, "Jayanagar", "Jayanagar Metro"), seg("metro", 14, "Jayanagar Metro", "Majestic", { lineName: "Green Line" }), seg("walking", 6, "Majestic", "Office"),
  ],
} as unknown as MultimodalRoute
const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 3, 0) + minute * 60_000).toISOString()
const draft = (taps: string[], route = ROUTE): RideDraft => ({ clientId: "ride-abc", from: "Home", to: "Office", plan: planOf(route), taps, fare: "" })

describe("ride log", () => {
  it("counts the walk to a ride with the ride, because the phone only knows when the rider boarded and got off", () => {
    expect(planOf(ROUTE)).toEqual({
      minutes: 47, fare: 45,
      legs: [
        { mode: "bus", name: "360-K", plannedMinutes: 25, from: "Silk Board", to: "Jayanagar" },
        { mode: "metro", name: "Green Line", plannedMinutes: 16, from: "Jayanagar Metro", to: "Majestic" },
        { mode: "walking", name: "Walk", plannedMinutes: 6, from: "Majestic", to: "Office" },
      ],
    })
  })

  it("asks for Left, then Boarded and Got off for each ride, then Arrived", () => {
    expect(rideSteps(draft([])).map((s) => s.label)).toEqual(["Left", "Boarded 360-K", "Got off 360-K", "Boarded Green Line", "Got off Green Line", "Arrived"])
  })

  it("works out the real minutes of the ride and of each leg", () => {
    const ride = toRide({ ...draft([at(0), at(9), at(31), at(36), at(50), at(55)]), fare: "50" })
    expect(ride).toMatchObject({ clientId: "ride-abc", from: "Home", to: "Office", leftAt: at(0), plannedMinutes: 47, actualMinutes: 55, plannedFare: 45, actualFare: 50 })
    expect(ride?.legs.map((l) => l.actualMinutes)).toEqual([31, 19, 5])
  })

  it("gives nothing until the ride is finished and the fare is a number", () => {
    const all = [at(0), at(9), at(31), at(36), at(50), at(55)]
    expect(toRide({ ...draft(all.slice(0, 5)), fare: "50" })).toBeNull()
    expect(toRide({ ...draft(all), fare: "" })).toBeNull()
    expect(toRide({ ...draft(all), fare: "abc" })).toBeNull()
    expect(toRide({ ...draft(all), fare: "0" })?.actualFare).toBe(0)
  })

  it("handles a walk all the way", () => {
    const walk = { ...ROUTE, totalDurationSeconds: 600, totalFare: 0, segments: [seg("walking", 10, "Home", "Office")] } as unknown as MultimodalRoute
    expect(rideSteps(draft([], walk)).map((s) => s.label)).toEqual(["Left", "Arrived"])
    expect(toRide({ ...draft([at(0), at(12)], walk), fare: "0" })?.legs).toEqual([{ mode: "walking", name: "Walk", plannedMinutes: 10, actualMinutes: 12 }])
  })
})
