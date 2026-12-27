import { useEffect, useState } from "react"
import { TrendingUp } from "lucide-react"
import { intelligenceService, type MLStatusResponse } from "../../services/intelligenceService"

const SERIES: Array<{ key: string; label: string; colour: string }> = [
  { key: "time", label: "Speed", colour: "#1f5bd8" },
  { key: "cost", label: "Cost", colour: "#16a34a" },
  { key: "walking", label: "Walking", colour: "#d97706" },
  { key: "crowd", label: "Crowd", colour: "#9333ea" },
  { key: "transfers", label: "Changes", colour: "#475569" },
]

/**
 * "How TransitSwap learned you": the learned weights after every retraining, as lines, so a rider (or a judge) can see
 * choices moving the model. Before there is enough history it says how many more samples are needed.
 */
export default function LearningHistory() {
  const [status, setStatus] = useState<MLStatusResponse | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // Any failure (no network, service unavailable) simply hides the panel.
    Promise.resolve().then(() => intelligenceService.getMLStatus()).then(setStatus).catch(() => setFailed(true))
  }, [])
  if (failed) return null
  if (!status) return <p className="text-xs text-navy-500">Loading your learning history…</p>
  const history = status.history ?? []
  const max = Math.max(0.3, ...history.flatMap((h) => SERIES.map((s) => h.weights[s.key] ?? 0)))
  const W = 260, H = 90
  const x = (i: number) => (history.length <= 1 ? W / 2 : (i / (history.length - 1)) * (W - 10) + 5)
  const y = (v: number) => H - 5 - (v / max) * (H - 10)
  return (
    <section aria-label="How TransitSwap learned you" className="space-y-2">
      <div className="flex items-center gap-2 text-sm font-bold text-brand-900">
        <TrendingUp className="h-4 w-4 text-brand-700" aria-hidden="true" /> How TransitSwap learned you
      </div>
      <p className="text-xs text-brand-900">{status.statusMessage}</p>
      {history.length >= 2 ? (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full rounded bg-white" role="img" aria-label={`Learned weights over ${history.length} retrainings`}>
            {SERIES.map((s) => (
              <polyline key={s.key} fill="none" stroke={s.colour} strokeWidth={1.8}
                points={history.map((h, i) => `${x(i)},${y(h.weights[s.key] ?? 0)}`).join(" ")} />
            ))}
          </svg>
          <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-navy-700">
            {SERIES.map((s) => (
              <li key={s.key} className="flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: s.colour }} />
                {s.label} {(history[0].weights[s.key] ?? 0).toFixed(2)} → {(history[history.length - 1].weights[s.key] ?? 0).toFixed(2)}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-navy-500">{history.length} retrainings, {status.sampleCount} pairwise samples from your route choices.</p>
        </>
      ) : status.isPersonalized && status.startingWeights ? (
        // A model trained before snapshots were recorded: where learning started, and where it is now.
        <>
          <ul className="space-y-1 text-[11px] text-navy-700" aria-label="Starting weights and learned weights now">
            {SERIES.map((s) => {
              const from = status.startingWeights?.[s.key] ?? 0
              const now = (status.weights as unknown as Record<string, number>)[s.key] ?? 0
              const scale = Math.max(0.3, from, now)
              return (
                <li key={s.key} className="grid grid-cols-[4.5rem_1fr_5.5rem] items-center gap-2">
                  <span>{s.label}</span>
                  <span className="relative h-2 rounded bg-navy-100">
                    <span aria-hidden="true" className="absolute inset-y-0 left-0 rounded opacity-40" style={{ width: `${(from / scale) * 100}%`, backgroundColor: s.colour }} />
                    <span aria-hidden="true" className="absolute inset-y-0 left-0 rounded" style={{ width: `${(now / scale) * 100}%`, backgroundColor: s.colour, height: "50%", top: "25%" }} />
                  </span>
                  <span className="tabular-nums">{from.toFixed(2)} → {now.toFixed(2)}</span>
                </li>
              )
            })}
          </ul>
          <p className="text-[11px] text-navy-500">Starting weights → your learned weights now ({status.sampleCount} pairwise samples). The line chart starts with your next retraining.</p>
        </>
      ) : (
        <p className="text-xs text-navy-600">
          Choose and save routes to teach TransitDNA — each choice compares the route you took with the ones you skipped.
          {typeof status.choicesUntilPersonalized === "number"
            ? status.choicesUntilPersonalized > 0
              ? ` ${status.choicesUntilPersonalized} more route choice${status.choicesUntilPersonalized === 1 ? "" : "s"} needed before it can personalise your results.`
              : "" // the message above says why the rules are still used
            : typeof status.samplesUntilPersonalized === "number" && status.samplesUntilPersonalized > 0 ? ` ${status.samplesUntilPersonalized} more samples needed before it personalises your results.` : ""}
        </p>
      )}
    </section>
  )
}
