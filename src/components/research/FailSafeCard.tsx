import { LifeBuoy } from "lucide-react"
import Badge from "../ui/Badge"
import Card from "../ui/Card"

/**
 * Fail-Safe Routes, measured: when one thing goes wrong, does the rider still arrive within 15 minutes of the planned time?
 * Numbers come from backend/scripts/measure-fail-safe.ts; see that file for the method and to measure again.
 */
interface Count { tested: number; stick: number; planB: number }
interface Tally extends Count { byKind: Partial<Record<Kind, Count>> }
type Kind = "bus_no_show" | "lift_broken" | "heavy_rain"
interface RouteSet { trips: number; fastest: Tally; dependable: Tally & { changedTrips: number; extraMinutesMean: number } }
export interface FailSafeStudy {
  note: string
  measuredOn: string
  sampledTrips: number
  departure: string
  withinMinutes: number
  riders: Array<{ profile: string; any: RouteSet; publicTransport: RouteSet }>
}

const RIDER: Record<string, string> = { standard: "Standard rider", senior: "Senior", wheelchair: "Wheelchair user" }
const PROBLEM: Record<Kind, string> = { bus_no_show: "Bus doesn't come", lift_broken: "Lift is broken", heavy_rain: "Heavy rain starts" }
/** Rounded down, so one miss never reads as 100%. */
const percent = (count: number, of: number) => (of === 0 ? 0 : Math.floor((100 * count) / of))

function Bar({ label, count, of, faded }: { label: string; count: number; of: number; faded?: boolean }) {
  return (
    <li className="grid grid-cols-[1fr_3rem] items-center gap-x-3 gap-y-1 text-sm">
      <span className="font-medium text-navy-800">{label}</span>
      <span className="text-right font-semibold tabular-nums text-navy-900">{percent(count, of)}%</span>
      <span className="col-span-2 h-2 rounded-full bg-navy-100" aria-hidden="true">
        <span className={`block h-2 rounded-full ${faded ? "bg-navy-400" : "bg-brand-500"}`} style={{ width: `${percent(count, of)}%` }} />
      </span>
    </li>
  )
}

export default function FailSafeCard({ data }: { data: FailSafeStudy }) {
  const name = (profile: string) => RIDER[profile] ?? profile
  const anyVehicle = data.riders.map(({ profile, any }, i) =>
    `${name(profile).toLowerCase()} ${any.fastest.stick} of ${any.fastest.tested}${i === 0 ? " without a Plan B" : ""}, ${any.fastest.planB} with one`).join("; ")

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900">
          <LifeBuoy className="h-5 w-5 text-brand-600" aria-hidden="true" /> When something goes wrong, do you still arrive?
        </h2>
        <Badge variant="info">Simulated failures</Badge>
      </div>
      <p className="mb-4 text-sm text-navy-600">
        Arriving within {data.withinMinutes} minutes of the planned time after one problem, on bus and metro trips
        ({data.sampledTrips} sampled trips, {data.departure}). These are simulated failures, each counted equally; not how
        often they happen.
      </p>

      <div className="grid gap-4 md:grid-cols-3">
        {data.riders.map(({ profile, publicTransport: { trips, fastest, dependable } }) => (
          <div key={profile} role="group" aria-label={name(profile)} className="rounded-control border border-navy-100 p-4">
            <h3 className="font-semibold text-navy-900">{name(profile)}</h3>
            <p className="mb-3 text-xs text-navy-600">{trips} trips, {fastest.tested} problems tested</p>
            <ul className="space-y-3">
              <Bar label="Fastest route, no Plan B" count={fastest.stick} of={fastest.tested} faded />
              <Bar label="Fastest route, with Plan B" count={fastest.planB} of={fastest.tested} />
              <Bar label="Most dependable route, with Plan B" count={dependable.planB} of={dependable.tested} />
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-5 overflow-x-auto" tabIndex={0} role="region" aria-label="Arrivals for each problem">
        <table className="w-full min-w-[30rem] text-left text-sm">
          <caption className="mb-2 text-left text-xs font-semibold uppercase tracking-wider text-navy-600">Fastest bus or metro route, by problem</caption>
          <thead className="text-xs text-navy-600">
            <tr>{["Rider", "Problem", "Tested", "On time, no Plan B", "On time, with Plan B"].map((h, i) => <th key={h} scope="col" className={`py-2 pr-3 font-semibold ${i > 1 ? "text-right" : ""}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {data.riders.flatMap(({ profile, publicTransport }) => (Object.entries(publicTransport.fastest.byKind) as Array<[Kind, Count]>).map(([kind, count]) => (
              <tr key={`${profile}-${kind}`} className="border-t border-navy-100 text-navy-800">
                <td className="py-2 pr-3">{name(profile)}</td>
                <td className="py-2 pr-3">{PROBLEM[kind]}</td>
                {[count.tested, count.stick, count.planB].map((n, i) => <td key={i} className="py-2 pr-3 text-right tabular-nums">{n}</td>)}
              </tr>
            )))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 space-y-2 rounded-control border border-navy-100 bg-navy-50 px-3 py-2 text-sm text-navy-700">
        <p>
          No Plan B means waiting for the next bus, carrying on through the rain, and not getting there when a lift the rider
          needs is out. The most dependable route is at most 10 minutes slower than the fastest.
        </p>
        <p>
          When the fastest route may use any vehicle it is nearly always an auto or cab from door to door, which has no bus to miss, so
          Plan B adds less: {anyVehicle}.
        </p>
      </div>
    </Card>
  )
}
