import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import PlanTripPage from "./PlanTripPage"
import { AuthProvider } from "../context/AuthContext"
import { multimodalService } from "../services/multimodalService"

/**
 * Phase 10 — component tests for PlanTripPage.
 *
 * This is the richest, most API-heavy screen in the app (geocoding, road
 * routing, multimodal routing, saved routes — see PROJECT_MASTER_PLAN.md
 * §9), so these tests deliberately stay at the rendering/validation level
 * rather than driving a full real search (which would require mocking
 * LocationSearch's internal geocoding calls too). They verify the page
 * mounts cleanly, the profile selector works, and the documented
 * client-side validation in handleSearch's validate() actually fires.
 */

vi.mock("../services/multimodalService", () => ({
  multimodalService: { getRoutes: vi.fn(), getNearbyTransit: vi.fn(), failSafe: vi.fn() },
}))
vi.mock("../services/routingService", () => ({
  routingService: { getRoute: vi.fn() },
}))
// The navigation screen has its own tests. Here it is one button: the rider left the planned route.
vi.mock("../components/navigation/ActiveNavigationView", () => ({
  default: ({ onReroute }: { onReroute: (from: { latitude: number; longitude: number }, at: Date) => Promise<boolean> }) => (
    <button type="button" onClick={() => void onReroute({ latitude: 12.95, longitude: 77.6 }, new Date(2026, 11, 28, 9, 5))}>left the route</button>
  ),
}))
vi.mock("../services/tripService", () => ({
  tripService: {
    saveTrip: vi.fn(),
    saveDestination: vi.fn(),
    getSavedRoutes: vi.fn().mockResolvedValue([]),
    saveRoute: vi.fn(),
  },
}))

function renderPlanTripPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <PlanTripPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("PlanTripPage", () => {
  it("renders the trip-planning form without crashing", () => {
    renderPlanTripPage()
    expect(screen.getByText("Plan Your Journey")).toBeInTheDocument()
    expect(screen.getByText("Origin")).toBeInTheDocument()
    expect(screen.getByText("Destination")).toBeInTheDocument()
  })

  it("defaults to the Standard accessibility profile and lets the user switch it", async () => {
    const user = userEvent.setup()
    renderPlanTripPage()

    const wheelchairButton = screen.getByText("Wheelchair").closest("button")!
    await user.click(wheelchairButton)

    expect(wheelchairButton.className).toContain("bg-brand-500")
  })

  it("offers the demo weather options, defaulting to live weather", async () => {
    const user = userEvent.setup()
    renderPlanTripPage()

    // Phase 5 contract change: the weather switch now sits behind a "Demo options" line. Every assertion below is the same
    // as before; the only new step is opening it.
    await user.click(screen.getByRole("button", { name: /Demo options/ }))
    const group = screen.getByRole("group", { name: /Weather/ })
    const live = screen.getByRole("button", { name: "Live weather" })
    expect(live).toHaveAttribute("aria-pressed", "true")
    for (const label of ["Clear", "Rain", "Heavy rain", "Heat"]) {
      expect(screen.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "false")
    }
    expect(group).toHaveTextContent("Uses the real weather")

    await user.click(screen.getByRole("button", { name: "Rain" }))
    expect(screen.getByRole("button", { name: "Rain" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Live weather" })).toHaveAttribute("aria-pressed", "false")
    expect(group).toHaveTextContent("walks over 300 m become autos")
  })

  it("shows the documented validation message instead of searching when no origin/destination is set", async () => {
    const user = userEvent.setup()
    renderPlanTripPage()

    const submitButton = screen.getByRole("button", { name: /Find Routes/i })
    await user.click(submitButton)

    expect(await screen.findByText("Please select an origin location.")).toBeInTheDocument()
  })

  // Found while planning the upgrade: leaving the route planned again for one standard rider, so a group's lift, walking
  // and crowd rules were silently lost in the middle of the journey.
  it("plans again for the whole group when they leave the route", async () => {
    const user = userEvent.setup()
    const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })
    const route = {
      id: "r1", label: "BALANCED", labelDisplay: "Best for your group", labelColor: "#0f766e", summary: "Auto", isDemoData: true, modes: ["auto"],
      segments: [{ id: "a", mode: "auto", from: loc("Hoodi Metro Station"), to: loc("MG Road Metro Station"), distanceMeters: 9000, durationSeconds: 1800, estimatedFare: 150,
        instruction: "Take Auto", geometry: { type: "LineString", coordinates: [[77.71, 12.99], [77.61, 12.98]] } }],
      totalDistanceMeters: 9000, totalDurationSeconds: 1800, totalFare: 150, totalWalkingMeters: 0, transferCount: 0,
    }
    const getRoutes = vi.mocked(multimodalService.getRoutes)
    getRoutes.mockResolvedValue({ routes: [route], isDemoData: true } as never)
    vi.mocked(multimodalService.getNearbyTransit).mockResolvedValue({ metro: null, bus: null } as never)
    renderPlanTripPage()

    await user.click(screen.getByRole("button", { name: /Hoodi → MG Road/ }))
    await user.click(screen.getByRole("button", { name: "Add: Senior" }))
    await user.click(screen.getByRole("button", { name: /Find Routes/i }))
    await user.click(await screen.findByRole("button", { name: /Start/ }))
    getRoutes.mockClear()
    await user.click(await screen.findByRole("button", { name: "left the route" }))

    expect(getRoutes).toHaveBeenCalledTimes(1)
    const [from, to, , departure, , travellers] = getRoutes.mock.calls[0]
    expect(from).toMatchObject({ latitude: 12.95, longitude: 77.6 })
    expect(to).toMatchObject({ name: "MG Road Metro Station" })
    expect(departure).toBe("2026-12-28T09:05:00")
    expect(travellers).toEqual([{ profile: "standard", count: 1 }, { profile: "senior", count: 1 }])
  })

  it("sends the rider's answer about the buses only while the question is on screen", async () => {
    const user = userEvent.setup()
    const getRoutes = vi.mocked(multimodalService.getRoutes)
    getRoutes.mockReset()
    getRoutes.mockResolvedValue({ routes: [] } as never)
    vi.mocked(multimodalService.getNearbyTransit).mockResolvedValue({ metro: null, bus: null } as never)
    renderPlanTripPage()
    const answers = () => getRoutes.mock.calls.at(-1)![6]
    const find = () => user.click(screen.getByRole("button", { name: /Find Routes/i }))

    await user.click(screen.getByRole("button", { name: /Hoodi → MG Road/ }))
    expect(screen.queryByRole("group", { name: "Are the buses crowded?" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Senior" }))
    await find()
    expect(answers()).toEqual({}) // nothing said: the app predicts
    await user.click(screen.getByRole("button", { name: "Crowded" }))
    await find()
    expect(answers()).toEqual({ busCrowd: "crowded" })

    await user.click(screen.getByRole("button", { name: "Wheelchair" }))
    await user.click(screen.getByRole("switch", { name: "My wheelchair folds and I can sit in an auto" }))
    await find()
    expect(answers()).toEqual({ wheelchairFolds: true })
  })

  it("says why the metro is missing at night, and drops the line with the next search", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T00:44:00+05:30") })
    const user = userEvent.setup()
    const lines = () => screen.queryAllByText("The metro is closed now and opens at 5:00 AM. These routes use only what is running.").length
    const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })
    const route = {
      id: "r1", label: "BALANCED", labelDisplay: "Balanced", labelColor: "#0f766e",
      segments: [{ id: "a", mode: "auto", from: loc("Home"), to: loc("Office"), distanceMeters: 4000, durationSeconds: 900, estimatedFare: 90, instruction: "Take an auto", geometry: { type: "LineString", coordinates: [[77.6, 12.97], [77.61, 12.98]] } }],
      totalDistanceMeters: 4000, totalDurationSeconds: 900, totalWalkingMeters: 0, totalFare: 90, transferCount: 0, modes: ["auto"], summary: "Auto", isDemoData: true,
    }
    vi.mocked(multimodalService.failSafe).mockResolvedValue({ tested: 0, survived: 0, withinMinutes: 15, plans: [] })
    vi.mocked(multimodalService.getNearbyTransit).mockResolvedValue({ metro: null, bus: null } as never)
    vi.mocked(multimodalService.getRoutes).mockResolvedValueOnce({ routes: [route], noMetro: { reason: "closed" } } as never)
    renderPlanTripPage()
    expect(lines()).toBe(1) // beside "Leave now", before any search
    await user.click(screen.getByRole("button", { name: /Hoodi → MG Road/ }))
    await user.click(screen.getByRole("button", { name: /Find Routes/i }))
    await screen.findByRole("button", { name: /Start/ })
    expect(lines()).toBe(2) // and above the routes

    vi.mocked(multimodalService.getRoutes).mockResolvedValueOnce({ routes: [route] } as never)
    await user.click(screen.getByRole("button", { name: /Find Routes/i }))
    await screen.findByRole("button", { name: /Start/ })
    expect(lines()).toBe(1)
  })

  it("offers a quieter time for a full metro and plans for it with one tap, on the day of the trip", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T16:00:00+05:30") })
    const user = userEvent.setup()
    const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })
    const route = {
      id: "r1", label: "BALANCED", labelDisplay: "Balanced", labelColor: "#0f766e",
      segments: [{ id: "a", mode: "auto", from: loc("Home"), to: loc("Office"), distanceMeters: 4000, durationSeconds: 900, estimatedFare: 90, instruction: "Take an auto", geometry: { type: "LineString", coordinates: [[77.6, 12.97], [77.61, 12.98]] } }],
      totalDistanceMeters: 4000, totalDurationSeconds: 900, totalWalkingMeters: 0, totalFare: 90, transferCount: 0, modes: ["auto"], summary: "Auto", isDemoData: true,
    }
    vi.mocked(multimodalService.failSafe).mockResolvedValue({ tested: 0, survived: 0, withinMinutes: 15, plans: [] })
    vi.mocked(multimodalService.getNearbyTransit).mockResolvedValue({ metro: null, bus: null } as never)
    const getRoutes = vi.mocked(multimodalService.getRoutes)
    getRoutes.mockReset()
    getRoutes.mockResolvedValueOnce({ routes: [route], noMetro: { reason: "crowd" }, quieterTime: { leaveAtIso: "2026-12-28T17:15:00", fullPercent: 55, nowPercent: 97 } } as never)
    getRoutes.mockResolvedValueOnce({ routes: [route] } as never)
    renderPlanTripPage()
    await user.click(screen.getByRole("button", { name: /Hoodi → MG Road/ }))
    await user.click(screen.getByRole("button", { name: /Find Routes/i }))
    await user.click(await screen.findByRole("button", { name: "Plan for 5:15 PM" }))
    await screen.findByRole("button", { name: /Start/ })
    expect(getRoutes).toHaveBeenCalledTimes(2)
    expect(getRoutes.mock.calls[1][3]).toBe("2026-12-28T17:15:00")
    expect(screen.queryByRole("button", { name: /^Plan for/ })).toBeNull()
  })

  it("a sentence and one tap on Find routes: the form is filled and the search runs with it", async () => {
    const user = userEvent.setup()
    const getRoutes = vi.mocked(multimodalService.getRoutes)
    getRoutes.mockReset()
    getRoutes.mockResolvedValue({ routes: [] } as never)
    vi.mocked(multimodalService.getNearbyTransit).mockResolvedValue({ metro: null, bus: null } as never)
    renderPlanTripPage()
    await user.type(screen.getByRole("textbox", { name: "Your trip in one sentence" }), "from kora mangala to magestic, my leg is broken{Enter}")
    await user.click(await screen.findByRole("button", { name: "Find routes" }))
    await vi.waitFor(() => expect(getRoutes).toHaveBeenCalledTimes(1))
    expect(getRoutes.mock.calls[0].slice(0, 3)).toEqual([expect.objectContaining({ name: "Koramangala" }), expect.objectContaining({ name: "Majestic" }), "reduced_mobility"])
  })

  describe("Fail-Safe Routes", () => {
    const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })
    const route = {
      id: "r1", label: "BALANCED", labelDisplay: "Balanced", labelColor: "#0f766e", summary: "Auto", isDemoData: true, modes: ["auto"],
      segments: [{ id: "a", mode: "auto", from: loc("Hoodi Metro Station"), to: loc("MG Road Metro Station"), distanceMeters: 9000, durationSeconds: 1800, estimatedFare: 150,
        instruction: "Take Auto", geometry: { type: "LineString", coordinates: [[77.71, 12.99], [77.61, 12.98]] } }],
      totalDistanceMeters: 9000, totalDurationSeconds: 1800, totalFare: 150, totalWalkingMeters: 0, transferCount: 0,
    }
    async function search() {
      const user = userEvent.setup()
      vi.mocked(multimodalService.getRoutes).mockResolvedValue({ routes: [route], isDemoData: true } as never)
      vi.mocked(multimodalService.getNearbyTransit).mockResolvedValue({ metro: null, bus: null } as never)
      renderPlanTripPage()
      await user.click(screen.getByRole("button", { name: /Hoodi → MG Road/ }))
      await user.click(screen.getByRole("button", { name: "Add: Senior" }))
      await user.click(screen.getByRole("button", { name: /Find Routes/i }))
      return user
    }

    it("checks the route on screen, for the trip and the group it was planned for", async () => {
      const failSafe = vi.mocked(multimodalService.failSafe)
      failSafe.mockReset()
      failSafe.mockResolvedValue({ tested: 1, survived: 1, withinMinutes: 15, plans: [{ kind: "heavy_rain", legIndex: 0, action: "switch", sameRoute: true, arriveAtIso: "2026-12-28T03:30:00.000Z", extraMinutes: 0, survives: true }] })
      await search()
      expect(await screen.findByRole("region", { name: "If something goes wrong" })).toHaveTextContent("Holds up in 1 of 1 problem")
      expect(failSafe).toHaveBeenCalledTimes(1)
      expect(failSafe.mock.calls[0][0]).toMatchObject({ destination: { name: "MG Road Metro Station" }, travellers: [{ profile: "standard", count: 1 }, { profile: "senior", count: 1 }] })
      expect(failSafe.mock.calls[0][1].id).toBe("r1")
    })

    it("when the check fails, the routes and starting the journey work as before", async () => {
      vi.mocked(multimodalService.failSafe).mockReset().mockRejectedValue(new Error("down"))
      const user = await search()
      expect(await screen.findByText(/Plan B could not be checked/)).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: /Start/ }))
      expect(await screen.findByRole("button", { name: "left the route" })).toBeInTheDocument()
    })
  })
})
