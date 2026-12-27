import { describe, it, expect } from "vitest"
import { repairOrder, summariseAccess, type AccessMapData } from "./accessMap"

const area = (name: string, kind: AccessMapData["areas"][number]["kind"], minutes: number, fare: number, stations: string[] = []) =>
  ({ name, latitude: 12.9, longitude: 77.5, kind, minutes, fare, standardMinutes: minutes - 20, standardFare: 60, stations })
const DATA: AccessMapData = {
  note: "", builtOn: "", destination: { stationId: "pl-12", name: "Majestic", latitude: 12.97, longitude: 77.57 },
  areas: [area("Gandhinagar", "at_destination", 5, 0), area("Hoodi", "metro_and_cab", 80, 200, ["pl-12", "pl-30"]), area("Anekal", "cab_only", 100, 900), area("Kengeri", "metro_and_cab", 70, 300, ["pl-12", "pl-01"])],
  lifts: [
    { stationId: "pl-12", name: "Majestic Metro", areas: ["Hoodi", "Kengeri"], loseMetro: 1, extraMinutes: 3, extraFare: 20 },
    { stationId: "pl-30", name: "Hoodi Metro", areas: ["Hoodi"], loseMetro: 0, extraMinutes: 5, extraFare: 30 },
  ],
}

describe("the accessibility map's numbers", () => {
  it("counts each kind once and leaves areas already at Majestic out of the middle trip", () => {
    const s = summariseAccess(DATA)
    expect(s.counts).toEqual({ at_destination: 1, metro_on_foot: 0, metro_and_cab: 2, cab_only: 1 })
    expect(s.areas).toBe(3)
    expect(s.wheelchair).toEqual({ minutes: 80, fare: 300 })
    expect(s.standard).toEqual({ minutes: 60, fare: 60 })
  })

  it("puts the repair that helps the most areas first, and only for lifts confirmed broken", () => {
    const live = (stationId: string, stationName: string, issueType = "lift_unavailable", state = "active") => ({ stationId, stationName, issues: [{ issueType, state }] })
    expect(repairOrder(DATA, [live("pl-30", "Hoodi Metro"), live("pl-12", "Majestic Metro"), live("pl-01", "Kengeri", "escalator_unavailable"), live("pl-02", "Other", "lift_unavailable", "unverified")]))
      .toEqual([{ stationId: "pl-12", name: "Majestic Metro", areas: 2 }, { stationId: "pl-30", name: "Hoodi Metro", areas: 1 }])
    expect(repairOrder(DATA, [])).toEqual([])
  })
})
