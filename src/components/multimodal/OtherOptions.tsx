import { useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import RouteCard from "./RouteCard"
import RouteFilter from "./RouteFilter"
import Button from "../ui/Button"
import type { FailSafeReport, MultimodalRoute } from "../../types/multimodal"
import { FIRST_SHOWN, isKind, type RouteKind } from "../../utils/routeList"
import { tradeOffAgainst } from "../../utils/tradeOff"
import { useT } from "../../i18n/I18nProvider"

interface Props {
  /** The whole list, the chosen route included. */
  routes: MultimodalRoute[]
  selectedIndex: number
  onSelectRoute: (index: number) => void
  groupFares?: Record<string, { people: number; total: number; perPerson: number }>
  reportOf: (routeId: string) => FailSafeReport | undefined
}

/**
 * The options that are not chosen, one row each; choosing one makes it the answer above. A long list starts with the first
 * four routes, and can show all of them or one kind at a time.
 */
export default function OtherOptions({ routes, selectedIndex, onSelectRoute, groupFares, reportOf }: Props) {
  const { t } = useT()
  const [kind, setKind] = useState<RouteKind>("all")
  const [showAll, setShowAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()

  const others = routes.map((route, i) => ({ route, i })).filter(({ i }) => i !== selectedIndex)
  if (others.length === 0) return null
  // The only route of this kind has just been chosen.
  if (kind !== "all" && !others.some(({ route }) => isKind(route, kind))) setKind("all")

  const rows = others.filter(({ route, i }) => (kind === "all" ? showAll || i < FIRST_SHOWN : isKind(route, kind)))
  const hasMore = kind === "all" && others.some(({ i }) => i >= FIRST_SHOWN)

  function toggleAll() {
    const before = rows.length
    flushSync(() => setShowAll(!showAll))
    // The keyboard goes on with the first route that was hidden.
    if (!showAll) list.current?.querySelectorAll("button")[before]?.focus()
  }

  return (
    <section aria-labelledby="other-options-heading" className="space-y-2">
      <h2 id="other-options-heading" className="px-1 font-display text-base font-semibold text-navy-800">
        {t("res.otherOptions", { n: others.length })}
      </h2>
      {routes.length > FIRST_SHOWN && <RouteFilter routes={others.map(({ route }) => route)} value={kind} onChange={setKind} />}
      <div ref={list} id={listId} className="space-y-2">
        {rows.map(({ route, i }) => (
          <RouteCard key={route.id} route={route} selected={false} index={i} onSelect={() => onSelectRoute(i)} variant="compact" groupFare={groupFares?.[route.id]} failSafe={reportOf(route.id)} tradeOff={tradeOffAgainst(route, routes[selectedIndex])} />
        ))}
      </div>
      {hasMore && (
        <Button variant="outline" fullWidth aria-expanded={showAll} aria-controls={listId} onClick={toggleAll}>
          {showAll ? t("res.showFewer") : t("res.showAll", { n: routes.length })}
        </Button>
      )}
    </section>
  )
}
