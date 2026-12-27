import { Accessibility, BusFront, Check, Clock, CloudRain, LifeBuoy, Loader2, RotateCw, X } from "lucide-react"
import type { FailSafeCheck } from "../../hooks/useFailSafe"
import { usePlaceName, useT } from "../../i18n/I18nProvider"
import type { PlanB } from "../../types/multimodal"
import { describePlanB, failSafeScore } from "../../utils/planB"
import Button from "../ui/Button"

const ICON: Record<PlanB["kind"], typeof BusFront> = { bus_no_show: BusFront, lift_broken: Accessibility, heavy_rain: CloudRain }

interface Props {
  /** The check of the route on screen; undefined before one has started. */
  check: FailSafeCheck | undefined
  onRetry?: () => void
}

/**
 * Fail-Safe Routes: the Plan B for each thing that could go wrong, before the rider leaves — when to give up waiting, what
 * to do then, and when that arrives. It fills in after the routes are on screen and never holds them up.
 */
export default function FailSafePanel({ check, onRetry }: Props) {
  const { t } = useT()
  const place = usePlaceName()
  if (!check) return null
  const report = check.status === "done" ? check.report : undefined

  return (
    <section aria-labelledby="fail-safe-heading" className="rounded-panel border border-navy-100 bg-white p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="fail-safe-heading" className="flex items-center gap-2 font-display text-base font-semibold text-navy-800">
          <LifeBuoy className="h-5 w-5 text-brand-600" aria-hidden="true" /> {t("fs.title")}
        </h2>
        {report && report.tested > 0 && <p className="text-sm font-semibold text-navy-800">{failSafeScore(report, t)}</p>}
      </div>

      {check.status === "checking" && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-navy-600">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> {t("fs.checking")}
        </p>
      )}

      {check.status === "failed" && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-navy-700">{t("fs.failed")}</p>
          {onRetry && <Button variant="outline" size="sm" className="min-h-11" onClick={onRetry} icon={<RotateCw className="h-4 w-4" />}>{t("fs.retry")}</Button>}
        </div>
      )}

      {report && report.tested === 0 && <p className="mt-3 text-sm text-navy-700">{t("fs.nothing")}</p>}

      {report && report.tested > 0 && (
        <>
          <ul className="mt-3 divide-y divide-navy-100">
            {report.plans.map((plan, i) => {
              const Icon = ICON[plan.kind]
              const { when, action, result } = describePlanB(plan, t, place)
              const Verdict = plan.survives ? Check : plan.action === "none" ? X : Clock
              return (
                <li key={i} className="flex items-start gap-3 py-3 first:pt-0">
                  <Icon className="mt-0.5 h-5 w-5 flex-shrink-0 text-navy-500" aria-hidden="true" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm text-navy-700">{when}</p>
                    <p className="text-sm font-semibold text-navy-900">{action}</p>
                    {result && <p className="text-sm tabular-nums text-navy-600">{result}</p>}
                  </div>
                  <span className={`inline-flex flex-shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${plan.survives ? "bg-go-50 text-go-800" : "bg-amber-50 text-amber-900"}`}>
                    <Verdict className="h-3.5 w-3.5" aria-hidden="true" />
                    {t(plan.survives ? "fs.ok" : plan.action === "none" ? "fs.noWay" : "fs.late")}
                  </span>
                </li>
              )
            })}
          </ul>
          <p className="border-t border-navy-100 pt-3 text-xs text-navy-600">{t("fs.note", { n: report.withinMinutes })}</p>
        </>
      )}
    </section>
  )
}
