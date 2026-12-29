import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import SegmentTimeline from "./SegmentTimeline"
import { I18nProvider } from "../../i18n/I18nProvider"
import type { MultimodalRoute } from "../../types/multimodal"

/** Feature-upgrade phase 2 — every metro and bus leg shows its crowd level, spelled out. */

const line = { type: "LineString" as const, coordinates: [[77.6, 12.97], [77.61, 12.98]] as [number, number][] }
const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })

const ROUTE = {
  id: "r1",
  segments: [
    { id: "s0", mode: "walking", from: loc("Home"), to: loc("MG Road Metro"), distanceMeters: 300, durationSeconds: 240, estimatedFare: 0, instruction: "Walk to MG Road Metro", geometry: line },
    {
      id: "s1", mode: "metro", from: loc("MG Road Metro"), to: loc("Majestic Metro"), distanceMeters: 4000, durationSeconds: 900, estimatedFare: 30,
      instruction: "Take the Purple Line", geometry: line,
      transitDetails: { lineName: "Purple Line", lineColor: "#7c3aed", stopCount: 4, stops: ["MG Road Metro", "Majestic Metro"], waitMinutes: 5 },
    },
    {
      id: "s2", mode: "bus", from: loc("Kempegowda Bus Station"), to: loc("Shivajinagar Bus Stand"), distanceMeters: 3000, durationSeconds: 840, estimatedFare: 15,
      instruction: "Take bus 1", geometry: line,
      transitDetails: { lineName: "1 — Kempegowda ↔ Shivajinagar", lineColor: "#16a34a", stopCount: 3, stops: ["a", "b"], waitMinutes: 10, routeNumber: "1" },
    },
  ],
  crowd: {
    level: "HIGH",
    source: "DEMO_DATA",
    summary: "HIGH crowd on the most crowded leg.",
    stations: [],
    legs: [
      { segmentId: "s1", mode: "metro", label: "Purple Line", from: "MG Road Metro", to: "Majestic Metro", level: "HIGH", source: "DEMO_DATA", boardLevel: "HIGH", alightLevel: "HIGH" },
      { segmentId: "s2", mode: "bus", label: "Bus 1", from: "Kempegowda Bus Station", to: "Shivajinagar Bus Stand", level: "LOW", source: "DEMO_DATA", onboardLevel: "LOW" },
    ],
  },
} as unknown as MultimodalRoute

describe("SegmentTimeline crowd", () => {
  it("shows the crowd level on each metro and bus leg, and none on walking", async () => {
    render(<SegmentTimeline route={ROUTE} />)
    await userEvent.click(screen.getByRole("button", { name: /step-by-step journey/i }))
    expect(screen.getByText("Train crowded (sample data)")).toBeInTheDocument()
    expect(screen.getByText("Bus quiet (sample data)")).toBeInTheDocument()
    expect(screen.getAllByText(/\(sample data\)$/)).toHaveLength(2)
  })

  it("shows no crowd chip when the route has no crowd legs", async () => {
    render(<SegmentTimeline route={{ ...ROUTE, crowd: undefined } as MultimodalRoute} />)
    await userEvent.click(screen.getByRole("button", { name: /step-by-step journey/i }))
    expect(screen.queryByText(/\((sample data|BMRCL|rider reports)\)$/)).toBeNull()
  })
})

describe("SegmentTimeline: a change of line", () => {
  const changing = (minutes?: number) => ({
    ...ROUTE,
    segments: ROUTE.segments.map((s) => (s.id === "s1" ? { ...s, transitDetails: { ...s.transitDetails!, lineChanges: [{ station: "Majestic Metro", toLine: "Green Line", ...(minutes ? { minutes } : {}) }] } } : s)),
  }) as MultimodalRoute
  const open = () => userEvent.click(screen.getByRole("button", { name: /step-by-step journey/i }))

  it("says where, to which line, and about how long it takes", async () => {
    const { rerender } = render(<SegmentTimeline route={changing(6)} />)
    await open()
    expect(screen.getByText("Change to the Green Line at Majestic Metro, about 6 min")).toBeInTheDocument()
    rerender(<SegmentTimeline route={changing()} />) // a journey saved before the minutes were counted
    expect(screen.getByText("Change to the Green Line at Majestic Metro")).toBeInTheDocument()
  })

  it("says it in Kannada too", async () => {
    localStorage.setItem("ts_lang", "kn")
    try {
      render(<I18nProvider><SegmentTimeline route={changing(6)} /></I18nProvider>)
      await userEvent.click(screen.getAllByRole("button")[0])
      expect(screen.queryByText(/Change to the/)).toBeNull()
      expect(screen.getByText(/Majestic Metro.*Green Line.*6 ನಿಮಿಷ/)).toBeInTheDocument()
    } finally {
      localStorage.removeItem("ts_lang")
    }
  })
})

describe("SegmentTimeline with the whole BMTC network", () => {
  it("names the other buses that make the same ride, and says when the fare is an estimate", async () => {
    const segments = ROUTE.segments.map((s) => (s.id === "s2" ? { ...s, transitDetails: { ...s.transitDetails!, alsoBuses: ["290-E", "293"], fareEstimated: true as const } } : s))
    const { rerender } = render(<SegmentTimeline route={{ ...ROUTE, segments } as MultimodalRoute} />)
    await userEvent.click(screen.getByRole("button", { name: /step-by-step journey/i }))
    expect(screen.getByText("Any of these also take you there: 290-E, 293")).toBeInTheDocument()
    expect(screen.getByText(/the fare is an estimate/)).toBeInTheDocument()
    rerender(<SegmentTimeline route={ROUTE} />)
    expect(screen.queryByText(/also take you there|fare is an estimate/)).toBeNull()
  })
})

describe("SegmentTimeline estimates", () => {
  const withWalk = (extra: object) => ({ ...ROUTE, segments: ROUTE.segments.map((s, i) => (i === 0 ? { ...s, ...extra } : s)) }) as MultimodalRoute
  const open = () => userEvent.click(screen.getByRole("button", { name: /step-by-step journey/i }))

  it("says that a leg's distance and time are estimates when the road service did not answer", async () => {
    render(<SegmentTimeline route={withWalk({ estimated: true })} />)
    await open()
    expect(screen.getAllByText("Estimated distance and time")).toHaveLength(1)
    expect(screen.queryByText("Approximate path")).toBeNull() // one label is enough
  })

  it("does not call a leg estimated when the road service answered", async () => {
    render(<SegmentTimeline route={ROUTE} />)
    await open()
    expect(screen.queryByText("Estimated distance and time")).toBeNull()
  })

  it("says it in Kannada too", async () => {
    window.localStorage.setItem("ts_lang", "kn")
    render(<I18nProvider><SegmentTimeline route={withWalk({ estimated: true })} /></I18nProvider>)
    await userEvent.click(screen.getByRole("button", { expanded: false }))
    expect(screen.getByText("ಅಂದಾಜು ದೂರ ಮತ್ತು ಸಮಯ")).toBeInTheDocument()
    window.localStorage.clear()
  })
})
