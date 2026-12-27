import { useState } from "react"
import { ExternalLink } from "lucide-react"
import OutboxNotice from "../components/field/OutboxNotice"
import Button from "../components/ui/Button"
import Card from "../components/ui/Card"
import PageHeader from "../components/ui/PageHeader"
import { useAuthContext } from "../context/AuthContext"
import surveyStops from "../data/surveyStops.json"
import { newClientId, useOutbox } from "../hooks/useOutbox"
import { useStored } from "../hooks/useStored"
import { fieldService } from "../services/fieldService"
import { SURVEY_QUESTIONS, type StopSurvey, type SurveyAnswer, type SurveyQuestion } from "../types/field"
import { shrinkPhoto } from "../utils/photo"

/**
 * For the team: what is really at a bus stop (upgrade plan, task 8). Our bus stops' accessibility values were made up; an
 * approved survey replaces them. The half-filled form and unsent surveys stay on the phone.
 */
interface Draft { stopId: string; answers: Partial<Record<SurveyQuestion, SurveyAnswer>>; notes: string; photo?: string }
const EMPTY: Draft = { stopId: "", answers: {}, notes: "" }
const CHOICES: Array<{ value: SurveyAnswer; label: string }> = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }, { value: "unsure", label: "Not sure" }]
const FIRST = surveyStops.filter((stop) => stop.first)
const OTHERS = surveyStops.filter((stop) => !stop.first).sort((a, b) => a.name.localeCompare(b.name))
const FIELD = "w-full rounded-control border border-navy-200 bg-white px-3 py-2.5 text-sm text-navy-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"

export default function StopSurveyPage() {
  const { user } = useAuthContext()
  const owner = user?._id ?? user?.id ?? "me"
  const { value: draft, set: setDraft, kept } = useStored<Draft>(`ts_survey:${owner}`, EMPTY)
  const [done, setDone] = useState("")
  const [photoError, setPhotoError] = useState("")
  const outbox = useOutbox<StopSurvey>(`ts_surveys_waiting:${owner}`, fieldService.saveSurvey, (survey) => {
    setDone(`Survey of ${surveyStops.find((s) => s.id === survey.stopId)?.name ?? "the stop"} saved. It is used once an admin approves it.`)
  })
  const change = (part: Partial<Draft>) => setDraft((now) => ({ ...now, ...part }))
  const stop = surveyStops.find((s) => s.id === draft.stopId)
  const complete = stop !== undefined && SURVEY_QUESTIONS.every(({ id }) => draft.answers[id])

  async function choosePhoto(file: File | undefined) {
    if (!file) return
    setPhotoError("")
    try {
      change({ photo: await shrinkPhoto(file) })
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "This photo could not be used.")
    }
  }

  function save() {
    if (!complete) return
    setDone("")
    outbox.add({
      clientId: newClientId("survey"), stopId: draft.stopId, answers: draft.answers as StopSurvey["answers"], notes: draft.notes.trim(),
      surveyedAt: new Date().toISOString(), ...(draft.photo ? { photo: draft.photo } : {}),
    })
    setDraft(EMPTY)
  }

  return (
    <div className="mx-auto max-w-xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader eyebrow="For the team" title="Survey a bus stop" subtitle="Answer only what you can see. If you are not sure, say so." />
      <OutboxNotice noun="survey" waiting={outbox.waiting.length} sending={outbox.sending} error={outbox.error} done={done} kept={kept && outbox.kept} onSend={outbox.sendAll} />

      <Card>
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save() }}>
          <div className="space-y-1.5">
            <label htmlFor="survey-stop" className="block text-sm font-medium text-navy-700">Which stop?</label>
            <select id="survey-stop" className={`${FIELD} min-h-11`} value={draft.stopId} onChange={(e) => change({ stopId: e.target.value })}>
              <option value="">Choose a stop</option>
              <optgroup label="Survey these first">{FIRST.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
              <optgroup label="All other stops">{OTHERS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
            </select>
            {stop && (
              <a className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-brand-700 underline" target="_blank" rel="noreferrer"
                href={`https://www.openstreetmap.org/?mlat=${stop.latitude}&mlon=${stop.longitude}#map=19/${stop.latitude}/${stop.longitude}`}>
                Check on a map that this is your side of the road <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
          </div>

          {SURVEY_QUESTIONS.map(({ id, question }) => (
            <fieldset key={id}>
              <legend className="mb-1.5 text-sm font-medium text-navy-800">{question}</legend>
              <div className="grid grid-cols-3 gap-2">
                {CHOICES.map(({ value, label }) => (
                  <label key={value} className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control border border-navy-200 px-2 text-sm text-navy-800 has-checked:border-brand-500 has-checked:bg-brand-50 has-checked:font-semibold has-focus-visible:ring-2 has-focus-visible:ring-brand-500">
                    <input type="radio" name={`survey-${id}`} value={value} checked={draft.answers[id] === value} className="accent-brand-600"
                      onChange={() => setDraft((now) => ({ ...now, answers: { ...now.answers, [id]: value } }))} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}

          <div className="space-y-1.5">
            <label htmlFor="survey-photo" className="block text-sm font-medium text-navy-700">Photo of the stop (no faces, no number plates)</label>
            <input id="survey-photo" type="file" accept="image/*" capture="environment" onChange={(e) => void choosePhoto(e.target.files?.[0])}
              className="block w-full text-sm text-navy-700 file:mr-3 file:min-h-11 file:rounded-control file:border-0 file:bg-navy-100 file:px-4 file:font-semibold file:text-navy-800" />
            {photoError && <p role="alert" className="text-sm text-danger">{photoError}</p>}
            {draft.photo && (
              <div className="space-y-2">
                <img src={draft.photo} alt="Your photo of the stop" className="max-h-60 rounded-control border border-navy-100" />
                <Button type="button" variant="ghost" onClick={() => change({ photo: undefined })}>Remove photo</Button>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="survey-notes" className="block text-sm font-medium text-navy-700">Anything else worth knowing?</label>
            <textarea id="survey-notes" rows={2} maxLength={300} className={FIELD} value={draft.notes} onChange={(e) => change({ notes: e.target.value })} />
          </div>

          <Button type="submit" size="lg" fullWidth disabled={!complete || outbox.sending}>Save this survey</Button>
          {!complete && <p className="text-xs text-navy-600">Choose the stop and answer all six questions to save.</p>}
        </form>
      </Card>
    </div>
  )
}
