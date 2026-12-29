import { describe, it, expect, vi } from "vitest"
import { useState } from "react"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import MultimodalResults from "./MultimodalResults"
import type { MultimodalMode, MultimodalRoute } from "../../types/multimodal"
import type { GeoLocation } from "../../types/map"

/** Profile rules plan, task 9: a long list shows its first four routes, all of them on request, and one kind at a time. */

vi.mock("../../services/intelligenceService", () => ({ intelligenceService: { reportCrowd: vi.fn(), reportAccessibilityIssue: vi.fn() } }))

const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })
const PLACE = (name: string): GeoLocation => ({ name, address: name, latitude: 12.97, longitude: 77.6 })

/** One route for each entry, e.g. "metro", "bus+metro", "auto", "walking"; option 1 takes 31 minutes, option 2 32, and so on. */
const list = (kinds: string[], id = "r") => kinds.map((kind, i) => ({
  id: `${id}${i}`, label: "BALANCED", labelDisplay: "Balanced", labelColor: "#0f766e",
  segments: kind.split("+").map((mode, s) => ({
    id: `${id}${i}-${s}`, mode: mode as MultimodalMode, from: loc("A"), to: loc("B"), distanceMeters: 1000, durationSeconds: 60, estimatedFare: 10, instruction: "Go",
    geometry: { type: "LineString", coordinates: [[77.6, 12.97], [77.61, 12.98]] },
  })),
  totalDistanceMeters: 1000, totalDurationSeconds: (31 + i) * 60, totalFare: 10, totalWalkingMeters: 0, transferCount: 0, modes: [], summary: "", isDemoData: true,
})) as unknown as MultimodalRoute[]

const TEN = list(["metro", "bus", "auto", "walking+metro", "bus+metro", "metro+auto", "bus", "metro", "metro", "bus"])
const onChoose = vi.fn()
/** Chooses routes like the page does. */
function Page({ routes, start = 0 }: { routes: MultimodalRoute[]; start?: number }) {
  const [chosen, setChosen] = useState(start)
  return <MultimodalResults routes={routes} selectedIndex={chosen} onSelectRoute={(i) => { onChoose(i); setChosen(i) }} origin={PLACE("Home")} destination={PLACE("Office")} />
}
/** The option numbers of the rows under the chosen route. */
const rows = () => screen.queryAllByRole("button", { name: /^Option \d+:/ }).map((row) => Number(/^Option (\d+)/.exec(row.getAttribute("aria-label")!)![1]))
const filter = () => within(screen.getByRole("group", { name: "Which routes to show" }))
const chosenRoute = () => screen.getByRole("article").getAttribute("aria-label")

describe("A list with more than four routes", () => {
  it("starts with the first four, and shows all of them by keyboard, going on with the fifth", async () => {
    const user = userEvent.setup()
    render(<Page routes={TEN} />)
    expect(screen.getByRole("heading", { name: "Other options (9)" })).toBeInTheDocument()
    expect(rows()).toEqual([2, 3, 4])
    const more = screen.getByRole("button", { name: "Show all 10 routes" })
    expect(more).toHaveAttribute("aria-expanded", "false")

    more.focus()
    await user.keyboard("{Enter}")
    expect(rows()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Option 5:/)

    const fewer = screen.getByRole("button", { name: "Show fewer" })
    expect(fewer).toHaveAttribute("aria-expanded", "true")
    fewer.focus()
    await user.keyboard(" ")
    expect(rows()).toEqual([2, 3, 4])
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show all 10 routes" }))
    expect(onChoose).not.toHaveBeenCalled()
  })

  it("shows one kind at a time, with how many there are, and the chosen route stays chosen", async () => {
    const user = userEvent.setup()
    render(<Page routes={TEN} />)
    expect(filter().getAllByRole("button").map((b) => b.textContent)).toEqual(["All 9", "Metro 5", "Bus 4", "Auto 1"])
    expect(filter().getByRole("button", { name: "All 9" })).toHaveAttribute("aria-pressed", "true")

    filter().getByRole("button", { name: "Bus 4" }).focus()
    await user.keyboard("{Enter}")
    expect(rows()).toEqual([2, 5, 7, 10]) // every route with a bus, also one that uses the metro too
    expect(filter().getByRole("button", { name: "Bus 4" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull()
    expect(chosenRoute()).toContain("31 min")
    expect(onChoose).not.toHaveBeenCalled()

    await user.click(filter().getByRole("button", { name: "Auto 1" })) // all the way by road; a metro ride with an auto at the end is not
    expect(rows()).toEqual([3])
    await user.click(filter().getByRole("button", { name: "All 9" }))
    expect(rows()).toEqual([2, 3, 4])
  })

  it("choosing a route from further down brings it to the top and keeps the first four within reach", async () => {
    const user = userEvent.setup()
    render(<Page routes={TEN} />)
    await user.click(filter().getByRole("button", { name: "Bus 4" }))
    await user.click(screen.getByRole("button", { name: /^Option 7:/ }))
    expect(chosenRoute()).toContain("37 min")
    expect(rows()).toEqual([2, 5, 10]) // the filter stays
    expect(filter().getByRole("button", { name: "Bus 3" })).toHaveAttribute("aria-pressed", "true")
    await user.click(filter().getByRole("button", { name: /^All/ }))
    expect(rows()).toEqual([1, 2, 3, 4])
  })

  it("when the only route of a kind is chosen, its button is off and the whole list is back", async () => {
    const user = userEvent.setup()
    render(<Page routes={TEN} />)
    await user.click(filter().getByRole("button", { name: "Auto 1" }))
    await user.click(screen.getByRole("button", { name: /^Option 3:/ }))
    expect(filter().getByRole("button", { name: "Auto 0" })).toBeDisabled()
    expect(filter().getByRole("button", { name: "All 9" })).toHaveAttribute("aria-pressed", "true")
    expect(rows()).toEqual([1, 2, 4])
  })

  it("a new search starts from the beginning", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<MultimodalResults routes={TEN} selectedIndex={0} onSelectRoute={onChoose} origin={PLACE("Home")} destination={PLACE("Office")} />)
    await user.click(screen.getByRole("button", { name: "Show all 10 routes" }))
    rerender(<MultimodalResults routes={list(["metro", "metro", "bus", "bus", "auto", "auto"], "new")} selectedIndex={0} onSelectRoute={onChoose} origin={PLACE("Home")} destination={PLACE("Office")} />)
    expect(rows()).toEqual([2, 3, 4])
    expect(screen.getByRole("button", { name: "Show all 6 routes" })).toBeInTheDocument()
  })

  it("the same routes with their real road drawn in stay as the rider left them", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<MultimodalResults routes={TEN} selectedIndex={0} onSelectRoute={onChoose} origin={PLACE("Home")} destination={PLACE("Office")} />)
    await user.click(screen.getByRole("button", { name: "Show all 10 routes" }))
    rerender(<MultimodalResults routes={TEN.map((route) => ({ ...route }))} selectedIndex={0} onSelectRoute={onChoose} origin={PLACE("Home")} destination={PLACE("Office")} />)
    expect(rows()).toHaveLength(9)
  })
})

describe("A list of up to four routes", () => {
  it("needs no filter and hides nothing", () => {
    render(<Page routes={TEN.slice(0, 4)} />)
    expect(rows()).toEqual([2, 3, 4])
    expect(screen.queryByRole("group", { name: "Which routes to show" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Show all|Show fewer/ })).toBeNull()
  })
})
