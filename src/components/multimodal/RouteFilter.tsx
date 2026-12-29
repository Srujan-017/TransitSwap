import Chip from "../ui/Chip"
import type { MultimodalRoute } from "../../types/multimodal"
import { isKind, type RouteKind } from "../../utils/routeList"
import { useT } from "../../i18n/I18nProvider"

const KINDS = [
  { kind: "all", label: "res.filterAll" },
  { kind: "metro", label: "mode.metro" },
  { kind: "bus", label: "mode.bus" },
  { kind: "auto", label: "mode.auto" },
] as const

/** Shows one kind of route at a time, and how many there are of each. */
export default function RouteFilter({ routes, value, onChange }: { routes: MultimodalRoute[]; value: RouteKind; onChange: (kind: RouteKind) => void }) {
  const { t } = useT()
  return (
    <div role="group" aria-label={t("res.filter")} className="flex flex-wrap gap-2">
      {KINDS.map(({ kind, label }) => {
        const count = routes.filter((route) => isKind(route, kind)).length
        return (
          <Chip key={kind} className="min-h-11" selected={value === kind} disabled={count === 0} onClick={() => onChange(kind)}>
            {t(label)} <span className="tabular-nums">{count}</span>
          </Chip>
        )
      })}
    </div>
  )
}
