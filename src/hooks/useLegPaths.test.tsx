import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LegPath, MultimodalRoute, RouteSegment } from "../types/multimodal"
import { useLegPaths } from "./useLegPaths"

/** Legs that came as straight lines get their real path without a new search: at once, then after 5, 20 and 60 seconds. */

const { legPaths } = vi.hoisted(() => ({ legPaths: vi.fn() }))
vi.mock("../services/multimodalService", () => ({ multimodalService: { legPaths } }))

let spot = 0
/** Every leg has places of its own: a path once loaded is kept for the next screen. */
function leg(mode: RouteSegment["mode"], points = 2, extra: Partial<RouteSegment> = {}): RouteSegment {
  const lng = 77.5 + ++spot / 1000
  const coordinates = Array.from({ length: points }, (_, i) => [lng, 12.9 + i / 100] as [number, number])
  return {
    id: `leg-${spot}`, mode, from: { name: "A", latitude: 12.9, longitude: lng }, to: { name: "B", latitude: 12.95, longitude: lng },
    distanceMeters: 3006, durationSeconds: 660, estimatedFare: 60, instruction: `${mode} to B`, geometry: { type: "LineString", coordinates }, ...extra,
  } as RouteSegment
}
const route = (...segments: RouteSegment[]) => ({ id: `r-${spot}`, segments, totalFare: 60, totalDurationSeconds: 660 }) as unknown as MultimodalRoute
const real: LegPath = {
  geometry: { type: "LineString", coordinates: [[77.5, 12.9], [77.51, 12.92], [77.52, 12.93], [77.5, 12.95]] },
  steps: [{ instruction: "Turn left onto Hosur Road", distanceMeters: 900, durationSeconds: 200, type: "turn", modifier: "left", street: "Hosur Road", location: [77.51, 12.92] }],
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe("useLegPaths", () => {
  beforeEach(() => { vi.useFakeTimers(); legPaths.mockReset() })
  afterEach(() => { vi.useRealTimers() })

  it("asks at once and puts the path and directions in; time, fare and distance stay", async () => {
    legPaths.mockResolvedValue([real])
    const auto = leg("auto"), metro = leg("metro")
    const routes = [route(metro, auto)]
    const { result } = renderHook(() => useLegPaths(routes))
    expect(result.current).toBe(routes) // the straight line until then
    await wait(0)
    expect(legPaths).toHaveBeenCalledTimes(1)
    expect(legPaths.mock.calls[0][0]).toEqual([auto])
    const [drawn] = result.current
    expect(drawn.segments[0]).toBe(metro)
    expect(drawn.segments[1]).toEqual({ ...auto, geometry: real.geometry, steps: real.steps })
    await wait(600_000)
    expect(legPaths).toHaveBeenCalledTimes(1)
  })

  it("without an answer it asks again after 5, 20 and 60 seconds, then stops; the line stays as it was", async () => {
    legPaths.mockResolvedValueOnce([null]).mockRejectedValueOnce(new Error("offline")).mockResolvedValue([null])
    const routes = [route(leg("auto"))]
    const { result } = renderHook(() => useLegPaths(routes))
    for (const [ms, asked] of [[0, 1], [4_900, 1], [200, 2], [14_800, 2], [200, 3], [39_800, 3], [200, 4], [600_000, 4]]) {
      await wait(ms)
      expect(legPaths).toHaveBeenCalledTimes(asked)
    }
    expect(result.current).toBe(routes)
  })

  it("asks only for what is still missing", async () => {
    const first = leg("walking"), second = leg("auto")
    legPaths.mockResolvedValueOnce([real, null]).mockResolvedValueOnce([real])
    const routes = [route(first, second)]
    const { result } = renderHook(() => useLegPaths(routes))
    await wait(0)
    expect(result.current[0].segments[0].geometry).toEqual(real.geometry)
    expect(result.current[0].segments[1]).toBe(second)
    await wait(5_000)
    expect(legPaths.mock.calls[1][0]).toEqual([second])
    expect(result.current[0].segments[1].geometry).toEqual(real.geometry)
  })

  it("asks for at most six legs in one request, the first route's first, and for a leg two routes share only once", async () => {
    legPaths.mockImplementation((legs: RouteSegment[]) => Promise.resolve(legs.map(() => real)))
    const shared = leg("auto")
    const own = Array.from({ length: 7 }, () => leg("walking"))
    const routes = [route(shared, own[0]), route(shared, ...own.slice(1))]
    const { result } = renderHook(() => useLegPaths(routes))
    await wait(0)
    expect(legPaths.mock.calls.map(([legs]) => legs)).toEqual([[shared, ...own.slice(0, 5)], own.slice(5)])
    for (const r of result.current) for (const s of r.segments) expect(s.geometry).toEqual(real.geometry)
  })

  it("asks for the first four routes, and for another one when it is opened", async () => {
    legPaths.mockImplementation((legs: RouteSegment[]) => Promise.resolve(legs.map(() => real)))
    const routes = Array.from({ length: 6 }, (_, i) => ({ ...route(leg("auto")), id: `r${i}` }))
    const { result, rerender } = renderHook(({ chosen }) => useLegPaths(routes, chosen), { initialProps: { chosen: "r0" } })
    await wait(60_000)
    expect(legPaths.mock.calls.map(([legs]) => legs.map((l: RouteSegment) => l.id))).toEqual([routes.slice(0, 4).map((r) => r.segments[0].id)])
    rerender({ chosen: "r1" }) // one of the four: nothing new to ask
    await wait(60_000)
    expect(legPaths).toHaveBeenCalledTimes(1)
    rerender({ chosen: "r5" })
    await wait(0)
    expect(legPaths.mock.calls[1][0].map((l: RouteSegment) => l.id)).toEqual([routes[5].segments[0].id])
    expect(result.current[5].segments[0].geometry).toEqual(real.geometry)
    expect(result.current[4]).toBe(routes[4])
  })

  it("choosing another of the first four does not start the waiting times again", async () => {
    legPaths.mockResolvedValue([null, null])
    const routes = [0, 1].map((i) => ({ ...route(leg("auto")), id: `s${i}` }))
    const { rerender } = renderHook(({ chosen }) => useLegPaths(routes, chosen), { initialProps: { chosen: "s0" } })
    await wait(0)
    rerender({ chosen: "s1" })
    await wait(4_000)
    expect(legPaths).toHaveBeenCalledTimes(1)
  })

  it("asks nothing about real paths, bus and metro legs, short legs, and a walk without a mapped footpath", async () => {
    const routes = [route(leg("auto", 25), leg("bus"), leg("metro"), leg("walking", 2, { distanceMeters: 90 }), leg("walking", 2, { pathNote: "No mapped footpath" }))]
    const { result } = renderHook(() => useLegPaths(routes))
    await wait(60_000)
    expect(legPaths).not.toHaveBeenCalled()
    expect(result.current).toBe(routes)
  })

  it("a path that was loaded once is there at once on the next screen", async () => {
    legPaths.mockResolvedValue([real])
    const auto = leg("auto")
    const planner = [route(auto)], navigation = [route(auto)]
    const first = renderHook(() => useLegPaths(planner))
    await wait(0)
    first.unmount()
    const { result } = renderHook(() => useLegPaths(navigation))
    expect(result.current[0].segments[0].geometry).toEqual(real.geometry)
    await wait(60_000)
    expect(legPaths).toHaveBeenCalledTimes(1)
  })

  it("leaving the screen, or a new list of routes, stops the old questions", async () => {
    legPaths.mockResolvedValue([null])
    const before = [route(leg("auto"))], after = [route(leg("auto"))]
    const { rerender, unmount } = renderHook(({ routes }) => useLegPaths(routes), { initialProps: { routes: before } })
    await wait(0)
    rerender({ routes: after })
    await wait(0)
    expect(legPaths.mock.calls.map(([legs]) => legs[0].id)).toEqual([before[0].segments[0].id, after[0].segments[0].id])
    await wait(5_000)
    expect(legPaths.mock.lastCall![0][0].id).toBe(after[0].segments[0].id)
    unmount()
    await wait(60_000)
    expect(legPaths).toHaveBeenCalledTimes(3)
  })
})
