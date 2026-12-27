import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import study from "../../data/learningStudy.json"
import LearningStudyCard, { type LearningStudy } from "./LearningStudyCard"

describe("LearningStudyCard", () => {
  it("compares the rules, the earlier model and today's for both groups of simulated riders", () => {
    render(<LearningStudyCard data={study as LearningStudy} />)
    expect(screen.getByText("Simulated riders")).toBeInTheDocument()
    const near = screen.getByRole("table", { name: /close to the rules/ })
    expect(within(near).getByRole("row", { name: /^3 choices/ })).toHaveTextContent("76%64.6%76%")
    expect(within(near).getByRole("row", { name: /^40 choices/ })).toHaveTextContent("76%81.9%82.6%")
    const far = screen.getByRole("table", { name: /one thing/ })
    expect(within(far).getByRole("row", { name: /^40 choices/ })).toHaveTextContent("59.7%83.7%80%")
  })

  it("says where the earlier model was worse than the rules, and what the change costs", () => {
    render(<LearningStudyCard data={study as LearningStudy} />)
    expect(screen.getByText(/earlier model did worse than the rules after 3, 5, 8 and 12 choices/)).toBeInTheDocument()
    expect(screen.getByText(/today's model is never below the rules on average/i)).toBeInTheDocument()
    expect(screen.getByText(/The cost: .*learns more slowly.*80% against 83\.7%/)).toBeInTheDocument()
  })
})
