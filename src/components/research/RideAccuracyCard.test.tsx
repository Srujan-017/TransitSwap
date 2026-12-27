import { describe, it, expect, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import RideAccuracyCard from "./RideAccuracyCard"
import { fieldService } from "../../services/fieldService"

vi.mock("../../services/fieldService", () => ({ fieldService: { rideSummary: vi.fn() } }))
const summary = (rides: number) => ({ rides, meanAbsErrorMin: 4.2, medianErrorMin: 3, within5MinPercent: 66.7, meanFareErrorRs: 5, byMode: { bus: { legs: rides, meanAbsErrorMin: 5.1, medianErrorMin: 4 } } })

describe("RideAccuracyCard", () => {
  it("says how far off the planner was on real rides", async () => {
    vi.mocked(fieldService.rideSummary).mockResolvedValue(summary(12))
    render(<RideAccuracyCard />)
    expect(await screen.findByText(/Checked on the road: 12 rides, average error 4.2 minutes/)).toBeInTheDocument()
    expect(screen.getByText(/Bus/)).toBeInTheDocument()
  })
  it.each([["fewer than 5 rides", () => Promise.resolve(summary(4))], ["the server cannot be reached", () => Promise.reject(new Error("x"))]])("stays away with %s", async (_, answer) => {
    vi.mocked(fieldService.rideSummary).mockImplementation(answer as never)
    const { container } = render(<RideAccuracyCard />)
    await waitFor(() => expect(fieldService.rideSummary).toHaveBeenCalled())
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })
})
