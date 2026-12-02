import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

const plan = vi.fn()
const coverage = vi.fn()
const learning = vi.fn()
vi.mock("../services/demoLabService", () => ({ demoLabService: { plan: (...a: unknown[]) => plan(...a), coverage: () => coverage(), learning: (...a: unknown[]) => learning(...a) } }))
vi.mock("../services/multimodalService", () => ({ multimodalService: { compareProfiles: vi.fn().mockResolvedValue({ rows: [], distinctBestRoutes: 0 }) } }))

import DemoLabPage from "./DemoLabPage"

const route = (legs: Array<{ mode: string; from: string; to: string; number?: string; distance?: number; vehicle?: string }>) => ({
  id: "r", segments: legs.map((l, i) => ({ id: `s${i}`, mode: l.mode, from: { name: l.from }, to: { name: l.to }, distanceMeters: l.distance ?? 1000, durationSeconds: 600, estimatedFare: 20, instruction: "", vehicle: l.vehicle, transitDetails: l.number ? { routeNumber: l.number } : undefined })),
  totalDurationSeconds: 3600, totalFare: 95, totalWalkingMeters: 500,
})

describe("DemoLabPage", () => {
  beforeEach(() => {
    plan.mockReset(); coverage.mockReset(); learning.mockReset()
    coverage.mockResolvedValue({ localities: 221, within1200m: 220, medianNearestM: 430, gaps: [{ name: "Raghuvanahalli", nearestBmtcStopM: 1344 }], metroStations: 55, busStops: 217, busRoutes: 250, sample: [{ name: "Kumbalagodu", taluk: "Bengaluru South", nearestM: 150 }] })
  })

  function setup() {
    return render(<MemoryRouter><DemoLabPage /></MemoryRouter>)
  }

  it("shows the coverage of Bengaluru Urban, including the honest gap", async () => {
    setup()
    await waitFor(() => expect(screen.getByText(/220 of 221/)).toBeInTheDocument())
    expect(screen.getByText(/Raghuvanahalli/)).toBeInTheDocument()
    expect(screen.getByText(/Kumbalagodu \(Bengaluru South\): nearest stop 150 m/)).toBeInTheDocument()
  })

  it("runs the weather what-if with the chosen demo weather and shows what changed", async () => {
    plan.mockResolvedValue({ routes: [route([{ mode: "auto", from: "A", to: "B" }, { mode: "metro", from: "Challaghatta Metro", to: "Majestic Metro" }])], excludedRoutes: [], profileRules: [],
      weatherEffect: { changed: true, summary: "Because of rain, the best route changed.", checked: "rule" } })
    setup()
    fireEvent.click(screen.getByRole("button", { name: "Heavy rain" }))
    await waitFor(() => expect(screen.getByText("Because of rain, the best route changed.")).toBeInTheDocument())
    expect(plan.mock.calls[0][2]).toMatchObject({ weather: "heavy_rain" })
    expect(screen.getByText(/Auto → Metro Challaghatta→Majestic/)).toBeInTheDocument()
  })

  it("simulates a lift outage without storing anything and shows both routes", async () => {
    plan.mockImplementation((_o: unknown, _d: unknown, opts: { outages?: unknown[] }) => Promise.resolve(opts.outages
      ? { routes: [route([{ mode: "auto", from: "A", to: "B", vehicle: "auto" }])], excludedRoutes: [{ reason: "Majestic Metro has no working lift (simulated outage for this demonstration).", reasonType: "station", summary: "", durationMinutes: 1, walkingMeters: 0 }], profileRules: [] }
      : { routes: [route([{ mode: "metro", from: "Challaghatta Metro", to: "Majestic Metro" }])], excludedRoutes: [], profileRules: [] }))
    setup()
    fireEvent.click(screen.getByRole("button", { name: /stroller, 11:00/ }))
    await waitFor(() => expect(screen.getByText("Lift out of service")).toBeInTheDocument())
    expect(plan.mock.calls.some((c) => (c[2] as { outages?: Array<{ stationId: string }> }).outages?.[0]?.stationId === "pl-12")).toBe(true)
    expect(screen.getByText(/simulated outage for this demonstration/)).toBeInTheDocument()
  })

  it("runs the learning lab and compares the learned weights with the defaults", async () => {
    learning.mockResolvedValue({ persona: "cost_saver", label: "Cost-saver", description: "always takes the cheapest option", steps: [{ step: 1, trip: "Indiranagar → Jayanagar", chosen: ["Walk 300 m", "Metro"], alternatives: 2, weights: {} }],
      defaultWeights: { time: 0.25, cost: 0.15, walking: 0.2, crowd: 0.1, transfers: 0.1, reliability: 0.25 }, learnedWeights: { time: 0.1, cost: 1.71, walking: 0.1, crowd: 0.1, transfers: 0.1, reliability: 0.2 },
      probe: { trip: "DBIT → Majestic", before: { legs: ["Auto", "Metro"], order: [] }, after: { legs: ["Bus 226-NA"], order: [] } }, note: "In-memory; nothing is stored." })
    setup()
    fireEvent.click(screen.getByRole("button", { name: "Cost-saver" }))
    await waitFor(() => expect(screen.getByText("1.71")).toBeInTheDocument())
    expect(learning).toHaveBeenCalledWith("cost_saver", 8)
    expect(screen.getByText("Bus 226-NA")).toBeInTheDocument()
    expect(screen.getByText(/In-memory; nothing is stored\./)).toBeInTheDocument()
  })
})
