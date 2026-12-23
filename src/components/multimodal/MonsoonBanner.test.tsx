import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import MonsoonBanner from "./MonsoonBanner"
import type { MonsoonInfo } from "../../types/multimodal"

/** Monsoon mode (5-day plan, phase 5): shown only when it matters, says what was avoided and why, and lets riders report. */
const info: MonsoonInfo = {
  active: true, raining: true,
  summary: "Monsoon mode: avoided 1 flooding spot (Silk Board junction).",
  avoided: [{ name: "Silk Board junction", kind: "known_spot", source: "BBMP list of flood-vulnerable places (2020-21)" }],
  markers: [],
}

describe("MonsoonBanner", () => {
  it("shows nothing when Monsoon mode is off", () => {
    const { container } = render(<MonsoonBanner monsoon={{ ...info, active: false }} />)
    expect(container).toBeEmptyDOMElement()
    const { container: none } = render(<MonsoonBanner />)
    expect(none).toBeEmptyDOMElement()
  })

  it("names the spots avoided with their source, and says where the known spots come from", () => {
    render(<MonsoonBanner monsoon={info} />)
    const region = screen.getByRole("region", { name: "Monsoon mode" })
    expect(region).toHaveTextContent("avoided 1 flooding spot (Silk Board junction)")
    expect(region).toHaveTextContent("BBMP list of flood-vulnerable places (2020-21)")
    expect(region).toHaveTextContent("Riders' reports count for 3 hours")
  })

  it("lets a signed-in rider report flooding or the all-clear, and shows what happens next", async () => {
    const user = userEvent.setup()
    const onReport = vi.fn().mockResolvedValue("Thanks — other riders now see a warning here.")
    render(<MonsoonBanner monsoon={info} onReport={onReport} placeLabel="Silk Board Junction" />)
    await user.click(screen.getByRole("button", { name: /Report flooding at Silk Board Junction/ }))
    expect(onReport).toHaveBeenCalledWith("flooded")
    expect(await screen.findByRole("status")).toHaveTextContent("other riders now see a warning")
    await user.click(screen.getByRole("button", { name: "The water has gone" }))
    expect(onReport).toHaveBeenLastCalledWith("cleared")
  })

  it("offers a guest a sign-in instead", async () => {
    const user = userEvent.setup()
    const onSignIn = vi.fn()
    render(<MonsoonBanner monsoon={info} onSignIn={onSignIn} />)
    expect(screen.queryByRole("button", { name: /Report flooding/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: /Sign in to report flooding/ }))
    expect(onSignIn).toHaveBeenCalled()
  })
})
