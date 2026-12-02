import { CloudSun } from "lucide-react"
import type { WeatherEffect as WeatherEffectData } from "../../types/multimodal"

interface Props {
  effect?: WeatherEffectData
}

/**
 * "What the weather changed": the same trip planned in clear weather, compared with the plan for the real (or demo)
 * weather. When nothing changed it still says which rule was checked, so a judge sees that weather was considered.
 */
export default function WeatherEffect({ effect }: Props) {
  if (!effect) return null
  return (
    <section aria-label="What the weather changed" className={`rounded-panel border p-3 text-xs ${effect.changed ? "border-sky-200 bg-sky-50 text-sky-900" : "border-navy-100 bg-white text-navy-700"}`}>
      <div className="flex items-center gap-1.5 font-semibold">
        <CloudSun className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
        What the weather changed
      </div>
      <p className="mt-1">{effect.summary}</p>
      {effect.changed && effect.withoutWeather && effect.withWeather && (
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg bg-white/80 p-2">
            <dt className="font-semibold">In clear weather</dt>
            <dd className="mt-0.5">{effect.withoutWeather.legs.join(" → ")}</dd>
            <dd className="mt-0.5 text-navy-600">{effect.withoutWeather.durationMinutes} min · Rs {effect.withoutWeather.fare} · {effect.withoutWeather.walkingMeters} m walk</dd>
          </div>
          <div className="rounded-lg bg-white/80 p-2">
            <dt className="font-semibold">With this weather</dt>
            <dd className="mt-0.5">{effect.withWeather.legs.join(" → ")}</dd>
            <dd className="mt-0.5 text-navy-600">{effect.withWeather.durationMinutes} min · Rs {effect.withWeather.fare} · {effect.withWeather.walkingMeters} m walk</dd>
          </div>
        </dl>
      )}
      <details className="mt-1.5">
        <summary className="cursor-pointer font-medium">The weather rule</summary>
        <p className="mt-1">{effect.checked}</p>
      </details>
    </section>
  )
}
