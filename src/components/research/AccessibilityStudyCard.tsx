import { Accessibility } from "lucide-react"
import Badge from "../ui/Badge"
import Card from "../ui/Card"

/**
 * How often the fastest route cannot be used by a wheelchair user: the paper's number on the earlier network beside the same
 * study on today's network, split by what the block rests on (real data or values we made up). Numbers come from
 * backend/scripts/measure-current-planner.ts; see that file to measure again.
 */
interface Range { low: number; high: number }
export interface AccessibilityStudy {
  measuredOn: string
  paper: { metroStations: number; busStops: number; trips: number; unusablePercent: number; ci95: Range }
  today: {
    metroStations: number
    busStops: number
    trips: number
    unusable: number
    unusablePercent: number
    ci95: Range
    realDataPercent: number
    causes: { stationData: number; walkingDistance: number; madeUpMetroData: number; madeUpStopData: number }
  }
  planner: { trips: number; answered: number; noRoute: number; cabAllTheWay: number; extraMinutesMedian: number; extraMinutesP90: number }
}

function Row({ label, note, percent, faded }: { label: string; note?: string; percent: number; faded?: boolean }) {
  return (
    <li className="grid grid-cols-[1fr_3.5rem] items-center gap-x-3 gap-y-1 text-sm">
      <span className="font-medium text-navy-800">
        {label}
        {note && <span className="block text-xs font-normal text-navy-600">{note}</span>}
      </span>
      <span className="text-right font-semibold tabular-nums text-navy-900">{percent}%</span>
      <span className="col-span-2 h-2 rounded-full bg-navy-100" aria-hidden="true">
        <span className={`block h-2 rounded-full ${faded ? "bg-navy-400" : "bg-brand-500"}`} style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
    </li>
  )
}

function Network({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="rounded-control border border-navy-100 p-4">
      <h3 className="font-semibold text-navy-900">{title}</h3>
      <p className="mb-3 text-xs text-navy-600">{detail}</p>
      <ul className="space-y-3">{children}</ul>
    </div>
  )
}

export default function AccessibilityStudyCard({ data }: { data: AccessibilityStudy }) {
  const { paper, today, planner } = data
  const share = (count: number) => Math.round((1000 * count) / today.trips) / 10
  const causes = [
    { label: "Station marked unusable on OpenStreetMap", note: "real data", count: today.causes.stationData },
    { label: "Too far to walk or roll (over 1.2 km)", note: "real places, simulated roads", count: today.causes.walkingDistance },
    { label: "Metro station values we made up", note: "OpenStreetMap has no tags for these stations", count: today.causes.madeUpMetroData, faded: true },
    { label: "Bus stop values we made up", note: "no stop has been surveyed yet", count: today.causes.madeUpStopData, faded: true },
  ].filter((cause) => cause.count > 0)

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900">
          <Accessibility className="h-5 w-5 text-brand-600" aria-hidden="true" /> Can a wheelchair user take the fastest route?
        </h2>
        <Badge variant="info">Simulated trips</Badge>
      </div>
      <p className="mb-4 text-sm text-navy-600">
        How often the fastest bus or metro route is one a wheelchair user cannot use. A planner that only looks for the
        fastest route would suggest it anyway.
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        <Network
          title={`Earlier network, ${paper.metroStations} stations (our paper)`}
          detail={`${paper.trips} trips, ${paper.busStops} bus stops. 95% range ${paper.ci95.low} to ${paper.ci95.high}%.`}
        >
          <Row label="Including made-up station and stop data" percent={paper.unusablePercent} faded />
        </Network>
        <Network
          title={`Today, ${today.metroStations} stations`}
          detail={`${today.trips} trips, ${today.busStops} bus stops. 95% range ${today.ci95.low} to ${today.ci95.high}%.`}
        >
          <Row label="Real data only" percent={today.realDataPercent} />
          <Row label="Including made-up station and stop data" percent={today.unusablePercent} faded />
        </Network>
      </div>

      <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-navy-600">Why, on today's network</h3>
      <ul aria-label="Why the fastest route could not be used" className="space-y-3">
        {causes.map(({ label, note, count, faded }) => <Row key={label} label={label} note={note} percent={share(count)} faded={faded} />)}
      </ul>

      <p className="mt-5 rounded-control border border-navy-100 bg-navy-50 px-3 py-2 text-sm text-navy-700">
        On the same trips, TransitSwap found a usable route for {planner.answered} of {planner.trips}. In the middle case it
        takes {planner.extraMinutesMedian} minutes longer than the quickest auto, bus or metro trip, counting the 15 minutes we
        assume it takes to get each accessible cab. On {planner.cabAllTheWay} trips it is a cab all the way.
      </p>
    </Card>
  )
}
