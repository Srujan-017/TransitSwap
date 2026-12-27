import { useId } from "react"
import { Minus, Plus, Users } from "lucide-react"
import ProfileIcon from "../ui/ProfileIcon"
import { useT } from "../../i18n/I18nProvider"
import type { TextKey } from "../../i18n/en"

/** One kind of companion and how many of them (Travel Together, 5-day plan, phase 4). */
export interface Companion {
  profile: string
  count: number
}

/** Who can come along: an adult like you, or someone with an accessibility need (the same rules as the profiles). */
export const COMPANION_KINDS: Array<{ profile: string; label: string; hint: string }> = [
  { profile: "senior", label: "Senior", hint: "slower pace, no stairs-only stations, a seat" },
  { profile: "stroller", label: "Baby in a stroller", hint: "a lift at every station, no buses" },
  { profile: "wheelchair", label: "Wheelchair user", hint: "step-free stations, an accessible cab" },
  { profile: "pregnant", label: "Pregnant", hint: "little walking, a quiet train, no buses" },
  { profile: "luggage", label: "Heavy luggage", hint: "a cab, few changes" },
  { profile: "reduced_mobility", label: "Reduced mobility", hint: "short walks, a lift first" },
  { profile: "standard", label: "Another adult", hint: "shares the auto, pays a ticket each" },
]

/** Bengaluru autos carry 3 passengers and a group plan is for up to 6 people, you included. */
export const MAX_PEOPLE = 6

interface Props {
  companions: Companion[]
  onChange: (next: Companion[]) => void
}

/**
 * "Who's travelling with you?" — add the people coming along. The route then suits everyone at once: each person's own
 * rules are combined (the strictest of each), and fares are worked out for the whole group, with autos and cabs shared.
 * Google Maps plans for one person; a family plans for the person who needs the most.
 */
export default function TravellersPicker({ companions, onChange }: Props) {
  const labelId = useId()
  const { t } = useT()
  const people = 1 + companions.reduce((n, c) => n + c.count, 0)
  const countOf = (profile: string) => companions.find((c) => c.profile === profile)?.count ?? 0

  const set = (profile: string, count: number) => {
    const others = companions.filter((c) => c.profile !== profile)
    onChange(count > 0 ? [...others, { profile, count }] : others)
  }

  return (
    <div role="group" aria-labelledby={labelId} className="@container space-y-2.5">
      <p id={labelId} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-500">
        <Users className="h-3.5 w-3.5" aria-hidden="true" /> {t("plan.togetherQuestion")}
      </p>
      {/* Two columns only when this panel itself is wide enough: on a laptop it is a narrow column beside the map. */}
      <ul className="grid gap-2 @2xl:grid-cols-2">
        {COMPANION_KINDS.map(({ profile, label: englishLabel, hint }) => {
          const label = t(`with.${profile}` as TextKey) || englishLabel
          const count = countOf(profile)
          return (
            <li
              key={profile}
              className={`flex items-center gap-2.5 rounded-panel border px-3 py-2 ${count > 0 ? "border-brand-400 bg-brand-50" : "border-navy-200 bg-white"}`}
            >
              <ProfileIcon id={profile} className="h-5 w-5 flex-shrink-0 text-navy-700" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-navy-900">{label}</span>
                <span className="block text-xs text-navy-600">{hint}</span>
              </span>
              <span className="flex flex-shrink-0 items-center gap-1">
                {count > 0 && (
                  <button
                    type="button"
                    onClick={() => set(profile, count - 1)}
                    aria-label={`One fewer: ${label}`}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-navy-200 bg-white text-navy-700 hover:bg-navy-50"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                {count > 0 && <span className="w-5 text-center text-sm font-bold tabular-nums text-navy-900" aria-label={`${count} ${label}`}>{count}</span>}
                <button
                  type="button"
                  onClick={() => set(profile, count + 1)}
                  disabled={people >= MAX_PEOPLE}
                  aria-label={`Add: ${label}`}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-navy-200 bg-white text-navy-700 hover:bg-navy-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </span>
            </li>
          )
        })}
      </ul>
      {people > 1 && (
        <p className="rounded-control bg-brand-50 px-3 py-2 text-sm text-brand-900" aria-live="polite">
          {t("plan.togetherNote", { n: people })}
          {people >= MAX_PEOPLE ? ` ${t("plan.maxPeople")}` : ""}
        </p>
      )}
    </div>
  )
}
