import { describe, it, expect, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import FailSafePanel from "./FailSafePanel"
import RouteCard from "./RouteCard"
import type { FailSafeReport, MultimodalRoute } from "../../types/multimodal"

const at = (h: number, m: number) => `2026-12-28T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:30`
const REPORT: FailSafeReport = {
  tested: 3, survived: 2, withinMinutes: 15,
  plans: [
    { kind: "bus_no_show", legIndex: 1, routeNumber: "360-K", decideAtIso: at(8, 52), action: "wait_next", nextBusAtIso: at(8, 58), arriveAtIso: at(9, 41), extraMinutes: 9, extraFare: 0, survives: true },
    { kind: "lift_broken", legIndex: 1, stationName: "Majestic", action: "switch", arriveAtIso: at(10, 5), extraMinutes: 33, extraFare: 80, survives: false, route: { segments: [{ mode: "auto", to: { name: "Home" } }] } as unknown as MultimodalRoute },
    { kind: "heavy_rain", legIndex: 0, action: "switch", sameRoute: true, arriveAtIso: at(9, 32), extraMinutes: 0, extraFare: 0, survives: true },
  ],
}

describe("FailSafePanel", () => {
  it("gives the score, then each problem with its Plan B, and says in words which ones hold up", () => {
    render(<FailSafePanel check={{ status: "done", report: REPORT }} />)
    const panel = screen.getByRole("region", { name: "If something goes wrong" })
    expect(within(panel).getByText("Holds up in 2 of 3 problems")).toBeInTheDocument()
    const items = within(panel).getAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent("If bus 360-K hasn't come by 8:52 AM")
    expect(items[0]).toHaveTextContent("Arrive 9:41 AM, 9 min later")
    expect(items[0]).toHaveTextContent("Holds up")
    expect(items[1]).toHaveTextContent("Much later")
    expect(panel).toHaveTextContent(/one at a time/)
    expect(panel).toHaveTextContent(/within 15 minutes/)
  })
  it("says it is checking, without holding anything else up", () => {
    render(<FailSafePanel check={{ status: "checking" }} />)
    expect(screen.getByRole("status")).toHaveTextContent(/Checking/)
  })
  it("says when Plan B could not be checked, and offers to try again", async () => {
    const onRetry = vi.fn()
    render(<FailSafePanel check={{ status: "failed" }} onRetry={onRetry} />)
    expect(screen.getByText(/Plan B could not be checked/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Check again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
  it("shows nothing before a check starts, and nothing to test is not a score of 0 of 0", () => {
    const { container, rerender } = render(<FailSafePanel check={undefined} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<FailSafePanel check={{ status: "done", report: { tested: 0, survived: 0, withinMinutes: 15, plans: [] } }} />)
    expect(container).not.toHaveTextContent("0 of 0")
  })
})

describe("the score on a route card", () => {
  const route = {
    id: "r", labelDisplay: "Fastest", labelColor: "#000", totalDurationSeconds: 1800, totalFare: 20, totalWalkingMeters: 100, transferCount: 0, segments: [],
  } as unknown as MultimodalRoute
  it.each(["hero", "compact"] as const)("appears on the %s card once known", (variant) => {
    const { rerender, container } = render(<RouteCard route={route} selected index={0} onSelect={() => {}} variant={variant} />)
    expect(container).not.toHaveTextContent("Holds up")
    rerender(<RouteCard route={route} selected index={0} onSelect={() => {}} variant={variant} failSafe={REPORT} />)
    expect(container).toHaveTextContent("Holds up in 2 of 3 problems")
  })
})
