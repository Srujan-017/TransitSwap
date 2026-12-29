import { parseTripRequest, type TripRequest } from "./parseTripRequest"
import { COMMON, findPlaces, SURE, wordsOf, type PlaceHit, type PlaceName } from "./placeNames"

/**
 * `from` and `to` are places on the phone's list. `fromText` and `toText` stay only where the rider said more than such a place
 * ("Forum Mall Koramangala"): the full search is asked for those first.
 */
export interface ReadTrip extends TripRequest {
  from?: PlaceHit
  to?: PlaceHit
  /** Two places to go to ("Majestic and then Indiranagar"): the rider says which comes first. */
  maybe: PlaceHit[]
  /** "Be there by 9": not a time to leave. "HH:MM", on `date`. */
  arriveBy?: string
  /** Every place sounded close enough not to ask again. */
  sure: boolean
}

const HOUR = "(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)"
const ARRIVE = new RegExp(`(?:^|\\s)(\\S+\\s+)?(?:by|before)\\s+(?:at\\s+)?(?:(?:half|quarter)\\s+(?:past|to)\\s+)?${HOUR}\\b`, "i")

function readOne(sentence: string, now: Date, places: PlaceName[]): ReadTrip {
  const said = parseTripRequest(sentence, now)
  // In Kannada letters the server's search knows the names; the endings of the words say which is which.
  if (/[ಀ-೿]/.test(sentence)) return { ...said, maybe: [], sure: true }

  const words = wordsOf(sentence)
  const between = (start: number, end: number) => words.slice(Math.max(0, start), end).join(" ")
  let from: PlaceHit | undefined, to: PlaceHit | undefined, maybe: PlaceHit[] = []
  const hits = findPlaces(sentence, places)
  for (const hit of hits) {
    const before = between(hit.start - 3, hit.start), after = between(hit.end, hit.end + 2)
    if (/\b(via|through)$/.test(before)) continue
    const starts = /(from|starting)$/.test(before) || /(i m|i am|we are|im) (at|in)$/.test(before) || /^(se|inda|ninda)\b/.test(after)
      || (/^(\S+ )?to\b/.test(after) && !/(to|at)$/.test(before)) || /^and (want|need)/.test(after)
    if (starts) { from = hit; continue }
    // "Majestic and then Indiranagar" are two trips; "Whitefield, no sorry, Majestic" is one: the last one counts.
    if (to && /\b(then|after that|afterwards)\b/.test(between(to.end, hit.start))) maybe = [to, hit]
    to = hit
  }
  if (maybe.length > 0) to = undefined

  const { fromText, toText, time, ...rest } = said
  const named = new Set(hits.flatMap((hit) => hit.said.split(" ")))
  const saysMore = (text: string | undefined) => Boolean(text) && wordsOf(text!).some((word) => word.length > 2 && !COMMON.has(word) && !named.has(word))
  const arrive = time ? ARRIVE.exec(sentence) : null
  const arriveBy = arrive && !/^(leave|leaving|start|starting|go|going)\s/i.test(arrive[1] ?? "") ? time : undefined
  return {
    ...rest,
    ...(saysMore(fromText) ? { fromText } : {}), ...(saysMore(toText) && maybe.length === 0 ? { toText } : {}),
    ...(arriveBy ? { arriveBy } : time ? { time } : {}),
    ...(from ? { from } : {}), ...(to ? { to } : {}), maybe,
    sure: [from, to].every((hit) => !hit || hit.score >= SURE),
  }
}

/** Reads what was said; of the browser's guesses, the first one in which the most places are found. */
export function readTrip(sentences: string[], now: Date, places: PlaceName[]): ReadTrip {
  const found = (trip: ReadTrip) => (trip.to || trip.maybe.length > 0 ? 2 : 0) + (trip.from ? 1 : 0)
  return sentences.map((sentence) => readOne(sentence, now, places)).reduce((best, trip) => (found(trip) > found(best) ? trip : best))
}
