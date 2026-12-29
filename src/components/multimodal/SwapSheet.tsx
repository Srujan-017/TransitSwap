import { useState } from "react"
import { Accessibility, BusFront, CloudRain, MapPinOff, Shuffle, Timer, Users, Waves } from "lucide-react"
import Sheet from "../ui/Sheet"
import { useT } from "../../i18n/I18nProvider"
import Button from "../ui/Button"
import RouteCard from "./RouteCard"
import type { ComparedRoute, MultimodalRoute, NoMetro, RouteSegment, SwapContext, SwapInfo, SwapReason } from "../../types/multimodal"
import { haversine, type LatLng } from "../../navigation/geo"

export interface SwapOutcome {
  routes: MultimodalRoute[]
  swap: SwapInfo
  noMetro?: NoMetro
}

interface Props {
  open: boolean
  onClose: () => void
  /** The plan that broke. */
  route: MultimodalRoute
  /** During a journey: the leg the rider is on, so "my bus" and "this station" mean the right ones. */
  fromSegmentIndex?: number
  /** During a journey: where the rider is. */
  position?: LatLng
  /** Where the Plan B starts, in words ("your location", or the trip's start). */
  fromLabel: string
  /** Plans the Plan B. */
  onPlan: (reason: SwapReason, context: SwapContext) => Promise<SwapOutcome>
  /** Takes the Plan B. */
  onUse: (outcome: SwapOutcome) => void
}

interface ReasonOption {
  reason: SwapReason
  label: string
  hint: string
  Icon: typeof BusFront
  /** Shown only when it applies to this route. */
  applies: (route: MultimodalRoute, from: number) => boolean
}

const transitFrom = (route: MultimodalRoute, from: number) => route.segments.slice(from).filter((s) => s.mode === "bus" || s.mode === "metro")

const REASONS: ReasonOption[] = [
  { reason: "bus_no_show", label: "My bus didn't come", hint: "Plan without that bus", Icon: BusFront, applies: (r, f) => transitFrom(r, f).some((s) => s.mode === "bus") },
  { reason: "too_crowded", label: "Too crowded to get on", hint: "Board somewhere else", Icon: Users, applies: (r, f) => transitFrom(r, f).length > 0 },
  { reason: "raining", label: "It started raining", hint: "No long walks, avoid flooding", Icon: CloudRain, applies: () => true },
  { reason: "lift_broken", label: "Lift or escalator broken", hint: "Avoid that station", Icon: Accessibility, applies: (r, f) => transitFrom(r, f).some((s) => s.mode === "metro") },
  { reason: "road_flooded", label: "Road or stop flooded", hint: "Go round the water", Icon: Waves, applies: () => true },
  { reason: "running_late", label: "I'm running late", hint: "The quickest way now", Icon: Timer, applies: () => true },
  { reason: "missed_stop", label: "I missed my stop", hint: "Plan from where I am", Icon: MapPinOff, applies: (r, f) => transitFrom(r, f).length > 0 },
]

/** One line per leg, as the server describes a route ("Bus 226-NA", "Metro (Purple Line)", "Walk 480 m"). */
export function describeForCompare(route: MultimodalRoute): ComparedRoute {
  return {
    durationMinutes: Math.round(route.totalDurationSeconds / 60),
    fare: Math.round(route.totalFare),
    walkingMeters: Math.round(route.totalWalkingMeters),
    transfers: route.transferCount,
    crowdLevel: route.crowd?.level,
    legs: route.segments.map((s) =>
      s.mode === "bus" ? `Bus ${s.transitDetails?.routeNumber ?? ""}`.trim()
        : s.mode === "metro" ? `Metro (${s.transitDetails?.lineName ?? "metro"})`
          : s.mode === "auto" ? `Auto ${(s.distanceMeters / 1000).toFixed(1)} km`
            : `Walk ${Math.round(s.distanceMeters)} m`,
    ),
  }
}

/** Of the stations where the rider gets on, changes line or gets off, the one they are at. */
function stationNear(leg: RouteSegment, position: LatLng): string {
  const changes = leg.transitDetails?.lineChanges ?? []
  const stations = [leg.from, ...(leg.transitDetails?.stopPoints ?? []).filter((stop) => changes.some((change) => change.station === stop.name)), leg.to]
  return stations.reduce((nearest, station) => (haversine(station, position) < haversine(nearest, position) ? station : nearest)).name
}

/**
 * What went wrong, as the facts the server needs: which bus, which station. `from` is the leg the rider is on and `position`
 * where they are, once the journey has started.
 */
export function contextFor(route: MultimodalRoute, reason: SwapReason, from = 0, position?: LatLng): SwapContext {
  const transit = transitFrom(route, from)
  const current = describeForCompare(route)
  // On a train that is part of a journey with changes, the trouble may be where the rider changes, not where they got on.
  const riding = route.segments[from]
  const stationOf = (leg?: RouteSegment) => (leg && leg === riding && leg.mode === "metro" && position ? stationNear(leg, position) : leg?.from.name)
  if (reason === "bus_no_show") {
    const bus = transit.find((s) => s.mode === "bus")
    return { busRouteId: bus?.transitDetails?.routeId, busNumber: bus?.transitDetails?.routeNumber, stationName: bus?.from.name, current }
  }
  if (reason === "lift_broken") {
    const metro = transit.find((s) => s.mode === "metro")
    return { stationName: stationOf(metro), current }
  }
  if (reason === "too_crowded" || reason === "road_flooded") {
    return { stationName: stationOf(transit[0]), current }
  }
  return { current }
}

/**
 * Swap Now: "something went wrong" in one tap. The rider picks what happened; TransitSwap plans again from where they
 * are, avoiding exactly that, and shows the Plan B with what changed. Big buttons, plain words — it is used on a
 * crowded platform or at a bus stop in the rain.
 */
export default function SwapSheet({ open, onClose, route, fromSegmentIndex = 0, position, fromLabel, onPlan, onUse }: Props) {
  const { t } = useT()
  const [busy, setBusy] = useState<SwapReason | null>(null)
  const [outcome, setOutcome] = useState<SwapOutcome | null>(null)
  const [error, setError] = useState("")

  const close = () => {
    setOutcome(null)
    setError("")
    setBusy(null)
    onClose()
  }

  const pick = async (reason: SwapReason) => {
    setBusy(reason)
    setError("")
    setOutcome(null)
    try {
      setOutcome(await onPlan(reason, contextFor(route, reason, fromSegmentIndex, position)))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not find a Plan B from here. Try another reason, or try again.")
    } finally {
      setBusy(null)
    }
  }

  const options = REASONS.filter((option) => option.applies(route, fromSegmentIndex))
  const best = outcome?.routes[0]

  return (
    <Sheet
      open={open}
      onClose={close}
      title={outcome ? t("swap.planB") : t("swap.title")}
      footer={
        outcome && best ? (
          <div className="flex gap-2 [&>*]:flex-1">
            <Button variant="outline" onClick={() => setOutcome(null)}>{t("swap.another")}</Button>
            <Button variant="go" icon={<Shuffle className="h-4 w-4" />} onClick={() => { onUse(outcome); close() }}>{t("swap.use")}</Button>
          </div>
        ) : undefined
      }
    >
      {!outcome && (
        <div className="space-y-3">
          <p className="text-sm text-navy-600">{t("swap.intro", { where: fromLabel })}</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="What went wrong">
            {options.map(({ reason, Icon }) => (
              <button
                key={reason}
                type="button"
                onClick={() => void pick(reason)}
                disabled={busy !== null}
                aria-busy={busy === reason}
                className="flex min-h-16 items-center gap-3 rounded-panel border border-navy-200 bg-white px-4 py-3 text-left transition-colors hover:border-brand-400 hover:bg-brand-50 disabled:opacity-60"
              >
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-navy-900">{t(`swap.${reason}` as "swap.title")}</span>
                  <span className="block text-xs text-navy-600">{busy === reason ? t("swap.finding") : t(`swap.${reason}.hint` as "swap.title")}</span>
                </span>
              </button>
            ))}
          </div>
          {error && <p role="alert" className="rounded-control bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        </div>
      )}

      {outcome && (
        <div className="space-y-3" aria-live="polite">
          <p className="rounded-panel bg-go-50 px-3 py-2.5 text-sm font-medium text-go-900">{outcome.swap.applied}</p>
          {best ? (
            <>
              <RouteCard route={best} selected index={0} onSelect={() => {}} variant="hero" heroLabel="Plan B" />
              <p className="text-sm text-navy-700">{outcome.swap.summary}</p>
            </>
          ) : (
            <p className="text-sm text-navy-700">{t("swap.none")}</p>
          )}
        </div>
      )}
    </Sheet>
  )
}
