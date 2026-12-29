import type { TextKey } from "../i18n/en"
import type { TradeOff } from "../types/multimodal"

type Translate = (key: TextKey, vars?: Record<string, string | number>) => string
type Compared = { tradeOff?: TradeOff }

/**
 * What an option costs and saves against the route shown on top. The server compares every option with the first one, so
 * against another route it is the difference of the two. Nothing for routes that came without it.
 */
export function tradeOffAgainst(option: Compared, shown: Compared): TradeOff | undefined {
  if (!option.tradeOff && !shown.tradeOff) return undefined
  const first: TradeOff = { extraFare: 0, savedMinutes: 0 }
  const a = option.tradeOff ?? first, b = shown.tradeOff ?? first
  return { extraFare: a.extraFare - b.extraFare, savedMinutes: a.savedMinutes - b.savedMinutes }
}

/** "₹5 more saves 52 min", "₹150 less, 22 min longer". */
export function describeTradeOff({ extraFare, savedMinutes }: TradeOff, t: Translate): string {
  if (extraFare > 0 && savedMinutes > 0) return t("trade.saves", { fare: extraFare, min: savedMinutes })
  const fare = extraFare === 0 ? t("trade.sameFare") : t(extraFare > 0 ? "fs.more" : "fs.less", { n: Math.abs(extraFare) })
  const time = savedMinutes === 0 ? t("trade.sameTime") : t(savedMinutes > 0 ? "trade.quicker" : "trade.longer", { n: Math.abs(savedMinutes) })
  return `${fare}, ${time}`
}
