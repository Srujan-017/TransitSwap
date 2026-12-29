import type { MultimodalRoute } from "../types/multimodal"

/** A long list starts with this many routes: as rows, as grey lines on the map, and for the checks done without asking. */
export const FIRST_SHOWN = 4

export type RouteKind = "all" | "metro" | "bus" | "auto"

/** "metro" and "bus": for some of the way. "auto": by road all the way. */
export function isKind(route: MultimodalRoute, kind: RouteKind): boolean {
  const uses = (mode: string) => route.segments.some((segment) => segment.mode === mode)
  if (kind === "auto") return uses("auto") && !uses("metro") && !uses("bus")
  return kind === "all" || uses(kind)
}
