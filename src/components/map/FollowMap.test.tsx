import L from "leaflet"
import { render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FollowedTrip } from "../../services/shareService"
import FollowMap from "./FollowMap"

// Silk Board to Majestic by bus: at the first view (Majestic, zoom 13) the rider is outside a phone's map.
const RIDER = { latitude: 12.9264, longitude: 77.6186 }
const trip = {
  destination: { name: "Majestic", latitude: 12.9767, longitude: 77.5713 },
  steps: [{ mode: "bus", path: [[77.6203, 12.9215], [77.6186, 12.9264], [77.5958, 12.9452], [77.5713, 12.9767]] }],
  position: RIDER,
  legIndex: 0,
} as unknown as FollowedTrip

describe("FollowMap", () => {
  const size = { clientWidth: 356, clientHeight: 349 } as const
  const any3d = L.Browser.any3d
  beforeEach(() => {
    // A phone-sized map with Leaflet's zoom animation on, as in a real browser (jsdom has neither).
    ;(L.Browser as { any3d: boolean }).any3d = true
    for (const [k, v] of Object.entries(size)) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v })
  })
  afterEach(() => {
    ;(L.Browser as { any3d: boolean }).any3d = any3d
    for (const k of Object.keys(size)) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k]
    vi.restoreAllMocks()
  })

  it("draws an auto whose road is not known yet dashed with a label, and plain once the rider's phone has sent the road", () => {
    const auto = (path: Array<[number, number]>) => ({ ...trip, steps: [{ mode: "auto", from: "Silk Board", to: "Majestic", minutes: 30, path }] }) as unknown as FollowedTrip
    const line = () => container.querySelector('path[stroke="#e0a500"]')!
    const { container, rerender } = render(<FollowMap trip={auto([[77.6203, 12.9215], [77.5713, 12.9767]])} />)
    expect(line().getAttribute("stroke-dasharray")).toBe("10 9")
    expect(container.textContent).toContain("Approximate path")
    rerender(<FollowMap trip={auto([[77.6203, 12.9215], [77.6186, 12.9264], [77.5713, 12.9767]])} />)
    expect(line().getAttribute("stroke-dasharray")).toBeNull()
    expect(container.textContent).not.toContain("Approximate path")
  })

  it("opens on the whole journey and stays there, with the rider and the destination in view", async () => {
    let map: L.Map | undefined
    const fit = L.Map.prototype.fitBounds
    vi.spyOn(L.Map.prototype, "fitBounds").mockImplementation(function (this: L.Map, ...args) { map = this; return fit.apply(this, args) })
    render(<FollowMap trip={trip} />)
    // Right away too: while the map was still zooming out it looked as if the rider had left the picture, and the pan that
    // followed could leave the family looking at another part of the city.
    for (const wait of [0, 100, 500]) {
      await new Promise((r) => setTimeout(r, wait))
      const view = map!.getBounds()
      expect(view.contains([RIDER.latitude, RIDER.longitude]), `rider in view after ${wait} ms`).toBe(true)
      expect(view.contains([trip.destination.latitude, trip.destination.longitude]), `destination in view after ${wait} ms`).toBe(true)
    }
  })
})
