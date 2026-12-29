import { describe, it, expect, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import SwapSheet, { contextFor, describeForCompare, type SwapOutcome } from "./SwapSheet"
import MultimodalResults from "./MultimodalResults"
import type { MultimodalRoute } from "../../types/multimodal"

/**
 * Swap Now (5-day plan, phase 3): "something went wrong" in one tap. The sheet offers only the problems that can apply to
 * this route, sends the server the facts it needs (which bus, which station), and shows the Plan B before it is taken.
 */

const line = { type: "LineString" as const, coordinates: [[77.5, 12.9], [77.6, 12.95]] as [number, number][] }
const loc = (name: string) => ({ name, address: name, latitude: 12.9, longitude: 77.5 })

function busRoute(): MultimodalRoute {
  return {
    id: "bus", label: "CHEAPEST", labelDisplay: "Lowest Cost", labelColor: "#0f766e",
    segments: [
      { id: "w1", mode: "walking", from: loc("Silk Board Junction"), to: loc("Madivala (Silk Board)"), distanceMeters: 440, durationSeconds: 340, estimatedFare: 0, instruction: "Walk", geometry: line },
      { id: "b1", mode: "bus", from: loc("Madivala (Silk Board)"), to: loc("Kempegowda Bus Station"), distanceMeters: 11000, durationSeconds: 2280, estimatedFare: 27, instruction: "Take bus 360-K", geometry: line,
        transitDetails: { lineName: "BMTC 360-K", lineColor: "#0f766e", routeId: "bm-101", routeNumber: "360-K", stopCount: 8, stops: ["Madivala (Silk Board)", "Kempegowda Bus Station"], waitMinutes: 8 } },
      { id: "w2", mode: "walking", from: loc("Kempegowda Bus Station"), to: loc("Majestic"), distanceMeters: 480, durationSeconds: 380, estimatedFare: 0, instruction: "Walk", geometry: line },
    ],
    totalDistanceMeters: 11900, totalDurationSeconds: 3000, totalFare: 27, totalWalkingMeters: 920, transferCount: 0, modes: ["walking", "bus"], summary: "Walk → Bus → Walk", isDemoData: true,
  } as unknown as MultimodalRoute
}

function metroRoute(): MultimodalRoute {
  const r = busRoute()
  return {
    ...r, id: "metro", labelDisplay: "Fastest",
    segments: [
      r.segments[0],
      { id: "m1", mode: "metro", from: loc("Silk Board Metro"), to: loc("Majestic Metro"), distanceMeters: 12500, durationSeconds: 2100, estimatedFare: 60, instruction: "Take the metro", geometry: line,
        transitDetails: { lineName: "Yellow Line + Green Line", lineColor: "#ca8a04", stopCount: 9, stops: ["Silk Board", "Majestic"], waitMinutes: 8 } },
      r.segments[2],
    ],
    totalFare: 60, modes: ["walking", "metro"],
  } as unknown as MultimodalRoute
}

describe("what went wrong", () => {
  it("offers 'my bus didn't come' only when the route has a bus, and the lift only when it has a metro", () => {
    const { unmount } = render(<SwapSheet open onClose={() => {}} route={busRoute()} fromLabel="Silk Board Junction" onPlan={vi.fn()} onUse={vi.fn()} />)
    const group = screen.getByRole("group", { name: "What went wrong" })
    expect(within(group).getByRole("button", { name: /My bus didn't come/ })).toBeInTheDocument()
    expect(within(group).queryByRole("button", { name: /Lift or escalator broken/ })).toBeNull()
    expect(within(group).getByRole("button", { name: /It started raining/ })).toBeInTheDocument()
    unmount()
    render(<SwapSheet open onClose={() => {}} route={metroRoute()} fromLabel="Silk Board Junction" onPlan={vi.fn()} onUse={vi.fn()} />)
    expect(screen.queryByRole("button", { name: /My bus didn't come/ })).toBeNull()
    expect(screen.getByRole("button", { name: /Lift or escalator broken/ })).toBeInTheDocument()
  })

  it("sends the facts the server needs: which bus, which station, and the plan it replaces", () => {
    const bus = contextFor(busRoute(), "bus_no_show")
    expect(bus).toMatchObject({ busRouteId: "bm-101", busNumber: "360-K", stationName: "Madivala (Silk Board)" })
    expect(bus.current).toEqual(describeForCompare(busRoute()))
    expect(contextFor(metroRoute(), "lift_broken").stationName).toBe("Silk Board Metro")
    expect(contextFor(metroRoute(), "too_crowded").stationName).toBe("Silk Board Metro")
    // During a journey, "my bus" is the next one from the leg the rider is on.
    expect(contextFor(busRoute(), "too_crowded", 2).stationName).toBeUndefined()
    expect(describeForCompare(busRoute()).legs).toEqual(["Walk 440 m", "Bus 360-K", "Walk 480 m"])
  })
})

describe("which station", () => {
  const place = (name: string, longitude: number) => ({ name, latitude: 12.9, longitude })
  const changing = (): MultimodalRoute => {
    const r = metroRoute()
    const ride = r.segments[1]
    const stops = [place("Silk Board Metro", 77.62), place("RV Road Metro", 77.58), place("Majestic Metro", 77.57)]
    return { ...r, segments: [r.segments[0], { ...ride, from: stops[0], to: stops[2], transitDetails: { ...ride.transitDetails!, stopPoints: stops, lineChanges: [{ station: "RV Road Metro", toLine: "Green Line" }] } }, r.segments[2]] }
  }

  it("is the one the rider is at: where they get on, change or get off", () => {
    const near = (longitude: number) => ({ latitude: 12.9001, longitude })
    for (const reason of ["lift_broken", "too_crowded", "road_flooded"] as const) {
      expect(contextFor(changing(), reason, 1, near(77.6201)).stationName).toBe("Silk Board Metro")
      expect(contextFor(changing(), reason, 1, near(77.5801)).stationName).toBe("RV Road Metro")
      expect(contextFor(changing(), reason, 1, near(77.5702)).stationName).toBe("Majestic Metro")
      expect(contextFor(changing(), reason, 1).stationName).toBe("Silk Board Metro") // position not known
      expect(contextFor(changing(), reason).stationName).toBe("Silk Board Metro") // still planning
    }
    // On the way to the first station, that one is meant, however near another is.
    expect(contextFor(changing(), "lift_broken", 0, near(77.5801)).stationName).toBe("Silk Board Metro")
  })
})

describe("the Plan B", () => {
  it("is shown with what was done about the problem before it is taken, then taken in one tap", async () => {
    const user = userEvent.setup()
    const outcome: SwapOutcome = {
      routes: [metroRoute()],
      swap: { reason: "bus_no_show", applied: "Planned without bus 360-K (it did not come).", summary: "Plan B: Metro (Yellow Line + Green Line) — 50 min, Rs 60." },
    }
    const onPlan = vi.fn().mockResolvedValue(outcome)
    const onUse = vi.fn()
    const onClose = vi.fn()
    render(<SwapSheet open onClose={onClose} route={busRoute()} fromLabel="Silk Board Junction" onPlan={onPlan} onUse={onUse} />)
    await user.click(screen.getByRole("button", { name: /My bus didn't come/ }))
    expect(onPlan).toHaveBeenCalledWith("bus_no_show", expect.objectContaining({ busRouteId: "bm-101" }))
    expect(await screen.findByText("Planned without bus 360-K (it did not come).")).toBeInTheDocument()
    expect(screen.getByRole("article", { name: /Plan B/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Use Plan B/ }))
    expect(onUse).toHaveBeenCalledWith(outcome)
    expect(onClose).toHaveBeenCalled()
  })

  it("says so when no Plan B could be found, and lets the rider pick another reason", async () => {
    const user = userEvent.setup()
    const onPlan = vi.fn().mockRejectedValue(new Error("No multimodal route found."))
    render(<SwapSheet open onClose={() => {}} route={busRoute()} fromLabel="Silk Board Junction" onPlan={onPlan} onUse={vi.fn()} />)
    await user.click(screen.getByRole("button", { name: /I'm running late/ }))
    expect(await screen.findByRole("alert")).toHaveTextContent("No multimodal route found.")
    expect(screen.getByRole("button", { name: /It started raining/ })).toBeEnabled()
  })
})

describe("on the results", () => {
  it("offers Swap beside Start Journey, and shows the Plan B note once one is taken", async () => {
    const user = userEvent.setup()
    const onSwap = vi.fn()
    const { rerender } = render(
      <MultimodalResults routes={[busRoute()]} selectedIndex={0} onSelectRoute={() => {}} origin={loc("Silk Board Junction")} destination={loc("Majestic")} onStartNavigation={() => {}} onSwap={onSwap} />,
    )
    await user.click(screen.getByRole("button", { name: "Swap" }))
    expect(onSwap).toHaveBeenCalledWith(expect.objectContaining({ id: "bus" }))
    rerender(
      <MultimodalResults routes={[metroRoute()]} selectedIndex={0} onSelectRoute={() => {}} origin={loc("Silk Board Junction")} destination={loc("Majestic")} onSwap={onSwap} notice="Planned without bus 360-K (it did not come)." />,
    )
    expect(screen.getByRole("status")).toHaveTextContent("Planned without bus 360-K")
  })
})
