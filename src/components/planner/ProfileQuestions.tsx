import { useId } from "react"
import Chip from "../ui/Chip"
import { useT } from "../../i18n/I18nProvider"
import type { TextKey } from "../../i18n/en"
import type { RiderAnswers } from "../../types/multimodal"
import type { Companion } from "./TravellersPicker"

/** Offered a bus only when it is not crowded. Nobody else needs to be asked. */
const QUIET_BUS_ONLY = ["senior", "reduced_mobility", "comfort"]
/** Never offered a bus: with one of them in the group, the answer would change nothing. */
const NEVER_A_BUS = ["wheelchair", "pregnant", "stroller", "luggage"]

const BUS_CHOICES: Array<{ value: RiderAnswers["busCrowd"]; label: TextKey }> = [
  { value: undefined, label: "ask.predict" },
  { value: "quiet", label: "ask.quiet" },
  { value: "crowded", label: "ask.crowded" },
]

function questionsFor(profile: string, companions: Companion[]) {
  const people = [profile, ...companions.map((c) => c.profile)]
  return {
    buses: people.some((p) => QUIET_BUS_ONLY.includes(p)) && !people.some((p) => NEVER_A_BUS.includes(p)),
    wheelchair: people.includes("wheelchair"),
  }
}

/** The answers that count for this search: only those to a question that is on screen. */
export function answersFor(profile: string, companions: Companion[], given: RiderAnswers): RiderAnswers {
  const ask = questionsFor(profile, companions)
  return {
    ...(ask.buses && given.busCrowd ? { busCrowd: given.busCrowd } : {}),
    ...(ask.wheelchair && given.wheelchairFolds ? { wheelchairFolds: true } : {}),
  }
}

interface Props {
  profile: string
  companions: Companion[]
  answers: RiderAnswers
  onChange: (next: RiderAnswers) => void
}

/**
 * What only the rider can know. BMTC publishes no crowd numbers, so the app predicts them from sample data unless the
 * rider says how full the buses are. And a wheelchair that folds makes an ordinary auto possible.
 */
export default function ProfileQuestions({ profile, companions, answers, onChange }: Props) {
  const { t } = useT()
  const labelId = useId()
  const ask = questionsFor(profile, companions)
  if (!ask.buses && !ask.wheelchair) return null

  return (
    <div className="space-y-4">
      {ask.buses && (
        <div role="group" aria-labelledby={labelId} className="space-y-2.5">
          <p id={labelId} className="text-sm font-semibold text-navy-800">{t("ask.buses")}</p>
          <div className="flex flex-wrap gap-2">
            {BUS_CHOICES.map(({ value, label }) => (
              <Chip key={label} className="min-h-11" selected={answers.busCrowd === value} onClick={() => onChange({ ...answers, busCrowd: value })}>
                {t(label)}
              </Chip>
            ))}
          </div>
          <p className="text-xs text-navy-600">{t(answers.busCrowd ? "ask.busAnswered" : "ask.busSample")}</p>
        </div>
      )}
      {ask.wheelchair && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-navy-800">
          <input
            type="checkbox"
            role="switch"
            checked={Boolean(answers.wheelchairFolds)}
            onChange={(e) => onChange({ ...answers, wheelchairFolds: e.target.checked })}
            className="h-5 w-5 flex-shrink-0 accent-brand-600"
          />
          {t("ask.folds")}
        </label>
      )}
    </div>
  )
}
