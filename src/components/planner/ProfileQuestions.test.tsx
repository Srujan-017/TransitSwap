import { describe, it, expect, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import ProfileQuestions, { answersFor } from "./ProfileQuestions"
import type { RiderAnswers } from "../../types/multimodal"
import type { Companion } from "./TravellersPicker"

const show = (profile: string, companions: Companion[] = [], answers: RiderAnswers = {}) => {
  const onChange = vi.fn()
  const view = render(<ProfileQuestions profile={profile} companions={companions} answers={answers} onChange={onChange} />)
  return { onChange, ...view }
}
const buses = () => screen.queryByRole("group", { name: "Are the buses crowded?" })
const folds = () => screen.queryByRole("switch", { name: "My wheelchair folds and I can sit in an auto" })

describe("ProfileQuestions", () => {
  it("asks about the buses only for riders who take a bus when it is quiet", () => {
    for (const profile of ["senior", "reduced_mobility", "comfort"]) {
      const { unmount } = show(profile)
      expect(buses(), profile).toBeInTheDocument()
      unmount()
    }
    for (const profile of ["standard", "fastest", "cheapest", "wheelchair", "pregnant", "stroller", "luggage"]) {
      const { unmount } = show(profile)
      expect(buses(), profile).toBeNull()
      unmount()
    }
  })

  it("asks when such a person travels along, and not when somebody in the group never takes a bus", () => {
    const first = show("standard", [{ profile: "senior", count: 1 }])
    expect(buses()).toBeInTheDocument()
    first.unmount()
    show("senior", [{ profile: "stroller", count: 1 }])
    expect(buses()).toBeNull()
  })

  it("predicts from sample data until the rider answers, and an answer can be taken back", async () => {
    const user = userEvent.setup()
    const { onChange, rerender } = show("senior")
    const button = (name: string) => within(buses()!).getByRole("button", { name })
    expect(button("Let the app predict")).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText("Sample data. Busiest on weekdays: 8 to 10 AM and 5 to 8 PM. Quietest: 11 AM to 4 PM.")).toBeInTheDocument()

    await user.click(button("Not crowded"))
    expect(onChange).toHaveBeenLastCalledWith({ busCrowd: "quiet" })
    rerender(<ProfileQuestions profile="senior" companions={[]} answers={{ busCrowd: "quiet" }} onChange={onChange} />)
    expect(button("Not crowded")).toHaveAttribute("aria-pressed", "true")
    expect(button("Let the app predict")).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByText("Your answer is used for this trip, not the sample data.")).toBeInTheDocument()

    await user.click(button("Let the app predict"))
    expect(onChange).toHaveBeenLastCalledWith({ busCrowd: undefined })
  })

  it("asks a wheelchair user, or a group with one, whether the wheelchair folds", async () => {
    const user = userEvent.setup()
    const { onChange, unmount } = show("wheelchair")
    expect(folds()).not.toBeChecked()
    await user.click(folds()!)
    expect(onChange).toHaveBeenCalledWith({ wheelchairFolds: true })
    unmount()
    const group = show("standard", [{ profile: "wheelchair", count: 1 }])
    expect(folds()).toBeInTheDocument()
    group.unmount()
    show("senior")
    expect(folds()).toBeNull()
  })

  it("an answer to a question that is no longer on screen never shapes a search", () => {
    const given: RiderAnswers = { busCrowd: "crowded", wheelchairFolds: true }
    expect(answersFor("senior", [], given)).toEqual({ busCrowd: "crowded" })
    expect(answersFor("wheelchair", [], given)).toEqual({ wheelchairFolds: true })
    expect(answersFor("standard", [], given)).toEqual({})
    expect(answersFor("senior", [{ profile: "stroller", count: 1 }], given)).toEqual({})
    expect(answersFor("senior", [], {})).toEqual({})
  })
})
