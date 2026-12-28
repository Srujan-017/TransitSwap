import { describe, it, expect } from "vitest"
import { translate, type Language } from "../i18n/I18nProvider"
import type { TextKey } from "../i18n/en"
import type { MultimodalRoute, PlanB } from "../types/multimodal"
import { describePlanB, planBWay } from "./planB"

const t = (language: Language) => (key: TextKey, vars?: Record<string, string | number>) => translate(language, key, vars)
const at = (h: number, m: number) => `2026-12-28T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:30`
const way = (...legs: Array<[string, string, object?]>) => ({
  id: "b", segments: legs.map(([mode, to, transitDetails], i) => ({ id: `b${i}`, mode, from: { name: "X" }, to: { name: to, nameKn: `ಕ-${to}` }, transitDetails })),
}) as unknown as MultimodalRoute
const metro = way(["walking", "Silk Board Metro"], ["metro", "Majestic", { lineName: "Yellow Line + Green Line" }], ["walking", "Home"])

describe("describePlanB", () => {
  it("a bus that does not come: when to give up, what to do, when you arrive", () => {
    const plan: PlanB = { kind: "bus_no_show", legIndex: 1, routeNumber: "360-K", decideAtIso: at(8, 52), action: "switch", arriveAtIso: at(9, 41), extraMinutes: 9, extraFare: 15, survives: true, route: metro }
    expect(describePlanB(plan, t("en"))).toEqual({
      when: "If bus 360-K hasn't come by 8:52 AM",
      action: "Walk to Silk Board Metro, then the Yellow Line, then the Green Line",
      result: "Arrive 9:41 AM, 9 min later · ₹15 more",
    })
  })
  it("waiting, staying on the same route, and no way on", () => {
    expect(describePlanB({ kind: "bus_no_show", legIndex: 1, routeNumber: "5", decideAtIso: at(8, 52), action: "wait_next", nextBusAtIso: at(8, 58), arriveAtIso: at(9, 30), extraMinutes: 10, extraFare: 0, survives: true }, t("en")))
      .toEqual({ when: "If bus 5 hasn't come by 8:52 AM", action: "Wait for the next one at 8:58 AM", result: "Arrive 9:30 AM, 10 min later" })
    expect(describePlanB({ kind: "heavy_rain", legIndex: 0, action: "switch", sameRoute: true, arriveAtIso: at(9, 0), extraMinutes: 0, extraFare: 0, survives: true, route: metro }, t("en")))
      .toEqual({ when: "If heavy rain starts", action: "Keep to this route", result: "Arrive 9:00 AM, on time" })
    expect(describePlanB({ kind: "lift_broken", legIndex: 1, stationName: "Majestic", action: "none", survives: false }, t("en")))
      .toEqual({ when: "If the lift at Majestic is out of order", action: "No other way was found", result: "" })
  })
  it("earlier and cheaper are said as such", () => {
    expect(describePlanB({ kind: "heavy_rain", legIndex: 0, action: "switch", arriveAtIso: at(9, 0), extraMinutes: -3, extraFare: -20, survives: true, route: metro }, t("en")).result).toBe("Arrive 9:00 AM, 3 min earlier · ₹20 less")
  })
  it("a way without walking first, and one that is only a walk", () => {
    expect(planBWay(way(["auto", "Majestic"]), t("en"))).toBe("Auto to Majestic")
    expect(planBWay(way(["bus", "Town Hall", { routeNumber: "226-N" }], ["walking", "Home"]), t("en"))).toBe("Bus 226-N")
    expect(planBWay(way(["walking", "Home"]), t("en"))).toBe("Walk to Home")
  })
  it("in Kannada, with the Kannada names of places", () => {
    const said = describePlanB({ kind: "bus_no_show", legIndex: 1, routeNumber: "360-K", decideAtIso: at(8, 52), action: "switch", arriveAtIso: at(9, 41), extraMinutes: 9, extraFare: 0, survives: true, route: metro }, t("kn"), (p) => p.nameKn ?? p.name)
    expect(said.when).toMatch(/8:52.*360-K/)
    expect(said.action).toContain("ಕ-Silk Board Metro")
    expect(`${said.when}${said.action}${said.result}`).not.toMatch(/\{|If |Walk|Arrive/)
  })
})
