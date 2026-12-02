import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import WeatherEffect from "./WeatherEffect"
import CrowdCurve from "./CrowdCurve"

describe("WeatherEffect", () => {
  it("shows the clear-weather and current plans side by side when the weather changed the route", () => {
    render(<WeatherEffect effect={{
      changed: true,
      summary: "Because of rain, the best route changed: 0 m of walking instead of 905 m in clear weather.",
      checked: "Rain of 0.5 mm/h or more replaces every walk over 300 m with an auto.",
      withoutWeather: { durationMinutes: 60, fare: 95, walkingMeters: 905, transfers: 1, legs: ["Walk 531 m", "Bus 226-NA"] },
      withWeather: { durationMinutes: 45, fare: 180, walkingMeters: 0, transfers: 1, legs: ["Auto 3.2 km", "Metro"] },
    }} />)
    const box = screen.getByRole("region", { name: "What the weather changed" })
    expect(box).toHaveTextContent("instead of 905 m")
    expect(box).toHaveTextContent("In clear weather")
    expect(box).toHaveTextContent("Walk 531 m → Bus 226-NA")
    expect(box).toHaveTextContent("Auto 3.2 km → Metro")
  })

  it("still says which rule was checked when nothing changed", () => {
    render(<WeatherEffect effect={{ changed: false, summary: "Clear, 24°C — no weather rule applies.", checked: "Walks over 300 m become autos in rain." }} />)
    expect(screen.getByText(/no weather rule applies/)).toBeInTheDocument()
    expect(screen.getByText(/Walks over 300 m become autos in rain/)).toBeInTheDocument()
    expect(screen.queryByText("In clear weather")).not.toBeInTheDocument()
  })
})

describe("CrowdCurve", () => {
  const loads = Array.from({ length: 24 }, (_, h) => (h === 9 ? 0.8 : h === 11 ? 0.5 : 0.2))
  it("marks the boarding hour and suggests the nearest quieter hour", () => {
    render(<CrowdCurve loads={loads} hour={9} label="Purple Line" />)
    expect(screen.getByRole("img", { name: /HIGH at 09:00/ })).toBeInTheDocument()
    expect(screen.getByText(/you board at 09:00 \(HIGH\) · quieter at 10:00 \(LOW\)/)).toBeInTheDocument()
  })
  it("draws nothing without a full day of data", () => {
    const { container } = render(<CrowdCurve loads={[0.1, 0.2]} hour={9} label="x" />)
    expect(container.firstChild).toBeNull()
  })
})
