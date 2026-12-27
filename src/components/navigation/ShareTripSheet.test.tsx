import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import ShareTripSheet from "./ShareTripSheet"

const LINK = "https://transit-swap.vercel.app/follow/abc"
const show = (props: Partial<React.ComponentProps<typeof ShareTripSheet>> = {}) => {
  const all = { open: true, onClose: vi.fn(), status: "off" as const, link: null, place: "Majestic", onStart: vi.fn(), onStop: vi.fn(), ...props }
  render(<ShareTripSheet {...all} />)
  return all
}

describe("ShareTripSheet", () => {
  it("says what will be shared before anything is, and starts only on a tap", async () => {
    const { onStart } = show()
    expect(screen.getByText(/It does not show your name/)).toBeInTheDocument()
    expect(onStart).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Make a link" }))
    expect(onStart).toHaveBeenCalledTimes(1)
  })
  it("gives the link to copy, and a way to stop", async () => {
    const user = userEvent.setup()
    const { onStop } = show({ status: "on", link: LINK })
    expect(screen.getByRole("textbox", { name: "Link for your family" })).toHaveValue(LINK)
    await user.click(screen.getByRole("button", { name: "Copy link" }))
    expect(await navigator.clipboard.readText()).toBe(LINK)
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Stop sharing" }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })
  it.each([["error", /could not be made/], ["ended", /has ended/]] as const)("%s: says so, and offers a new link", (status, text) => {
    show({ status })
    expect(screen.getByRole("status")).toHaveTextContent(text)
    expect(screen.getByRole("button", { name: "Make a link" })).toBeInTheDocument()
  })
})
