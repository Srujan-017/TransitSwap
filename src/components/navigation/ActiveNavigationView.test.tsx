import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act } from "@testing-library/react"
import ActiveNavigationView from "./ActiveNavigationView"
import { destinationPoint, buildPath, type LatLng } from "../../navigation/geo"
import type { NavLeg } from "../../navigation/engine"
import type { FailSafeReport, MultimodalRoute, PlanB, RouteSegment } from "../../types/multimodal"
import type { GeoLocation } from "../../types/map"

/**
 * The live navigation screen, end to end without a map or a GPS chip: the map is replaced by a stub, the GPS by a
 * controllable fake, and time by fake timers. Covers following the rider, the simulated journey from the first
 * turn to "You have arrived", going off route (rerouting), the manual Next step, mute and exit.
 */

vi.mock("./LiveNavMap", () => ({ default: ({ legs }: { legs: NavLeg[] }) => <div data-testid="live-map">{legs.map((l) => l.path.points.length).join(",")}</div> }))
const { legPaths } = vi.hoisted(() => ({ legPaths: vi.fn() }))
vi.mock("../../services/multimodalService", () => ({ multimodalService: { legPaths } }))
const sharing = vi.hoisted(() => ({ start: vi.fn(), move: vi.fn(), stop: vi.fn() }))
vi.mock("../../services/shareService", () => ({ shareService: sharing }))

const ORIGIN: LatLng = { latitude: 12.97, longitude: 77.59 }
const pt = (east: number, north: number): LatLng => destinationPoint(destinationPoint(ORIGIN, 0, north), 90, east)
const geom = (...points: Array<[number, number]>) => ({ type: "LineString" as const, coordinates: points.map(([e, n]) => { const p = pt(e, n); return [p.longitude, p.latitude] as [number, number] }) })

let id = 0
function seg(mode: RouteSegment["mode"], points: Array<[number, number]>, name: string, extra: Partial<RouteSegment> = {}): RouteSegment {
  const geometry = geom(...points)
  const path = buildPath(geometry.coordinates)
  return {
    id: `s${++id}`, mode, from: { name: "Start", ...path.points[0] }, to: { name, ...path.points[path.points.length - 1] },
    distanceMeters: Math.round(path.length), durationSeconds: mode === "walking" ? Math.round(path.length / 1.4) : 600, estimatedFare: 0,
    instruction: `${mode} to ${name}`, geometry, ...extra,
  } as RouteSegment
}

function makeRoute(): MultimodalRoute {
  return {
    id: "route-1",
    segments: [
      seg("walking", [[0, 0], [200, 0], [200, 200]], "Bus Stop"),
      seg("bus", [[200, 200], [200, 2200]], "Stop Two", {
        transitDetails: {
          lineName: "356", lineColor: "#16a34a", stopCount: 2, stops: ["A", "B", "C"], waitMinutes: 8, routeNumber: "356", towards: "Electronic City",
          stopPoints: [0, 1000, 2000].map((n, i) => ({ name: "ABC"[i], ...pt(200, 200 + n) })),
        },
      }),
      seg("auto", [[200, 2200], [600, 2200]], "Home"),
    ],
  } as unknown as MultimodalRoute
}

const SPOT: GeoLocation = { name: "Start", address: "Start", latitude: ORIGIN.latitude, longitude: ORIGIN.longitude }
const HOME: GeoLocation = { name: "Home", address: "Home", ...pt(600, 2200) }

// A GPS the test controls.
let deliver: ((lat: number, lng: number, accuracy?: number) => void) | null = null
let watching = 0

beforeEach(() => {
  legPaths.mockReset().mockResolvedValue([null]) // the road service has no better line, unless a test says so
  deliver = null
  watching = 0
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      watchPosition: (ok: PositionCallback) => {
        watching++
        deliver = (latitude, longitude, accuracy = 10) =>
          ok({ coords: { latitude, longitude, accuracy, heading: null, speed: null, altitude: null, altitudeAccuracy: null }, timestamp: Date.now() } as unknown as GeolocationPosition)
        return watching
      },
      clearWatch: () => { watching-- },
    },
  })
})
afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined })
})

const text = (testId: string) => screen.getByTestId(testId).textContent

describe("ActiveNavigationView", () => {
  it("opens on the first instruction and says it has not found the rider yet", async () => {
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    expect(text("guidance-primary")).toBe("Turn left")
    expect(text("guidance-distance")).toBe("200 m")
    expect(text("nav-status")).toBe("Finding your location…")
    expect(await screen.findByTestId("live-map")).toBeInTheDocument() // the map is loaded lazily
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument()
  })

  it("follows the rider's GPS: the distance to the turn shrinks and the status says so", () => {
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    act(() => { const p = pt(150, 0); deliver!(p.latitude, p.longitude, 12) })
    expect(text("guidance-distance")).toBe("50 m")
    expect(text("nav-status")).toBe("Following your live location · accurate to about 12 m")
    act(() => { const p = pt(200, 150); deliver!(p.latitude, p.longitude) })
    expect(text("guidance-primary")).toBe("Walk to Bus Stop")
    act(() => { const p = pt(200, 195); deliver!(p.latitude, p.longitude) })
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument()
    expect(text("guidance-primary")).toMatch(/^Board bus 356 towards Electronic City/)
  })

  it("explains when the GPS is unavailable", () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined })
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    expect(text("nav-status")).toMatch(/GPS is not available here/)
    expect(screen.getByRole("button", { name: /Simulate journey/ })).toBeInTheDocument()
  })

  it("Share with family: nothing is sent until the rider makes a link; then a bar stays up with Stop", async () => {
    sharing.start.mockResolvedValue({ token: "t", ownerKey: "k" })
    sharing.move.mockRejectedValue(new Error("offline")) // sharing trouble must not touch navigation
    sharing.stop.mockResolvedValue(undefined)
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    act(() => { const p = pt(50, 0); deliver!(p.latitude, p.longitude) })
    expect(sharing.start).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Make a link" })) })
    expect(sharing.start).toHaveBeenCalledWith(expect.objectContaining({ to: "Home", simulated: false, steps: expect.arrayContaining([expect.objectContaining({ mode: "bus", to: "Stop Two" })]) }))
    expect(sharing.move.mock.lastCall![1].latitude).toBeCloseTo(pt(50, 0).latitude, 6)
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByText("Sharing with family")).toBeInTheDocument()
    act(() => { const p = pt(150, 0); deliver!(p.latitude, p.longitude) })
    expect(text("guidance-distance")).toBe("50 m")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop sharing" })) })
    expect(sharing.stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Sharing with family")).not.toBeInTheDocument()
  })

  it("Next step moves on to the next leg by hand", () => {
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Next step" }))
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument()
    expect(screen.getByTestId("guidance-icon").getAttribute("data-icon")).toBe("bus")
    fireEvent.click(screen.getByRole("button", { name: "Next step" }))
    expect(screen.getByText("Step 3 of 3")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Next step" }))
    expect(text("guidance-primary")).toBe("You have arrived")
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument()
  })

  it("the simulated journey runs the whole route to 'You have arrived', labelled as a demo", () => {
    vi.useFakeTimers()
    const onExit = vi.fn()
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={onExit} />)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    expect(screen.getByText(/DEMO · simulated journey/)).toBeInTheDocument()
    expect(text("nav-status")).toBe("Simulated journey (demo) · 30× speed")
    expect(screen.getByRole("group", { name: "Simulation controls" })).toBeInTheDocument()

    const seen = new Set<string>()
    // (Plain DOM lookups in this loop: a role query on every one of up to 400 ticks is slow enough to hit the test timeout.)
    for (let tick = 0; tick < 400 && document.querySelector('[data-icon="check"]') === null; tick++) {
      act(() => { vi.advanceTimersByTime(500) })
      const primary = document.querySelector('[data-testid="guidance-primary"]')
      if (primary?.textContent) seen.add(primary.textContent)
    }
    expect(screen.getByText("You have arrived at Home")).toBeInTheDocument()
    expect([...seen].some((s) => /Turn left/.test(s))).toBe(true)
    expect([...seen].some((s) => /^Board bus 356/.test(s))).toBe(true)
    expect([...seen].some((s) => /^Get off at Stop Two/.test(s))).toBe(true)
    expect([...seen].some((s) => /^Ride to Home/.test(s))).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    expect(onExit).toHaveBeenCalled()
  }, 30_000)

  it("speed buttons change the simulation speed", () => {
    vi.useFakeTimers()
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    fireEvent.click(screen.getByRole("button", { name: "60×" }))
    expect(text("nav-status")).toBe("Simulated journey (demo) · 60× speed")
    expect(screen.getByRole("button", { name: "60×" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Stop simulation" }))
    expect(screen.getByRole("button", { name: /Simulate journey/ })).toBeInTheDocument()
  })

  it("going off route asks for a new route from where the rider is, and says it is rerouting", async () => {
    vi.useFakeTimers()
    let finish: (ok: boolean) => void = () => {}
    const onReroute = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve }))
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} onReroute={onReroute} />)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    for (let i = 0; i < 4; i++) act(() => { vi.advanceTimersByTime(500) })
    expect(onReroute).not.toHaveBeenCalled() // on the route: nothing to do

    fireEvent.click(screen.getByRole("button", { name: /Go off route/ }))
    for (let i = 0; i < 5; i++) act(() => { vi.advanceTimersByTime(500) })
    expect(onReroute).toHaveBeenCalledTimes(1)
    const [from, at] = onReroute.mock.calls[0] as unknown as [LatLng, Date]
    expect(Number.isFinite(from.latitude) && Number.isFinite(from.longitude)).toBe(true)
    expect(at).toBeInstanceOf(Date)
    expect(text("guidance-primary")).toBe("Rerouting…")

    await act(async () => { finish(true) })
    expect(text("guidance-primary")).not.toBe("Rerouting…")
  })

  it("tells the rider when no new route could be found", async () => {
    vi.useFakeTimers()
    const onReroute = vi.fn(async () => false)
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} onReroute={onReroute} />)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    for (let i = 0; i < 2; i++) act(() => { vi.advanceTimersByTime(500) })
    fireEvent.click(screen.getByRole("button", { name: /Go off route/ }))
    for (let i = 0; i < 5; i++) await act(async () => { vi.advanceTimersByTime(500) })
    expect(screen.getByRole("alert")).toHaveTextContent("Could not find a new route from here")
  })

  it("does not offer 'Go off route' when the page cannot reroute", () => {
    vi.useFakeTimers()
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    expect(screen.queryByRole("button", { name: /Go off route/ })).toBeNull()
  })

  it("mutes and unmutes the voice, and exits", () => {
    const onExit = vi.fn()
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={onExit} />)
    const mute = screen.getByRole("button", { name: "Mute voice guidance" })
    expect(mute).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(mute)
    expect(screen.getByRole("button", { name: "Turn voice guidance on" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Exit navigation" }))
    expect(onExit).toHaveBeenCalled()
  })

  it("a Plan B with a straight auto leg gets its real road during the journey; the step and how far along it stay", async () => {
    const drive = geom([200, 2200], [200, 2600], [600, 2600], [600, 2200]).coordinates // round the block: 1200 m instead of 400 m
    let answer: (paths: unknown[]) => void = () => {}
    legPaths.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const planB = makeRoute()
    const { rerender } = render(<ActiveNavigationView route={{ ...makeRoute(), segments: makeRoute().segments.slice(0, 2) }} origin={SPOT} destination={HOME} onExit={() => {}} />)
    rerender(<ActiveNavigationView route={planB} origin={SPOT} destination={HOME} onExit={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Next step" }))
    fireEvent.click(screen.getByRole("button", { name: "Next step" }))
    expect(screen.getByText("Step 3 of 3")).toBeInTheDocument()
    act(() => { const p = pt(300, 2200); deliver!(p.latitude, p.longitude) }) // a quarter of the way along the straight line
    expect(text("eta-distance")).toBe("300 m")
    const arrival = text("eta-duration")
    expect(await screen.findByTestId("live-map")).toHaveTextContent("3,2,2")
    expect(screen.getByText(/straight-line estimate, not a path to follow/)).toBeInTheDocument()

    await act(async () => { answer([{ geometry: { type: "LineString", coordinates: drive } }]) })
    expect(screen.getByTestId("live-map")).toHaveTextContent("3,2,4")
    expect(screen.getByText("Step 3 of 3")).toBeInTheDocument()
    expect(text("eta-distance")).toBe("900 m") // still a quarter of the way
    expect(text("eta-duration")).toBe(arrival)
    expect(screen.queryByText(/straight-line estimate/)).toBeNull()
  })

  it("the simulated journey carries on where it was when a real path arrives", async () => {
    vi.useFakeTimers()
    const path = geom([200, 2200], [200, 2600], [640, 2600], [640, 2200]).coordinates
    let answer: (paths: unknown[]) => void = () => {}
    legPaths.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    // Its own last leg: the path of the usual one is already known from the test above.
    const route = { ...makeRoute(), segments: [...makeRoute().segments.slice(0, 2), seg("auto", [[200, 2200], [640, 2200]], "Home")] }
    render(<ActiveNavigationView route={route} origin={SPOT} destination={HOME} onExit={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    fireEvent.click(screen.getByRole("button", { name: "60×" }))
    for (let i = 0; i < 200 && !screen.queryByText("Step 3 of 3"); i++) act(() => { vi.advanceTimersByTime(500) })
    act(() => { vi.advanceTimersByTime(3000) })
    const before = text("eta-duration")
    await act(async () => {}) // the map is loaded on demand
    expect(screen.getByTestId("live-map")).toHaveTextContent("3,2,2")
    await act(async () => { answer([{ geometry: { type: "LineString", coordinates: path } }]) })
    expect(screen.getByTestId("live-map")).toHaveTextContent("3,2,4")
    expect(screen.getByText("Step 3 of 3")).toBeInTheDocument()
    expect(text("eta-duration")).toBe(before)
    // At 60x, half a second is half a minute: the rest of the ride takes as long as the screen said, not a whole new journey.
    act(() => { vi.advanceTimersByTime(parseInt(before) * 1000 + 1000) })
    expect(text("guidance-primary")).toBe("You have arrived")
  })

  it("Swap Now means the station the rider is at, also where they change trains", async () => {
    const stops = [["Hoodi Metro", 0], ["Majestic Metro", 1000], ["Jayanagar Metro", 2000]] as const
    const route = { id: "metro", segments: [
      seg("metro", [[0, 0], [0, 2000]], "Jayanagar Metro", {
        from: { name: "Hoodi Metro", ...pt(0, 0) },
        transitDetails: { lineName: "Purple Line + Green Line", lineColor: "#7c3aed", stopCount: 2, stops: stops.map(([name]) => name), waitMinutes: 5,
          stopPoints: stops.map(([name, north]) => ({ name, ...pt(0, north) })), lineChanges: [{ station: "Majestic Metro", toLine: "Green Line" }] },
      }),
    ] } as unknown as MultimodalRoute
    const onPlanSwap = vi.fn().mockRejectedValue(new Error("not needed here"))
    render(<ActiveNavigationView route={route} origin={SPOT} destination={HOME} onExit={() => {}} onPlanSwap={onPlanSwap} onUseSwap={() => {}} />)
    const majestic = pt(3, 1000)
    act(() => deliver!(majestic.latitude, majestic.longitude))
    fireEvent.click(screen.getByRole("button", { name: /^Swap/ }))
    fireEvent.click(screen.getByRole("button", { name: /Lift or escalator broken/ }))
    await act(async () => {})
    expect(onPlanSwap).toHaveBeenCalledWith("lift_broken", expect.objectContaining({ stationName: "Majestic Metro" }), expect.anything(), expect.anything())
  })

  it("is honest about its limits", () => {
    render(<ActiveNavigationView route={makeRoute()} origin={SPOT} destination={HOME} onExit={() => {}} />)
    expect(screen.getByText(/Bus and metro positions are not tracked live/)).toBeInTheDocument()
    expect(screen.getByText(/can only follow your\s+location while this screen is open/)).toBeInTheDocument()
  })
})

describe("the bus is late", () => {
  const START = new Date("2026-12-28T08:40:00+05:30")
  const inMinutes = (m: number) => new Date(START.getTime() + m * 60_000).toISOString()
  /** The bus is due 7 minutes after the start; the rider reaches the stop well before that. */
  function busRoute(): MultimodalRoute {
    const route = makeRoute()
    route.departureAt = START.toISOString()
    route.segments[1].transitDetails!.boardingAtIso = inMinutes(7)
    return route
  }
  const planBRoute = { ...makeRoute(), id: "plan-b" }
  const switchTo: PlanB = { kind: "bus_no_show", legIndex: 1, routeNumber: "356", decideAtIso: inMinutes(12), action: "switch", arriveAtIso: inMinutes(40), extraMinutes: 9, extraFare: 0, survives: true, route: planBRoute }
  const report = (plan: PlanB): FailSafeReport => ({ tested: 1, survived: 1, withinMinutes: 15, plans: [plan] })
  const banner = () => document.querySelector('[data-testid="late-bus"]')
  const busStop = pt(200, 200), onBoard = pt(200, 900)
  const go = (p: LatLng) => act(() => deliver!(p.latitude, p.longitude))
  const minutes = (m: number) => act(() => { vi.advanceTimersByTime(m * 60_000) })

  function show(plan: PlanB | null, extra: { onUseSwap?: (o: unknown) => void; onPlanSwap?: () => Promise<never> } = {}) {
    vi.useFakeTimers()
    vi.setSystemTime(START)
    const onUseSwap = extra.onUseSwap ?? vi.fn()
    render(<ActiveNavigationView route={busRoute()} origin={SPOT} destination={HOME} onExit={() => {}} onPlanSwap={extra.onPlanSwap ?? vi.fn()} onUseSwap={onUseSwap as never} failSafe={plan ? report(plan) : undefined} />)
    return onUseSwap
  }

  it("offers Plan B once the bus is 5 minutes late, and one tap switches to it", () => {
    const onUseSwap = show(switchTo)
    minutes(3)
    go(busStop)
    minutes(8) // 8:51: four minutes late
    expect(banner()).toBeNull()
    minutes(1.5)
    expect(banner()).toHaveTextContent("Bus 356 is late")
    expect(banner()).toHaveTextContent(/Arrive 9:20 AM/)
    fireEvent.click(screen.getByRole("button", { name: "Use Plan B" }))
    expect(onUseSwap).toHaveBeenCalledWith(expect.objectContaining({ routes: [planBRoute] }))
  })

  it("stays away from a rider who is on the bus, and from one who says so", () => {
    show(switchTo)
    minutes(3)
    go(busStop)
    minutes(10)
    fireEvent.click(screen.getByRole("button", { name: "I'm on the bus" }))
    expect(banner()).toBeNull()
    minutes(5)
    expect(banner()).toBeNull()
  })
  it("does not appear while the bus is moving with the rider in it", () => {
    show(switchTo)
    minutes(3)
    go(busStop)
    go(onBoard)
    minutes(15)
    expect(banner()).toBeNull()
  })

  it("says to wait when waiting is quicker", () => {
    show({ ...switchTo, action: "wait_next", nextBusAtIso: inMinutes(15), route: undefined })
    minutes(3)
    go(busStop)
    minutes(10)
    expect(banner()).toHaveTextContent("Wait for the next one at 8:55 AM")
    expect(screen.queryByRole("button", { name: "Use Plan B" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "OK, I'll wait" }))
    expect(banner()).toBeNull()
  })

  it("a rider who set off much later than planned gets a fresh Plan B, not the old one", () => {
    const onUseSwap = show(switchTo)
    minutes(30)
    go(busStop)
    minutes(3)
    expect(banner()).toBeNull() // only just at the stop
    minutes(3)
    expect(screen.queryByRole("button", { name: "Use Plan B" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Find a Plan B from here" }))
    expect(screen.getByText(/My bus didn't come/)).toBeInTheDocument()
    expect(onUseSwap).not.toHaveBeenCalled()
  })

  it("without a Fail-Safe report navigation is as it was", () => {
    show(null)
    minutes(3)
    go(busStop)
    minutes(20)
    expect(banner()).toBeNull()
    expect(screen.getByRole("button", { name: "Swap" })).toBeInTheDocument()
  })

  it("the demo can hold the bus back: the clock runs on, the rider stays at the stop, and Plan B is offered", () => {
    const onUseSwap = show(switchTo)
    fireEvent.click(screen.getByRole("button", { name: /Simulate journey/ }))
    fireEvent.click(screen.getByRole("button", { name: "Bus is late" }))
    for (let tick = 0; tick < 200 && !banner(); tick++) act(() => { vi.advanceTimersByTime(500) })
    expect(banner()).toHaveTextContent("Bus 356 is late")
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Use Plan B" }))
    expect(onUseSwap).toHaveBeenCalled()
  })
})
