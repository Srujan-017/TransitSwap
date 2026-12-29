import { describe, expect, it } from "vitest"
import saved from "../data/talkStudy.json"
import { countTalk, inKannada, SENTENCES, understood } from "./talkStudy"

describe("the saved sentences", () => {
  it("both places are found in at least 54 of the 55 sentences in English letters", () => {
    const english = SENTENCES.filter((s) => s.set !== "team" && !inKannada(s))
    const wrong = english.filter((s) => !understood(s).places).map((s) => s.text)
    expect(english).toHaveLength(55)
    expect(wrong.length, wrong.join(" | ")).toBeLessThanOrEqual(1)
  })

  it("everything is understood in at least 32 of the first 38 (the old reader: 8)", () => {
    const wrong = SENTENCES.filter((s) => s.set === "first" && !understood(s).everything).map((s) => s.text)
    expect(38 - wrong.length, wrong.join(" | ")).toBeGreaterThanOrEqual(32)
  })

  it("the numbers in talkStudy.json are the ones counted here", () => {
    expect(saved).toEqual({ first: countTalk("first"), fresh: countTalk("fresh"), team: countTalk("team") })
  })
})
