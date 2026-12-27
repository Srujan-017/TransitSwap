import { describe, it, expect } from "vitest"
// @ts-expect-error a plain script, without types
import { scoreSus, summariseStudy } from "../../scripts/score-user-study.mjs"
// @ts-expect-error a plain script, without types
import { reviewRows } from "../../scripts/kannada-review.mjs"
// @ts-expect-error a plain script, without types
import { parseCsv, toCsv } from "../../scripts/csv.mjs"
import { en } from "../i18n/en"
import { kn } from "../i18n/kn"

describe("the usability score", () => {
  it("follows the standard formula", () => {
    expect(scoreSus(Array(10).fill(3))).toBe(50)
    expect(scoreSus([5, 1, 5, 1, 5, 1, 5, 1, 5, 1])).toBe(100)
    expect(scoreSus([1, 5, 1, 5, 1, 5, 1, 5, 1, 5])).toBe(0)
    expect(scoreSus([4, 2, 4, 2, 4, 2, 4, 2, 4, 2])).toBe(75)
  })
  it("refuses a form that is not complete", () => {
    expect(() => scoreSus([3, 3, 3])).toThrow(/10 answers/)
    expect(() => scoreSus([3, 3, 3, 3, 3, 3, 3, 3, 3, 6])).toThrow(/1 to 5/)
    expect(() => scoreSus([3, 3, 3, 3, 3, 3, 3, 3, 3, NaN])).toThrow(/1 to 5/)
  })
})

describe("the study's results", () => {
  const HEAD = "person,age_group,task1,task2,task3,task4,task5,q1,q2,q3,q4,q5,q6,q7,q8,q9,q10,comment"
  it("counts people, scores and tasks", () => {
    const study = summariseStudy(`${HEAD}\nP1,60+,alone,helped,alone,alone,failed,5,1,5,1,5,1,5,1,5,1,"Easy, mostly"\nP2,18-39,alone,alone,alone,alone,alone,3,3,3,3,3,3,3,3,3,3,\n`)
    expect(study).toMatchObject({ people: 2, seniors: 1, meanSus: 75, lowestSus: 50, highestSus: 100 })
    expect(study.tasks[1]).toMatchObject({ alone: 1, helped: 1, failed: 0 })
    expect(JSON.stringify(study)).not.toMatch(/P1|Easy/)
  })
  it("is empty before anybody has taken part", () => {
    expect(summariseStudy(`${HEAD}\n`)).toBeNull()
  })
  it("names the line that is wrong, and refuses a name in place of a code", () => {
    expect(() => summariseStudy(`${HEAD}\nP1,60+,alone,helped,alone,alone,maybe,5,1,5,1,5,1,5,1,5,1,\n`)).toThrow(/line 2.*task5/i)
    expect(() => summariseStudy(`${HEAD}\nAsha,60+,alone,helped,alone,alone,alone,5,1,5,1,5,1,5,1,5,1,\n`)).toThrow(/line 2.*P1/i)
  })
})

describe("the Kannada review sheet", () => {
  it("has a line for every text the app shows", () => {
    const rows = reviewRows(en, kn)
    expect(rows).toHaveLength(Object.keys(en).length)
    expect(rows[0]).toEqual({ key: "nav.home", english: en["nav.home"], kannada: kn["nav.home"], correct: "", better: "" })
  })
  it("keeps what the reviewer wrote, unless the Kannada has changed since", () => {
    const words = { a: "One", b: "Two" }
    const before = [{ key: "a", english: "One", kannada: "ಒಂದು", correct: "yes", better: "" }, { key: "b", english: "Two", kannada: "ಹಳೆಯ", correct: "no", better: "ಎರಡು" }]
    const rows = reviewRows(words, { a: "ಒಂದು", b: "ಎರಡು" }, before)
    expect(rows[0].correct).toBe("yes")
    expect(rows[1]).toMatchObject({ correct: "", better: "" })
  })
})

describe("csv", () => {
  it("reads back what it writes, commas, quotes, line breaks and Kannada included", () => {
    const rows = [["a", "b"], ['say "hi", now', "ಒಂದು\nಎರಡು"], ["", "+5"]]
    expect(parseCsv(toCsv(rows))).toEqual(rows)
    expect(toCsv(rows).startsWith("\uFEFF")).toBe(true)
  })
  it("keeps Excel from running a text as a formula", () => {
    expect(toCsv([["=1+1"]])).toContain("'=1+1")
  })
})
