import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import UserStudyCard from "./UserStudyCard"

const STUDY = { people: 9, seniors: 3, meanSus: 74.4, lowestSus: 52.5, highestSus: 92.5, tasks: [{ name: "Plan a trip and choose a route", alone: 7, helped: 1, failed: 1 }] }

describe("UserStudyCard", () => {
  it("shows nothing before there are results", () => {
    const { container } = render(<UserStudyCard data={null} />)
    expect(container).toBeEmptyDOMElement()
  })
  it("says how many people took part, beside the score and the range", () => {
    render(<UserStudyCard data={STUDY} />)
    expect(screen.getByText(/9 people, 3 of them aged 60 or over/)).toBeInTheDocument()
    expect(screen.getByText("74.4 of 100")).toBeInTheDocument()
    expect(screen.getByText("52.5 to 92.5")).toBeInTheDocument()
    expect(screen.getByRole("row", { name: "Plan a trip and choose a route 7 1 1" })).toBeInTheDocument()
  })
})
