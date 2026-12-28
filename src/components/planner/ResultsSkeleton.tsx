import { useEffect, useState } from "react"
import Skeleton from "../ui/Skeleton"
import type { TextKey } from "../../i18n/en"
import { useT } from "../../i18n/I18nProvider"

const STEPS: Record<"multimodal" | "road", TextKey[]> = {
  multimodal: ["plan.searchMetro", "plan.searchBus", "plan.searchLegs"],
  road: ["plan.searchPlaces", "plan.searchRoad", "plan.searchData"],
}

/**
 * What the results area shows while a search runs: the same three steps the old overlay listed, over grey cards in the
 * shape the real route cards will take, so nothing jumps when they arrive. Announced once, politely.
 */
export default function ResultsSkeleton({ mode }: { mode: "multimodal" | "road" }) {
  // A search normally answers in a few seconds. The hosted server sleeps when unused, and its first answer can take up to
  // half a minute: after a few seconds the rider is told so, instead of wondering whether anything is happening.
  const { t } = useT()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 6000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div role="status" aria-live="polite" className="space-y-4" data-testid="results-skeleton">
      <div>
        <p className="font-display text-sm font-semibold text-navy-800">
          {mode === "multimodal" ? t("plan.searching") : t("plan.calculating")}
        </p>
        <ul className="mt-2 space-y-1.5">
          {STEPS[mode].map((step, i) => (
            <li key={step} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-3 w-3 animate-spin rounded-full border-2 border-brand-400 border-t-transparent motion-reduce:animate-none"
                style={{ animationDelay: `${i * 0.2}s` }}
              />
              <span className="text-xs text-navy-500">{t(step)}</span>
            </li>
          ))}
        </ul>
        {slow && (
          <p className="mt-2 rounded-control bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {t("plan.slow")}
          </p>
        )}
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="space-y-3 rounded-panel border border-navy-100 bg-white p-4 shadow-card" aria-hidden="true">
          <div className="flex items-center justify-between">
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-4 w-16" />
          </div>
          <Skeleton className="h-3 w-full" />
          <div className="flex gap-2">
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-6 w-20" />
            <Skeleton className="h-6 w-14" />
          </div>
        </div>
      ))}
    </div>
  )
}
