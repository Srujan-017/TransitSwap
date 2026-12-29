import { describe, it, expect } from "vitest"
import { describeTradeOff, tradeOffAgainst } from "./tradeOff"
import { translate, type Language } from "../i18n/I18nProvider"
import type { TextKey } from "../i18n/en"

const say = (extraFare: number, savedMinutes: number, language: Language = "en") =>
  describeTradeOff({ extraFare, savedMinutes }, (key: TextKey, vars) => translate(language, key, vars))

describe("What another option costs and saves", () => {
  it("says it in one short line, whichever way it goes", () => {
    expect(say(5, 52)).toBe("₹5 more saves 52 min")
    expect(say(-150, -22)).toBe("₹150 less, 22 min longer")
    expect(say(-10, 5)).toBe("₹10 less, 5 min quicker")
    expect(say(40, -5)).toBe("₹40 more, 5 min longer")
    expect(say(0, 5)).toBe("Same fare, 5 min quicker")
    expect(say(0, -5)).toBe("Same fare, 5 min longer")
    expect(say(80, 0)).toBe("₹80 more, same time")
    expect(say(-80, 0)).toBe("₹80 less, same time")
    expect(say(0, 0)).toBe("Same fare, same time")
  })

  it("says it in Kannada too", () => {
    expect(say(5, 52, "kn")).toBe("₹5 ಹೆಚ್ಚು ಕೊಟ್ಟರೆ 52 ನಿಮಿಷ ಉಳಿಯುತ್ತದೆ")
    expect(say(-150, -22, "kn")).toBe("₹150 ಕಡಿಮೆ, 22 ನಿಮಿಷ ಹೆಚ್ಚು")
  })

  it("compares with the route on top, whichever one that is", () => {
    const first = {}, second = { tradeOff: { extraFare: 5, savedMinutes: 52 } }, third = { tradeOff: { extraFare: 87, savedMinutes: 60 } }
    expect(tradeOffAgainst(second, first)).toEqual({ extraFare: 5, savedMinutes: 52 })
    expect(tradeOffAgainst(third, second)).toEqual({ extraFare: 82, savedMinutes: 8 })
    expect(tradeOffAgainst(first, second)).toEqual({ extraFare: -5, savedMinutes: -52 })
  })

  it("says nothing about routes that were planned without it (saved earlier, or the server is older)", () => {
    expect(tradeOffAgainst({}, {})).toBeUndefined()
  })
})
