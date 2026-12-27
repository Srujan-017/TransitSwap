import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SHARE_EVERY_MS, stepsOf, useShareTrip, type ShareSnapshot } from "./useShareTrip"

const service = vi.hoisted(() => ({ start: vi.fn(), move: vi.fn(), stop: vi.fn() }))
vi.mock("../services/shareService", () => ({ shareService: service }))

const KEYS = { token: "t".repeat(43), ownerKey: "k".repeat(43) }
const steps = [{ mode: "bus" as const, from: "Silk Board", to: "Majestic", minutes: 30 }]
const at = (latitude: number, extra: Partial<ShareSnapshot> = {}): ShareSnapshot => ({
  to: "Majestic", destination: { latitude: 12.97, longitude: 77.57 }, steps, legIndex: 0, arriveAt: new Date("2026-12-28T04:00:00Z"), done: false, simulated: false, position: { latitude, longitude: 77.6 }, ...extra,
})
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe("useShareTrip", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
    service.start.mockReset().mockResolvedValue(KEYS)
    service.move.mockReset().mockResolvedValue(undefined)
    service.stop.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())

  it("sends nothing until the rider starts sharing", async () => {
    const { result } = renderHook(() => useShareTrip(at(12.9)))
    await wait(SHARE_EVERY_MS * 3)
    expect(result.current.status).toBe("off")
    expect(service.start).not.toHaveBeenCalled()
    expect(service.move).not.toHaveBeenCalled()
  })

  it("then sends the newest place every few seconds, and stops for good when told to", async () => {
    const { result, rerender } = renderHook(({ s }) => useShareTrip(s), { initialProps: { s: at(12.9) } })
    await act(async () => { await result.current.start() })
    expect(result.current.status).toBe("on")
    expect(result.current.link).toBe(`${window.location.origin}/follow/${KEYS.token}`)
    rerender({ s: at(12.91) })
    rerender({ s: at(12.92) })
    await wait(SHARE_EVERY_MS)
    expect(service.move).toHaveBeenLastCalledWith(KEYS, expect.objectContaining({ latitude: 12.92, legIndex: 0, done: false }))
    await act(async () => { await result.current.stop() })
    expect(service.stop).toHaveBeenCalledWith(KEYS)
    expect(result.current.status).toBe("off")
    const sent = service.move.mock.calls.length
    await wait(SHARE_EVERY_MS * 3)
    expect(service.move.mock.calls.length).toBe(sent)
  })

  it("sends no made-up place before the phone knows where it is", async () => {
    const { result } = renderHook(() => useShareTrip(at(0, { position: null })))
    await act(async () => { await result.current.start() })
    await wait(SHARE_EVERY_MS * 2)
    expect(service.move).not.toHaveBeenCalled()
  })

  it("keeps trying through lost signal", async () => {
    service.move.mockRejectedValueOnce(new Error("offline"))
    const { result } = renderHook(() => useShareTrip(at(12.9)))
    await act(async () => { await result.current.start() })
    await wait(SHARE_EVERY_MS * 2)
    expect(service.move.mock.calls.length).toBeGreaterThan(1)
    expect(result.current.status).toBe("on")
  })

  it("says so when the link has ended by itself", async () => {
    service.move.mockRejectedValue(Object.assign(new Error("This link has ended."), { status: 404 }))
    const { result } = renderHook(() => useShareTrip(at(12.9)))
    await act(async () => { await result.current.start() })
    await wait(SHARE_EVERY_MS)
    expect(result.current.status).toBe("ended")
  })

  it("sends the new steps after a Plan B, once", async () => {
    const { result, rerender } = renderHook(({ s }) => useShareTrip(s), { initialProps: { s: at(12.9) } })
    await act(async () => { await result.current.start() })
    await wait(SHARE_EVERY_MS)
    expect(service.move.mock.calls.every(([, update]) => !update.steps)).toBe(true)
    const planB = [{ mode: "auto" as const, from: "Silk Board", to: "Majestic", minutes: 25 }]
    rerender({ s: at(12.9, { steps: planB }) })
    await wait(SHARE_EVERY_MS * 2)
    expect(service.move.mock.calls.filter(([, update]) => update.steps === planB)).toHaveLength(1)
  })

  it("a link that could not be made is an error, and can be tried again", async () => {
    service.start.mockRejectedValueOnce(new Error("down"))
    const { result } = renderHook(() => useShareTrip(at(12.9)))
    await act(async () => { await result.current.start() })
    expect(result.current.status).toBe("error")
    await act(async () => { await result.current.start() })
    expect(result.current.status).toBe("on")
  })

  it("leaving navigation stops sharing; after arriving, the family still sees the arrival", async () => {
    const early = renderHook(() => useShareTrip(at(12.9)))
    await act(async () => { await early.result.current.start() })
    early.unmount()
    expect(service.stop).toHaveBeenCalledTimes(1)
    const { result, rerender, unmount } = renderHook(({ s }) => useShareTrip(s), { initialProps: { s: at(12.9) } })
    await act(async () => { await result.current.start() })
    rerender({ s: at(12.97, { done: true }) })
    await wait(0)
    expect(service.move).toHaveBeenLastCalledWith(KEYS, expect.objectContaining({ done: true }))
    unmount()
    expect(service.stop).toHaveBeenCalledTimes(1)
  })

  it("a page reloaded while sharing ends the old link, which it can no longer update", async () => {
    sessionStorage.setItem("ts_sharing", JSON.stringify(KEYS))
    renderHook(() => useShareTrip(at(12.9)))
    await wait(0)
    expect(service.stop).toHaveBeenCalledWith(KEYS)
    expect(sessionStorage.getItem("ts_sharing")).toBeNull()
  })
})

it("the steps carry a thinned-out line of at most 60 points, with both ends", () => {
  const coordinates = Array.from({ length: 1000 }, (_, i) => [77 + i / 1e4, 12.9] as [number, number])
  const [step] = stepsOf({ segments: [{ mode: "bus", from: { name: "A" }, to: { name: "B" }, durationSeconds: 1750, geometry: { type: "LineString", coordinates } }] } as never)
  expect(step).toMatchObject({ mode: "bus", from: "A", to: "B", minutes: 29 })
  expect(step.path!.length).toBeLessThanOrEqual(60)
  expect(step.path![0]).toEqual(coordinates[0])
  expect(step.path!.at(-1)).toEqual(coordinates[999])
})
