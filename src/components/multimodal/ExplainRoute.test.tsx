import { describe, it, expect } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import ExplainRoute, { legSource } from "./ExplainRoute"
import type { MultimodalRoute } from "../../types/multimodal"

const route = {
  id: "r", segments: [
    { id: "a", mode: "auto", vehicle: "accessible_cab", from: { name: "A" }, to: { name: "Challaghatta Metro" }, distanceMeters: 3200, durationSeconds: 1300, estimatedFare: 170, instruction: "" },
    { id: "m", mode: "metro", from: { name: "Challaghatta Metro" }, to: { name: "Majestic Metro" }, distanceMeters: 18000, durationSeconds: 2100, estimatedFare: 70, instruction: "" },
  ],
  accessibility: { checkedStations: [{ stationId: "pl-12", stationName: "Majestic Metro", status: "accessible", warnings: [], hasLift: false, verificationSource: "external_dataset", liveIssues: [{ issueType: "lift_unavailable", state: "active", reporters: 0, confirmedByAdmin: false, minutesAgo: 0, simulated: true }] }] },
  scoreBreakdown: [{ feature: "cost", weight: 1.7, value: 0.9, contribution: 1.53 }, { feature: "time", weight: 0.25, value: 0.5, contribution: 0.125 }],
} as unknown as MultimodalRoute

describe("ExplainRoute", () => {
  it("names the source of every leg, the score parts and the stations checked", () => {
    render(<ExplainRoute route={route} />)
    fireEvent.click(screen.getByText("Explain this route"))
    expect(screen.getByText(/Wheelchair-accessible cab: assumed fare/)).toBeInTheDocument()
    expect(screen.getByText(/crowding from BMRCL's hourly ridership/)).toBeInTheDocument()
    expect(screen.getByText("1.70 × 0.90")).toBeInTheDocument()
    expect(screen.getByText(/Majestic Metro: accessible, no working lift/)).toBeInTheDocument()
    expect(screen.getByText(/simulated: lift unavailable/)).toBeInTheDocument()
  })
  it("does not credit the road service for a leg it did not answer", () => {
    for (const mode of ["walking", "auto"] as const) {
      expect(legSource({ id: "w", mode, estimated: true } as never)).toMatch(/road service did not answer/)
      expect(legSource({ id: "w", mode } as never)).not.toMatch(/did not answer/)
    }
    expect(legSource({ id: "c", mode: "auto", vehicle: "accessible_cab", estimated: true } as never)).toMatch(/Wheelchair-accessible cab: assumed fare.*road service did not answer/)
  })
  it("says how the time on the train is worked out, and at a change", () => {
    const metro = (lineChanges: object[]) => legSource({ id: "m", mode: "metro", transitDetails: { lineChanges } } as never)
    expect(metro([])).toMatch(/ride time from the published 82 minutes for the whole Purple Line \(about 2.3 a station\)/)
    expect(metro([])).not.toMatch(/change of line/)
    expect(metro([{ station: "Majestic Metro", toLine: "Green Line", minutes: 6 }])).toMatch(/3 minutes from platform to platform \(assumed\) and half the gap between trains at each change of line/)
  })
  it("labels buses as BMTC data with approximate times", () => {
    expect(legSource({ id: "b", mode: "bus", transitDetails: { routeNumber: "226-NA" } } as never)).toMatch(/Bus 226-NA: .*BMTC's data.*approximate/)
  })
})
