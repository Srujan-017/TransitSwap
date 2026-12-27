import { describe, it, expect } from "vitest"
import { render, screen, within } from "@testing-library/react"
import FailSafeCard, { type FailSafeStudy } from "./FailSafeCard"

const tally = (tested: number, stick: number, planB: number) => ({ tested, stick, planB, byKind: { bus_no_show: { tested, stick, planB } } })
const set = (trips: number, tested: number, stick: number, planB: number, dependable: number) => ({
  trips, fastest: tally(tested, stick, planB), dependable: { ...tally(tested, stick, dependable), changedTrips: 3, extraMinutesMean: 4.3 },
})
const STUDY: FailSafeStudy = {
  note: "", measuredOn: "2026-12-27", sampledTrips: 200, departure: "a Monday at 8:45 AM", withinMinutes: 15,
  riders: [
    { profile: "standard", any: set(200, 216, 215, 215, 216), publicTransport: set(191, 283, 268, 282, 283) },
    { profile: "wheelchair", any: set(200, 241, 200, 224, 224), publicTransport: set(67, 200, 66, 180, 184) },
  ],
}

describe("FailSafeCard", () => {
  it("compares sticking to the plan with having a Plan B, for each rider", () => {
    render(<FailSafeCard data={STUDY} />)
    const wheelchair = screen.getByRole("group", { name: "Wheelchair user" })
    expect(wheelchair).toHaveTextContent("67 trips, 200 problems tested")
    expect(within(within(wheelchair).getByText("Fastest route, no Plan B").closest("li")!).getByText("33%")).toBeInTheDocument()
    expect(within(within(wheelchair).getByText("Fastest route, with Plan B").closest("li")!).getByText("90%")).toBeInTheDocument()
    expect(within(within(wheelchair).getByText("Most dependable route, with Plan B").closest("li")!).getByText("92%")).toBeInTheDocument()
  })

  it("never rounds a miss up to 100%", () => {
    render(<FailSafeCard data={STUDY} />)
    const standard = screen.getByRole("group", { name: "Standard rider" })
    expect(within(within(standard).getByText("Fastest route, with Plan B").closest("li")!).getByText("99%")).toBeInTheDocument()
  })

  it("says the failures are simulated and are not how often they happen, and shows where Plan B gains little", () => {
    render(<FailSafeCard data={STUDY} />)
    expect(screen.getByText(/simulated failures, each counted equally; not how often they happen/i)).toBeInTheDocument()
    expect(screen.getByText(/any vehicle/)).toHaveTextContent(/standard rider 215 of 216 without a Plan B, 215 with one; wheelchair user 200 of 241, 224 with one/)
  })

  it("lists every kind of problem in a table", () => {
    render(<FailSafeCard data={STUDY} />)
    expect(screen.getAllByRole("row", { name: /Bus doesn't come 200 66 180/ })).toHaveLength(1)
  })
})
