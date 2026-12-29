import { describe, it, expect, vi, beforeEach } from "vitest"
import api from "./api"
import { tripService } from "./tripService"
import type { MultimodalRoute } from "../types/multimodal"

vi.mock("./api", () => ({ default: { post: vi.fn(), get: vi.fn(), delete: vi.fn() } }))

const place = { name: "A", address: "A, Bengaluru", latitude: 12.97, longitude: 77.59 }
const routes = Array.from({ length: 10 }, (_, i) => ({ id: `r${i + 1}` })) as MultimodalRoute[]
const sent = () => vi.mocked(api.post).mock.calls[0][1] as { selectedRoute: MultimodalRoute; alternativeRoutes: MultimodalRoute[] }

beforeEach(() => {
  vi.mocked(api.post).mockReset()
  vi.mocked(api.post).mockResolvedValue({ data: { success: true, data: {} } })
})

describe("Saving a trip", () => {
  it("sends the chosen route and the first three others, never the whole list", async () => {
    await tripService.saveJourney(place, place, routes[0], routes)
    expect(sent().selectedRoute.id).toBe("r1")
    expect(sent().alternativeRoutes.map((r) => r.id)).toEqual(["r2", "r3", "r4"])
  })

  it("does not compare the chosen route with itself", async () => {
    await tripService.saveJourney(place, place, routes[6], routes)
    expect(sent().alternativeRoutes.map((r) => r.id)).toEqual(["r1", "r2", "r3"])
  })

  it("saves a trip that had only one route", async () => {
    await tripService.saveJourney(place, place, routes[0], [routes[0]])
    expect(sent().alternativeRoutes).toEqual([])
  })
})
