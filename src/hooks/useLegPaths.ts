import { useEffect, useMemo, useState } from "react"
import { multimodalService } from "../services/multimodalService"
import type { LegPath, MultimodalRoute, RouteSegment } from "../types/multimodal"
import { isStraightLineEstimate } from "../utils/pathQuality"

/** When to ask, after the routes appear. The free road service is often back within seconds. */
const ASK_AFTER_MS = [0, 5_000, 20_000, 60_000]
const LEGS_PER_REQUEST = 6

// Paths loaded since the app was opened: the navigation screen has them at once when the planner had them.
const loaded = new Map<string, LegPath>()
const keyOf = ({ mode, from, to }: RouteSegment) => `${mode}:${from.latitude},${from.longitude}>${to.latitude},${to.longitude}`
/** A walk whose note says that no footpath is mapped has no better line to wait for. */
const needsPath = (leg: RouteSegment) => isStraightLineEstimate(leg) && !leg.pathNote

function withLoadedPaths(route: MultimodalRoute): MultimodalRoute {
  const segments = route.segments.map((leg) => {
    const path = needsPath(leg) ? loaded.get(keyOf(leg)) : undefined
    return path ? { ...leg, ...path } : leg
  })
  return segments.some((leg, i) => leg !== route.segments[i]) ? { ...route, segments } : route
}

/**
 * The same routes, with the real road in place of straight lines. A plan does not wait for a slow road service: such a walking
 * or auto leg comes as a straight line between its ends. Its path is asked for as soon as the route is shown, and up to three
 * times more. Only the line and the turn-by-turn directions change, never the time, fare or distance.
 */
export function useLegPaths(routes: MultimodalRoute[]): MultimodalRoute[] {
  const [version, setVersion] = useState(0)
  const legs = useMemo(() => new Map(routes.flatMap((route) => route.segments).filter(needsPath).map((leg) => [keyOf(leg), leg])), [routes])

  useEffect(() => {
    const missing = () => [...legs].filter(([key]) => !loaded.has(key))
    if (missing().length === 0) return
    let left = false
    let asking = false
    const ask = async () => {
      if (asking) return
      asking = true
      const wanted = missing()
      for (let i = 0; i < wanted.length && !left; i += LEGS_PER_REQUEST) {
        const some = wanted.slice(i, i + LEGS_PER_REQUEST)
        try {
          const paths = await multimodalService.legPaths(some.map(([, leg]) => leg))
          let news = false
          some.forEach(([key], n) => {
            if (!paths[n]) return
            loaded.set(key, paths[n])
            news = true
          })
          if (news && !left) setVersion((v) => v + 1)
        } catch { /* the line stays dashed until the next turn */ }
      }
      asking = false
    }
    const timers = ASK_AFTER_MS.map((ms) => setTimeout(() => void ask(), ms))
    return () => {
      left = true
      timers.forEach(clearTimeout)
    }
  }, [legs])

  return useMemo(() => {
    const drawn = routes.map(withLoadedPaths)
    return drawn.some((route, i) => route !== routes[i]) ? drawn : routes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes, version])
}
