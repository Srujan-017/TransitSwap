import { describe, it, expect } from "vitest"
import { parseTripRequest } from "./parseTripRequest"

const NOW = new Date(2026, 11, 27, 15, 30) // Sunday 27 December 2026, 3:30 PM
const parse = (text: string) => parseTripRequest(text, NOW)

describe("the sentences in the plan", () => {
  it.each([
    ["Take me to Majestic with my grandmother", { toText: "Majestic", companions: [{ profile: "senior", count: 1 }] }],
    ["From Silk Board to Majestic at 9 am tomorrow", { fromText: "Silk Board", toText: "Majestic", companions: [], date: "2026-12-28", time: "09:00" }],
    ["I use a wheelchair, take me to MG Road", { toText: "MG Road", companions: [], profile: "wheelchair" }],
    ["cheapest way to Whitefield", { toText: "Whitefield", companions: [], profile: "cheapest" }],
    ["ಅಜ್ಜಿ ಜೊತೆ ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ ಹೋಗಬೇಕು", { toText: "ಮೆಜೆಸ್ಟಿಕ್", companions: [{ profile: "senior", count: 1 }] }],
    ["ಸಿಲ್ಕ್ ಬೋರ್ಡ್‌ನಿಂದ ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ ಬೆಳಿಗ್ಗೆ 9 ಗಂಟೆಗೆ", { fromText: "ಸಿಲ್ಕ್ ಬೋರ್ಡ್", toText: "ಮೆಜೆಸ್ಟಿಕ್", companions: [], date: "2026-12-28", time: "09:00" }],
  ])("%s", (text, wanted) => expect(parse(text)).toEqual(wanted))
})

describe("other ways to say it, in English", () => {
  it.each([
    ["I want to go to Kengeri from Hoodi", { fromText: "Hoodi", toText: "Kengeri" }],
    ["Silk Board to Majestic", { fromText: "Silk Board", toText: "Majestic" }],
    ["How do I get to Electronic City from Hebbal at 5:45 pm?", { fromText: "Hebbal", toText: "Electronic City", date: "2026-12-27", time: "17:45" }],
    ["we need to reach Jayanagar by 8 in the evening", { toText: "Jayanagar", date: "2026-12-27", time: "20:00" }],
    ["Take us to Indiranagar with two friends and a baby", { toText: "Indiranagar", companions: [{ profile: "standard", count: 2 }, { profile: "stroller", count: 1 }] }],
    ["With my grandparents to Majestic tomorrow", { toText: "Majestic", date: "2026-12-28", companions: [{ profile: "senior", count: 2 }] }],
    ["fastest route from Whitefield to MG Road", { fromText: "Whitefield", toText: "MG Road", profile: "fastest" }],
    ["take me to Majestic with my friend who uses a wheelchair", { toText: "Majestic", companions: [{ profile: "wheelchair", count: 1 }] }],
    ["I am pregnant, take me to Jayanagar", { toText: "Jayanagar", profile: "pregnant" }],
    ["to Majestic with heavy luggage", { toText: "Majestic", profile: "luggage" }],
    ["take me to Town Hall at 14:20", { toText: "Town Hall", date: "2026-12-28", time: "14:20" }],
  ])("%s", (text, wanted) => expect(parse(text)).toEqual({ companions: [], ...wanted }))
})

describe("other ways to say it, in Kannada", () => {
  it.each([
    ["ನಾಳೆ ಸಂಜೆ 6 ಗಂಟೆಗೆ ಕೆಂಗೇರಿಯಿಂದ ಇಂದಿರಾನಗರಕ್ಕೆ", { fromText: "ಕೆಂಗೇರಿ", toText: "ಇಂದಿರಾನಗರ", date: "2026-12-28", time: "18:00" }],
    ["ನನಗೆ ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ ಹೋಗಬೇಕು", { toText: "ಮೆಜೆಸ್ಟಿಕ್" }],
    ["ನಾನು ವೀಲ್‌ಚೇರ್ ಬಳಸುತ್ತೇನೆ, ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ ಹೋಗಬೇಕು", { toText: "ಮೆಜೆಸ್ಟಿಕ್", profile: "wheelchair" }],
    ["ಕಡಿಮೆ ಖರ್ಚಿನಲ್ಲಿ ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ", { toText: "ಮೆಜೆಸ್ಟಿಕ್", profile: "cheapest" }],
  ])("%s", (text, wanted) => expect(parse(text)).toEqual({ companions: [], ...wanted }))
})

describe("what is not a trip", () => {
  it.each(["hello", "", "   ", "what is the weather", "with my grandmother", "ನಮಸ್ಕಾರ", "to", "from to"])("%j names no place", (text) => {
    const { toText, fromText } = parse(text)
    expect({ toText, fromText }).toEqual({ toText: undefined, fromText: undefined })
  })
  it("ignores a time that does not exist", () => {
    expect(parse("to Majestic at 27:80").time).toBeUndefined()
  })
  it("never plans for more than six people", () => {
    expect(parse("to Majestic with 9 friends").companions).toEqual([{ profile: "standard", count: 5 }])
  })
})
