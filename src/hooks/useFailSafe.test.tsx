import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, renderHook, waitFor } from "@testing-library/react"
import { multimodalService } from "../services/multimodalService"
import type { FailSafeReport, MultimodalRoute } from "../types/multimodal"
import { useFailSafe, type FailSafeTrip } from "./useFailSafe"

vi.mock("../services/multimodalService", () => ({ multimodalService: { failSafe: vi.fn() } }))
const failSafe = vi.mocked(multimodalService.failSafe)

const route = (id: string) => ({ id, segments: [] }) as unknown as MultimodalRoute
const TRIP = { origin: { name: "A" }, destination: { name: "B" }, profile: "standard" } as unknown as FailSafeTrip
const REPORT: FailSafeReport = { tested: 3, survived: 2, withinMinutes: 15, plans: [] }
const [a, b, c] = ["a", "b", "c"].map(route)

/** Requests the test answers by hand. */
let waiting: Array<{ id: string; answer: (report: FailSafeReport) => void; fail: () => void }>
beforeEach(() => {
  waiting = []
  failSafe.mockReset()
  failSafe.mockImplementation((_trip, r) => new Promise((resolve, reject) => { waiting.push({ id: r.id, answer: resolve, fail: () => reject(new Error("no")) }) }))
})
const start = (routes: MultimodalRoute[], selected = routes[0].id, trip: FailSafeTrip | null = TRIP) =>
  renderHook((p: { routes: MultimodalRoute[]; selected: string; trip: FailSafeTrip | null }) => useFailSafe(p.routes, p.selected, p.trip), { initialProps: { routes, selected, trip } })
const answer = (i: number, report = REPORT) => act(async () => { waiting[i].answer(report) })

describe("useFailSafe", () => {
  it("checks the chosen route first, then the others one at a time", async () => {
    const { result } = start([a, b, c], "b")
    expect(waiting.map((w) => w.id)).toEqual(["b"])
    expect(result.current.checks.b).toEqual({ status: "checking" })
    await answer(0)
    expect(result.current.checks.b).toEqual({ status: "done", report: REPORT })
    expect(waiting.map((w) => w.id)).toEqual(["b", "a"])
    await answer(1)
    await answer(2)
    expect(waiting.map((w) => w.id)).toEqual(["b", "a", "c"])
    expect(Object.values(result.current.checks).every((x) => x.status === "done")).toBe(true)
  })

  it("a route the rider picks meanwhile goes to the front", async () => {
    const all = [a, b, c]
    const { rerender } = start(all)
    rerender({ routes: all, selected: "c", trip: TRIP })
    await answer(0)
    expect(waiting.map((w) => w.id)).toEqual(["a", "c"])
  })

  it("by itself it checks only the first four routes; any other when it is opened", async () => {
    const all = ["a", "b", "c", "d", "e", "f"].map(route)
    const { rerender } = start(all)
    for (let i = 0; i < 4; i++) await answer(i)
    expect(waiting.map((w) => w.id)).toEqual(["a", "b", "c", "d"])
    rerender({ routes: all, selected: "f", trip: TRIP })
    expect(waiting.map((w) => w.id)).toEqual(["a", "b", "c", "d", "f"])
    await answer(4)
    expect(waiting).toHaveLength(5)
  })

  it("ignores a late reply for routes that were replaced", async () => {
    const old = [a], fresh = [b]
    const { result, rerender } = start(old)
    rerender({ routes: fresh, selected: "b", trip: TRIP })
    await answer(0)
    expect(result.current.checks.a).toBeUndefined()
    expect(result.current.checks.b).toEqual({ status: "checking" })
  })

  it("a failure is said, stops the other checks, and can be tried again", async () => {
    const { result } = start([a, b])
    await act(async () => { waiting[0].fail() })
    expect(result.current.checks.a).toEqual({ status: "failed" })
    expect(waiting).toHaveLength(1)
    act(() => result.current.retry("a"))
    expect(waiting.map((w) => w.id)).toEqual(["a", "a"])
    await answer(1)
    await waitFor(() => expect(result.current.checks.a).toEqual({ status: "done", report: REPORT }))
    expect(waiting).toHaveLength(3)
  })

  it("asks nothing without a trip, and survives a service that throws at once", () => {
    start([a], "a", null)
    expect(failSafe).not.toHaveBeenCalled()
    failSafe.mockImplementation(() => { throw new Error("broken") })
    expect(() => start([a])).not.toThrow()
  })
})
