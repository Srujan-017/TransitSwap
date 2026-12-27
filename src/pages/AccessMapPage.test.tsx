import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import type { AccessArea } from "../utils/accessMap"

const get = vi.hoisted(() => vi.fn())
vi.mock("../services/api", () => ({ default: { get } }))
const onMap = vi.hoisted(() => ({ areas: [] as AccessArea[], highlighted: null as Set<string> | null }))
vi.mock("../components/map/AccessMap", () => ({ default: (props: typeof onMap) => { Object.assign(onMap, props); return <div data-testid="map" /> } }))

import data from "../data/accessMap.json"
import AccessMapPage from "./AccessMapPage"

const setup = () => render(<MemoryRouter><AccessMapPage /></MemoryRouter>)
const rows = () => within(screen.getByRole("table", { name: /Every area/ })).getAllByRole("row").slice(1)

describe("AccessMapPage", () => {
  beforeEach(() => { get.mockReset(); get.mockResolvedValue({ data: { data: [] } }) })

  it("shows every locality once, the same on the map and in the table", async () => {
    setup()
    await screen.findByTestId("map")
    expect(rows()).toHaveLength(221)
    expect(rows().map((r) => within(r).getByRole("rowheader").textContent)).toEqual(onMap.areas.map((a) => a.name))
  })

  it("says each kind in words with its number, and that fares are estimates", () => {
    setup()
    const key = screen.getByRole("list", { name: "What the colours mean" })
    const cabOnly = data.areas.filter((a) => a.kind === "cab_only").length
    expect(within(key).getByText("Cab or auto all the way").closest("li")).toHaveTextContent(String(cabOnly))
    expect(screen.getByText(/Cab and auto fares are estimates/)).toBeInTheDocument()
  })

  it("choosing a lift highlights its areas on the map and in the table; Majestic is shown apart", async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByTestId("map")
    const [first] = data.lifts.filter((l) => l.stationId !== data.destination.stationId)
    const list = screen.getByRole("list", { name: "Lifts that matter most" })
    expect(within(list).queryByText(/Majestic/)).not.toBeInTheDocument()
    const button = within(list).getAllByRole("button")[0]
    expect(button).toHaveTextContent(first.name)
    await user.click(button)
    expect(button).toHaveAttribute("aria-pressed", "true")
    expect([...onMap.highlighted!].sort()).toEqual([...first.areas].sort())
    expect(rows().filter((r) => /Uses this lift/.test(r.textContent!)).map((r) => within(r).getByRole("rowheader").textContent).sort()).toEqual([...first.areas].sort())
    await user.click(button)
    expect(onMap.highlighted).toBeNull()
  })

  it("says which repair helps most when a lift is reported broken, and that none is when none is", async () => {
    setup()
    expect(await screen.findByText("No lift is reported broken right now.")).toBeInTheDocument()
    const lift = data.lifts[0]
    get.mockResolvedValue({ data: { data: [{ stationId: lift.stationId, stationName: lift.name, issues: [{ issueType: "lift_unavailable", state: "active" }] }] } })
    setup()
    expect(await screen.findByText(new RegExp(`Repair ${lift.name} first`))).toHaveTextContent(`${lift.areas.length} areas`)
  })

  it("works while the server sleeps", async () => {
    get.mockRejectedValue(new Error("timeout"))
    setup()
    expect(await screen.findByText(/could not be checked/)).toBeInTheDocument()
    expect(rows()).toHaveLength(221)
  })

  it("finds an area by name", async () => {
    setup()
    await userEvent.setup().type(screen.getByRole("searchbox", { name: "Find an area" }), "kengeri")
    expect(rows().length).toBeGreaterThan(0)
    expect(rows().every((r) => /kengeri/i.test(r.textContent!))).toBe(true)
  })
})
