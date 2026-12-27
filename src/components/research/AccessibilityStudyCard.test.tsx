import { describe, it, expect } from "vitest"
import { render, screen, within } from "@testing-library/react"
import AccessibilityStudyCard, { type AccessibilityStudy } from "./AccessibilityStudyCard"

const STUDY: AccessibilityStudy = {
  measuredOn: "2026-12-27",
  paper: { metroStations: 41, busStops: 24, trips: 520, unusablePercent: 35.6, ci95: { low: 31.6, high: 39.8 } },
  today: {
    metroStations: 88, busStops: 217, trips: 500, unusable: 200, unusablePercent: 40, ci95: { low: 35.8, high: 44.4 }, realDataPercent: 15,
    causes: { stationData: 0, walkingDistance: 75, madeUpMetroData: 25, madeUpStopData: 100 },
  },
  planner: { trips: 500, answered: 499, noRoute: 1, cabAllTheWay: 240, extraMinutesMedian: 13.2, extraMinutesP90: 30.1 },
}

describe("AccessibilityStudyCard", () => {
  it("names both networks and keeps the paper's number apart from today's", () => {
    render(<AccessibilityStudyCard data={STUDY} />)
    const earlier = screen.getByRole("group", { name: "Earlier network, 41 stations (our paper)" })
    const today = screen.getByRole("group", { name: "Today, 88 stations" })
    expect(within(earlier).getByText("35.6%")).toBeInTheDocument()
    expect(within(earlier).queryByText("40%")).not.toBeInTheDocument()
    expect(within(today).getByText("40%")).toBeInTheDocument()
  })

  it("shows real data and made-up data on separate lines", () => {
    render(<AccessibilityStudyCard data={STUDY} />)
    const today = screen.getByRole("group", { name: "Today, 88 stations" })
    expect(within(within(today).getByText("Real data only").closest("li")!).getByText("15%")).toBeInTheDocument()
    expect(within(within(today).getByText("Including made-up station and stop data").closest("li")!).getByText("40%")).toBeInTheDocument()
  })

  it("lists the causes, and says what the planner does about it", () => {
    render(<AccessibilityStudyCard data={STUDY} />)
    const causes = screen.getByRole("list", { name: "Why the fastest route could not be used" })
    expect(within(causes).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("15%"), expect.stringContaining("5%"), expect.stringContaining("20%"),
    ])
    expect(screen.getByText(/found a usable route for 499 of 500/)).toHaveTextContent(/13\.2 minutes longer.*240 trips it is a cab all the way/)
  })
})
