import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import StopSurveyPage from "./StopSurveyPage"
import stops from "../data/surveyStops.json"
import { fieldService } from "../services/fieldService"
import { shrinkPhoto } from "../utils/photo"

vi.mock("../context/AuthContext", () => ({ useAuthContext: () => ({ user: { _id: "u1", name: "A", role: "user" }, isAuthenticated: true }) }))
vi.mock("../services/fieldService", () => ({ fieldService: { saveSurvey: vi.fn() } }))
vi.mock("../utils/photo", () => ({ shrinkPhoto: vi.fn() }))

const QUESTIONS = ["Is there a ramp?", "Can you reach the stop without a step?", "Is there a shelter?", "Is there a place to sit?", "Is there a usable footpath to the stop?", "Is there tactile paving (raised guide tiles)?"]
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); vi.mocked(shrinkPhoto).mockResolvedValue("data:image/jpeg;base64,/9j/AAAA") })

async function answerAll(user: ReturnType<typeof userEvent.setup>, choice = "No") {
  for (const name of QUESTIONS) await user.click(within(screen.getByRole("group", { name })).getByRole("radio", { name: choice }))
}

describe("StopSurveyPage", () => {
  it("puts the 30 stops that matter most first", () => {
    render(<StopSurveyPage />)
    const first = screen.getByRole("group", { name: "Survey these first" })
    expect(within(first).getAllByRole("option")).toHaveLength(30)
    expect(screen.getAllByRole("option").length).toBe(stops.length + 1)
  })

  it("sends the answers and the shrunken photo", async () => {
    vi.mocked(fieldService.saveSurvey).mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<StopSurveyPage />)
    expect(screen.getByRole("button", { name: "Save this survey" })).toBeDisabled()
    await user.selectOptions(screen.getByLabelText("Which stop?"), stops[2].id)
    await answerAll(user)
    await user.upload(screen.getByLabelText(/Photo of the stop/), new File(["x"], "stop.jpg", { type: "image/jpeg" }))
    await screen.findByAltText("Your photo of the stop")
    await user.type(screen.getByLabelText(/Anything else/), "High kerb.")
    await user.click(screen.getByRole("button", { name: "Save this survey" }))
    await waitFor(() => expect(fieldService.saveSurvey).toHaveBeenCalledWith(expect.objectContaining({
      stopId: stops[2].id, notes: "High kerb.", photo: "data:image/jpeg;base64,/9j/AAAA",
      answers: { ramp: "no", stepFree: "no", shelter: "no", seating: "no", footpath: "no", tactilePaving: "no" },
    })))
    expect(await screen.findByText(/used once an admin approves it/)).toBeInTheDocument()
  })

  it("keeps a half-filled survey through a reload", async () => {
    const user = userEvent.setup()
    const first = render(<StopSurveyPage />)
    await user.selectOptions(screen.getByLabelText("Which stop?"), stops[0].id)
    await user.click(within(screen.getByRole("group", { name: QUESTIONS[0] })).getByRole("radio", { name: "Not sure" }))
    await user.type(screen.getByLabelText(/Anything else/), "Busy")
    first.unmount()
    render(<StopSurveyPage />)
    expect(screen.getByLabelText("Which stop?")).toHaveValue(stops[0].id)
    expect(within(screen.getByRole("group", { name: QUESTIONS[0] })).getByRole("radio", { name: "Not sure" })).toBeChecked()
    expect(screen.getByLabelText(/Anything else/)).toHaveValue("Busy")
  })

  it("keeps a survey that could not be sent until the server has it", async () => {
    vi.mocked(fieldService.saveSurvey).mockRejectedValueOnce(new Error("Network Error"))
    const user = userEvent.setup()
    const first = render(<StopSurveyPage />)
    await user.selectOptions(screen.getByLabelText("Which stop?"), stops[1].id)
    await answerAll(user, "Yes")
    await user.click(screen.getByRole("button", { name: "Save this survey" }))
    expect(await screen.findByText(/1 survey is waiting on this phone/)).toBeInTheDocument()
    first.unmount()
    render(<StopSurveyPage />)
    vi.mocked(fieldService.saveSurvey).mockResolvedValue(undefined)
    await user.click(screen.getByRole("button", { name: "Send now" }))
    await waitFor(() => expect(screen.queryByText(/waiting on this phone/)).not.toBeInTheDocument())
  })
})

describe("the waiting list", () => {
  const waiting = (clientId: string) => ({ clientId, stopId: stops[0].id, answers: { ramp: "no", stepFree: "no", shelter: "no", seating: "no", footpath: "no", tactilePaving: "no" }, notes: "", surveyedAt: "2026-12-28T05:00:00Z" })
  it("sends the others when the server refuses one", async () => {
    localStorage.setItem("ts_surveys_waiting:u1", JSON.stringify([waiting("survey-bad"), waiting("survey-good")]))
    vi.mocked(fieldService.saveSurvey).mockImplementation(async (survey) => {
      if (survey.clientId === "survey-bad") throw Object.assign(new Error("The photo is over 300 KB."), { status: 400 })
    })
    render(<StopSurveyPage />)
    await userEvent.click(screen.getByRole("button", { name: "Send now" }))
    expect(await screen.findByText(/1 survey is waiting on this phone/)).toBeInTheDocument()
    expect(screen.getByText(/over 300 KB/)).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem("ts_surveys_waiting:u1")!)).toHaveLength(1)
  })
})
