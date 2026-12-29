import { describe, it, expect, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import RouteCard from "./RouteCard"
import SegmentTimeline from "./SegmentTimeline"
import MultimodalResults from "./MultimodalResults"
import type { MultimodalRoute } from "../../types/multimodal"
import type { GeoLocation } from "../../types/map"

/** The route results after UI redesign Phase 6: Citymapper-style cards, actions under the chosen card, a vertical timeline. */

vi.mock("../../services/intelligenceService", () => ({ intelligenceService: { reportCrowd: vi.fn(), reportAccessibilityIssue: vi.fn() } }))

const line = { type: "LineString" as const, coordinates: [[77.6, 12.97], [77.61, 12.98]] as [number, number][] }
const loc = (name: string) => ({ name, latitude: 12.97, longitude: 77.6 })
const ORIGIN: GeoLocation = { name: "Whitefield", address: "Whitefield, Bengaluru", latitude: 12.9698, longitude: 77.75 }
const DESTINATION: GeoLocation = { name: "MG Road", address: "MG Road, Bengaluru", latitude: 12.9756, longitude: 77.6066 }

function makeRoute(id: string, over: Partial<MultimodalRoute> = {}): MultimodalRoute {
  return {
    id, label: "BALANCED", labelDisplay: `Option ${id}`, labelColor: "#0f766e",
    segments: [
      { id: `${id}-w`, mode: "walking", from: loc("Home"), to: loc("Whitefield Metro"), distanceMeters: 300, durationSeconds: 240, estimatedFare: 0, instruction: "Walk to Whitefield Metro", geometry: line },
      {
        id: `${id}-m`, mode: "metro", from: loc("Whitefield Metro"), to: loc("MG Road Metro"), distanceMeters: 15000, durationSeconds: 1500, estimatedFare: 40, instruction: "Take the Purple Line", geometry: line,
        transitDetails: { lineName: "Purple Line", lineColor: "#7c3aed", stopCount: 12, stops: ["Whitefield", "Hoodi", "KR Puram", "Indiranagar", "MG Road"], waitMinutes: 5, lineChanges: [{ station: "Majestic", toLine: "Green Line" }] },
      },
      { id: `${id}-a`, mode: "auto", from: loc("MG Road Metro"), to: loc("Office"), distanceMeters: 1200, durationSeconds: 420, estimatedFare: 60, instruction: "Take an auto", geometry: line },
    ],
    totalDistanceMeters: 16500, totalDurationSeconds: 2400, totalFare: 100, totalWalkingMeters: 300, transferCount: 1, modes: ["walking", "metro", "auto"], summary: "Walk → Metro → Auto", isDemoData: true,
    ...over,
  } as MultimodalRoute
}

const renderResults = (routes: MultimodalRoute[], selectedIndex = 0, extra: Partial<React.ComponentProps<typeof MultimodalResults>> = {}) =>
  render(<MultimodalResults routes={routes} selectedIndex={selectedIndex} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} {...extra} />)

describe("Why there is no metro", () => {
  const said = () => screen.queryByText(/metro (is closed|closes)/)?.textContent

  it("says the metro is closed when leaving now, at a chosen hour, and when it closes on the way", () => {
    const { rerender } = renderResults([makeRoute("a")])
    expect(said()).toBeUndefined()
    const again = (extra: Partial<React.ComponentProps<typeof MultimodalResults>>) =>
      rerender(<MultimodalResults routes={[makeRoute("a")]} selectedIndex={0} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} {...extra} />)
    again({ noMetro: { reason: "closed" }, leavingNow: true })
    expect(said()).toBe("The metro is closed now and opens at 5:00 AM. These routes use only what is running.")
    again({ noMetro: { reason: "closed" } })
    expect(said()).toBe("The metro is closed at that hour and opens at 5:00 AM. These routes use only what is running then.")
    again({ noMetro: { reason: "closing" }, leavingNow: true })
    expect(said()).toBe("The metro closes at 11:00 PM, before you would reach the station. These routes use only what is running.")
  })
})

/** Profile rules plan, task 9: the results say why the first route is first, why the metro is missing and when it is quieter. */
describe("Results that explain themselves", () => {
  const road = (id: string, over: Partial<MultimodalRoute> = {}) => {
    const route = makeRoute(id, over)
    return { ...route, segments: [route.segments[2]], totalWalkingMeters: 0 } as MultimodalRoute
  }
  const fit = (...reasons: string[]) => ({ profile: "senior", rank: 1, isBest: true, headline: "Best for a senior", reasons, tips: [] }) as unknown as MultimodalRoute["profileFit"]
  const station = (stationName: string, over: object = {}) => ({ stationId: stationName, stationName, status: "accessible", warnings: [], hasLift: true, ...over })
  const checked = (...checkedStations: object[]) => ({ status: "accessible", summary: "", warnings: [], checkedStations, accessibilityScore: 100, rejectionReason: null, dataSource: "" }) as unknown as MultimodalRoute["accessibility"]
  const glance = () => within(screen.getByRole("list", { name: "At a glance" })).getAllByRole("listitem").map((item) => item.textContent?.trim())

  it("the first card says why it is first; another route says what it is like", () => {
    const routes = [
      makeRoute("a", { whyFirst: ["Listed first because it is 12 min quicker than the ride by road and Rs 90 cheaper."], profileFit: fit("Only 300 m of walking.") }),
      makeRoute("b", { sameRideBy: "cab", profileFit: fit("The same ride by cab: closed, and with more room for bags.", "No walking: a cab takes you from door to door.") }),
    ]
    const { rerender } = renderResults(routes)
    const why = "Listed first because it is 12 min quicker than the ride by road and Rs 90 cheaper."
    expect(screen.getByRole("region", { name: "Best for you" })).toHaveTextContent(why)
    rerender(<MultimodalResults routes={routes} selectedIndex={1} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} />)
    const second = screen.getByRole("region", { name: "Option 2" })
    expect(second).toHaveTextContent("No walking: a cab takes you from door to door.")
    expect(second).not.toHaveTextContent("The same ride by cab: closed") // the card's own note says it already
  })

  it("the facts on the card: how full, with the source, a lift at the stations it uses, and the walk", () => {
    const full = [{ segmentId: "a-m", mode: "metro", label: "Purple Line", from: "Whitefield Metro", to: "MG Road Metro", level: "MEDIUM", onboardLevel: "MEDIUM", source: "HISTORICAL_DATA", fullPercent: 46 }]
    const crowd = { level: "MEDIUM", source: "HISTORICAL_DATA", summary: "", stations: [], legs: full } as unknown as MultimodalRoute["crowd"]
    const [walk, metro] = makeRoute("a").segments
    const straight = [walk, { ...metro, transitDetails: { ...metro.transitDetails!, lineChanges: [] } }] // one line all the way
    const facts = { crowd, segments: straight, accessibility: checked(station("Whitefield Metro"), station("MG Road Metro"), station("Some Bus Stop", { hasLift: null })) }
    const { rerender } = renderResults([makeRoute("a", { ...facts, profileFit: fit("x") })])
    expect(glance()).toEqual(expect.arrayContaining(["Walk 300 m", "Train 46% full (BMRCL)", "Lift at both stations"]))
    const show = (over: Partial<MultimodalRoute>) => rerender(<MultimodalResults routes={[makeRoute("a", over)]} selectedIndex={0} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} />)
    show(facts) // a rider without accessibility needs did not ask
    expect(glance().join()).not.toContain("Lift")
    show({ ...facts, profileFit: fit("x"), accessibility: checked(station("Whitefield Metro"), station("MG Road Metro", { hasLift: false })) })
    expect(glance().join()).not.toContain("Lift")
    const broken = { liveIssues: [{ issueType: "lift_unavailable", state: "unverified", reporters: 1, confirmedByAdmin: false, minutesAgo: 5 }] }
    show({ ...facts, profileFit: fit("x"), accessibility: checked(station("Whitefield Metro"), station("MG Road Metro", broken)) })
    expect(glance().join()).not.toContain("Lift") // someone has just said that one is broken
    show({ ...facts, profileFit: fit("x"), accessibility: checked(station("Whitefield Metro"), station("Majestic Metro"), station("MG Road Metro")), segments: [
      walk, { ...straight[1], to: loc("Majestic Metro") }, { ...straight[1], id: "a-m2", from: loc("Majestic Metro") },
    ] })
    expect(glance()).toContain("Lift at all 3 stations")
    // A change of line on one ticket: the rider needs the lift there as well.
    const changing = [walk, { ...metro, transitDetails: { ...metro.transitDetails!, lineChanges: [{ station: "Majestic Metro", toLine: "Green Line" }] } }]
    show({ ...facts, profileFit: fit("x"), accessibility: checked(station("Whitefield Metro"), station("Majestic Metro"), station("MG Road Metro")), segments: changing })
    expect(glance()).toContain("Lift at all 3 stations")
    show({ ...facts, profileFit: fit("x"), accessibility: checked(station("Whitefield Metro"), station("Majestic Metro", broken), station("MG Road Metro")), segments: changing })
    expect(glance().join()).not.toContain("Lift")
  })

  it("a list with only autos says why the metro is missing, once", () => {
    const only = [road("a", { whyFirst: ["Listed first because no metro station is near enough to help."], profileFit: fit("No walking: an auto takes you from door to door.") })]
    const { rerender } = renderResults(only)
    const again = (reason: string) => rerender(<MultimodalResults routes={only} selectedIndex={0} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} noMetro={{ reason } as never} />)
    const said: Record<string, string> = {
      crowd: "No metro on this list: at that time its trains are too full for this profile.",
      walking: "No metro on this list: it needs more walking than this profile allows.",
      station: "No metro on this list: a station on the way lacks something this profile needs, such as a working lift.",
      no_station: "No metro on this list: no station is near enough to help on this trip.",
      no_gain: "No metro on this list: here it would take longer and gain you nothing.",
    }
    for (const [reason, text] of Object.entries(said)) {
      again(reason)
      expect(screen.getByText(text)).toBeInTheDocument()
      const card = screen.getByRole("region", { name: "Best for you" })
      expect(card).toHaveTextContent("No walking: an auto takes you from door to door.")
      expect(card).not.toHaveTextContent("Listed first because no metro") // still among all the reasons under "Why this route?"
    }
  })

  it("offers the quieter time, and plans for it with one tap", async () => {
    const onRetime = vi.fn()
    const quieterTime = { leaveAtIso: "2026-12-28T17:45:00", fullPercent: 72, nowPercent: 97 }
    const { rerender } = renderResults([road("a")], 0, { quieterTime, onRetime, noMetro: { reason: "crowd" } })
    expect(screen.getByText("At your time the train is 97% full. Leave at 5:45 PM and it is about 72% full.")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Plan for 5:45 PM" }))
    expect(onRetime).toHaveBeenCalledWith("17:45")
    rerender(<MultimodalResults routes={[road("a"), makeRoute("b")]} selectedIndex={0} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} quieterTime={quieterTime} onRetime={onRetime} />)
    expect(screen.getByRole("button", { name: "Plan for 5:45 PM" })).toBeInTheDocument() // also when the full train is on the list
    rerender(<MultimodalResults routes={[road("a"), makeRoute("b")]} selectedIndex={0} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} onRetime={onRetime} />)
    expect(screen.queryByRole("button", { name: /Plan for/ })).toBeNull()
  })

  it("says that the order comes from the profile's rules, not from the TransitDNA match, unless it was personalised", () => {
    const over = { transitDnaScore: 71, whyRecommended: ["Short walk"] }
    const { rerender } = renderResults([makeRoute("a", over)])
    expect(screen.getByText("TransitDNA Match: 71%")).toBeInTheDocument()
    expect(screen.getByText("The order comes from this profile's rules, not from this match.")).toBeInTheDocument()
    rerender(<MultimodalResults routes={[makeRoute("a", { ...over, isPersonalized: true })]} selectedIndex={0} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} />)
    expect(screen.queryByText(/not from this match/)).toBeNull()
  })
})

describe("What the other options cost and save", () => {
  const routes = [
    makeRoute("a", { totalFare: 30, totalDurationSeconds: 78 * 60 }),
    makeRoute("b", { totalFare: 35, totalDurationSeconds: 26 * 60, tradeOff: { extraFare: 5, savedMinutes: 52 } }),
    makeRoute("c", { totalFare: 117, totalDurationSeconds: 18 * 60, tradeOff: { extraFare: 87, savedMinutes: 60 } }),
  ]
  const rows = () => within(screen.getByRole("region", { name: /Other options/ })).getAllByRole("button").map((row) => row.getAttribute("aria-label"))

  it("compares every other option with the route on top", () => {
    const { rerender } = renderResults(routes)
    expect(rows()[0]).toContain("₹5 more saves 52 min")
    expect(rows()[1]).toContain("₹87 more saves 60 min")
    rerender(<MultimodalResults routes={routes} selectedIndex={1} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} />)
    expect(rows()[0]).toContain("₹5 less, 52 min longer")
    expect(rows()[1]).toContain("₹82 more saves 8 min")
  })
})

describe("RouteCard", () => {
  it("leads with how long it takes, and says when you arrive only once a departure time is known", () => {
    const { rerender } = render(<RouteCard route={makeRoute("a")} selected={false} onSelect={() => {}} index={0} />)
    expect(screen.getByText("40 min")).toBeInTheDocument()
    expect(screen.queryByText(/Arrive by/)).toBeNull() // no departure time chosen: nothing is invented
    rerender(<RouteCard route={makeRoute("a", { departureAt: "2026-11-17T08:30:00" })} selected={false} onSelect={() => {}} index={0} />)
    expect(screen.getByText("Arrive by 9:10 AM")).toBeInTheDocument()
  })

  it("names each leg in a strip: the metro line by name with its colour as a dot, the auto and the walk by name", () => {
    const { container } = render(<RouteCard route={makeRoute("a")} selected={false} onSelect={() => {}} index={0} />)
    expect(screen.getByText("Walk")).toBeInTheDocument()
    expect(screen.getByText("Auto")).toBeInTheDocument()
    const metro = screen.getByText("Purple Line")
    expect(metro.className).toContain("text-navy-900") // dark text: the line colour is only the dot
    const dot = metro.querySelector("span[aria-hidden='true']") as HTMLElement
    expect(dot.style.backgroundColor).toBe("rgb(124, 58, 237)")
    expect(container.querySelectorAll("svg[data-mode-icon]").length).toBeGreaterThan(0)
  })

  it("draws the journey bar in the colours the map uses: a metro leg in its own line colour, an auto in yellow", () => {
    render(<RouteCard route={makeRoute("a")} selected={false} onSelect={() => {}} index={0} />)
    expect((screen.getByTitle("Metro · 25 min") as HTMLElement).style.backgroundColor).toBe("rgb(124, 58, 237)")
    expect((screen.getByTitle("Auto · 7 min") as HTMLElement).style.backgroundColor).toBe("rgb(224, 165, 0)")
    expect((screen.getByTitle("Walk · 4 min") as HTMLElement).style.backgroundColor).toBe("rgb(148, 163, 184)")
  })

  it("says whether it is the chosen option, to everyone", () => {
    const { rerender } = render(<RouteCard route={makeRoute("a")} selected={false} onSelect={() => {}} index={0} />)
    expect(screen.getByRole("button", { name: /Route 1/ })).toHaveAttribute("aria-pressed", "false")
    expect(screen.queryByText("Selected")).toBeNull()
    rerender(<RouteCard route={makeRoute("a")} selected onSelect={() => {}} index={0} />)
    expect(screen.getByRole("button", { name: /Route 1/ })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText("Selected")).toBeInTheDocument()
  })

  it("shows the reasons as words: a leading emoji in the backend's text is left out, and the words are not changed", () => {
    const route = makeRoute("a", { whyRecommended: ["🎯 Recommended for high schedule reliability", "Fastest travel time among options"] })
    render(<RouteCard route={route} selected={false} onSelect={() => {}} index={0} />)
    expect(screen.getByText("Recommended for high schedule reliability")).toBeInTheDocument()
    expect(screen.getByText("Fastest travel time among options")).toBeInTheDocument()
    expect(screen.queryByText(/🎯/)).toBeNull()
  })

  it("marks the best option with a star beside its label", () => {
    const best = makeRoute("a", { labelDisplay: "Best for you", profileFit: { profile: "senior", rank: 1, isBest: true, headline: "h", reasons: [], tips: [] } })
    const { container, rerender } = render(<RouteCard route={best} selected={false} onSelect={() => {}} index={0} />)
    expect(screen.getByText("Best for you").querySelector("svg")).not.toBeNull()
    rerender(<RouteCard route={makeRoute("b", { labelDisplay: "Also suitable" })} selected={false} onSelect={() => {}} index={1} />)
    expect(screen.getByText("Also suitable").querySelector("svg")).toBeNull()
    expect(container).toBeTruthy()
  })
})

describe("the chosen route's actions", () => {
  it("offers Start Journey (the one green button), Save Route and Save Journey, once each", () => {
    renderResults([makeRoute("a")], 0, { onStartNavigation: () => {}, onSaveRoute: async () => {}, onSaveJourney: async () => {} })
    expect(screen.getAllByRole("button", { name: "Start Journey" })).toHaveLength(1)
    expect(screen.getAllByRole("button", { name: "Save Route" })).toHaveLength(1)
    expect(screen.getAllByRole("button", { name: "Save Journey" })).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Start Journey" }).className).toContain("bg-go-600")
  })

  it("sit directly under the answer, before the other options, and follow the chosen option", () => {
    const routes = [makeRoute("a"), makeRoute("b"), makeRoute("c")]
    const { rerender } = renderResults(routes, 0, { onStartNavigation: () => {} })
    const answer = () => screen.getByRole("article")
    const start = () => screen.getByRole("button", { name: "Start Journey" })
    const row = (n: number) => screen.getByRole("button", { name: new RegExp(`^Option ${n}:`) })
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(answer()).toHaveAccessibleName(/Best for you/)
    expect(after(answer(), start())).toBe(true)
    expect(after(start(), row(2))).toBe(true)
    // Choosing option 3 makes it the answer: one Start button, under it, and option 1 is now a row below.
    rerender(<MultimodalResults routes={routes} selectedIndex={2} onSelectRoute={() => {}} origin={ORIGIN} destination={DESTINATION} onStartNavigation={() => {}} />)
    expect(screen.getAllByRole("button", { name: "Start Journey" })).toHaveLength(1)
    expect(answer()).toHaveAccessibleName(/Option 3/)
    expect(after(answer(), start())).toBe(true)
    expect(after(start(), row(1))).toBe(true)
  })

  it("act on the route that is chosen", async () => {
    const user = userEvent.setup()
    const routes = [makeRoute("a"), makeRoute("b")]
    const onStartNavigation = vi.fn()
    const onSaveJourney = vi.fn().mockResolvedValue(undefined)
    const onSaveRoute = vi.fn().mockResolvedValue(undefined)
    renderResults(routes, 1, { onStartNavigation, onSaveJourney, onSaveRoute })
    await user.click(screen.getByRole("button", { name: "Start Journey" }))
    expect(onStartNavigation).toHaveBeenCalledWith(routes[1])
    await user.click(screen.getByRole("button", { name: "Save Journey" }))
    expect(onSaveJourney).toHaveBeenCalledWith(routes[1])
    await user.click(screen.getByRole("button", { name: "Save Route" }))
    expect(onSaveRoute).toHaveBeenCalledWith(routes[1])
  })

  it("show the outcome of a save in words, polite for success", () => {
    renderResults([makeRoute("a")], 0, { onSaveJourney: async () => {}, saveStatus: "saved", saveMessage: "Journey saved to your history." })
    expect(screen.getByText("Journey saved to your history.")).toHaveAttribute("role", "status")
  })

  it("are left out when the page gives no handlers", () => {
    renderResults([makeRoute("a")])
    expect(screen.queryByRole("button", { name: "Start Journey" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Save Journey" })).toBeNull()
  })
})

describe("the results page", () => {
  it("says where from and to, and that the data is a demonstration", () => {
    renderResults([makeRoute("a")])
    expect(screen.getByText("Whitefield")).toBeInTheDocument()
    expect(screen.getByText("MG Road")).toBeInTheDocument()
    expect(screen.getByText("Real + synthetic data")).toBeInTheDocument()
  })

  it("puts the options, then the step-by-step journey, ahead of the detail panels", () => {
    renderResults([makeRoute("a")])
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const card = screen.getByRole("article")
    const steps = screen.getByRole("button", { name: /Step-by-step journey/ })
    expect(after(card, steps)).toBe(true)
    expect(after(steps, screen.getByText("Arrival Confidence Interval"))).toBe(true)
    expect(after(steps, screen.getByText("Weather Context"))).toBe(true)
  })

  it("stacks its information panels in one column, so they fit the narrow journey panel", () => {
    const { container } = renderResults([makeRoute("a")])
    const grids = Array.from(container.querySelectorAll("div.grid"))
    expect(grids.length).toBeGreaterThan(0)
    for (const g of grids) {
      if (g.getAttribute("role") === "group") continue // the three crowd-report buttons sit side by side on purpose
      expect(g.className, g.className).not.toMatch(/\b(sm|md|lg):grid-cols-/)
    }
  })
})

describe("the step-by-step timeline", () => {
  const route = makeRoute("a", {
    segments: [
      { id: "w", mode: "walking", from: loc("Home"), to: loc("Silk Board Bus Stop"), distanceMeters: 300, durationSeconds: 240, estimatedFare: 0, instruction: "Walk to Silk Board Bus Stop", geometry: line },
      {
        id: "b", mode: "bus", from: loc("Silk Board Bus Stop"), to: loc("Kempegowda Bus Station"), distanceMeters: 11000, durationSeconds: 3000, estimatedFare: 25, instruction: "Take 356", geometry: line,
        transitDetails: { lineName: "356 — Kempegowda ↔ Electronic City", lineColor: "#0f766e", stopCount: 6, stops: ["a", "b", "c", "d", "e", "f", "g"], waitMinutes: 8, routeNumber: "356", towards: "Kempegowda Bus Station", estimatedBoardingTime: "8:36 AM", upcomingBoardingTimes: ["8:41 AM"], estimatedArrivalTime: "9:17 AM" },
      },
      makeRoute("x").segments[1],
    ],
  })

  async function open() {
    const view = render(<SegmentTimeline route={route} />)
    await userEvent.click(screen.getByRole("button", { name: /Step-by-step journey/ }))
    return view
  }

  it("starts folded, says it is open or closed, and shows the demo note when opened", async () => {
    render(<SegmentTimeline route={route} />)
    const toggle = screen.getByRole("button", { name: /Step-by-step journey/ })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("list")).toBeNull()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText(/Demo transit data/)).toBeInTheDocument()
  })

  it("is an ordered list with one step per leg", async () => {
    const { container } = await open()
    // The timeline's own list: the first <ol>. (The stops of a leg are lists too, nested inside it.)
    const timeline = container.querySelector("ol")!
    const steps = Array.from(timeline.children).filter((el) => el.tagName === "LI")
    expect(steps).toHaveLength(route.segments.length)
    expect(within(steps[0] as HTMLElement).getByText("Walk to Silk Board Bus Stop")).toBeInTheDocument()
    expect(within(steps[1] as HTMLElement).getByText("Bus number 356")).toBeInTheDocument()
  })

  it("a bus leg shows its number (read out), direction, boarding times and arrival", async () => {
    await open()
    expect(screen.getByText("Bus number 356")).toBeInTheDocument()
    expect(screen.getByText("Towards Kempegowda Bus Station")).toBeInTheDocument()
    expect(screen.getByText(/Board by ~8:36 AM · next: ~8:41 AM/)).toBeInTheDocument()
    expect(screen.getByText(/after 6 stops · arrives ~9:17 AM/)).toBeInTheDocument()
  })

  it("keeps the stops folded until asked, and says where to change line", async () => {
    await open()
    const stops = screen.getByText("All 7 stops").closest("details")!
    expect(stops.open).toBe(false)
    expect(screen.getByText("Change to the Green Line at Majestic")).toBeInTheDocument()
  })

  it("never puts white text on a line's own colour: no filled row carries text", async () => {
    const { container } = await open()
    const filledWithText = Array.from(container.querySelectorAll<HTMLElement>("[style]")).filter((el) => el.style.backgroundColor && el.textContent?.trim())
    expect(filledWithText).toHaveLength(0)
  })
})

describe("Approximate path label", () => {
  it("is shown on a long walk drawn as a straight line, and not on one that follows streets", async () => {
    const { isStraightLineEstimate } = await import("../../utils/pathQuality")
    expect(isStraightLineEstimate({ mode: "walking", distanceMeters: 900, geometry: { coordinates: [[0, 0], [1, 1]] } })).toBe(true)
    expect(isStraightLineEstimate({ mode: "walking", distanceMeters: 900, geometry: { coordinates: [[0, 0], [0.5, 0.2], [1, 1]] } })).toBe(false)
  })
})
