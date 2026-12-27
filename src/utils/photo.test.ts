import { describe, it, expect } from "vitest"
import { fitQuality, shrunkenSize } from "./photo"

describe("survey photos", () => {
  it("shrinks the longer side to 1024 and never enlarges", () => {
    expect(shrunkenSize(4000, 3000)).toEqual({ width: 1024, height: 768 })
    expect(shrunkenSize(3000, 4000)).toEqual({ width: 768, height: 1024 })
    expect(shrunkenSize(640, 480)).toEqual({ width: 640, height: 480 })
  })
  it("lowers the quality until the photo is at most 300 KB", () => {
    // 4 characters of text carry 3 bytes.
    const encode = (quality: number) => `data:image/jpeg;base64,${"A".repeat(Math.round((quality * 600 * 1024 * 4) / 3))}`
    const photo = fitQuality(encode)!
    expect(((photo.length - "data:image/jpeg;base64,".length) * 3) / 4).toBeLessThanOrEqual(300 * 1024)
    expect(photo.length).toBeGreaterThan(150 * 1024)
  })
  it("gives up when even the lowest quality is too big", () => {
    expect(fitQuality(() => `data:image/jpeg;base64,${"A".repeat(900_000)}`)).toBeNull()
  })
})
