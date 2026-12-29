import { describe, expect, it } from "vitest"
import { en, type TextKey } from "../i18n/en"
import type { LegCrowd, MultimodalRoute } from "../types/multimodal"
import { describeCrowd, routeCrowd } from "./crowdLabel"

/** Profile rules plan, task 9: how full it is, always with where the number comes from. */

const t = (key: TextKey, vars: Record<string, string | number> = {}) => en[key].replace(/\{(\w+)\}/g, (_match, name: string) => String(vars[name]))
const leg = (over: Partial<LegCrowd>): LegCrowd => ({ segmentId: "x", mode: "metro", label: "Purple Line", from: "A", to: "B", source: "HISTORICAL_DATA", ...over })
const route = (...legs: LegCrowd[]) => ({ crowd: { level: "LOW", source: "HISTORICAL_DATA", summary: "", stations: [], legs } }) as unknown as MultimodalRoute

describe("describeCrowd", () => {
  it("gives a train's load in percent and names BMRCL", () => {
    expect(describeCrowd(leg({ level: "MEDIUM", onboardLevel: "MEDIUM", fullPercent: 46 }), t)).toBe("Train 46% full (BMRCL)")
  })

  it("calls a bus quiet, fairly full or crowded, and says that it is sample data", () => {
    const bus = (level: LegCrowd["level"]) => describeCrowd(leg({ mode: "bus", source: "DEMO_DATA", level }), t)
    expect([bus("LOW"), bus("MEDIUM"), bus("HIGH")]).toEqual(["Bus quiet (sample data)", "Bus fairly full (sample data)", "Bus crowded (sample data)"])
  })

  it("the rider's own answer is named as theirs, and other riders' reports as reports", () => {
    expect(describeCrowd(leg({ mode: "bus", source: "RIDER_ANSWER", level: "LOW" }), t)).toBe("You said the buses are not crowded")
    expect(describeCrowd(leg({ mode: "bus", source: "RIDER_ANSWER", level: "HIGH" }), t)).toBe("You said the buses are crowded")
    expect(describeCrowd(leg({ mode: "bus", source: "RECENT_USER_REPORT", level: "HIGH" }), t)).toBe("Bus crowded (rider reports)")
    // Riders say the station is packed while the train is usually half empty: their word is what made the ride "crowded".
    expect(describeCrowd(leg({ source: "RECENT_USER_REPORT", level: "HIGH", onboardLevel: "LOW", fullPercent: 30 }), t)).toBe("Train crowded (rider reports)")
    // Reports that change nothing leave the real number on screen.
    expect(describeCrowd(leg({ source: "RECENT_USER_REPORT", level: "HIGH", onboardLevel: "HIGH", fullPercent: 88 }), t)).toBe("Train 88% full (BMRCL)")
  })

  it("says nothing it does not know, and calls a train without real numbers sample data", () => {
    expect(describeCrowd(leg({ source: "UNAVAILABLE", level: undefined }), t)).toBeUndefined()
    expect(describeCrowd(leg({ source: "DEMO_DATA", level: "LOW" }), t)).toBe("Train quiet (sample data)")
  })
})

describe("routeCrowd", () => {
  it("names the fullest train and the most crowded bus, once each", () => {
    const labels = routeCrowd(route(
      leg({ level: "LOW", onboardLevel: "LOW", fullPercent: 21 }), leg({ level: "MEDIUM", onboardLevel: "MEDIUM", fullPercent: 63 }),
      leg({ mode: "bus", source: "DEMO_DATA", level: "LOW" }), leg({ mode: "bus", source: "DEMO_DATA", level: "MEDIUM" }),
    ), t)
    expect(labels).toEqual([{ text: "Train 63% full (BMRCL)", level: "MEDIUM" }, { text: "Bus fairly full (sample data)", level: "MEDIUM" }])
  })

  it("a train that riders report as packed comes before a fuller one that is not", () => {
    const labels = routeCrowd(route(leg({ level: "MEDIUM", onboardLevel: "MEDIUM", fullPercent: 70 }), leg({ source: "RECENT_USER_REPORT", level: "HIGH", onboardLevel: "LOW", fullPercent: 20 })), t)
    expect(labels).toEqual([{ text: "Train crowded (rider reports)", level: "HIGH" }])
  })

  it("is empty for a ride by road and for a route without crowd facts", () => {
    expect(routeCrowd(route(), t)).toEqual([])
    expect(routeCrowd({} as MultimodalRoute, t)).toEqual([])
  })
})
