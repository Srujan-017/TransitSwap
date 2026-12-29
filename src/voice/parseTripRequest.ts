import { MAX_PEOPLE, type Companion } from "../components/planner/TravellersPicker"
import type { AccessibilityProfile } from "../types"

export type SpokenProfile = AccessibilityProfile | "fastest" | "cheapest" | "comfort"

export interface TripRequest {
  toText?: string
  fromText?: string
  companions: Companion[]
  profile?: SpokenProfile
  /** "YYYY-MM-DD" and "HH:MM", as the form keeps them. */
  date?: string
  time?: string
}

/**
 * Reads one spoken or typed sentence ("From Silk Board to Majestic at 9 am tomorrow", "ಅಜ್ಜಿ ಜೊತೆ ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ ಹೋಗಬೇಕು") with
 * fixed rules, on the device: no AI service, nothing sent anywhere. What it cannot read it leaves out, and the rider confirms
 * the result before the form changes. Place names are returned as said; the place search finds them.
 */
export function parseTripRequest(text: string, now: Date): TripRequest {
  const clean = text.normalize("NFC").replace(/[೦-೯]/g, (d) => String(d.charCodeAt(0) - 0x0ce6)).replace(/[’`]/g, "'")
  return /[ಀ-೿]/.test(clean) ? readKannada(clean, now) : readEnglish(clean, now)
}

const pad = (n: number) => String(n).padStart(2, "0")
const dayOf = (now: Date, ahead: number) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

type Half = "am" | "pm" | undefined
/** 24-hour "HH:MM"; without am or pm, 1 to 6 means the afternoon. Nothing for a time that does not exist. */
function clockTime(hour: number, minute: number, half: Half): string | undefined {
  if (minute > 59 || hour > 23 || (half && (hour < 1 || (hour > 12 && half === "am")))) return undefined
  const h = hour > 12 ? hour : half === "pm" ? (hour % 12) + 12 : half === "am" ? hour % 12 : hour >= 1 && hour <= 6 ? hour + 12 : hour
  return `${pad(h)}:${pad(minute)}`
}

/** A time without a day means the next time the clock shows it. */
function when(now: Date, daysAhead: number | undefined, time: string | undefined): Pick<TripRequest, "date" | "time"> {
  if (daysAhead === undefined && !time) return {}
  const passed = time !== undefined && time <= `${pad(now.getHours())}:${pad(now.getMinutes())}`
  return { date: dayOf(now, daysAhead ?? (passed ? 1 : 0)), ...(time ? { time } : {}) }
}

/** Adds up companions of the same kind, up to a group of six with the rider. */
function group(found: Companion[]): Companion[] {
  const out: Companion[] = []
  let room = MAX_PEOPLE - 1
  for (const { profile, count } of found) {
    const n = Math.min(count, room)
    if (n <= 0) break
    room -= n
    const same = out.find((c) => c.profile === profile)
    if (same) same.count += n
    else out.push({ profile, count: n })
  }
  return out
}

function result(fromText: string | undefined, toText: string | undefined, companions: Companion[], profile: SpokenProfile | undefined, at: Pick<TripRequest, "date" | "time">): TripRequest {
  const tidy = (s: string | undefined) => s?.replace(/[.,!?;]+/g, " ").replace(/\s+/g, " ").trim() || undefined
  const from = tidy(fromText), to = tidy(toText)
  return { ...(to ? { toText: to } : {}), ...(from ? { fromText: from } : {}), companions: group(companions), ...(profile ? { profile } : {}), ...at }
}

// ── English ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const NUMBER: Record<string, number> = { a: 1, an: 1, my: 1, our: 1, one: 1, two: 2, three: 3, four: 4, five: 5 }
/** The first that fits a person wins: "friend who uses a wheelchair" is a wheelchair user, "old father" a senior. */
const PEOPLE: Array<[RegExp, string]> = [
  [/wheel ?chair/, "wheelchair"],
  [/pregnant|expecting/, "pregnant"],
  [/\b(one|two|three|[123])[ -]years?[ -]old|months?[ -]old|new ?born/, "stroller"],
  [/grand ?(mother|father|ma|pa|parents?)|grann(y|ies)|elderly|senior|old (mother|father|parents?|man|woman|people|lady)/, "senior"],
  [/bab(y|ies)|infant|toddler|stroller|pram/, "stroller"],
  [/friends?|wife|husband|mother|father|mom|mum|dad|parents?|brothers?|sisters?|kids?|child(?:ren)?|sons?|daughters?|colleagues?|people|adults?|cousins?|uncle|aunt/, "standard"],
]

function englishCompanions(phrase: string): Companion[] {
  return phrase.split(/\s*(?:,|\band\b|&)\s*/).flatMap((part) => {
    const kind = PEOPLE.find(([words]) => words.test(part))
    if (!kind) return []
    const said = part.replace(/\b\w+[ -](years?|months?)[ -]old/, "").match(/\b(\d+|a|an|my|our|one|two|three|four|five)\b/)?.[1] ?? "a"
    const both = /parents\b/.test(part) ? 2 : 1
    return [{ profile: kind[1], count: Math.max(both, NUMBER[said] ?? Number(said)) }]
  })
}

const HOURS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"]
const HOUR_WORD = `(\\d{1,2}|${HOURS.join("|")})`
const hourOf = (said: string) => HOURS.indexOf(said.toLowerCase()) + 1 || Number(said)
/** "Half past five", "quarter to nine", "at six thirty", "ten o'clock": as digits. */
const timesInDigits = (text: string) => text
  .replace(new RegExp(`\\bhalf past ${HOUR_WORD}\\b`, "gi"), (_, h: string) => `at ${hourOf(h)}:30`)
  .replace(new RegExp(`\\bquarter past ${HOUR_WORD}\\b`, "gi"), (_, h: string) => `at ${hourOf(h)}:15`)
  .replace(new RegExp(`\\bquarter to ${HOUR_WORD}\\b`, "gi"), (_, h: string) => `at ${hourOf(h) === 1 ? 12 : hourOf(h) - 1}:45`)
  .replace(new RegExp(`\\b(at|by|around|before) (${HOURS.join("|")})( thirty)?\\b`, "gi"), (_, word: string, h: string, half?: string) => `${word} ${hourOf(h)}${half ? ":30" : ""}`)
  .replace(new RegExp(`\\b(${HOURS.join("|")})(?= ?(o'?clock|am|pm|a\\.m|p\\.m)\\b)`, "gi"), (h) => String(hourOf(h)))

/** What riders say instead of the name of a profile. */
const NEEDS: Array<[RegExp, SpokenProfile]> = [
  [/\b(leg|foot|ankle|knee|hip)s?\s+(is |are )?(broken|fractured|injured|hurt|hurting|paining|sprained)\b|\b(broken|fractured|injured|sprained)\s+(leg|foot|ankle|knee|hip)\b|\b(can't|cannot|can not|unable to)\s+walk( much| far| long)?\b|\b(on )?crutches\b/i, "reduced_mobility"],
  [/\b(two|three|four|\d|many|big|heavy|large)\s+(big |heavy |large )?(bags?|suitcases?|luggage|baggage)\b/i, "luggage"],
  [/\b(getting|running|am|are|i'm) late\b|\b(in a )?hurry\b|\burgent(ly)?\b|\bas soon as possible\b|\bquickly\b/i, "fastest"],
  [/\b(don't|do not|dont) (want|like|wish) to (spend|pay)( too)?( much| a lot| more)?\b|\b(low budget|less money|save money)\b/i, "cheapest"],
  [/\b(don't|do not|dont) (want|like)( a| any| the| too much)? crowds?(ed)?\b|\bavoid( the)? crowds?\b|\b(no|without) crowds?\b|\bnot crowded\b/i, "comfort"],
]

function readEnglish(text: string, now: Date): TripRequest {
  let rest = ` ${timesInDigits(text)} `
  const take = (pattern: RegExp): RegExpMatchArray | null => {
    const match = rest.match(pattern)
    if (match) rest = rest.replace(pattern, " ; ")
    return match
  }

  // When
  const dayAfter = take(/\b(the )?day after tomorrow\b/i)
  const tomorrow = !dayAfter && take(/\btomorrow\b/i)
  const today = !dayAfter && !tomorrow && take(/\b(today|tonight|now)\b/i)
  const clock = take(/\b(?:(?:at|by|around|before|leaving|leave)\s+)+(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\b\.?|p\.?m\b\.?|o'?clock\b)?/i) ?? take(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\b\.?|p\.?m\b\.?|o'?clock\b)/i)
  const part = take(/\b(?:in the |this )?(morning|afternoon|evening|night)\b/i)?.[1].toLowerCase()
  const said = clock?.[3]?.toLowerCase()
  const half: Half = said?.startsWith("a") ? "am" : said?.startsWith("p") ? "pm" : part === "morning" ? "am" : part ? "pm" : undefined
  const time = clock ? clockTime(Number(clock[1]), Number(clock[2] ?? 0), half) : undefined
  let at = when(now, dayAfter ? 2 : tomorrow ? 1 : today && !/now/i.test(today[0]) ? 0 : undefined, time)
  const soon = take(/\b(?:in|after)\s+(half an|an?|one|two|three|\d{1,3})\s+(minutes?|mins?|hours?|hrs?)\b/i)
  if (soon) {
    const many = /half/i.test(soon[1]) ? 0.5 : (NUMBER[soon[1].toLowerCase()] ?? Number(soon[1]))
    const then = new Date(now.getTime() + many * (/^h/i.test(soon[2]) ? 60 : 1) * 60_000)
    at = { date: dayOf(then, 0), time: `${pad(then.getHours())}:${pad(then.getMinutes())}` }
  }

  // Who: the rider's own needs first, then "with ..."
  let profile: SpokenProfile | undefined
  if (take(/\b(i am|i'm|i use|i have|i need|in|using|on)\s+(in\s+|on\s+)?(a |my )?wheel ?chair\b( user\b)?/i)) profile = "wheelchair"
  else if (take(/\b(i am|i'm)\s+pregnant\b/i)) profile = "pregnant"
  else if (take(/\b(i am|i'm)\s+(a |an )?(senior|elderly|old)\b( citizen\b| person\b)?/i)) profile = "senior"
  else if (take(/\b(with|have|carrying)\s+(?:\w+\s+){0,2}?(luggage|bags|suitcases?|baggage)\b/i)) profile = "luggage"
  const family: Companion[] = []
  const age = take(/\bmy (?:\w+ ){1,2}is (\d{2})\b(?: years?(?: old)?)?/i)
  if (age && Number(age[1]) >= 60) family.push({ profile: "senior", count: 1 })
  if (take(/\bmy \w+ is (expecting|pregnant)\b/i)) family.push({ profile: "pregnant", count: 1 })
  // "Me and my friend want to ...", "my wife and I are ..."
  const together = take(/\bme and (my (?:\w+ ){0,3}?\w+)(?=\s(?:want|need|are|have|would|will|wish|to|from)\b)/i) ?? take(/\b(my (?:\w+ ){0,2}?\w+) and (?:i|me)\b/i)
  if (together) family.push(...englishCompanions(together[1].toLowerCase()))
  profile ??= NEEDS.find(([words]) => take(words))?.[1]
  const withWho = take(/\bwith\s+(.*?)(?=\s(?:to|from)\s|\s;|[.?!]|$)/i)
  const companions = [...family, ...(withWho ? englishCompanions(withWho[1].toLowerCase()) : [])]
  if (!profile) {
    if (take(/\b(cheapest|cheap|lowest (fare|cost)|least expensive)\b/i)) profile = "cheapest"
    else if (take(/\b(fastest|quickest|fast|quick)\b/i)) profile = "fastest"
    else if (take(/\b(most comfortable|comfortable|least crowded|less crowded)\b/i)) profile = "comfort"
  }

  // Where: once the words around it are gone, "from A to B", "to B from A", "A to B" or "to B" is left.
  rest = rest
    .replace(/\b(i|we)(?:'d)?\s+(want|need|have|would like|like|wish)\s+to\b/gi, " ")
    .replace(/\b(how|can|could|do|does|should|i|we|you|me|us|please|take|bring|show|find|give|plan|want|need|trip|journey|route|way|bus|metro|ride|the|a|is|there|travel|travelling|going|get|getting|leave|leaving|hello|hi|hey)\b/gi, " ")
    .replace(/\bgo(?=\s+to\b)|\bgo\b(?=\s*$)/gi, " ")
    .replace(/\b(go|reach|visit)\b/gi, " to ")
    .replace(/\bto(\s+to)+\b/gi, "to")
  const words = rest.replace(/[;,.?!]+/g, " ; ").split(/\s+/).filter(Boolean)
  const after = (marker: string): string | undefined => {
    const start = words.findIndex((w) => w.toLowerCase() === marker)
    if (start < 0) return undefined
    const end = words.findIndex((w, i) => i > start && /^(from|to|;)$/i.test(w))
    return words.slice(start + 1, end < 0 ? undefined : end).join(" ")
  }
  const toText = after("to")
  let fromText = after("from")
  if (fromText === undefined && toText) {
    const before = words.slice(0, words.findIndex((w) => w.toLowerCase() === "to")).join(" ").split(";").pop()?.trim()
    if (before) fromText = before
  }
  return result(fromText, toText, companions, profile, at)
}

// ── Kannada: the place carries its ending, "…ನಿಂದ" (from) or "…ಗೆ / …ಕ್ಕೆ" (to) ──────────────────────────────────────────────
const KANNADA_PEOPLE: Array<[RegExp, string]> = [
  [/ವೀಲ್.?.?ಚೇರ್|ಗಾಲಿಕುರ್ಚಿ/, "wheelchair"],
  [/ಗರ್ಭಿಣಿ/, "pregnant"],
  [/ಅಜ್ಜ|ತಾತ|ಹಿರಿಯ|ವಯಸ್ಸಾದ/, "senior"],
  [/ಮಗು|ಪಾಪು/, "stroller"],
  [/ಸ್ನೇಹಿತ|ಗೆಳೆಯ|ಗೆಳತಿ|ಅಮ್ಮ|ತಾಯಿ|ಅಪ್ಪ|ತಂದೆ|ಹೆಂಡತಿ|ಗಂಡ|ಅಣ್ಣ|ತಮ್ಮ|ಅಕ್ಕ|ತಂಗಿ|ಮಗ/, "standard"],
]
const KANNADA_NUMBER: Array<[RegExp, number]> = [[/ಇಬ್ಬರು|ಎರಡು/, 2], [/ಮೂವರು|ಮೂರು/, 3], [/ನಾಲ್ವರು|ನಾಲ್ಕು/, 4]]

function readKannada(text: string, now: Date): TripRequest {
  let rest = ` ${text.replace(/[,.?!;]+/g, " ")} `
  const take = (pattern: RegExp): RegExpMatchArray | null => {
    const match = rest.match(pattern)
    if (match) rest = rest.replace(pattern, " ")
    return match
  }

  const daysAhead = take(/ನಾಡಿದ್ದು/) ? 2 : take(/ನಾಳೆ/) ? 1 : take(/ಇವತ್ತು|ಇಂದು/) ? 0 : undefined
  const part = take(/ಬೆಳ[ಿಗ]+್ಗೆ|ಮುಂಜಾನೆ|ಮಧ್ಯಾಹ್ನ|ಸಂಜೆ|ಸಾಯಂಕಾಲ|ರಾತ್ರಿ/)?.[0]
  const clock = take(/(\d{1,2})(?:[:.](\d{2}))?\s*ಗಂಟೆ(?:ಗೆ|ಯ ಹೊತ್ತಿಗೆ)?/) ?? take(/(\d{1,2}):(\d{2})(?:\S*ಗೆ|\S*ಕ್ಕೆ)?/)
  const half: Half = !part ? undefined : /^ಬೆಳ|ಮುಂಜಾನೆ/.test(part) ? "am" : "pm"
  const time = clock ? clockTime(Number(clock[1]), Number(clock[2] ?? 0), half) : undefined
  const at = when(now, daysAhead, time)

  // "my grandmother with": everything from the start, or from the last place, up to ಜೊತೆ.
  const together = take(/((?:\S+\s+){1,6}?)(ಜೊತೆ|ಜತೆ)(ಗೆ|ಯಲ್ಲಿ|ಯಾಗಿ)?(?=\s)/)
  const beside = (together?.[1] ?? "").split(/\s+/).filter(Boolean)
  const lastPlace = beside.reduce((last, w, i) => (/(ನಿಂದ|ಿಂದ|ಗೆ|ಕ್ಕೆ)$/.test(w) && w !== "ನನಗೆ" ? i : last), -1)
  const companions = beside.slice(lastPlace + 1).join(" ").split(/\s*ಮತ್ತು\s*/).flatMap((who) => {
    const kind = KANNADA_PEOPLE.find(([words]) => words.test(who))
    return kind ? [{ profile: kind[1], count: KANNADA_NUMBER.find(([word]) => word.test(who))?.[1] ?? Number(who.match(/\d+/)?.[0] ?? 1) }] : []
  })
  rest = ` ${beside.slice(0, lastPlace + 1).join(" ")} ${rest} `

  let profile: SpokenProfile | undefined
  if (take(/(ವೀಲ್.?.?ಚೇರ್|ಗಾಲಿಕುರ್ಚಿ)\S*(\s+ಬಳಸು\S*|\s+ಬಳಕೆದಾರ\S*)?/)) profile = "wheelchair"
  else if (take(/ಗರ್ಭಿಣಿ\S*/)) profile = "pregnant"
  else if (take(/(ಕಡಿಮೆ|ಕಮ್ಮಿ)\s+(ಖರ್ಚ|ದರ|ಹಣ|ದುಡ್|ವೆಚ್ಚ)\S*|ಅಗ್ಗ\S*/)) profile = "cheapest"
  else if (take(/(ಬೇಗ|ವೇಗ|ಶೀಘ್ರ)\S*/)) profile = "fastest"

  let toText: string | undefined, fromText: string | undefined, said: string[] = []
  for (const word of rest.split(/\s+/).filter((w) => w && !/^(ನನಗೆ|ನಮಗೆ|ನಾನು|ನಾವು|ನನ್ನ|ನನ್ನನ್ನು|ದಯವಿಟ್ಟು|ಹೇಗೆ|ಒಳಗೆ|ಕಡೆಗೆ)$/.test(w))) {
    const from = word.match(/^(.+?)[\u200c\u200d]*(ನಿಂದ|ಯಿಂದ|ದಿಂದ|ಇಂದ)$/)
    const to = word.match(/^(.+?)[\u200c\u200d]*(ಕ್ಕೆ|ಗೆ)$/)
    if (from && !fromText) { fromText = [...said, from[1]].join(" "); said = [] }
    else if (to && !toText) { toText = [...said, to[1]].join(" "); said = [] }
    else said.push(word)
  }
  return result(fromText, toText, companions, profile, at)
}
