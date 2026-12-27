import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import LearningHistory from "./LearningHistory"
import { intelligenceService } from "../../services/intelligenceService"

vi.mock("../../services/intelligenceService", () => ({
  intelligenceService: { getMLStatus: vi.fn() },
}))

const weights = { time: 0.68, cost: 0.01, walking: 0.86, reliability: 0.01, accessibility: 0.27, crowd: 0.1, weather: 0.1, connectionRisk: 0.01, transfers: 0.1 }

describe("LearningHistory", () => {
  beforeEach(() => vi.mocked(intelligenceService.getMLStatus).mockReset())

  it("draws the learned weights over retrainings", async () => {
    vi.mocked(intelligenceService.getMLStatus).mockResolvedValue({
      isPersonalized: true, sampleCount: 12, statusMessage: "Personalized", weights,
      history: [
        { at: "2026-12-01T10:00:00.000Z", sampleCount: 6, weights: { time: 0.2, cost: 0.9 } },
        { at: "2026-12-02T10:00:00.000Z", sampleCount: 12, weights: { time: 0.68, cost: 0.01 } },
      ],
    } as never)
    render(<LearningHistory />)
    expect(await screen.findByRole("img", { name: "Learned weights over 2 retrainings" })).toBeInTheDocument()
    expect(screen.getByText(/Speed 0.20 → 0.68/)).toBeInTheDocument()
  })

  it("shows starting weights → now for a model trained before history was recorded", async () => {
    vi.mocked(intelligenceService.getMLStatus).mockResolvedValue({
      isPersonalized: true, sampleCount: 54, statusMessage: "Personalized ML Model Active (Trained on 54 pairwise choices)", weights,
      history: [], startingWeights: { time: 0.25, cost: 0.15, walking: 0.2, crowd: 0.1, transfers: 0.1 },
    } as never)
    render(<LearningHistory />)
    expect(await screen.findByRole("list", { name: "Starting weights and learned weights now" })).toBeInTheDocument()
    expect(screen.getByText("0.25 → 0.68")).toBeInTheDocument()
    expect(screen.getByText(/Starting weights → your learned weights now \(54 pairwise samples\)/)).toBeInTheDocument()
  })

  it("asks for route choices before there is a model", async () => {
    vi.mocked(intelligenceService.getMLStatus).mockResolvedValue({
      isPersonalized: false, sampleCount: 2, statusMessage: "Building", weights, history: [], samplesUntilPersonalized: 3,
    } as never)
    render(<LearningHistory />)
    expect(await screen.findByText(/3 more samples needed/)).toBeInTheDocument()
  })

  it("counts route choices when the server does, and says why the rules are still used", async () => {
    vi.mocked(intelligenceService.getMLStatus).mockResolvedValue({
      isPersonalized: false, sampleCount: 6, statusMessage: "Learning", weights, history: [], samplesUntilPersonalized: 4, choicesUntilPersonalized: 2,
    } as never)
    const { unmount } = render(<LearningHistory />)
    expect(await screen.findByText(/2 more route choices needed/)).toBeInTheDocument()
    unmount()
    vi.mocked(intelligenceService.getMLStatus).mockResolvedValue({
      isPersonalized: false, sampleCount: 24, statusMessage: "The standard rules still predict your 8 choices at least as well as what was learned from them, so they are used.", weights, history: [], samplesUntilPersonalized: 0, choicesUntilPersonalized: 0,
    } as never)
    render(<LearningHistory />)
    expect(await screen.findByText(/rules still predict your 8 choices/)).toBeInTheDocument()
  })
})
