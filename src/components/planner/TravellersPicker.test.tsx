import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import TravellersPicker, { MAX_PEOPLE, type Companion } from "./TravellersPicker"
import RouteCard from "../multimodal/RouteCard"
import MultimodalResults from "../multimodal/MultimodalResults"
import type { MultimodalRoute } from "../../types/multimodal"

/**
 * Travel Together (5-day plan, phase 4): add the people coming along; the route suits everyone and fares are for the
 * whole group.
 */

function Harness({ onChange }: { onChange?: (c: Companion[]) => void }) {
  const [companions, setCompanions] = useState<Companion[]>([])
  return <TravellersPicker companions={companions} onChange={(next) => { setCompanions(next); onChange?.(next) }} />
}

const line = { type: "LineString" as const, coordinates: [[77.5, 12.9], [77.6, 12.95]] as [number, number][] }
const loc = (name: string) => ({ name, address: name, latitude: 12.9, longitude: 77.5 })
const route = {
  id: "r1", label: "BALANCED", labelDisplay: "Best for your group", labelColor: "#0f766e",
  segments: [
    { id: "a", mode: "auto", from: loc("Home"), to: loc("Challaghatta Metro"), distanceMeters: 2600, durationSeconds: 600, estimatedFare: 47, instruction: "Take an auto", geometry: line },
    { id: "m", mode: "metro", from: loc("Challaghatta Metro"), to: loc("Majestic Metro"), distanceMeters: 16000, durationSeconds: 2100, estimatedFare: 60, instruction: "Metro", geometry: line,
      transitDetails: { lineName: "Purple Line", lineColor: "#7c3aed", stopCount: 13, stops: ["Challaghatta", "Majestic"], waitMinutes: 5 } },
  ],
  totalDistanceMeters: 18600, totalDurationSeconds: 2700, totalFare: 107, totalWalkingMeters: 0, transferCount: 0, modes: ["auto", "metro"], summary: "Auto → Metro", isDemoData: true,
  groupFare: { people: 3, total: 227, perPerson: 76, breakdown: "1 auto per ride and 3 tickets per metro/bus ride" },
} as unknown as MultimodalRoute

describe("who is travelling", () => {
  it("adds and removes people, counts the group and says what it means", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.click(screen.getByRole("button", { name: "Add: Senior" }))
    await user.click(screen.getByRole("button", { name: "Add: Baby in a stroller" }))
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining([{ profile: "senior", count: 1 }, { profile: "stroller", count: 1 }]))
    expect(screen.getByText(/3 people/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "One fewer: Senior" }))
    expect(onChange).toHaveBeenLastCalledWith([{ profile: "stroller", count: 1 }])
  })

  it(`stops at ${MAX_PEOPLE} people, the rider included`, async () => {
    const user = userEvent.setup()
    render(<Harness />)
    for (let i = 0; i < MAX_PEOPLE - 1; i++) await user.click(screen.getByRole("button", { name: "Add: Another adult" }))
    expect(screen.getByRole("button", { name: "Add: Another adult" })).toBeDisabled()
    expect(screen.getByText(/Up to 6 people/)).toBeInTheDocument()
  })
})

describe("group fares and rules on the results", () => {
  it("shows the group's total and the cost each on the answer", () => {
    render(<RouteCard route={route} selected index={0} onSelect={() => {}} variant="hero" heroLabel="Best for you" groupFare={route.groupFare} />)
    expect(screen.getByText("227")).toBeInTheDocument()
    expect(screen.getByText(/₹76 each · 3 people/)).toBeInTheDocument()
  })

  it("lists the combined rules with who each one is for", () => {
    render(
      <MultimodalResults
        routes={[route]} selectedIndex={0} onSelectRoute={() => {}} origin={loc("Home")} destination={loc("Majestic")}
        group={{ description: "You, the senior traveller and the stroller", people: 3, rules: [{ rule: "A working lift at every metro station (no escalators with a stroller)", for: ["the stroller"] }, { rule: "Fares for 3 people", for: ["everyone"] }] }}
        groupFares={{ r1: route.groupFare! }}
      />,
    )
    const section = screen.getByRole("region", { name: "Travelling together" })
    expect(section).toHaveTextContent("Planned for 3 people: You, the senior traveller and the stroller")
    expect(section).toHaveTextContent("A working lift at every metro station (no escalators with a stroller) — for the stroller")
    expect(section).not.toHaveTextContent("for everyone")
  })
})
