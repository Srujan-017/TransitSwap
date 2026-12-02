interface Props {
  /** Train load (0..1) for each hour of the day on this ride (BMRCL ridership). */
  loads: number[]
  /** The hour the rider boards. */
  hour: number
  label: string
}

const level = (load: number) => (load < 0.4 ? "LOW" : load < 0.74 ? "MEDIUM" : "HIGH")
const COLOUR: Record<string, string> = { LOW: "#16a34a", MEDIUM: "#d97706", HIGH: "#dc2626" }

/**
 * How full the train is on this ride through the day (24 bars, 05:00-23:00 shown), the boarding hour marked, plus the
 * nearest quieter hour when there is one — so the effect of the departure time on crowding is visible at a glance.
 */
export default function CrowdCurve({ loads, hour, label }: Props) {
  if (loads.length !== 24) return null
  const hours = Array.from({ length: 19 }, (_, i) => i + 5)
  const now = level(loads[hour] ?? 0)
  const rank = { LOW: 0, MEDIUM: 1, HIGH: 2 } as Record<string, number>
  let quieter: number | undefined
  for (let d = 1; d < 12 && quieter === undefined; d++) {
    for (const h of [hour + d, hour - d]) {
      if (h >= 5 && h <= 23 && rank[level(loads[h])] < rank[now]) { quieter = h; break }
    }
  }
  const pad = (h: number) => `${String(h).padStart(2, "0")}:00`
  return (
    <figure className="mt-1.5">
      <svg viewBox={`0 0 ${hours.length * 8} 30`} className="h-8 w-full" role="img" aria-label={`${label}: train crowding through the day, ${now} at ${pad(hour)}`}>
        {hours.map((h, i) => {
          const value = Math.max(0.04, Math.min(1, loads[h] ?? 0))
          return (
            <rect key={h} x={i * 8 + 1} y={30 - value * 28} width={6} height={value * 28} rx={1}
              fill={COLOUR[level(loads[h] ?? 0)]} opacity={h === hour ? 1 : 0.45} stroke={h === hour ? "#0f172a" : "none"} strokeWidth={h === hour ? 1 : 0} />
          )
        })}
      </svg>
      <figcaption className="text-[11px] text-navy-500">
        05:00–23:00 · you board at {pad(hour)} ({now}){quieter !== undefined ? ` · quieter at ${pad(quieter)} (${level(loads[quieter])})` : ""} · BMRCL ridership
      </figcaption>
    </figure>
  )
}
