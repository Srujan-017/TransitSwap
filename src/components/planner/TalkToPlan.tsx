import { useId, useRef, useState } from "react"
import { MessageCircle, Mic, MicOff } from "lucide-react"
import { useVoiceInput } from "../../hooks/useVoiceInput"
import type { TextKey } from "../../i18n/en"
import { useT } from "../../i18n/I18nProvider"
import { mapService } from "../../services/mapService"
import type { GeoLocation } from "../../types/map"
import { parseTripRequest, type SpokenProfile, type TripRequest } from "../../voice/parseTripRequest"
import Button from "../ui/Button"
import type { Companion } from "./TravellersPicker"

export interface SpokenTrip { origin?: GeoLocation; destination: GeoLocation; companions: Companion[]; profile?: SpokenProfile; date?: string; time?: string }

interface Props {
  /** Where the form starts now: used when the rider names only where to go. */
  origin: GeoLocation | null
  onFill: (trip: SpokenTrip) => void
}

/** Around Bengaluru and its metro and bus lines; a name found only elsewhere in India is not a match. */
const inBengaluru = (p: GeoLocation) => p.latitude > 12.6 && p.latitude < 13.35 && p.longitude > 77.3 && p.longitude < 77.95
const samePlace = (a: GeoLocation | null | undefined, b: GeoLocation) => Boolean(a) && Math.abs(a!.latitude - b.latitude) < 0.001 && Math.abs(a!.longitude - b.longitude) < 0.001

type State = { kind: "idle" } | { kind: "finding" } | { kind: "message"; text: string } | { kind: "understood"; trip: SpokenTrip }

/**
 * "Take me to Majestic with my grandmother": the whole trip in one sentence, spoken or typed, in English or Kannada. Fixed
 * rules read it on the phone (voice/parseTripRequest.ts); the rider sees what was understood, and only their tap changes the form.
 */
export default function TalkToPlan({ origin, onFill }: Props) {
  const { t, language } = useT()
  const [text, setText] = useState("")
  const [state, setState] = useState<State>({ kind: "idle" })
  const boxId = useId()
  const latest = useRef(0)

  const read = async (sentence: string) => {
    const turn = ++latest.current
    const show = (next: State) => { if (turn === latest.current) setState(next) }
    const said: TripRequest = parseTripRequest(sentence, new Date())
    if (!said.toText) return show({ kind: "message", text: t("talk.noPlace") })
    show({ kind: "finding" })
    try {
      const find = async (name: string) => (await mapService.search(name)).find(inBengaluru)
      const [destination, start] = await Promise.all([find(said.toText), said.fromText ? find(said.fromText) : undefined])
      if (!destination) return show({ kind: "message", text: t("talk.unknown", { place: said.toText }) })
      if (said.fromText && !start) return show({ kind: "message", text: t("talk.unknown", { place: said.fromText }) })
      if (samePlace(start ?? origin, destination)) return show({ kind: "message", text: t("talk.same") })
      const { companions, profile, date, time } = said
      show({ kind: "understood", trip: { ...(start ? { origin: start } : {}), destination, companions, ...(profile ? { profile } : {}), ...(date ? { date } : {}), ...(time ? { time } : {}) } })
    } catch {
      show({ kind: "message", text: t("talk.offline") })
    }
  }

  const voice = useVoiceInput(language === "kn" ? "kn-IN" : "en-IN", (heard) => { setText(heard); void read(heard) })
  const listening = voice.state === "listening"
  const trip = state.kind === "understood" ? state.trip : null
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
        {trip && (
          <div role="group" aria-labelledby={`${boxId}-heard`} className="space-y-2 rounded-control border border-brand-200 bg-brand-50 p-3 text-sm text-navy-900">
            <p id={`${boxId}-heard`} className="font-semibold">{t("talk.understood")}</p>
            <ul className="space-y-0.5">
              {trip.origin && <li>{t("talk.from", { place: trip.origin.name })}</li>}
              <li>{t("talk.to", { place: trip.destination.name })}</li>
              {trip.companions.length > 0 && <li>{t("talk.with", { people: trip.companions.map((c) => `${c.count} ${t(`with.${c.profile}` as TextKey)}`).join(", ") })}</li>}
              {trip.profile && <li>{t("talk.profile", { profile: t(`profile.${trip.profile}` as TextKey) })}</li>}
              {trip.date && <li>{trip.time ? t("talk.at", { date: dayText(trip.date), time: timeText(trip.time) }) : t("talk.on", { date: dayText(trip.date) })}</li>}
            </ul>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="button" size="sm" className="min-h-11" onClick={() => { onFill(trip); setText(""); setState({ kind: "message", text: t("talk.filled") }) }}>{t("talk.fill")}</Button>
              <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setState({ kind: "idle" })}>{t("talk.no")}</Button>
            </div>
          </div>
        )}
      </div>
    </details>
  )
}
