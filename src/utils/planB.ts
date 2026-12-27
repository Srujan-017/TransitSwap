import type { TextKey } from "../i18n/en"
import { formatClock } from "../navigation/clock"
import type { FailSafeReport, MultimodalRoute, PlanB } from "../types/multimodal"

type Translate = (key: TextKey, vars?: Record<string, string | number>) => string
type PlaceName = (place: { name: string; nameKn?: string }) => string

const clock = (iso: string) => formatClock(new Date(iso))

/** "Holds up in 2 of 3 problems"; empty when there was nothing to test. */
export function failSafeScore(report: FailSafeReport | undefined, t: Translate): string {
  if (!report || report.tested === 0) return ""
  return t(report.tested === 1 ? "fs.score1" : "fs.score", { n: report.survived, total: report.tested })
}

/** A route in a few words: "Walk to Silk Board Metro, then the Yellow Line". Walks after the first ride go without saying. */
export function planBWay(route: MultimodalRoute, t: Translate, place: PlaceName = (p) => p.name): string {
  const steps = route.segments.flatMap((segment, i) => {
    if (segment.mode === "walking") return i === 0 ? [t("fs.walk", { place: place(segment.to) })] : []
    if (segment.mode === "metro") return (segment.transitDetails?.lineName ?? "Metro").split(" + ").map((line) => t("fs.line", { line }))
    if (segment.mode === "bus") return [t("fs.bus", { number: segment.transitDetails?.routeNumber ?? "" }).trim()]
    return [t(segment.vehicle && segment.vehicle !== "auto" ? "fs.cab" : "fs.auto", { place: place(segment.to) })]
  })
  const text = steps.join(t("fs.then"))
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** One problem and its Plan B in words: when to act, what to do, when the rider arrives (empty when there is no way on). */
export function describePlanB(plan: PlanB, t: Translate, place?: PlaceName): { when: string; action: string; result: string } {
  const when = plan.kind === "bus_no_show"
    ? t("fs.whenBus", { bus: plan.routeNumber ?? "", time: plan.decideAtIso ? clock(plan.decideAtIso) : "" })
    : plan.kind === "lift_broken" ? t("fs.whenLift", { station: plan.stationName ?? "" }) : t("fs.whenRain")

  const action = plan.action === "none" ? t("fs.none")
    : plan.action === "wait_next" ? t("fs.wait", { time: plan.nextBusAtIso ? clock(plan.nextBusAtIso) : "" })
      : plan.sameRoute || !plan.route ? t("fs.same") : planBWay(plan.route, t, place)

  if (!plan.arriveAtIso) return { when, action, result: "" }
  const extra = plan.extraMinutes ?? 0, fare = plan.extraFare ?? 0
  const time = clock(plan.arriveAtIso)
  const arrive = extra === 0 ? t("fs.onTime", { time }) : t(extra > 0 ? "fs.later" : "fs.earlier", { time, n: Math.abs(extra) })
  return { when, action, result: fare === 0 ? arrive : `${arrive} · ${t(fare > 0 ? "fs.more" : "fs.less", { n: Math.abs(fare) })}` }
}
