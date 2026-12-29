import { useEffect, useId, useRef, useState } from "react"
import { MessageCircle, Mic, MicOff } from "lucide-react"
import { useVoiceInput } from "../../hooks/useVoiceInput"
import type { TextKey } from "../../i18n/en"
import { useT } from "../../i18n/I18nProvider"
import { mapService } from "../../services/mapService"
import type { GeoLocation } from "../../types/map"
import type { SpokenProfile } from "../../voice/parseTripRequest"
import { PLACES, soundsLike, SURE, type PlaceHit } from "../../voice/placeNames"
import { readTrip, type ReadTrip } from "../../voice/readTrip"
import Button from "../ui/Button"
import type { Companion } from "./TravellersPicker"

export interface SpokenTrip { origin?: GeoLocation; destination: GeoLocation; companions: Companion[]; profile?: SpokenProfile; date?: string; time?: string }

interface Props {
  /** Where the form starts now: used when the rider names only where to go. */
  origin: GeoLocation | null
  /** `searchNow`: "Find routes" was tapped, not only "Fill the form". */
  onFill: (trip: SpokenTrip, searchNow?: boolean) => void
}

/** Around Bengaluru and its metro and bus lines; a name found only elsewhere in India is not a match. */
const inBengaluru = (p: GeoLocation) => p.latitude > 12.6 && p.latitude < 13.35 && p.longitude > 77.3 && p.longitude < 77.95
const samePlace = (a: GeoLocation | null | undefined, b: GeoLocation) => Boolean(a) && Math.abs(a!.latitude - b.latitude) < 0.001 && Math.abs(a!.longitude - b.longitude) < 0.001

/** A place from the phone's list, or one the server's search found (`place`). */
type Found = PlaceHit & { place?: GeoLocation }
const toPlace = ({ name, latitude, longitude, place }: Found): GeoLocation => place ?? { name, address: `${name}, Bengaluru, Karnataka, India`, latitude, longitude }

type State =
  | { kind: "idle" } | { kind: "finding" } | { kind: "message"; text: string } | { kind: "understood"; trip: SpokenTrip; arriveBy?: string }
  | { kind: "choose"; question: string; options: PlaceHit[]; pick: (hit: PlaceHit) => void }

/**
 * "Take me to Majestic with my grandmother": the whole trip in one sentence, spoken or typed, in English or Kannada. Fixed
 * rules read it on the phone (voice/readTrip.ts) and find places by their sound, so "magestic" is Majestic; a name that is only
 * close is asked about. The rider sees what was understood, and only their tap changes the form.
 */
export default function TalkToPlan({ origin, onFill }: Props) {
  const { t, language } = useT()
  const [text, setText] = useState("")
  const [state, setState] = useState<State>({ kind: "idle" })
  const boxId = useId()
  const latest = useRef(0)
  // On a phone the answer would open behind the page's "Find Routes" bar: bring it to the middle of the panel around it.
  // Only that panel moves (scrollIntoView would move the whole page too).
  const answer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = answer.current
    let panel = box?.parentElement
    while (panel && !(panel.scrollHeight > panel.clientHeight && /auto|scroll/.test(getComputedStyle(panel).overflowY))) panel = panel.parentElement
    if (!box || !panel || panel === document.documentElement) return
    const at = box.getBoundingClientRect(), around = panel.getBoundingClientRect()
    panel.scrollTop += at.top + at.height / 2 - (around.top + around.height / 2)
  }, [state])
  /** "From Silk Board" was said first; the next sentence says where to. */
  const start = useRef<Found | undefined>(undefined)

  const settle = async (said: ReadTrip, show: (next: State) => void): Promise<void> => {
    const message = (text: string) => show({ kind: "message", text })
    const ask = (question: string, options: PlaceHit[], answered: (hit: PlaceHit) => ReadTrip) =>
      show({ kind: "choose", question, options, pick: (hit) => void settle(answered({ ...hit, score: 1 }), show) })
    if (said.maybe.length > 0) return ask(t("talk.whichFirst"), said.maybe, (hit) => ({ ...said, maybe: [], to: hit }))

    let from: Found | undefined = said.from, to: Found | undefined = said.to
    const { fromText, toText, companions, profile, date, time, arriveBy } = said
    if (fromText || toText) {
      // More than a place on the phone's list: the server's search is asked first, and that place is used when it finds nothing.
      show({ kind: "finding" })
      let offline = false
      const find = async (text: string | undefined, known: Found | undefined): Promise<Found | undefined> => {
        if (!text) return known
        try {
          const place = (await mapService.search(text)).find(inBengaluru)
          return place ? { ...place, place, id: place.name, start: 0, end: 0, score: 1, said: text } : known
        } catch {
          offline = true
          return known
        }
      }
      ;[from, to] = await Promise.all([find(fromText, from), find(toText, to)])
      const unknown = toText && !to ? toText : fromText && !from ? fromText : undefined
      if (unknown) return message(offline ? t("talk.offline") : t("talk.unknown", { place: unknown }))
    }

    const known = { ...said, from, to, fromText: undefined, toText: undefined }
    if (from && from.score < SURE) return ask(t("talk.didYouMean"), soundsLike(from.said, PLACES), (hit) => ({ ...known, from: hit }))
    if (to && to.score < SURE) return ask(t("talk.didYouMean"), soundsLike(to.said, PLACES), (hit) => ({ ...known, to: hit }))
    if (!to) {
      if (!from) return message(t("talk.noPlace"))
      start.current = from
      return message(t("talk.needEnd", { place: from.name }))
    }

    const begin = from ?? start.current
    const destination = toPlace(to), startsAt = begin && toPlace(begin)
    if (samePlace(startsAt ?? origin, destination)) return message(t("talk.same"))
    start.current = undefined
    const trip: SpokenTrip = { ...(startsAt ? { origin: startsAt } : {}), destination, companions, ...(profile ? { profile } : {}), ...(date && !arriveBy ? { date } : {}), ...(time ? { time } : {}) }
    show({ kind: "understood", trip, ...(arriveBy ? { arriveBy: `${timeText(arriveBy)}${date ? `, ${dayText(date)}` : ""}` } : {}) })
  }

  /** The sentence, and for speech the browser's other guesses at it. */
  const read = async (...guesses: string[]) => {
    const turn = ++latest.current
    await settle(readTrip(guesses, new Date(), PLACES), (next) => { if (turn === latest.current) setState(next) })
  }

  const voice = useVoiceInput(language === "kn" ? "kn-IN" : "en-IN", (heard, others) => { setText(heard); void read(heard, ...others) })
  const listening = voice.state === "listening"
  const trip = state.kind === "understood" ? state.trip : null
  const arriveBy = state.kind === "understood" ? state.arriveBy : undefined
  const canSearch = Boolean(trip?.origin ?? origin) && !arriveBy
  const fill = (searchNow: boolean) => {
    if (!trip) return
    if (searchNow) onFill(trip, true)
    else onFill(trip)
    setText("")
    setState(searchNow ? { kind: "idle" } : { kind: "message", text: t("talk.filled") })
  }
  const locale = language === "kn" ? "kn-IN" : "en-IN"
  const dayText = (date: string) => new Date(`${date}T12:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })
  const timeText = (time: string) => new Date(`2026-01-01T${time}`).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).toUpperCase()
  const spoken = voice.state === "unheard" ? t("voice.unheard") : voice.state === "error" ? t("voice.error") : ""

  return (
    <details className="group rounded-panel border border-navy-200 bg-white px-3.5 py-2" open>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-navy-800">
        <MessageCircle className="h-4 w-4 text-brand-600" aria-hidden="true" /> {t("talk.title")}
      </summary>
      <div className="space-y-2.5 pb-1.5">
        <div className="flex items-center gap-2">
          <label htmlFor={boxId} className="sr-only">{t("talk.label")}</label>
          <input
            id={boxId}
            type="text"
            autoComplete="off"
            maxLength={200}
            value={text}
            onChange={(e) => { setText(e.target.value); latest.current++; setState({ kind: "idle" }) }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void read(text) } }}
            aria-describedby={`${boxId}-hint`}
            className="min-h-11 w-full min-w-0 rounded-control border border-navy-200 bg-white px-3 text-sm text-navy-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"
          />
          {voice.supported && (
            <button
              type="button"
              onClick={listening ? voice.stop : voice.start}
              aria-pressed={listening}
              aria-label={listening ? t("voice.stop") : t("talk.speak")}
              className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full transition-colors ${listening ? "animate-pulse bg-red-50 text-danger motion-reduce:animate-none" : "bg-brand-600 text-white hover:bg-brand-700"}`}
            >
              {voice.state === "error" ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
            </button>
          )}
          <Button type="button" variant="outline" size="sm" className="min-h-11 flex-shrink-0" onClick={() => void read(text)}>{t("talk.read")}</Button>
        </div>
        <p id={`${boxId}-hint`} className="text-xs text-navy-600">{t("talk.hint")}</p>
        <p role="status" className="text-sm text-navy-800 empty:hidden">
          {listening ? t("voice.listening") : state.kind === "finding" ? t("talk.finding") : state.kind === "message" ? state.text : state.kind === "idle" ? spoken : ""}
        </p>
        {state.kind === "choose" && (
          <div ref={answer} role="group" aria-labelledby={`${boxId}-ask`} className="space-y-2 rounded-control border border-brand-200 bg-brand-50 p-3 text-sm text-navy-900">
            <p id={`${boxId}-ask`} className="font-semibold">{state.question}</p>
            <div className="flex flex-wrap gap-2">
              {state.options.map((hit) => <Button key={hit.id} type="button" size="sm" className="min-h-11" onClick={() => state.pick(hit)}>{hit.name}</Button>)}
              <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setState({ kind: "idle" })}>{t("talk.none")}</Button>
            </div>
          </div>
        )}
        {trip && (
          <div ref={answer} role="group" aria-labelledby={`${boxId}-heard`} className="space-y-2 rounded-control border border-brand-200 bg-brand-50 p-3 text-sm text-navy-900">
            <p id={`${boxId}-heard`} className="font-semibold">{t("talk.understood")}</p>
            <ul className="space-y-0.5">
              {trip.origin && <li>{t("talk.from", { place: trip.origin.name })}</li>}
              <li>{t("talk.to", { place: trip.destination.name })}</li>
              {trip.companions.length > 0 && <li>{t("talk.with", { people: trip.companions.map((c) => `${c.count} ${t(`with.${c.profile}` as TextKey)}`).join(", ") })}</li>}
              {trip.profile && <li>{t("talk.profile", { profile: t(`profile.${trip.profile}` as TextKey) })}</li>}
              {trip.date && <li>{trip.time ? t("talk.at", { date: dayText(trip.date), time: timeText(trip.time) }) : t("talk.on", { date: dayText(trip.date) })}</li>}
            </ul>
            {arriveBy && <p>{t("talk.arriveBy", { time: arriveBy })}</p>}
            {!trip.origin && !origin && <p>{t("talk.needStart")}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              {canSearch && <Button type="button" size="sm" className="min-h-11" onClick={() => fill(true)}>{t("talk.search")}</Button>}
              <Button type="button" variant={canSearch ? "outline" : "primary"} size="sm" className="min-h-11" onClick={() => fill(false)}>{t("talk.fill")}</Button>
              <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setState({ kind: "idle" })}>{t("talk.no")}</Button>
            </div>
          </div>
        )}
      </div>
    </details>
  )
}
