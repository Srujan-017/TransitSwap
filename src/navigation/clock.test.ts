import { afterEach, describe, expect, it } from "vitest"
import { formatClock, formatIndiaClock } from "./clock"

const zone = process.env.TZ
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

describe("formatIndiaClock", () => {
  // The server sends exact moments. A family member abroad must read the time on the rider's clock, not their own.
  it.each(["Asia/Kolkata", "UTC", "America/New_York"])("gives the time in India on a device set to %s", (tz) => {
    process.env.TZ = tz
    expect(formatIndiaClock("2026-12-29T04:10:00Z")).toBe("9:40 AM")
    expect(formatIndiaClock("2026-12-29T09:40:00+05:30")).toBe("9:40 AM")
    expect(formatIndiaClock("2026-12-28T18:30:00Z")).toBe("12:00 AM")
    expect(formatIndiaClock("2026-12-29T06:35:00Z")).toBe("12:05 PM")
  })

  it("really runs in another time zone (otherwise the test above proves nothing)", () => {
    process.env.TZ = "America/New_York"
    expect(formatClock(new Date("2026-12-29T04:10:00Z"))).toBe("11:10 PM")
  })
})
