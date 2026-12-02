import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import CompareProfiles from "./CompareProfiles"
import type { ProfileComparison } from "../../types/multimodal"

const comparison: ProfileComparison = {
  distinctBestRoutes: 2,
  rows: [
    {
      profile: "standard", label: "Standard", optionsCount: 3, excludedCount: 0, excludedByReason: {}, differsFromStandard: [],
      rules: ["Bus and metro first."],
      best: { durationMinutes: 60, fare: 95, walkingMeters: 905, transfers: 1, crowdLevel: "HIGH", legs: ["Walk 531 m", "Bus 226-NA: Kumbalagodu → Kengeri Metro Station"] },
    },
    {
      profile: "wheelchair", label: "Wheelchair", optionsCount: 2, excludedCount: 12, excludedByReason: { mode: 5, walking_distance: 7 },
      rules: ["No buses.", "Every metro station must have a lift and step-free entrance and platform; unknown facilities rank lower."],
      differsFromStandard: ["No bus: buses are never suggested for a wheelchair user."],
      best: { durationMinutes: 81, fare: 346, walkingMeters: 0, transfers: 2, crowdLevel: "MEDIUM", legs: ["Accessible cab 3.2 km", "Metro (Purple Line): Challaghatta → Majestic"] },
    },
  ],
}

describe("CompareProfiles", () => {
  it("plans the trip for every profile and shows what each chose and why", async () => {
    const onCompare = vi.fn().mockResolvedValue(comparison)
    render(<CompareProfiles onCompare={onCompare} />)
    fireEvent.click(screen.getByRole("button", { name: /Compare all 10 profiles/ }))
    await waitFor(() => expect(screen.getByText(/2 different best routes across 2 profiles/)).toBeInTheDocument())
    expect(onCompare).toHaveBeenCalledTimes(1)
    const list = screen.getByRole("list", { name: "Best route for each profile" })
    expect(list).toHaveTextContent("Wheelchair")
    expect(list).toHaveTextContent("Accessible cab 3.2 km")
    expect(list).toHaveTextContent("No bus: buses are never suggested for a wheelchair user.")
    expect(list).toHaveTextContent("12 routes ruled out")
    expect(screen.getByRole("button", { name: /Compare again/ })).toBeInTheDocument()
  })

  it("says so when the comparison fails", async () => {
    render(<CompareProfiles onCompare={vi.fn().mockRejectedValue(new Error("down"))} />)
    fireEvent.click(screen.getByRole("button", { name: /Compare all 10 profiles/ }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Could not compare/))
  })
})
