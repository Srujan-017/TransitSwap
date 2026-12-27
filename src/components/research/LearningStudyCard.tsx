import { Brain } from "lucide-react"
import Badge from "../ui/Badge"
import Card from "../ui/Card"

/**
 * TransitDNA measured on simulated riders: the rules alone, the earlier model, and today's model that starts from the rules.
 * Numbers come from backend/scripts/measure-learning.ts; see that file for the method and to measure again.
 */
interface Row { choices: number; rules: number; earlier: number; anchored: number }
export interface LearningStudy {
  note: string
  simulatedRiders: number
  routesPerChoice: number
  near: Row[]
  far: Row[]
  riders: Array<{ name: string; group: string; after: Row[] }>
}

const list = (items: number[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`)

function Results({ caption, rows }: { caption: string; rows: Row[] }) {
  return (
    <table className="w-full text-left text-sm">
      <caption className="mb-2 text-left text-sm font-semibold text-navy-900">{caption}</caption>
      <thead className="text-xs text-navy-600">
        <tr>{["After", "Rules only", "Earlier model", "Today's model"].map((h, i) => <th key={h} scope="col" className={`py-2 pr-2 font-semibold ${i > 0 ? "text-right" : ""}`}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.choices} className="border-t border-navy-100 text-navy-800">
            <th scope="row" className="py-2 pr-2 font-normal">{row.choices} choices</th>
            <td className="py-2 pr-2 text-right tabular-nums">{row.rules}%</td>
            <td className="py-2 pr-2 text-right tabular-nums">{row.earlier}%</td>
            <td className="py-2 pr-2 text-right font-semibold tabular-nums">{row.anchored}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function LearningStudyCard({ data }: { data: LearningStudy }) {
  const worse = data.near.filter((r) => r.earlier < r.rules).map((r) => r.choices)
  const neverBelow = [...data.near, ...data.far].every((r) => r.anchored >= r.rules)
  const last = data.far[data.far.length - 1]
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900">
          <Brain className="h-5 w-5 text-brand-600" aria-hidden="true" /> How quickly does TransitDNA learn a rider?
        </h2>
        <Badge variant="info">Simulated riders</Badge>
      </div>
      <p className="mb-4 text-sm text-navy-600">
        How often the rider&apos;s own best route is put first on new trips, for {data.simulatedRiders} simulated riders choosing
        between {data.routesPerChoice} routes. They are not real people.
      </p>
      <div className="grid gap-6 md:grid-cols-2">
        <Results caption="Riders whose taste is close to the rules" rows={data.near} />
        <Results caption="Riders who care about one thing only" rows={data.far} />
      </div>
      <div className="mt-4 space-y-2 rounded-control border border-navy-100 bg-navy-50 px-3 py-2 text-sm text-navy-700">
        {worse.length > 0 && <p>For riders close to the rules, the earlier model did worse than the rules after {list(worse)} choices.</p>}
        <p>
          Today&apos;s model starts from the rules, and what it learns is used only when it predicts the rider&apos;s own past choices better than they do.
          {neverBelow && " In both groups, today's model is never below the rules on average."}
        </p>
        <p>
          The cost: TransitDNA learns more slowly when a rider cares about one thing only: {last.anchored}% against {last.earlier}% with the earlier model
          after {last.choices} choices.
        </p>
      </div>
    </Card>
  )
}
