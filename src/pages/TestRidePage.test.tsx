import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import TestRidePage from "./TestRidePage"
import { fieldService } from "../services/fieldService"
import { multimodalService } from "../services/multimodalService"

vi.mock("../context/AuthContext", () => ({ useAuthContext: () => ({ user: { _id: "u1", name: "A", role: "user" }, isAuthenticated: true }) }))
vi.mock("../services/multimodalService", () => ({ multimodalService: { getRoutes: vi.fn() } }))
vi.mock("../services/fieldService", () => ({ fieldService: { saveRide: vi.fn() } }))
vi.mock("../components/routing/LocationSearch", () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (p: object) => void }) => (
    <button type="button" onClick={() => onSelect({ name: `${label} place`, address: "", latitude: 12.97, longitude: 77.59 })}>{label}</button>
  ),
}))

const ROUTE = {
  id: "r1", totalDurationSeconds: 1800, totalFare: 20, modes: ["bus"],
  segments: [{ id: "s1", mode: "bus", from: { name: "Stop A" }, to: { name: "Stop B" }, durationSeconds: 1800, distanceMeters: 5000, estimatedFare: 20, transitDetails: { routeNumber: "356", lineName: "356" } }],
}
const page = () => render(<MemoryRouter><TestRidePage /></MemoryRouter>)
// Moves the phone's clock without fake timers, so taps still work normally.
let now = Date.UTC(2026, 11, 28, 3, 0)
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  now = Date.UTC(2026, 11, 28, 3, 0)
  vi.spyOn(Date, "now").mockImplementation(() => now)
  vi.mocked(multimodalService.getRoutes).mockResolvedValue({ routes: [ROUTE] } as never)
})
const later = (minutes: number) => { now += minutes * 60_000 }

async function start() {
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "From" }))
  await user.click(screen.getByRole("button", { name: "To" }))
  await user.click(screen.getByRole("button", { name: "Find routes" }))
  await user.click(await screen.findByRole("button", { name: /Ride this route.*356/ }))
  return user
}
async function ride(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Left" })); later(6)
  await user.click(screen.getByRole("button", { name: "Boarded 356" })); later(20)
  await user.click(screen.getByRole("button", { name: "Got off 356" })); later(8)
  await user.click(screen.getByRole("button", { name: "Arrived" }))
  await user.type(screen.getByLabelText(/Fare you paid/), "25")
}

describe("TestRidePage", () => {
  it("records a ride by tapping, and sends it", async () => {
    vi.mocked(fieldService.saveRide).mockResolvedValue(undefined)
    page()
    const user = await start()
    await ride(user)
    await user.click(screen.getByRole("button", { name: "Save this ride" }))
    await waitFor(() => expect(fieldService.saveRide).toHaveBeenCalledWith(expect.objectContaining({ plannedMinutes: 30, actualMinutes: 34, plannedFare: 20, actualFare: 25 })))
    expect(await screen.findByText(/Ride saved/)).toHaveTextContent("4 minutes longer than planned")
  })

  it("survives a reload in the middle of a ride", async () => {
    const first = page()
    const user = await start()
    await user.click(screen.getByRole("button", { name: "Left" })); later(6)
    await user.click(screen.getByRole("button", { name: "Boarded 356" }))
    first.unmount()
    page()
    expect(screen.getByRole("button", { name: "Got off 356" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Left" })).not.toBeInTheDocument()
  })

  it("keeps a ride that could not be sent, through a reload, until the server confirms it", async () => {
    vi.mocked(fieldService.saveRide).mockRejectedValue(new Error("Network Error"))
    const first = page()
    const user = await start()
    await ride(user)
    await user.click(screen.getByRole("button", { name: "Save this ride" }))
    expect(await screen.findByText(/1 ride is waiting on this phone/)).toBeInTheDocument()
    const sent = vi.mocked(fieldService.saveRide).mock.calls[0][0]
    first.unmount()

    page()
    expect(await screen.findByText(/1 ride is waiting on this phone/)).toBeInTheDocument()
    vi.mocked(fieldService.saveRide).mockResolvedValue(undefined)
    await user.click(screen.getByRole("button", { name: "Send now" }))
    await waitFor(() => expect(screen.queryByText(/waiting on this phone/)).not.toBeInTheDocument())
    expect(vi.mocked(fieldService.saveRide).mock.calls.at(-1)![0]).toEqual(sent)
  })

  it("takes back a wrong tap", async () => {
    page()
    const user = await start()
    await user.click(screen.getByRole("button", { name: "Left" }))
    await user.click(screen.getByRole("button", { name: "Undo last tap" }))
    expect(screen.getByRole("button", { name: "Left" })).toBeInTheDocument()
  })
})
