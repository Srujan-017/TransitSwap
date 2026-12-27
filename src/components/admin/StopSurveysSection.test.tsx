import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import StopSurveysSection from "./StopSurveysSection"
import { fieldService } from "../../services/fieldService"

vi.mock("../../services/fieldService", () => ({ fieldService: { waitingSurveys: vi.fn(), surveyPhoto: vi.fn(), decideSurvey: vi.fn() } }))
const SURVEY = { _id: "s1", stopId: "b-1", stopName: "Tin Factory", answers: { ramp: "no", stepFree: "no", shelter: "yes", seating: "unsure", footpath: "yes", tactilePaving: "no" }, notes: "High kerb.", surveyedAt: "2026-12-28T05:00:00Z", hasPhoto: true } as const
beforeEach(() => { vi.clearAllMocks(); vi.mocked(fieldService.waitingSurveys).mockResolvedValue([SURVEY]) })

describe("StopSurveysSection", () => {
  it("shows what was seen, and the photo on request", async () => {
    vi.mocked(fieldService.surveyPhoto).mockResolvedValue("data:image/jpeg;base64,/9j/AAAA")
    render(<StopSurveysSection />)
    expect(await screen.findByText("Tin Factory")).toBeInTheDocument()
    expect(screen.getByText("High kerb.")).toBeInTheDocument()
    expect(screen.getByText("Seating").closest("div")).toHaveTextContent("Not sure")
    await userEvent.click(screen.getByRole("button", { name: "Show photo of Tin Factory" }))
    expect(await screen.findByAltText("Surveyor's photo of Tin Factory")).toBeInTheDocument()
  })
  it("approves a survey and takes it off the list", async () => {
    vi.mocked(fieldService.decideSurvey).mockResolvedValue(undefined)
    render(<StopSurveysSection />)
    await userEvent.click(await screen.findByRole("button", { name: "Approve Tin Factory" }))
    expect(fieldService.decideSurvey).toHaveBeenCalledWith("s1", true)
    await waitFor(() => expect(screen.queryByText("High kerb.")).not.toBeInTheDocument())
    expect(screen.getByText(/Routes now use it/)).toBeInTheDocument()
  })
  it("keeps the survey when the decision fails", async () => {
    vi.mocked(fieldService.decideSurvey).mockRejectedValue(new Error("Server asleep"))
    render(<StopSurveysSection />)
    await userEvent.click(await screen.findByRole("button", { name: "Refuse Tin Factory" }))
    expect(await screen.findByText(/Server asleep/)).toBeInTheDocument()
    expect(screen.getByText("High kerb.")).toBeInTheDocument()
  })
})
