import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

const plan = vi.fn()
const coverage = vi.fn()
const learning = vi.fn()
const swap = vi.fn()
const failSafe = vi.fn()
vi.mock("../services/demoLabService", () => ({ demoLabService: { plan: (...a: unknown[]) => plan(...a), coverage: () => coverage(), learning: (...a: unknown[]) => learning(...a), swap: (...a: unknown[]) => swap(...a) } }))
vi.mock("../services/multimodalService", () => ({ multimodalService: { compareProfiles: vi.fn().mockResolvedValue({ rows: [], distinctBestRoutes: 0 }), failSafe: (...a: unknown[]) => failSafe(...a) } }))

import DemoLabPage from "./DemoLabPage"

const route = (legs: Array<{ mode: string; from: string; to: string; number?: string; distance?: number; vehicle?: string }>) => ({
  id: "r", segments: legs.map((l, i) => ({ id: `s${i}`, mode: l.mode, from: { name: l.from }, to: { name: l.to }, distanceMeters: l.distance ?? 1000, durationSeconds: 600, estimatedFare: 20, instruction: "", vehicle: l.vehicle, transitDetails: l.number ? { routeNumber: l.number } : undefined })),
  totalDurationSeconds: 3600, totalFare: 95, totalWalkingMeters: 500,
})

describe("DemoLabPage", () => {
  beforeEach(() => {
    plan.mockReset(); coverage.mockReset(); learning.mockReset(); swap.mockReset()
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

  it("time of day: says by which rule the senior's first route is first, and when the train is quieter", async () => {
    plan.mockResolvedValue({ routes: [{ ...route([{ mode: "auto", from: "A", to: "B" }]), whyFirst: ["Listed first because the metro is very crowded at that time: 97% full."] }], excludedRoutes: [], profileRules: [],
      quieterTime: { leaveAtIso: "2026-12-28T17:45:00", fullPercent: 72, nowPercent: 97 } })
    setup()
    fireEvent.click(screen.getByRole("button", { name: "18:30" }))
    await waitFor(() => expect(screen.getByText("Listed first because the metro is very crowded at that time: 97% full.")).toBeInTheDocument())
    expect(plan.mock.calls[0][2]).toMatchObject({ profile: "senior", departureTime: expect.stringMatching(/T18:30$/) })
    expect(screen.getByText("At your time the train is 97% full. Leave at 5:45 PM and it is about 72% full.")).toBeInTheDocument()
    expect(screen.queryByText(/crowded or not running/)).not.toBeInTheDocument()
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
      probe: { trip: "DBIT → Majestic", before: { legs: ["Auto", "Metro"], order: [] }, after: { legs: ["Bus 226-NA"], order: [] } }, note: "In-memory; nothing is stored.",
      reordered: { trips: 2, of: 7 }, check: { usesLearned: false, learnedCorrect: 6, rulesCorrect: 6, choices: 6 } })
    setup()
    fireEvent.click(screen.getByRole("button", { name: "Cost-saver" }))
    await waitFor(() => expect(screen.getByText("1.71")).toBeInTheDocument())
    expect(learning).toHaveBeenCalledWith("cost_saver", 8)
    expect(screen.getByText("Bus 226-NA")).toBeInTheDocument()
    expect(screen.getByText(/In-memory; nothing is stored\./)).toBeInTheDocument()
    expect(screen.getByText(/2 of the 7 trips planned here are now in another order/)).toBeInTheDocument()
    expect(screen.getByText(/rules already predicted 6 of 6 .* so a real rider would keep the rules/)).toBeInTheDocument()
  })

  it("Swap Now: plans the trip by bus, taps 'my bus didn't come' and shows the Plan B beside it", async () => {
    const withBus = { ...route([{ mode: "walking", from: "Home", to: "Stop" }, { mode: "bus", from: "Stop", to: "KBS", number: "226-NA" }]) }
    ;(withBus.segments[1] as unknown as { transitDetails: object }).transitDetails = { routeId: "bm-1", routeNumber: "226-NA" }
    plan.mockResolvedValue({ routes: [withBus], excludedRoutes: [], profileRules: [] })
    swap.mockResolvedValue({ routes: [route([{ mode: "metro", from: "Challaghatta Metro", to: "Majestic Metro" }])], swap: { reason: "bus_no_show", applied: "Planned without bus 226-NA (it did not come).", summary: "Plan B: Metro — 50 min, Rs 60. Compared with your plan: 5 min shorter, Rs 33 more." } })
    setup()
    fireEvent.click(screen.getByRole("button", { name: /Run: Don Bosco Institute of Technology → Majestic$/ }))
    await waitFor(() => expect(screen.getByText("Plan B")).toBeInTheDocument())
    expect(swap.mock.calls[0][3]).toBe("bus_no_show")
    expect(swap.mock.calls[0][4]).toMatchObject({ busRouteId: "bm-1", busNumber: "226-NA" })
    expect(screen.getByText(/Planned without bus 226-NA/)).toBeInTheDocument()
    expect(screen.getByText(/Bus 226-NA/)).toBeInTheDocument()
  })

  it("Travel Together: plans the same trip alone and as a group of three, with the group's rules and fare", async () => {
    plan.mockImplementation((_o: unknown, _d: unknown, opts: { travellers?: unknown[] }) => Promise.resolve(opts.travellers
      ? { routes: [{ ...route([{ mode: "auto", from: "A", to: "B", vehicle: "auto" }, { mode: "metro", from: "Challaghatta Metro", to: "Majestic Metro" }]), groupFare: { people: 3, total: 301, perPerson: 100, breakdown: "1 auto per ride and 3 tickets per metro/bus ride" } }], excludedRoutes: [], profileRules: [],
          group: { description: "You, the senior traveller and the stroller", people: 3, rules: [{ rule: "A working lift at every metro station (no escalators with a stroller)", for: ["the stroller"] }] } }
      : { routes: [route([{ mode: "bus", from: "A", to: "B", number: "226-NA" }])], excludedRoutes: [], profileRules: [] }))
    setup()
    fireEvent.click(screen.getByRole("button", { name: /Run: Don Bosco Institute of Technology → Majestic, 10:30/ }))
    await waitFor(() => expect(screen.getByText("Together (3 people)")).toBeInTheDocument())
    expect(plan.mock.calls.some((c) => (c[2] as { travellers?: Array<{ profile: string }> }).travellers?.map((t) => t.profile).join() === "standard,senior,stroller")).toBe(true)
    expect(screen.getByText(/group fare Rs 301 \(Rs 100 each/)).toBeInTheDocument()
    expect(screen.getByText(/A working lift at every metro station.* — for the stroller/)).toBeInTheDocument()
  })

  it("Monsoon mode: Silk Board in clear weather and heavy rain, naming the flooding spot and its source", async () => {
    plan.mockImplementation((_o: unknown, _d: unknown, opts: { weather?: string }) => Promise.resolve(opts.weather === "heavy_rain"
      ? { routes: [{ ...route([{ mode: "walking", from: "Silk Board Junction", to: "Silk Board Metro" }, { mode: "metro", from: "Silk Board Metro", to: "Majestic Metro" }]), floodWarnings: [{ spotId: "fl-1", name: "Silk Board junction", source: "BBMP list of flood-vulnerable places (2020-21)" }] },
          { ...route([{ mode: "bus", from: "Madivala", to: "Kempegowda Bus Station", number: "360-K" }]), floodWarnings: [{ spotId: "fl-2", name: "Hosur Road", severity: "severe", mode: "bus", source: "BBMP list of flood-vulnerable places (2020-21)" }] }], excludedRoutes: [], profileRules: [],
          monsoon: { active: true, raining: true, avoided: [], markers: [], summary: "Monsoon mode: 1 known flooding spot is near this route — take care (Silk Board junction)." } }
      : { routes: [route([{ mode: "walking", from: "Silk Board Junction", to: "Silk Board Metro" }])], excludedRoutes: [], profileRules: [] }))
    setup()
    fireEvent.click(screen.getByRole("button", { name: /Run: Silk Board Junction → Majestic/ }))
    await waitFor(() => expect(screen.getByText(/Monsoon mode: 1 known flooding spot/)).toBeInTheDocument())
    expect(plan.mock.calls.some((c) => (c[2] as { weather?: string }).weather === "heavy_rain")).toBe(true)
    expect(screen.getByText(/Silk Board junction: BBMP list of flood-vulnerable places/)).toBeInTheDocument()
    expect(screen.getByText(/The bus stays on the list.*Hosur Road.*10 minutes/)).toBeInTheDocument()
    expect(screen.getByText(/It says where water collects, not where it is collecting now/)).toBeInTheDocument()
  })

  it("experiment 10 works out the Plan B for the bus route, before anything goes wrong", async () => {
    plan.mockResolvedValue({ routes: [route([{ mode: "auto", from: "A", to: "B" }]), route([{ mode: "bus", from: "Madivala", to: "Majestic", number: "360-K" }])], excludedRoutes: [], profileRules: [] })
    failSafe.mockResolvedValue({ tested: 1, survived: 1, withinMinutes: 15, plans: [{ kind: "bus_no_show", legIndex: 0, routeNumber: "360-K", decideAtIso: "2026-12-28T03:22:00.000Z", action: "wait_next", nextBusAtIso: "2026-12-28T03:25:00.000Z", arriveAtIso: "2026-12-28T04:11:00.000Z", extraMinutes: 9, survives: true }] })
    setup()
    fireEvent.click(screen.getByRole("button", { name: "Run: Silk Board → Majestic, 8:45 AM" }))
    expect(await screen.findByText("Holds up in 1 of 1 problem")).toBeInTheDocument()
    expect(screen.getByText(/If bus 360-K hasn't come by/)).toBeInTheDocument()
    expect(failSafe.mock.calls[0][1].segments[0].mode).toBe("bus")
  })
})
