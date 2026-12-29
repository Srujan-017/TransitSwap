import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { PLACES as KNOWN } from "../../voice/placeNames"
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
    expect(heard).toHaveTextContent("From Silk Board")
    expect(heard).toHaveTextContent("To Majestic")
    expect(heard).toHaveTextContent("With: 1 Senior")
    expect(onFill).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Fill the form" }))
    expect(onFill).toHaveBeenCalledWith({ origin: expect.objectContaining({ name: "Silk Board" }), destination: expect.objectContaining({ name: "Majestic" }), companions: [{ profile: "senior", count: 1 }] })
    expect(search).not.toHaveBeenCalled() // both names are on the phone's own list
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
    await say("take me to Majestic", vi.fn(), { address: "", ...KNOWN.find((p) => p.name === "Majestic")! })
    expect(await screen.findByText(/same place/)).toBeInTheDocument()
  })

  it("says so when the place search is down", async () => {
    search.mockRejectedValue(new Error("down"))
    await say("take me to Nowhere")
    expect(await screen.findByText(/not available right now/)).toBeInTheDocument()
  })

  it("understands a known place without the internet, however it is spelt, and searches with one tap", async () => {
    search.mockRejectedValue(new Error("down"))
    const { user, onFill } = await say("take me to magestic from silkboard")
    await user.click(await screen.findByRole("button", { name: "Find routes" }))
    expect(onFill).toHaveBeenCalledWith({ origin: expect.objectContaining({ name: "Silk Board" }), destination: expect.objectContaining({ name: "Majestic" }), companions: [] }, true)
  })

  it("asks about a name that is only close, and goes on with the answer", async () => {
    const { user, onFill } = await say("take me to cuban park")
    const ask = await screen.findByRole("group", { name: "Which place did you mean?" })
    expect(within(ask).getAllByRole("button").length).toBeLessThanOrEqual(4)
    expect(onFill).not.toHaveBeenCalled()
    await user.click(within(ask).getByRole("button", { name: "Cubbon Park" }))
    expect(await screen.findByRole("group", { name: "I understood:" })).toHaveTextContent("To Cubbon Park")
    expect(screen.getByText(/Where do you start/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Find routes" })).not.toBeInTheDocument()
  })

  it("two trips in one sentence: asks which comes first, and leaves the form alone", async () => {
    const { user, onFill } = await say("take me to Majestic and then Indiranagar")
    const ask = await screen.findByRole("group", { name: /two places/ })
    await user.click(within(ask).getByRole("button", { name: "Majestic" }))
    expect(await screen.findByRole("group", { name: "I understood:" })).toHaveTextContent("To Majestic")
    expect(onFill).not.toHaveBeenCalled()
  })

  it("asks only for the part that is missing", async () => {
    const { user } = await say("from Silk Board")
    expect(await screen.findByText("From Silk Board. Where do you want to go?")).toBeInTheDocument()
    const box = screen.getByRole("textbox", { name: "Your trip in one sentence" })
    await user.clear(box)
    await user.type(box, "Majestic{Enter}")
    const heard = await screen.findByRole("group", { name: "I understood:" })
    expect(heard).toHaveTextContent("From Silk Board")
    expect(heard).toHaveTextContent("To Majestic")
  })

  it("a time to be there fills in no time to leave", async () => {
    const { user, onFill } = await say("from Silk Board to Majestic by 9 am")
    expect(await screen.findByText(/You want to arrive by 9:00 AM.*Choose when to leave/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Find routes" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Fill the form" }))
    expect(Object.keys(onFill.mock.calls[0][0])).toEqual(["origin", "destination", "companions"])
  })

  it("asks the full search first when the rider says more than a known place, and falls back to that place", async () => {
    const mall = place("Forum Mall", 12.934, 77.611)
    search.mockImplementation(async (q: string) => (q === "forum mall koramangala" ? [mall] : []))
    await say("take me to forum mall koramangala")
    expect(await screen.findByRole("group", { name: "I understood:" })).toHaveTextContent("To Forum Mall")
    expect(search).toHaveBeenCalledTimes(1)
  })

  it("falls back to the known place when the full search finds nothing", async () => {
    await say("take me to something clinic koramangala")
    expect(await screen.findByRole("group", { name: "I understood:" })).toHaveTextContent("To Koramangala")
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
