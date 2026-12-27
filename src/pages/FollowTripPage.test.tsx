import { act, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import FollowTripPage from "./FollowTripPage"
import type { FollowedTrip } from "../services/shareService"

const follow = vi.hoisted(() => vi.fn())
vi.mock("../services/shareService", () => ({ shareService: { follow } }))
vi.mock("../components/map/FollowMap", () => ({ default: ({ trip }: { trip: FollowedTrip }) => <div data-testid="follow-map">{trip.position?.latitude}</div> }))

const NOW = new Date("2026-12-28T09:00:00+05:30")
const trip = (extra: Partial<FollowedTrip> = {}): FollowedTrip => ({
  to: "Majestic", destination: { latitude: 12.97, longitude: 77.57 }, arriveAt: "2026-12-28T09:40:00+05:30", expiresAt: "2026-12-28T10:40:00+05:30",
  steps: [{ mode: "walking", from: "Silk Board", to: "Silk Board Metro", minutes: 5 }, { mode: "metro", from: "Silk Board Metro", to: "Majestic Metro", minutes: 30 }],
  legIndex: 1, done: false, simulated: false, position: { latitude: 12.95, longitude: 77.6, at: "2026-12-28T08:58:00+05:30" }, ...extra,
})
const ended = () => Object.assign(new Error("This link has ended."), { status: 404 })
async function open() {
  render(<MemoryRouter initialEntries={["/follow/abc"]}><Routes><Route path="/follow/:token" element={<FollowTripPage />} /></Routes></MemoryRouter>)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}

describe("FollowTripPage", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); follow.mockReset() })
  afterEach(() => vi.useRealTimers())

  it("shows where the rider is, how old that is, the arrival and the steps", async () => {
    follow.mockResolvedValue(trip())
    await open()
    expect(follow).toHaveBeenCalledWith("abc")
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Journey to Majestic")
    expect(screen.getByText(/Expected arrival 9:40 AM/)).toBeInTheDocument()
    expect(screen.getByText("Updated 2 min ago")).toBeInTheDocument()
    const steps = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem")
    expect(steps).toHaveLength(2)
    expect(steps[0]).toHaveTextContent("Done")
    expect(steps[1]).toHaveAttribute("aria-current", "step")
    expect(screen.queryByText(/Practice journey/)).not.toBeInTheDocument()
  })

  it("marks a practice journey, an arrival, and a phone that has gone quiet", async () => {
    follow.mockResolvedValue(trip({ simulated: true, position: { latitude: 12.95, longitude: 77.6, at: "2026-12-28T08:45:00+05:30" } }))
    await open()
    expect(screen.getByText(/Practice journey/)).toBeInTheDocument()
    expect(screen.getByText(/Updated 15 min ago/)).toHaveTextContent("The phone may have no signal")
    follow.mockResolvedValue(trip({ done: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(screen.getByText("Arrived at Majestic")).toBeInTheDocument()
  })

  it("an ended link says so, and shows nothing of the trip, even when it was open", async () => {
    follow.mockResolvedValueOnce(trip()).mockRejectedValue(ended())
    await open()
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("This link has ended")
    expect(screen.queryByText(/Majestic/)).not.toBeInTheDocument()
    expect(screen.queryByTestId("follow-map")).not.toBeInTheDocument()
    const asked = follow.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(follow.mock.calls.length).toBe(asked)
  })

  it("keeps the last place through a lost connection, and keeps trying", async () => {
    follow.mockResolvedValueOnce(trip()).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(trip({ position: { latitude: 12.96, longitude: 77.58, at: "2026-12-28T09:00:20+05:30" } }))
    await open()
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(screen.getByText(/No connection right now/)).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Journey to Majestic")
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(screen.queryByText(/No connection right now/)).not.toBeInTheDocument()
    expect(screen.getByTestId("follow-map")).toHaveTextContent("12.96")
  })

  it("before the first position it says it is waiting", async () => {
    follow.mockResolvedValue(trip({ position: null, legIndex: 0 }))
    await open()
    expect(screen.getByText(/Waiting for the first position/)).toBeInTheDocument()
  })
})
