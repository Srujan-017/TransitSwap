import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import TalkStudyCard from "./TalkStudyCard"

describe("TalkStudyCard", () => {
  it("shows nothing until testers have said at least 30 sentences", () => {
    const { container, rerender } = render(<TalkStudyCard data={null} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<TalkStudyCard data={{ sentences: 29, placesRight: 29, everythingRight: 29 }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("then says how many it understood", () => {
    render(<TalkStudyCard data={{ sentences: 30, placesRight: 27, everythingRight: 24 }} />)
    expect(screen.getByText("27 of 30")).toBeInTheDocument()
    expect(screen.getByText("24 of 30")).toBeInTheDocument()
    expect(screen.getByText("Said by testers")).toBeInTheDocument()
  })
})
