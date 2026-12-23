import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import PlanTripPage from "./PlanTripPage"

/**
 * The planner for a signed-in rider (5-day plan, phase 1: planning is open to guests, saving is not). A signed-in rider
 * still sees their active travel preferences and can save a destination; a guest sees a sign-in note instead
 * (PlanTripLayout.test.tsx).
 */
vi.mock("../context/AuthContext", () => ({
  useAuthContext: () => ({
    isAuthenticated: true,
    isLoading: false,
    user: { name: "Test Rider", email: "rider@example.com", role: "user", accessibilityProfile: "standard", preferences: { preferredMode: "metro", walkingTolerance: "low", budgetPreference: "balanced", prioritize: "speed" } },
  }),
}))
vi.mock("../services/multimodalService", () => ({ multimodalService: { getRoutes: vi.fn(), getNearbyTransit: vi.fn() } }))
vi.mock("../services/routingService", () => ({ routingService: { getRoute: vi.fn() } }))
vi.mock("../services/tripService", () => ({
  tripService: { saveTrip: vi.fn(), saveDestination: vi.fn(), getSavedRoutes: vi.fn().mockResolvedValue([]), saveRoute: vi.fn() },
}))
vi.mock("../services/mapService", () => ({ mapService: { search: vi.fn().mockResolvedValue([]), reverse: vi.fn() } }))

describe("the planner for a signed-in rider", () => {
  it("keeps the active travel preferences, the Edit Preferences button and Save Destination", () => {
    render(
      <MemoryRouter>
        <PlanTripPage />
      </MemoryRouter>,
    )
    expect(screen.getByText("Your Active Travel Preferences")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Edit Preferences/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument() // Save Destination
    expect(screen.getByLabelText("Save Destination")).toBeInTheDocument()
    expect(screen.queryByText(/You are planning as a guest/)).toBeNull()
  })
})
