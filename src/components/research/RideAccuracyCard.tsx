import { useEffect, useState } from "react"
import { Route as RouteIcon } from "lucide-react"
import Badge from "../ui/Badge"
import Card from "../ui/Card"
import StatTile from "../ui/StatTile"
import { fieldService, type RideSummary } from "../../services/fieldService"

/** Fewer rides than this say too little to show a number. */
const MIN_RIDES = 5
const MODE_NAME = { bus: "Bus", metro: "Metro", auto: "Auto", walking: "Walking" } as const

/** How far off the planner was on rides the team really took. Shown only once there are enough of them. */
export default function RideAccuracyCard() {
  const [data, setData] = useState<RideSummary | null>(null)
  useEffect(() => {
    let here = true
    fieldService.rideSummary().then((summary) => { if (here) setData(summary) }).catch(() => {})
    return () => { here = false }
  }, [])
  if (!data || data.rides < MIN_RIDES || data.meanAbsErrorMin === null || data.medianErrorMin === null) return null

  const middle = data.medianErrorMin
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900">
          <RouteIcon className="h-5 w-5 text-go-700" aria-hidden="true" /> Planned times against real rides
        </h2>
        <Badge variant="success">Real rides</Badge>
      </div>
      <p className="mb-4 text-sm font-medium text-navy-800">
        Checked on the road: {data.rides} rides, average error {data.meanAbsErrorMin} minutes.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile className="shadow-none" label="Middle ride" value={middle === 0 ? "On time" : `${Math.abs(middle)} min ${middle > 0 ? "longer" : "shorter"}`} />
        <StatTile className="shadow-none" label="Within 5 minutes" value={`${data.within5MinPercent}%`} />
        <StatTile className="shadow-none" label="Average fare error" value={`₹${data.meanFareErrorRs}`} />
      </div>
      <ul className="mt-4 space-y-1 text-sm text-navy-700">
        {(["metro", "bus", "auto", "walking"] as const).map((mode) => {
          const leg = data.byMode[mode]
          return leg && <li key={mode}>{MODE_NAME[mode]}: {leg.meanAbsErrorMin} min average error over {leg.legs} {leg.legs === 1 ? "leg" : "legs"}</li>
        })}
      </ul>
      <p className="mt-3 text-xs text-navy-600">A bus, metro or auto leg includes the walk to it and the wait for it.</p>
    </Card>
  )
}
