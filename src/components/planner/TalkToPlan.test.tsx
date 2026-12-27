import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import TalkToPlan from "./TalkToPlan"

const search = vi.hoisted(() => vi.fn())
vi.mock("../../services/mapService", () => ({ mapService: { search } }))

const place = (name: string, latitude = 12.97, longitude = 77.57) => ({ name, address: `${name}, Bengaluru`, latitude, longitude })
const PLACES: Record<string, ReturnType<typeof place>[]> = {
  Majestic: [place("Majestic Metro")],
  "Silk Board": [place("Silk Board Metro", 12.917, 77.623)],
  Atlantis: [place("Atlantis, Goa", 15.3, 74.1)], // found, but not in Bengaluru
}

async function say(text: string, onFill = vi.fn(), origin: ReturnType<typeof place> | null = null) {
  const user = userEvent.setup()
  render(<TalkToPlan origin={origin} onFill={onFill} />)
  await user.type(screen.getByRole("textbox", { name: "Your trip in one sentence" }), text)
  await user.click(screen.getByRole("button", { name: "Read it" }))
  return { user, onFill }
}

describe("TalkToPlan", () => {
  beforeEach(() => { search.mockReset(); search.mockImplementation(async (q: string) => PLACES[q] ?? []) })

  it("says what it understood, and fills the form only after the rider taps", async () => {
    const { user, onFill } = await say("From Silk Board to Majestic with my grandmother")
    const heard = await screen.findByRole("group", { name: "I understood:" })
    expect(heard).toHaveTextContent("From Silk Board Metro")
    expect(heard).toHaveTextContent("To Majestic Metro")
    expect(heard).toHaveTextContent("With: 1 Senior")
    expect(onFill).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Fill the form" }))
    expect(onFill).toHaveBeenCalledWith({ origin: PLACES["Silk Board"][0], destination: PLACES.Majestic[0], companions: [{ profile: "senior", count: 1 }] })
    expect(screen.getByRole("status")).toHaveTextContent("The form is filled")
  })

  it("can be turned down, and then changes nothing", async () => {
    const { user, onFill } = await say("Take me to Majestic")
    await user.click(await screen.findByRole("button", { name: "That's not right" }))
    expect(screen.queryByRole("group", { name: "I understood:" })).not.toBeInTheDocument()
    expect(onFill).not.toHaveBeenCalled()
  })

  it.each([
    ["hello", /could not tell where you want to go/],
    ["take me to Nowhere", /could not find "Nowhere" in Bengaluru/],
    ["take me to Atlantis", /could not find "Atlantis" in Bengaluru/],
    ["from Majestic to Majestic", /same place/],
  ])("%s: a helpful message, and the form is left alone", async (text, message) => {
    const { onFill } = await say(text)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Fill the form" })).not.toBeInTheDocument()
    expect(onFill).not.toHaveBeenCalled()
  })

  it("notices that the place is where the form already starts", async () => {
    await say("take me to Majestic", vi.fn(), PLACES.Majestic[0])
    expect(await screen.findByText(/same place/)).toBeInTheDocument()
  })

  it("says so when the place search is down", async () => {
    search.mockRejectedValue(new Error("down"))
    await say("take me to Majestic")
    expect(await screen.findByText(/not available right now/)).toBeInTheDocument()
  })

  it("Enter reads the sentence without submitting the form around it", async () => {
    const submit = vi.fn((e: React.FormEvent) => e.preventDefault())
    const user = userEvent.setup()
    render(<form onSubmit={submit}><TalkToPlan origin={null} onFill={vi.fn()} /></form>)
    await user.type(screen.getByRole("textbox", { name: "Your trip in one sentence" }), "take me to Majestic{Enter}")
    expect(await screen.findByRole("group", { name: "I understood:" })).toBeInTheDocument()
    expect(submit).not.toHaveBeenCalled()
  })
})
