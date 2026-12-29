import { ArrowRight, Check, CloudRain, Footprints, IndianRupee, LifeBuoy, ShieldCheck, Users, Brain, Sprout, Star, Luggage, ArrowUpDown } from "lucide-react"
import ModeIcon from "../ui/ModeIcon"
import { formatClock } from "../../navigation/clock"
import type { FailSafeReport, MultimodalRoute, MultimodalMode, RouteSegment, LegCrowd, TradeOff } from "../../types/multimodal"
import { describeCrowd, routeCrowd } from "../../utils/crowdLabel"
import { formatDuration, formatDistance } from "../../utils/formatters"
import { failSafeScore } from "../../utils/planB"
import { stripLeadingEmoji } from "../../utils/text"
import { describeTradeOff } from "../../utils/tradeOff"
import { translateWord, usePlaceName, useT } from "../../i18n/I18nProvider"

interface Props {
  route: MultimodalRoute
  selected: boolean
  onSelect: () => void
  index: number
  /**
   * "default": the full card (one button that chooses this option).
   * "hero": the chosen option as the page's answer — larger, not a button (it is already chosen); its reasons live in
   *   "Why this route?" beside it.
   * "compact": one row for the other options, a button that makes it the chosen one.
   */
  variant?: "default" | "hero" | "compact"
  /** The headline above a hero card, e.g. "Best for you". */
  heroLabel?: string
  /** What the whole group pays (Travel Together); the card then shows the total and the cost each. */
  groupFare?: { people: number; total: number; perPerson: number }
  /** What happens to this route when something goes wrong, once it has been checked (Fail-Safe Routes). */
  failSafe?: FailSafeReport
  /** Another option only: what it costs and saves against the route on top. */
  tradeOff?: TradeOff
}

const MODE_LABEL: Record<MultimodalMode, string> = {
  walking: "Walk",
  metro: "Metro",
  bus: "Bus",
  auto: "Auto",
}

// The colour of a leg on the journey bar: the same colours the map draws it in (a metro leg in its own line's colour,
// bus teal, auto yellow, walking grey), so the card and the map read as one picture.
function legColour(seg: RouteSegment): string {
  if (seg.mode === "metro") return seg.transitDetails?.lineColor || "#1f5bd8"
  if (seg.mode === "bus") return "#0f766e"
  if (seg.mode === "auto") return "#e0a500"
  return "#94a3b8"
}

function crowdClass(level?: string) {
  if (level === "LOW") return "text-go-800 bg-go-50"
  if (level === "HIGH") return "text-red-800 bg-red-50"
  return "text-amber-800 bg-amber-50"
}

const CROWD_CHIP: Record<string, string> = {
  LOW: "bg-go-100 text-go-800",
  MEDIUM: "bg-amber-100 text-amber-800",
  HIGH: "bg-red-100 text-red-800",
}

/** One chip of the strip that names each leg. Dark text on a light chip (or white on bus teal); a line colour is only ever a dot. */
function LegChip({ seg }: { seg: RouteSegment }) {
  const { t } = useT()
  const base = "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold leading-none"
  if (seg.mode === "bus") {
    return (
      <span className={`${base} bg-bus-600 text-white`}>
        <ModeIcon mode="bus" className="h-3.5 w-3.5" />
        {t("mode.bus")}
        {seg.transitDetails?.routeNumber ? ` ${seg.transitDetails.routeNumber}` : ""}
      </span>
    )
  }
  if (seg.mode === "metro") {
    return (
      <span className={`${base} border border-navy-200 bg-white text-navy-900`}>
        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full ring-1 ring-black/10" style={{ backgroundColor: legColour(seg) }} />
        {seg.transitDetails?.lineName || MODE_LABEL.metro}
      </span>
    )
  }
  if (seg.mode === "auto") {
    // The rider's profile may make the first/last mile an app cab or a wheelchair-accessible cab.
    const label = seg.vehicle === "accessible_cab" ? t("mode.accessibleCab") : seg.vehicle === "cab" ? t("mode.cab") : t("mode.auto")
    return (
      <span className={`${base} bg-auto-400 text-navy-900`}>
        <ModeIcon mode="auto" className="h-3.5 w-3.5" />
        {label}
      </span>
    )
  }
  return (
    <span className={`${base} bg-navy-100 text-navy-700`}>
      <ModeIcon mode="walking" className="h-3.5 w-3.5" />
      {t("mode.walk")}
    </span>
  )
}

// One bus leg at a glance: its number, direction, where and when to board, the next buses, where to
// get off and when the bus gets there, and how crowded it is. Times come from the route's (synthetic)
// timetable and only appear once a departure time has been chosen.
function BusLeg({ seg, crowd }: { seg: RouteSegment; crowd?: LegCrowd }) {
  const { t, language } = useT()
  const place = usePlaceName()
  const d = seg.transitDetails
  if (!d) return null
  const stops = d.stopCount === 1 ? "1 stop" : `${d.stopCount} stops`
  return (
    <div className="flex items-start gap-3 rounded-panel bg-bus-50 px-3 py-2.5">
      <span className="mt-0.5 inline-flex h-8 min-w-[2.75rem] items-center justify-center rounded-lg bg-bus-600 px-2 text-sm font-bold tabular-nums text-white">
        <span className="sr-only">Bus number </span>
        {d.routeNumber}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5 text-xs text-navy-700">
        <p className="font-semibold text-navy-900">
          {d.towards ? t("step.towards", { place: d.towards }) : d.lineName}
          {crowd?.level && crowd.source !== "RIDER_ANSWER" && (
            <span className={`ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${CROWD_CHIP[crowd.level]}`}>{describeCrowd(crowd, t)}</span>
          )}
        </p>
        {crowd?.source === "RIDER_ANSWER" && <p className="font-medium">{describeCrowd(crowd, t)}</p>}
        <p>
          {language === "kn" ? <span className="font-medium">{t("step.board", { place: place(seg.from) })}</span> : <>Board at <span className="font-medium">{seg.from.name}</span></>}
          {d.estimatedBoardingTime ? (
            <>
              {" "}at ~{d.estimatedBoardingTime}
              {d.upcomingBoardingTimes && d.upcomingBoardingTimes.length > 0 && <> · next {d.upcomingBoardingTimes.map((t) => `~${t}`).join(", ")}</>}
            </>
          ) : (
            <> · a bus every ~{d.waitMinutes} min</>
          )}
        </p>
        <p>
          {language === "kn" ? <span className="font-medium">{t("step.getOff", { place: place(seg.to), stops: d.stopCount === 1 ? t("step.stops1") : t("step.stops", { n: d.stopCount }) })}</span> : <>Get off at <span className="font-medium">{seg.to.name}</span> after {stops}</>}
          {d.estimatedArrivalTime && <> · {t("step.arrives", { time: d.estimatedArrivalTime })}</>}
        </p>
      </div>
    </div>
  )
}

/** The legs in order, as chips with arrows between them. */
function LegStrip({ route, size = "md" }: { route: MultimodalRoute; size?: "md" | "sm" }) {
  return (
    <div className={`flex flex-wrap items-center ${size === "sm" ? "gap-1" : "gap-1.5"}`}>
      {route.segments.map((seg, i) => (
        <div key={seg.id} className="flex items-center gap-1">
          <LegChip seg={seg} />
          {i < route.segments.length - 1 && <ArrowRight className="h-3 w-3 flex-shrink-0 text-navy-400" aria-hidden="true" />}
        </div>
      ))}
    </div>
  )
}

/** The same ride by road in another vehicle: what is different about it. */
function useSameRideNote(route: MultimodalRoute): string | null {
  const { t } = useT()
  if (!route.sameRideBy) return null
  if (route.onlyIfWheelchairFolds) return t("card.onlyIfFolds")
  return t(route.sameRideBy === "auto" ? "card.sameByAuto" : route.sameRideBy === "cab" ? "card.sameByCab" : "card.sameByAccessibleCab")
}

/** How many metro stations the route uses (changes of line too), when each has a lift and nobody has reported it as broken. Otherwise 0. */
function stationsWithLift(route: MultimodalRoute): number {
  const names = new Set(route.segments.flatMap((seg) => (
    seg.mode === "metro" ? [seg.from.name, ...(seg.transitDetails?.lineChanges ?? []).map((change) => change.station), seg.to.name] : []
  )))
  const works = (name: string) =>
    route.accessibility?.checkedStations?.some((s) => s.stationName === name && s.hasLift === true && !s.liveIssues?.some((issue) => issue.issueType === "lift_unavailable"))
  return [...names].every(works) ? names.size : 0
}

/** Each leg's share of the time, in the colours the map draws it in. */
function JourneyBar({ route, className = "" }: { route: MultimodalRoute; className?: string }) {
  return (
    <div className={`flex h-2 items-center gap-0.5 overflow-hidden rounded-full ${className}`} aria-hidden="true">
      {route.segments.map((seg) => (
        <div
          key={seg.id}
          className="h-full first:rounded-l-full last:rounded-r-full"
          style={{ backgroundColor: legColour(seg), flexGrow: Math.max(seg.durationSeconds, 1), flexBasis: 0 }}
          title={`${MODE_LABEL[seg.mode]} · ${Math.ceil(seg.durationSeconds / 60)} min`}
        />
      ))}
    </div>
  )
}

/** Fare as the rider pays it: one person, or — travelling together — the group's total and the cost each. */
function FareLine({ route, groupFare, large = false }: { route: MultimodalRoute; groupFare?: Props["groupFare"]; large?: boolean }) {
  const { t } = useT()
  if (groupFare && groupFare.people > 1) {
    return (
      <div className="text-right">
        <p className={`flex items-center justify-end font-bold tabular-nums text-navy-900 ${large ? "text-xl" : "text-base"}`}>
          <IndianRupee className={large ? "h-4 w-4 text-navy-500" : "h-3.5 w-3.5 text-navy-500"} aria-hidden="true" />
          {groupFare.total}
          <span className="sr-only"> for {groupFare.people} people</span>
        </p>
        <p className="text-xs font-medium text-navy-600">{t("res.eachFor", { each: groupFare.perPerson, n: groupFare.people })}</p>
      </div>
    )
  }
  return (
    <p className={`flex items-center font-bold tabular-nums text-navy-900 ${large ? "text-xl" : "text-base"}`}>
      <IndianRupee className={large ? "h-4 w-4 text-navy-500" : "h-3.5 w-3.5 text-navy-500"} aria-hidden="true" />
      <span>{route.totalFare}</span>
      <span className="ml-1 text-xs font-medium text-navy-500">{t("res.est")}</span>
    </p>
  )
}

/**
 * The chosen option, as the page's answer: big and calm. Not a button (it is already chosen); its reasons, the rules
 * and the data sources sit in "Why this route?" right below it.
 */
function HeroRouteCard({ route, durationMin, arriveBy, heroLabel, groupFare, failSafe }: { route: MultimodalRoute; durationMin: number; arriveBy: string | null; heroLabel?: string; groupFare?: Props["groupFare"]; failSafe?: FailSafeReport }) {
  const { t } = useT()
  const sameRide = useSameRideNote(route)
  // A fact for riders who asked for step-free trips.
  const lifts = route.profileFit ? stationsWithLift(route) : 0
  return (
    <article aria-label={`${heroLabel ?? route.labelDisplay}: ${formatDuration(durationMin)}`} className="rounded-sheet border border-brand-200 bg-white p-5 shadow-float">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {heroLabel && (
          <span className="inline-flex items-center gap-1 font-display text-sm font-bold uppercase tracking-wider text-brand-700">
            {route.profileFit?.isBest && <Star className="h-3.5 w-3.5" aria-hidden="true" />}
            {heroLabel}
          </span>
        )}
        {/* The option's own label, unless it only repeats the headline ("Best for you" / "Also suitable"). */}
        {route.labelDisplay && !/^(Best for|Also suitable)/.test(route.labelDisplay) && (
          <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold text-white" style={{ backgroundColor: route.labelColor }}>
            {translateWord(t, "label", route.labelDisplay)}
          </span>
        )}
        {route.isPersonalized === true && (
          <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-800">
            <Brain className="h-3 w-3" aria-hidden="true" /> Personalised for you
          </span>
        )}
      </div>

      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <p className="font-display text-4xl font-bold leading-none tracking-tight text-navy-900">{formatDuration(durationMin)}</p>
          {arriveBy && <p className="mt-2 text-sm font-medium text-navy-600">{t("res.arriveBy", { time: arriveBy })}</p>}
        </div>
        <FareLine route={route} groupFare={groupFare} large />
      </div>

      <LegStrip route={route} />
      <JourneyBar route={route} className="mb-4 mt-3" />
      {sameRide && <p className="mb-4 text-sm font-medium text-navy-700">{sameRide}</p>}
      {route.bagRule && (
        <p className="mb-4 flex items-start gap-2 text-sm font-medium text-navy-700">
          <Luggage className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> <span>{t("card.bagRule")}</span>
        </p>
      )}

      {route.segments.some((seg) => seg.mode === "bus") && (
        <div className="mb-4 space-y-2">
          {route.segments.filter((seg) => seg.mode === "bus").map((seg) => (
            <BusLeg key={seg.id} seg={seg} crowd={route.crowd?.legs?.find((leg) => leg.segmentId === seg.id)} />
          ))}
        </div>
      )}

      <ul className="flex flex-wrap gap-2 text-sm" aria-label="At a glance">
        <li className="inline-flex items-center gap-1.5 rounded-full bg-navy-100 px-3 py-1 font-medium text-navy-700">
          <Footprints className="h-4 w-4" aria-hidden="true" /> {t("res.walk", { distance: formatDistance(route.totalWalkingMeters) })}
        </li>
        <li className="inline-flex items-center gap-1.5 rounded-full bg-navy-100 px-3 py-1 font-medium text-navy-700">
          <ArrowRight className="h-4 w-4 rotate-90" aria-hidden="true" /> {route.transferCount === 1 ? t("res.change") : t("res.changes", { n: route.transferCount })}
        </li>
        {routeCrowd(route, t).map(({ text, level }) => (
          <li key={text} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ${crowdClass(level)}`}>
            <Users className="h-4 w-4" aria-hidden="true" /> {text}
          </li>
        ))}
        {lifts > 0 && (
          <li className="inline-flex items-center gap-1.5 rounded-full bg-go-50 px-3 py-1 font-medium text-go-800">
            <ArrowUpDown className="h-4 w-4" aria-hidden="true" /> {lifts === 2 ? t("res.liftBoth") : t("res.liftAll", { n: lifts })}
          </li>
        )}
        {route.floodWarnings && route.floodWarnings.length > 0 && (
          <li className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 font-medium text-sky-900" title={route.floodWarnings.map((w) => w.name).join("; ")}>
            <CloudRain className="h-4 w-4" aria-hidden="true" /> {route.floodWarnings.length === 1 ? "1 flooding spot nearby" : t("res.floodNear", { n: route.floodWarnings.length })}
          </li>
        )}
        {route.weatherImpact?.weatherFriendly && (
          <li className="inline-flex items-center gap-1.5 rounded-full bg-go-50 px-3 py-1 font-medium text-go-800">
            <CloudRain className="h-4 w-4" aria-hidden="true" /> Weather-friendly
          </li>
        )}
        {route.accessibility && route.accessibility.status !== "unknown" && (
          <li className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 font-medium text-brand-800">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" /> {translateWord(t, "acc", route.accessibility.status.replace("_", " "))}
          </li>
        )}
        {failSafe && failSafe.tested > 0 && (
          <li className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 font-medium text-brand-800">
            <LifeBuoy className="h-4 w-4" aria-hidden="true" /> {failSafeScore(failSafe, t)}
          </li>
        )}
      </ul>
    </article>
  )
}

/** Another option, as one row: how long, the legs, the fare. Choosing it makes it the answer above. */
function CompactRouteRow({ route, index, onSelect, durationMin, arriveBy, groupFare, failSafe, tradeOff }: { route: MultimodalRoute; index: number; onSelect: () => void; durationMin: number; arriveBy: string | null } & Pick<Props, "groupFare" | "failSafe" | "tradeOff">) {
  const { t } = useT()
  const crowd = routeCrowd(route, t).map(({ text }) => text)
  const score = failSafeScore(failSafe, t)
  const sameRide = useSameRideNote(route)
  const trade = tradeOff && describeTradeOff(tradeOff, t)
  const bagRule = route.bagRule && t("card.bagRuleShort")
  // Read out after the time and the fare, each as a sentence of its own.
  const notes = [trade && `${trade}.`, ...crowd.map((text) => `${text}.`), sameRide, bagRule, score && `${score}.`].filter(Boolean).map((note) => ` ${note}`).join("")
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`Option ${index + 1}: ${route.labelDisplay}, ${formatDuration(durationMin)}, ${groupFare && groupFare.people > 1 ? `Rs ${groupFare.total} for ${groupFare.people} people` : `Rs ${route.totalFare}`}.${notes} Show this route.`}
      className="flex w-full items-center gap-3 rounded-panel border border-navy-100 bg-white px-4 py-3 text-left shadow-card transition-all hover:border-navy-300 hover:shadow-float"
    >
      <div className="w-20 flex-shrink-0">
        <p className="font-display text-xl font-bold leading-tight text-navy-900">{formatDuration(durationMin)}</p>
        {arriveBy && <p className="text-xs text-navy-600">{t("res.arriveBy", { time: arriveBy })}</p>}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <LegStrip route={route} size="sm" />
        <p className="text-xs text-navy-600">
          {[translateWord(t, "label", route.labelDisplay), t("res.walk", { distance: formatDistance(route.totalWalkingMeters) }), ...crowd].join(" · ")}
        </p>
        {trade && <p className="text-sm font-semibold text-navy-900">{trade}</p>}
        {sameRide && <p className="text-xs font-medium text-navy-800">{sameRide}</p>}
        {bagRule && <p className="text-xs font-medium text-navy-800">{bagRule}</p>}
        {score && (
          <p className="flex items-center gap-1 text-xs font-medium text-brand-800">
            <LifeBuoy className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" /> {score}
          </p>
        )}
      </div>
      <div className="flex-shrink-0">
        <FareLine route={route} groupFare={groupFare} />
      </div>
    </button>
  )
}

/**
 * One journey option, Citymapper style: the headline is how long it takes (and, once a departure time is chosen, when you
 * arrive), then a strip of the legs, a bar that shows each leg's share of the time in the colours the map uses, and the
 * facts that matter (fare, walking, changes, crowd, weather). The whole card is one button that chooses this option.
 */
export default function RouteCard({ route, selected, onSelect, index, variant = "default", heroLabel, groupFare, failSafe, tradeOff }: Props) {
  const durationMin = Math.round(route.totalDurationSeconds / 60)
  const departure = route.departureAt ? new Date(route.departureAt) : null
  const arriveBy = departure && !Number.isNaN(departure.getTime()) ? formatClock(new Date(departure.getTime() + route.totalDurationSeconds * 1000)) : null
  const sameRide = useSameRideNote(route)
  const { t } = useT()

  if (variant === "compact") return <CompactRouteRow route={route} index={index} onSelect={onSelect} durationMin={durationMin} arriveBy={arriveBy} groupFare={groupFare} failSafe={failSafe} tradeOff={tradeOff} />
  if (variant === "hero") return <HeroRouteCard route={route} durationMin={durationMin} arriveBy={arriveBy} heroLabel={heroLabel} groupFare={groupFare} failSafe={failSafe} />

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`relative w-full rounded-panel border bg-white p-4 text-left transition-all ${
        selected ? "border-brand-500 shadow-float ring-1 ring-brand-500" : "border-navy-100 shadow-card hover:border-navy-300 hover:shadow-float"
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold text-white" style={{ backgroundColor: route.labelColor }}>
            {route.profileFit?.isBest && <Star className="h-3 w-3" aria-hidden="true" />}
            {route.labelDisplay}
          </span>
          <span className="text-xs text-navy-500">Route {index + 1}</span>
        </div>
        {selected && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700">
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Selected
          </span>
        )}
      </div>

      {/* The headline: how long, and when you arrive */}
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <p className="font-display text-3xl font-bold leading-none tracking-tight text-navy-900">{formatDuration(durationMin)}</p>
          {arriveBy && <p className="mt-1.5 text-xs font-medium text-navy-600">Arrive by {arriveBy}</p>}
        </div>
        <p className="flex items-center text-base font-bold tabular-nums text-navy-800">
          <IndianRupee className="h-4 w-4 text-navy-500" aria-hidden="true" />
          <span>{route.totalFare} est.</span>
        </p>
      </div>

      {/* The legs, in order */}
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        {route.segments.map((seg, i) => (
          <div key={seg.id} className="flex items-center gap-1">
            <LegChip seg={seg} />
            {i < route.segments.length - 1 && <ArrowRight className="h-3 w-3 flex-shrink-0 text-navy-400" aria-hidden="true" />}
          </div>
        ))}
      </div>

      {sameRide && <p className="mb-2.5 text-xs font-medium text-navy-800">{sameRide}</p>}

      {/* Each leg's share of the time, in the colours the map draws it in */}
      <div className="mb-3 flex h-1.5 items-center gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {route.segments.map((seg) => (
          <div
            key={seg.id}
            className="h-full first:rounded-l-full last:rounded-r-full"
            style={{ backgroundColor: legColour(seg), flexGrow: Math.max(seg.durationSeconds, 1), flexBasis: 0 }}
            title={`${MODE_LABEL[seg.mode]} · ${Math.ceil(seg.durationSeconds / 60)} min`}
          />
        ))}
      </div>

      {route.segments.some((seg) => seg.mode === "bus") && (
        <div className="mb-3 space-y-2">
          {route.segments.filter((seg) => seg.mode === "bus").map((seg) => (
            <BusLeg key={seg.id} seg={seg} crowd={route.crowd?.legs?.find((leg) => leg.segmentId === seg.id)} />
          ))}
        </div>
      )}

      <div className="flex items-center gap-4 text-xs text-navy-600">
        <span className="flex items-center gap-1.5">
          <Footprints className="h-3.5 w-3.5" aria-hidden="true" />
          Walk {formatDistance(route.totalWalkingMeters)}
        </span>
        <span className="flex items-center gap-1.5">
          <ArrowRight className="h-3.5 w-3.5 rotate-90" aria-hidden="true" />
          {route.transferCount} transfer{route.transferCount !== 1 ? "s" : ""}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {route.weatherImpact && (
          route.weatherImpact.weatherFriendly ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-go-50 px-2.5 py-0.5 text-xs font-medium text-go-800">
              <CloudRain className="h-3 w-3" aria-hidden="true" />
              Weather-friendly
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              <CloudRain className="h-3 w-3" aria-hidden="true" />
              Weather {route.weatherImpact.level}
            </span>
          )
        )}
        {route.accessibility && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {route.accessibility.status.replace("_", " ")}
          </span>
        )}
        {routeCrowd(route, t).map(({ text, level }) => (
          <span key={text} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${crowdClass(level)}`}>
            <Users className="h-3 w-3" aria-hidden="true" />
            {text}
          </span>
        ))}
        {route.isPersonalized === true ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800">
            <Brain className="h-3 w-3" aria-hidden="true" /> TransitDNA Personalized
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-navy-100 px-2.5 py-0.5 text-xs font-medium text-navy-600">
            Profile-based recommendation
          </span>
        )}
        {route.sustainabilityScore !== undefined && (
          <span className="inline-flex items-center gap-1 rounded-full bg-lime-50 px-2.5 py-0.5 text-xs font-medium text-lime-800" title={route.sustainabilitySummary}>
            <Sprout className="h-3 w-3" aria-hidden="true" /> Sustainability {route.sustainabilityScore}/100
          </span>
        )}
      </div>

      {route.whyRecommended && route.whyRecommended.length > 0 && (
        <div className="mt-3 space-y-1 border-t border-navy-100 pt-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-navy-500">Why Recommended</p>
          <div className="space-y-1">
            {route.whyRecommended.slice(0, 3).map((reason, i) => (
              <div key={i} className="flex items-start gap-1.5 text-xs font-medium leading-snug text-navy-700">
                <Check className="mt-0.5 h-3 w-3 flex-shrink-0 text-go-700" aria-hidden="true" />
                <span>{stripLeadingEmoji(reason)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </button>
  )
}
