import { PLACES, type PlaceHit } from "./placeNames"
import { readTrip } from "./readTrip"
import sentences from "./sentences.json"

/**
 * Sentences as people say them, with the mistakes a microphone makes. "first": used while the rules were written; "fresh": written
 * afterwards, not used to tune them; "team": said by testers (none yet). Only the tests and the Research page's numbers use this.
 */
export interface SavedSentence { set: string; text: string; from: string | null; to: string | null; profile?: string | null; companions?: string | null; date?: string | null; time?: string | null }
export const SENTENCES = sentences as SavedSentence[]
const NOW = new Date("2026-12-29T10:00:00")

/** The same places under the name they have on the app's list. */
const ON_THE_LIST: Record<string, string> = { Krishnarajapuram: "KR Puram", "J.P. Nagar": "JP Nagar", Halasuru: "Ulsoor", Sarjapura: "Sarjapur" }
const isPlace = (hit: PlaceHit | undefined, expected: string | null) => (expected ? Boolean(hit?.name.startsWith(ON_THE_LIST[expected] ?? expected)) : !hit)
export const inKannada = (sentence: SavedSentence) => /[ಀ-೿]/.test(sentence.text)

/** Were both places understood, and was everything (who, how, when) understood? */
export function understood(said: SavedSentence): { places: boolean; everything: boolean } {
  const read = readTrip([said.text], NOW, PLACES)
  // In Kannada letters the server finds the place: here only whether a start and an end were heard.
  const places = inKannada(said) ? Boolean(read.toText) === Boolean(said.to) && Boolean(read.fromText) === Boolean(said.from) : isPlace(read.from, said.from) && isPlace(read.to, said.to)
  const people = read.companions.map((c) => `${c.profile}:${c.count}`).join() || null
  const rest = (read.profile ?? null) === (said.profile ?? null) && people === (said.companions ?? null) && (read.date ?? null) === (said.date ?? null) && (read.time ?? read.arriveBy ?? null) === (said.time ?? null)
  return { places, everything: places && rest }
}

export interface TalkCount { sentences: number; placesRight: number; everythingRight: number }
export function countTalk(set: string): TalkCount | null {
  const said = SENTENCES.filter((sentence) => sentence.set === set).map(understood)
  return said.length === 0 ? null : { sentences: said.length, placesRight: said.filter((s) => s.places).length, everythingRight: said.filter((s) => s.everything).length }
}
