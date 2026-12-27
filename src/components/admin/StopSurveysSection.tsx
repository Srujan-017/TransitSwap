import { useEffect, useState } from "react"
import Button from "../ui/Button"
import Card from "../ui/Card"
import EmptyState from "../ui/EmptyState"
import Skeleton from "../ui/Skeleton"
import { fieldService } from "../../services/fieldService"
import { SURVEY_QUESTIONS, type WaitingSurvey } from "../../types/field"
import { formatDate } from "../../utils/formatters"

const SAID = { yes: "Yes", no: "No", unsure: "Not sure" } as const

/** Bus-stop surveys waiting for an admin. Approving one replaces the stop's made-up values, and routes use it at once. */
export default function StopSurveysSection() {
  const [surveys, setSurveys] = useState<WaitingSurvey[] | null>(null)
  const [photos, setPhotos] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fieldService.waitingSurveys().then(setSurveys).catch((err) => { setSurveys([]); setMessage({ ok: false, text: err instanceof Error ? err.message : "Surveys could not be loaded." }) })
  }, [])

  async function run(survey: WaitingSurvey, work: () => Promise<void>) {
    setBusy(survey._id)
    setMessage(null)
    try {
      await work()
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "That did not work. Try again." })
    } finally {
      setBusy(null)
    }
  }
  const decide = (survey: WaitingSurvey, approve: boolean) => run(survey, async () => {
    await fieldService.decideSurvey(survey._id, approve)
    setSurveys((list) => list?.filter((s) => s._id !== survey._id) ?? null)
    setMessage({ ok: true, text: approve ? `Survey of ${survey.stopName} approved. Routes now use it.` : `Survey of ${survey.stopName} refused. The stop is unchanged.` })
  })
  const showPhoto = (survey: WaitingSurvey) => run(survey, async () => {
    const photo = await fieldService.surveyPhoto(survey._id)
    setPhotos((now) => ({ ...now, [survey._id]: photo }))
  })

  if (!surveys) return <div role="status"><Skeleton className="h-32 w-full" /><span className="sr-only">Loading surveys…</span></div>
  return (
    <div className="space-y-4">
      <div aria-live="polite">{message && <p className={`rounded-control border px-3 py-2 text-sm ${message.ok ? "border-go-200 bg-go-50 text-go-900" : "border-red-200 bg-red-50 text-danger"}`}>{message.text}</p>}</div>
      {surveys.length === 0 && <EmptyState title="No surveys waiting" description="Bus-stop surveys from the team appear here for approval." />}
      {surveys.map((survey) => (
        <Card key={survey._id}>
          <h3 className="font-semibold text-navy-900">{survey.stopName}</h3>
          <p className="mb-3 text-xs text-navy-600">Surveyed {formatDate(survey.surveyedAt)}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            {SURVEY_QUESTIONS.map(({ id, short }) => (
              <div key={id} className="flex justify-between gap-2 border-b border-navy-100 pb-1">
                <dt className="text-navy-600">{short}</dt>
                <dd className="font-semibold text-navy-900">{SAID[survey.answers[id]]}</dd>
              </div>
            ))}
          </dl>
          {survey.notes && <p className="mt-3 break-words text-sm text-navy-700">{survey.notes}</p>}
          {photos[survey._id] && <img src={photos[survey._id]} alt={`Surveyor's photo of ${survey.stopName}`} className="mt-3 max-h-96 rounded-control border border-navy-100" />}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button disabled={busy !== null} aria-label={`Approve ${survey.stopName}`} onClick={() => void decide(survey, true)}>Approve</Button>
            <Button variant="outline" disabled={busy !== null} aria-label={`Refuse ${survey.stopName}`} onClick={() => void decide(survey, false)}>Refuse</Button>
            {survey.hasPhoto && !photos[survey._id] && <Button variant="ghost" disabled={busy !== null} aria-label={`Show photo of ${survey.stopName}`} onClick={() => void showPhoto(survey)}>Show photo</Button>}
          </div>
        </Card>
      ))}
    </div>
  )
}
