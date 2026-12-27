import { Users } from "lucide-react"
import Badge from "../ui/Badge"
import Card from "../ui/Card"
import StatTile from "../ui/StatTile"

export interface UserStudy {
  people: number
  seniors: number
  meanSus: number
  lowestSus: number
  highestSus: number
  tasks: Array<{ name: string; alone: number; helped: number; failed: number }>
}

/** What people who tried the app managed to do (docs/user-study). Nothing is shown until somebody has taken part. */
export default function UserStudyCard({ data }: { data: UserStudy | null }) {
  if (!data) return null
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900">
          <Users className="h-5 w-5 text-brand-600" aria-hidden="true" /> People who tried it
        </h2>
        <Badge variant="success">Real people</Badge>
      </div>
      <p className="mb-4 text-sm text-navy-700">
        {data.people} {data.people === 1 ? "person" : "people"}, {data.seniors} of them aged 60 or over, tried five tasks and filled in the System Usability Scale. A group this small shows the big problems, not a precise score.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <StatTile className="shadow-none" label="Average usability score" value={`${data.meanSus} of 100`} />
        <StatTile className="shadow-none" label="Lowest to highest" value={`${data.lowestSus} to ${data.highestSus}`} />
      </div>
      <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Results for each task">
        <table className="w-full min-w-[26rem] text-left text-sm">
          <thead>
            <tr className="border-b border-navy-200 text-navy-600">
              <th scope="col" className="py-2 pr-3 font-medium">Task</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Alone</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">With a hint</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Not done</th>
            </tr>
          </thead>
          <tbody>
            {data.tasks.map((task) => (
              <tr key={task.name} className="border-b border-navy-100">
                <th scope="row" className="py-2 pr-3 font-normal text-navy-800">{task.name}</th>
                <td className="px-2 text-right tabular-nums">{task.alone}</td>
                <td className="px-2 text-right tabular-nums">{task.helped}</td>
                <td className="px-2 text-right tabular-nums">{task.failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
