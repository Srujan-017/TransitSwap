import { useCallback, useEffect, useRef, useState } from "react"
import { multimodalService, type PlannedTrip } from "../services/multimodalService"
import type { FailSafeReport, MultimodalRoute } from "../types/multimodal"
import { FIRST_SHOWN } from "../utils/routeList"

export type FailSafeTrip = PlannedTrip
export type FailSafeCheck = { status: "checking" } | { status: "done"; report: FailSafeReport } | { status: "failed" }

/**
 * Tests the planned routes against what could go wrong, after they are on screen: the chosen one first, then the first
 * `autoCount` one at a time (each check is several trip searches on the server), and any other when it is opened. Nothing
 * waits for it. After a failure only a route the rider chooses, or asks to check again, is tried.
 */
export function useFailSafe(routes: MultimodalRoute[], selectedId: string | undefined, trip: FailSafeTrip | null, autoCount = FIRST_SHOWN) {
  const [checks, setChecks] = useState<Record<string, FailSafeCheck>>({})
  // Replies for routes that have since been replaced are ignored.
  const planRef = useRef(0)

  useEffect(() => {
    planRef.current++
    setChecks({})
    return () => { planRef.current++ }
  }, [routes, trip])

  useEffect(() => {
    if (!trip) return
    const known = routes.flatMap((route) => (checks[route.id] ? [checks[route.id]] : []))
    if (known.some((check) => check.status === "checking")) return
    const unchecked = (route: MultimodalRoute) => !checks[route.id]
    const next = routes.find((route) => route.id === selectedId && unchecked(route))
      ?? (known.some((check) => check.status === "failed") ? undefined : routes.slice(0, autoCount).find(unchecked))
    if (!next) return

    const plan = planRef.current
    const settle = (check: FailSafeCheck) => { if (planRef.current === plan) setChecks((all) => ({ ...all, [next.id]: check })) }
    setChecks((all) => ({ ...all, [next.id]: { status: "checking" } }))
    void (async () => {
      try {
        settle({ status: "done", report: await multimodalService.failSafe(trip, next) })
      } catch {
        settle({ status: "failed" })
      }
    })()
  }, [routes, selectedId, trip, checks, autoCount])

  const retry = useCallback((id: string) => {
    setChecks(({ [id]: _failed, ...others }) => others)
  }, [])

  return { checks, retry }
}
