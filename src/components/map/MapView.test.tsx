import L from "leaflet"
import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../../i18n/I18nProvider"
import type { MultimodalRoute, RouteSegment } from "../../types/multimodal"
import MapView from "./MapView"

/** An auto leg whose road path has not arrived is dashed and labelled; once it arrives the line is redrawn, and the map does not jump. */

vi.mock("../../services/mapService", () => ({ mapService: { reverse: vi.fn() } }))

const SILK = { name: "Silk Board", latitude: 12.917, longitude: 77.6226 }
const RV = { name: "RV Road Metro", latitude: 12.9216, longitude: 77.5803 }
const straight: Array<[number, number]> = [[SILK.longitude, SILK.latitude], [RV.longitude, RV.latitude]]
const road: Array<[number, number]> = [straight[0], [77.615, 12.925], [77.6, 12.93], [77.59, 12.918], straight[1]]
const journey = (coordinates: Array<[number, number]>): MultimodalRoute =>
  ({
    id: "r1", modes: ["auto"],
    segments: [{ id: "a", mode: "auto", from: SILK, to: RV, distanceMeters: 5200, durationSeconds: 1200, estimatedFare: 108, instruction: "Take an auto", geometry: { type: "LineString", coordinates } } as RouteSegment],
  }) as unknown as MultimodalRoute

describe("MapView", () => {
  const size = { clientWidth: 356, clientHeight: 349 } as const
  let fits = 0
  beforeEach(() => {
    fits = 0
    window.localStorage.clear()
    for (const [k, v] of Object.entries(size)) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v })
    const fit = L.Map.prototype.fitBounds
    vi.spyOn(L.Map.prototype, "fitBounds").mockImplementation(function (this: L.Map, ...args) { fits++; return fit.apply(this, args) })
  })
  afterEach(() => {
    for (const k of Object.keys(size)) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k]
    vi.restoreAllMocks()
  })
  const view = (route: MultimodalRoute, others: MultimodalRoute[] = []) => (
    <I18nProvider>
      <MapView origin={null} destination={null} route={null} multimodalRoute={route} otherRoutes={others.map((r, index) => ({ index: index + 1, route: r }))} />
    </I18nProvider>
  )
  const lines = (box: HTMLElement) => Array.from(box.querySelectorAll<SVGPathElement>("path.leaflet-interactive, path[stroke]"))
  const auto = (box: HTMLElement) => lines(box).filter((p) => p.getAttribute("stroke") === "#e0a500")

  it("draws a straight auto leg dashed with a label, and the real road as a plain line in its place", async () => {
    const { container, rerender } = render(view(journey(straight)))
    await act(async () => {})
    expect(auto(container)).toHaveLength(1)
    expect(auto(container)[0].getAttribute("stroke-dasharray")).toBeTruthy()
    expect(container.textContent).toContain("Approximate path")
    const before = auto(container)[0].getAttribute("d")
    expect(fits).toBe(1)

    rerender(view(journey(road)))
    await act(async () => {})
    expect(auto(container)).toHaveLength(1)
    expect(auto(container)[0].getAttribute("d")).not.toBe(before)
    expect(auto(container)[0].getAttribute("stroke-dasharray")).toBeNull()
    expect(container.textContent).not.toContain("Approximate path")
    expect(fits).toBe(1) // a rider who has zoomed in keeps their view
  })

  it("redraws the grey options too when their road arrives", async () => {
    const other = (coordinates: Array<[number, number]>) => ({ ...journey(coordinates), id: "r2", segments: [{ ...journey(coordinates).segments[0], id: "b" }] }) as MultimodalRoute
    const grey = (box: HTMLElement) => lines(box).filter((p) => p.getAttribute("stroke") === "#94a3b8")
    const { container, rerender } = render(view(journey(road), [other(straight)]))
    await act(async () => {})
    expect(grey(container)).toHaveLength(1)
    const before = grey(container)[0].getAttribute("d")
    rerender(view(journey(road), [other(road)]))
    await act(async () => {})
    expect(grey(container)).toHaveLength(1)
    expect(grey(container)[0].getAttribute("d")).not.toBe(before)
  })
})
