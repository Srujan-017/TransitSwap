import { useEffect, useRef, useState } from "react"
import { BusFront, Shuffle } from "lucide-react"
import { usePlaceName, useT } from "../../i18n/I18nProvider"
import type { NavState } from "../../navigation/engine"
import type { FailSafeReport, PlanB } from "../../types/multimodal"
import { describePlanB } from "../../utils/planB"
import Button from "../ui/Button"

const MIN = 60_000
/** A rider gives the bus this long at the stop, even one who got there after it was due. */
const WAIT_MIN = 5
/** Plan B starts at its decision time; this much later its buses and arrival are no longer right. */
const PLAN_GOOD_FOR_MIN = 10

interface Props {
  report?: FailSafeReport
  state: NavState
  /** The real time, or the simulated one. */
  now: Date
  speak: (text: string) => void
  /** Switches the journey to the Plan B that was worked out before leaving. */
  onUse: (plan: PlanB) => void
  /** Works out a new Plan B from where the rider is. */
  onFind: () => void
}

/** The bus is 5 minutes late and the rider is still at the stop: offers the Plan B that was worked out before leaving. */
export default function LateBusBanner({ report, state, now, speak, onUse, onFind }: Props) {
  const { t } = useT()
  const place = usePlaceName()
  const waiting = state.leg?.mode === "bus" && state.transit?.phase === "waiting"
  const plan = waiting ? report?.plans.find((p) => p.kind === "bus_no_show" && p.legIndex === state.legIndex && p.action !== "none" && p.decideAtIso) : undefined

  // When the rider got to this stop, and which stops they said to leave alone.
  const [since, setSince] = useState<{ legIndex: number; at: number } | null>(null)
  const [dismissed, setDismissed] = useState<PlanB | null>(null)
  const legIndex = waiting ? state.legIndex : -1
  useEffect(() => {
    setSince(legIndex < 0 ? null : { legIndex, at: now.getTime() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legIndex])

  const decideAt = plan ? new Date(plan.decideAtIso!).getTime() : Infinity
  const late = Boolean(plan && plan !== dismissed && since?.legIndex === legIndex && now.getTime() >= Math.max(decideAt, since.at + WAIT_MIN * MIN))
  const stale = now.getTime() > decideAt + PLAN_GOOD_FOR_MIN * MIN
  const said = plan ? describePlanB(plan, t, place) : undefined
  const title = t("fs.busLate", { bus: plan?.routeNumber ?? "" })
  const text = stale ? t("fs.oldPlan") : t("fs.stillWaiting", { plan: said?.action ?? "", result: said?.result ?? "" })

  const spokenRef = useRef<PlanB | null>(null)
  useEffect(() => {
    if (!late || !plan || spokenRef.current === plan) return
    spokenRef.current = plan
    speak(`${title}. ${text}`)
  }, [late, plan, speak, title, text])

  if (!late || !plan) return null
  return (
    <section data-testid="late-bus" aria-label={title} className="space-y-2.5 rounded-panel border border-amber-300 bg-amber-50 px-4 py-3">
      <div className="flex items-start gap-2.5">
        <BusFront className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-900" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-display text-base font-bold text-amber-950">{title}</p>
          <p className="text-sm text-amber-950">{text}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 [&>button]:min-h-11 [&>button]:flex-1">
        {stale ? (
          <Button size="sm" onClick={onFind} icon={<Shuffle className="h-4 w-4" />}>{t("fs.findFromHere")}</Button>
        ) : plan.action === "switch" && plan.route ? (
          <Button size="sm" onClick={() => onUse(plan)} icon={<Shuffle className="h-4 w-4" />}>{t("swap.use")}</Button>
        ) : (
          <Button size="sm" onClick={() => setDismissed(plan)}>{t("fs.okWait")}</Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setDismissed(plan)}>{t("fs.onBus")}</Button>
      </div>
    </section>
  )
}
