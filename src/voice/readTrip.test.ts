import { describe, expect, it } from "vitest"
import { ALSO_CALLED, findPlaces, PLACES } from "./placeNames"
import { readTrip } from "./readTrip"

const NOW = new Date("2026-12-29T10:00:00")
const read = (text: string) => readTrip([text], NOW, PLACES)

describe("readTrip", () => {
  it.each([
    ["my leg is broken, take me to Majestic", "reduced_mobility"], ["I am getting late, take me to Majestic", "fastest"],
    ["I don't want to spend much, going to Majestic", "cheapest"], ["don't want crowd, going to Majestic", "comfort"], ["two big bags, to Majestic", "luggage"],
    ["I use a wheelchair, take me to Majestic", "wheelchair"],
  ])("hears a need: %s", (text, profile) => {
    expect(read(text)).toMatchObject({ profile, to: { name: "Majestic" } })
  })

  it.each([["my mother is 70, take us to Majestic", "senior"], ["my wife is expecting, to Majestic", "pregnant"], ["with my 1 year old to Majestic", "stroller"]])("hears who comes along: %s", (text, profile) => {
    expect(read(text).companions).toEqual([{ profile, count: 1 }])
  })

  it("reads more ways to say a time", () => {
    expect(read("to Majestic at half past five")).toMatchObject({ date: "2026-12-29", time: "17:30" })
    expect(read("to Majestic in 20 minutes")).toMatchObject({ date: "2026-12-29", time: "10:20" })
    expect(readTrip(["to Majestic in an hour"], new Date("2026-12-29T23:30:00"), PLACES)).toMatchObject({ date: "2026-12-30", time: "00:30" })
    expect(read("to Majestic at quarter to nine tomorrow morning")).toMatchObject({ date: "2026-12-30", time: "08:45" })
  })

  it("a time to be there is not a time to leave", () => {
    const there = read("be at Majestic by 9 am")
    expect(there).toMatchObject({ to: { name: "Majestic" }, arriveBy: "09:00" })
    expect(there.time).toBeUndefined()
    expect(read("leave by 11 am to Majestic")).toMatchObject({ time: "11:00" })
  })

  it("the last place counts after a correction; two trips in one sentence are asked about", () => {
    expect(read("go to Whitefield, no, sorry, Majestic").to?.name).toBe("Majestic")
    const two = read("take me to Majestic and then Indiranagar")
    expect(two.to).toBeUndefined()
    expect(two.maybe.map((hit) => hit.name)).toEqual(["Majestic", "Indiranagar"])
    expect(read("to Majestic via Silk Board").to?.name).toBe("Majestic")
  })

  it.each(["I want a coffee", "what is the weather today", "hello", "umm okay"])("%s: no place, and nothing to search for", (text) => {
    const none = read(text)
    expect([none.from, none.to, none.toText, none.maybe.length]).toEqual([undefined, undefined, undefined, 0])
  })

  it("takes the guess of the browser in which it finds the places", () => {
    expect(readTrip(["take me to magic stick from silk bored", "take me to majestic from silk board"], NOW, PLACES)).toMatchObject({ from: { name: "Silk Board" }, to: { name: "Majestic" } })
  })

  it("is sure of a name that sounds the same, not of one that is only close", () => {
    expect(read("take me to magestic").sure).toBe(true)
    expect(read("take me to cuban park").sure).toBe(false)
  })

  it("finds every place on the list by its own name", () => {
    const lost = PLACES.filter((place) => {
      const [hit] = findPlaces(`take me to ${place.name}`, PLACES)
      return !hit || Math.abs(hit.latitude - place.latitude) > 0.01 || Math.abs(hit.longitude - place.longitude) > 0.01
    })
    expect(lost.map((place) => place.name)).toEqual([])
  })

  it("everyday words are not places", () => {
    const words = ("grandmother grandfather wheelchair cheapest fastest comfortable luggage suitcase doctor office friend friends brother sister colleague baby pregnant "
      + "quickly hurry crowded crowd broken money ticket platform driver minutes evening tonight weekend birthday wedding meeting interview exam lunch dinner shopping "
      + "restaurant hotel water rain raining umbrella phone weather coffee because before between together another something nothing somewhere anywhere please thank thanks "
      + "sorry morning afternoon monday tuesday wednesday thursday friday saturday sunday january february december hogbeku mujhe jaana chahiye kaise").split(" ")
    expect(words.filter((word) => findPlaces(`i need ${word} for my trip`, PLACES).length > 0)).toEqual([])
  })

  it("keeps the rider's words where they say more than a place on the list", () => {
    expect(read("take me to forum mall koramangala")).toMatchObject({ toText: "forum mall koramangala", to: { name: "Koramangala" } })
    expect(read("phoenix mall to Majestic")).toMatchObject({ fromText: "phoenix mall", to: { name: "Majestic" } })
    expect(read("umm okay take me to Majestic")).not.toHaveProperty("fromText")
    expect(read("take me to Majestic")).not.toHaveProperty("toText")
  })

  it("knows who comes along, and does not take the words around a trip for places", () => {
    const friends = read("me and my friend want to go to church street")
    expect(friends).toMatchObject({ companions: [{ profile: "standard", count: 1 }], toText: "church street" })
    expect(friends).not.toHaveProperty("fromText")
    expect(read("my wife and i are going to Majestic").companions).toEqual([{ profile: "standard", count: 1 }])
    expect(read("book a cab to Nagawara")).not.toHaveProperty("fromText")
    const family = read("from yelahanka to electronic city with two kids and big bags")
    expect(family).toMatchObject({ to: { name: "Electronic City" }, sure: true, profile: "luggage", companions: [{ profile: "standard", count: 2 }] })
  })

  it("every other name belongs to a place on the list, and a long sentence is read quickly", () => {
    for (const name of Object.keys(ALSO_CALLED)) expect(PLACES.some((p) => p.name === name), name).toBe(true)
    const started = performance.now()
    findPlaces("please take me and my old grandmother from kora mangala to the kempe gowda bus stand tomorrow morning at half past nine because we want to see the doctor there and then have lunch", PLACES)
    expect(performance.now() - started).toBeLessThan(1500)
  })
})
