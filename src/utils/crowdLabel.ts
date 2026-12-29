import type { TextKey } from "../i18n/en"
import type { CrowdLevel, LegCrowd, MultimodalRoute } from "../types/multimodal"

type Translate = (key: TextKey, vars?: Record<string, string | number>) => string

/**
 * How full a train or bus is, always with where that comes from: "Train 46% full (BMRCL)", "Bus quiet (sample data)", "You said
 * the buses are not crowded". Nothing when it is not known.
 */
export function describeCrowd(leg: LegCrowd, t: Translate): string | undefined {
  if (!leg.level) return undefined
  if (leg.source === "RIDER_ANSWER") return t(leg.level === "LOW" ? "card.saidQuiet" : "card.saidCrowded")
  const what = t(`crowd.${leg.mode}.${leg.level}`)
  // Riders' reports count in the level. The train's own number stays when they do not change it.
  const reported = leg.source === "RECENT_USER_REPORT"
  if (leg.fullPercent !== undefined && !(reported && leg.level !== leg.onboardLevel)) return t("crowd.trainFull", { n: leg.fullPercent })
  return t(reported ? "crowd.reported" : "crowd.sample", { what })
}

const RANK: Record<CrowdLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }

/** The fullest train and the most crowded bus of a route. */
export function routeCrowd(route: MultimodalRoute, t: Translate): Array<{ text: string; level: CrowdLevel }> {
  return (["metro", "bus"] as const).flatMap((mode) => {
    const [worst] = (route.crowd?.legs ?? [])
      .filter((leg) => leg.mode === mode && leg.level)
      .sort((a, b) => RANK[b.level!] - RANK[a.level!] || (b.fullPercent ?? 0) - (a.fullPercent ?? 0))
    const text = worst && describeCrowd(worst, t)
    return text ? [{ text, level: worst.level! }] : []
  })
}
