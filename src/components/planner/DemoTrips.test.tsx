import { describe, it, expect, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import DemoTrips, { DEMO_TRIPS } from "./DemoTrips"
import network from "../../../backend/src/data/metroNetwork.json"
import { haversine } from "../../navigation/geo"

describe("DemoTrips", () => {
  it("offers the five ready-made trips as one named group of buttons, the exhibition trip first", () => {
    render(<DemoTrips onPick={() => {}} />)
    const group = screen.getByRole("group", { name: "Demo trips" })
    expect(within(group).getAllByRole("button")).toHaveLength(5)
    expect(within(group).getAllByRole("button")[0]).toHaveTextContent("Don Bosco Institute of Technology")
    expect(within(group).getByRole("button", { name: /Silk Board → Majestic/ })).toBeInTheDocument()
  })

  it("hands the chosen trip, with real coordinates for both ends, to the planner", async () => {
    const onPick = vi.fn()
    render(<DemoTrips onPick={onPick} />)
    await userEvent.click(screen.getByRole("button", { name: /Whitefield → Baiyappanahalli/ }))
    const trip = onPick.mock.calls[0][0]
    expect(trip.origin).toMatchObject({ name: "Whitefield", latitude: 12.9698, longitude: 77.75 })
    expect(trip.destination).toMatchObject({ name: "Baiyappanahalli Metro Station", latitude: 12.9906, longitude: 77.653 })
  })

  it("a place called a metro station is at that station", () => {
    const stations = Object.values(network.stations)
    for (const { origin, destination } of DEMO_TRIPS) {
      for (const place of [origin, destination]) {
        const called = /^(.*) Metro Station$/.exec(place.name)?.[1]
        if (!called) continue
        const station = stations.find((s) => s.name === `${called} Metro`)
        expect(station, place.name).toBeDefined()
        expect(haversine(place, station!), `${place.name}: metres from ${station!.name}`).toBeLessThan(300)
      }
    }
  })

  it("every trip has two different places inside Bengaluru, and buttons are at least 44 px high", () => {
    for (const t of DEMO_TRIPS) {
      expect(t.origin.name).not.toBe(t.destination.name)
      for (const p of [t.origin, t.destination]) {
        expect(p.latitude).toBeGreaterThan(12.8)
        expect(p.latitude).toBeLessThan(13.2)
        expect(p.longitude).toBeGreaterThan(77.4)
        expect(p.longitude).toBeLessThan(77.8)
      }
    }
    render(<DemoTrips onPick={() => {}} />)
    for (const b of screen.getAllByRole("button")) expect(b.className).toContain("min-h-11")
  })
})
