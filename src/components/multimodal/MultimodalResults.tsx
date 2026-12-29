import { useMemo, useState } from "react"
import {
  CloudSun, Database, Navigation, Save, Bookmark,
  ShieldAlert, ShieldCheck, Users, Activity, Clock, Sparkles, AlertCircle, Compass, Bus,
  Armchair, User, Check, Shuffle, TrainFront,
} from "lucide-react"
import RouteCard from "./RouteCard"
import OtherOptions from "./OtherOptions"
import SegmentTimeline from "./SegmentTimeline"
import WeatherBanner from "./WeatherBanner"
import Button from "../ui/Button"
import Badge from "../ui/Badge"
import type { MultimodalRoute, RouteSegment, CrowdLevel, WeatherReport, ProfileComparison, WeatherEffect as WeatherEffectData, ExcludedRoute, GroupInfo, MonsoonInfo, NoMetro, QuieterTime } from "../../types/multimodal"
import CompareProfiles from "./CompareProfiles"
import ExplainRoute from "./ExplainRoute"
import WeatherEffect from "./WeatherEffect"
import CrowdCurve from "./CrowdCurve"
import ExcludedRoutes from "./ExcludedRoutes"
import MonsoonBanner from "./MonsoonBanner"
import FailSafePanel from "./FailSafePanel"
import type { FailSafeCheck } from "../../hooks/useFailSafe"
import type { GeoLocation } from "../../types/map"
import { intelligenceService } from "../../services/intelligenceService"
import { stripLeadingEmoji } from "../../utils/text"
import { formatClock } from "../../navigation/clock"
import { useT } from "../../i18n/I18nProvider"

interface Props {
  routes: MultimodalRoute[]
  selectedIndex: number
  onSelectRoute: (index: number) => void
  origin: GeoLocation
  destination: GeoLocation
  onSaveJourney?: (route: MultimodalRoute) => Promise<void>
  saveStatus?: "idle" | "saving" | "saved" | "error"
  saveMessage?: string
  // Problem 10 — Save Route (reusable snapshot), distinct from Save Journey above.
  onSaveRoute?: (route: MultimodalRoute) => Promise<void>
  saveRouteStatus?: "idle" | "saving" | "saved" | "error"
  saveRouteMessage?: string
  // Set only when a bus stop exists near both origin and destination but no
  // bus-involving route won the ranking — explains an absence that would
  // otherwise look like a missing feature. See multimodalController.ts.
  busAlternativeNote?: string
  // The weather the routes were planned for, and what was done about bad weather.
  weatherReport?: WeatherReport
  // Voice-guided turn-by-turn navigation (ActiveNavigationView.tsx) — a pure
  // mode switch, synchronous, no loading state needed.
  onStartNavigation?: (route: MultimodalRoute) => void
  // The rules this trip was planned with, in plain words ("How this profile was planned").
  profileRules?: string[]
  // Plans the same trip for every profile (the "Same trip, every profile" panel).
  onCompareProfiles?: () => Promise<ProfileComparison>
  // What the weather changed (the same trip in clear weather, compared).
  weatherEffect?: WeatherEffectData
  // Re-plans the same trip leaving at another time ("HH:MM"), to see crowding change.
  onRetime?: (time: string) => void
  // Set for a visitor without an account: saving and reporting need one, so these offer a sign-in instead.
  onSignInToSave?: () => void
  // Swap Now: something went wrong with this route (the bus did not come, too crowded, rain...) — plan a Plan B.
  onSwap?: (route: MultimodalRoute) => void
  // Candidate routes ruled out for this profile, with typed reasons (shown under "Why this route?").
  excludedRoutes?: ExcludedRoute[]
  profileLabel?: string
  // Travelling together: what the whole group pays for each route, by route id.
  groupFares?: Record<string, { people: number; total: number; perPerson: number }>
  // A note above the answer, e.g. the Plan B that Swap Now found.
  notice?: string
  // Travel Together: who is in the group and the combined rules.
  group?: GroupInfo
  // Monsoon mode: what the rain or riders' flood reports changed.
  monsoon?: MonsoonInfo
  // Reports flooding at the trip's start (signed-in riders only).
  onReportFlood?: (status: "flooded" | "cleared") => Promise<string>
  // Fail-Safe Routes: what each route does when something goes wrong, by route id. Arrives after the routes.
  failSafe?: Record<string, FailSafeCheck>
  onRetryFailSafe?: (routeId: string) => void
  // Why no route on the list uses the metro.
  noMetro?: NoMetro
  // The metro is too full for this rider at that time: a time near it when it is not.
  quieterTime?: QuieterTime
  // The routes were planned for this moment, not for a chosen time.
  leavingNow?: boolean
}

const RETIME_CHOICES = ["08:45", "11:00", "14:30", "21:00"]

/** The hour the rider boards a leg: the departure time (or now) plus the legs before it. */
function boardingHour(route: MultimodalRoute, segmentId: string): number {
  const start = route.departureAt ? new Date(route.departureAt) : new Date()
  let seconds = 0
  for (const segment of route.segments) {
    if (segment.id === segmentId) break
    seconds += segment.durationSeconds
  }
  return new Date(start.getTime() + seconds * 1000).getHours()
}

function transitSegments(route: MultimodalRoute): RouteSegment[] {
  return route.segments.filter((segment) => segment.mode === "metro" || segment.mode === "bus")
}

// Icon-card crowd-level picker, matching the "how full is it" pattern real
// transit apps use — same three CrowdLevel values the backend already
// accepts, just presented as tappable cards instead of a <select>.
const CROWD_OPTIONS: Array<{ value: CrowdLevel; label: string; icon: typeof Armchair }> = [
  { value: "LOW", label: "Lots of open seats", icon: Armchair },
  { value: "MEDIUM", label: "Few if any seats", icon: User },
  { value: "HIGH", label: "Packed like sardines", icon: Users },
]

function sourceLabel(source?: string) {
  if (source === "RECENT_USER_REPORT") return "Recent user reports"
  if (source === "LIVE_USER_REPORT") return "User report"
  if (source === "RIDER_ANSWER") return "Your own answer"
  if (source === "DEMO_DATA") return "Demo data"
  if (source === "HISTORICAL_DATA") return "Historical data"
  if (source === "NOT_APPLICABLE") return "No metro or bus leg"
  return "Unavailable"
}

// A white panel, the same on every information card below the routes.
const PANEL = "rounded-panel border border-navy-100 bg-white p-4 shadow-card"

export default function MultimodalResults({
  routes,
  selectedIndex,
  onSelectRoute,
  origin,
  destination,
  onSaveJourney,
  saveStatus = "idle",
  saveMessage = "",
  onSaveRoute,
  saveRouteStatus = "idle",
  saveRouteMessage = "",
  busAlternativeNote = "",
  weatherReport,
  onStartNavigation,
  profileRules,
  onCompareProfiles,
  weatherEffect,
  onRetime,
  onSignInToSave,
  onSwap,
  excludedRoutes,
  profileLabel,
  groupFares,
  notice,
  group,
  monsoon,
  onReportFlood,
  failSafe,
  onRetryFailSafe,
  noMetro,
  quieterTime,
  leavingNow = false,
}: Props) {
  const { t } = useT()
  const [crowdLevel, setCrowdLevel] = useState<CrowdLevel>("MEDIUM")
  const [accessibilityIssue, setAccessibilityIssue] = useState("lift_unavailable")
  const [reportMessage, setReportMessage] = useState("")
  const [reportError, setReportError] = useState("")
  const selected = routes[selectedIndex]
  // Phase 10 — found by testing this component with a genuinely empty
  // `routes` array (not just an out-of-range selectedIndex): `selected ??
  // routes[0]` still evaluates to undefined when routes itself is [], and
  // transitSegments(undefined) then threw reading `.segments`, crashing the
  // whole component instead of falling through to the `if (!selected)
  // return null` below. Currently unreachable in the app (PlanTripPage only
  // mounts this component when routes.length > 0), but the same class of
  // bug as B7 — a component contract this component's own early-return
  // implies it should honor regardless of what the current caller happens
  // to guarantee.
  const reportTarget = selected ?? routes[0]
  const reportStation = useMemo(() => (reportTarget ? transitSegments(reportTarget)[0] : undefined), [reportTarget])

  // These read `selected` defensively (it may be undefined here) so they can
  // sit above the early return below, alongside every other hook.
  const checkedStations = selected?.accessibility?.checkedStations ?? []
  const crowdStations = selected?.crowd?.stations ?? []

  // Phase 4 fix (B7) — this useMemo used to come AFTER `if (!selected) return
  // null`, so it ran on some renders and not others depending on `selected`.
  // That's a Rules-of-Hooks violation: React requires every hook to run in
  // the same order on every render of this component, or it throws
  // "Rendered fewer hooks than expected". Moving both this memo and the
  // early return below it (instead of between them) fixes that — every hook
  // in this component now runs unconditionally on every render.
  const reportStationId = useMemo(() => {
    if (!reportStation) return null
    const match =
      checkedStations.find((s) => s.stationName === reportStation.from.name) ??
      crowdStations.find((s) => s.stationName === reportStation.from.name)
    return match?.stationId ?? null
  }, [reportStation, checkedStations, crowdStations])

  if (!selected) return null

  const weather = selected.weatherImpact?.weather

  async function submitCrowdReport() {
    if (!reportStation || !reportStationId) return
    setReportMessage("")
    setReportError("")
    try {
      await intelligenceService.reportCrowd({
        stationId: reportStationId,
        stationName: reportStation.from.name,
        transportMode: reportStation.mode === "metro" ? "metro" : "bus",
        crowdLevel,
      })
      setReportMessage("Crowd report submitted.")
    } catch (err) {
      setReportError(err instanceof Error ? err.message : "Crowd report failed.")
    }
  }

  async function submitAccessibilityReport() {
    if (!reportStation || !reportStationId) return
    setReportMessage("")
    setReportError("")
    try {
      const result = await intelligenceService.reportAccessibilityIssue({
        stationId: reportStationId,
        stationName: reportStation.from.name,
        issueType: accessibilityIssue,
        description: `User reported ${accessibilityIssue.split("_").join(" ")} at ${reportStation.from.name}.`,
      })
      setReportMessage(result?.nextStep ?? "Accessibility issue submitted for verification.")
    } catch (err) {
      setReportError(err instanceof Error ? err.message : "Accessibility report failed.")
    }
  }

  // What you can do with the chosen route: start it (the one green button), swap to a Plan B, or keep it. Directly under
  // the answer, so the choice and its actions are never far apart.
  const actions = (
    <div className="space-y-2.5">
      {onStartNavigation && (
        <Button variant="go" size="lg" fullWidth onClick={() => onStartNavigation(selected)} icon={<Navigation className="h-4 w-4" />}>
          {t("res.start")}
        </Button>
      )}
      <div className="flex gap-2 [&>*]:flex-1">
        {onSwap && (
          <Button variant="outline" onClick={() => onSwap(selected)} icon={<Shuffle className="h-3.5 w-3.5" />}>
            {t("res.swap")}
          </Button>
        )}
        {onSaveRoute && (
          <Button variant="outline" onClick={() => void onSaveRoute(selected)} loading={saveRouteStatus === "saving"} icon={<Bookmark className="h-3.5 w-3.5" />}>
            {t("res.saveRoute")}
          </Button>
        )}
        {onSaveJourney && (
          <Button variant="outline" onClick={() => void onSaveJourney(selected)} loading={saveStatus === "saving"} icon={<Save className="h-3.5 w-3.5" />}>
            {t("res.saveJourney")}
          </Button>
        )}
        {onSignInToSave && (
          <Button variant="outline" onClick={onSignInToSave} icon={<Bookmark className="h-3.5 w-3.5" />}>
            {t("res.signInToSave")}
          </Button>
        )}
      </div>
      {saveMessage && (
        <p role="status" className={`text-sm font-medium ${saveStatus === "error" ? "text-red-800" : "text-go-800"}`}>{saveMessage}</p>
      )}
      {saveRouteMessage && (
        <p role="status" className={`text-sm font-medium ${saveRouteStatus === "error" ? "text-red-800" : "text-go-800"}`}>{saveRouteMessage}</p>
      )}
    </div>
  )

  // The one-line reason under the answer: why the first route is first; for another one, what it is like. The full set is in
  // "Why this route?". Two things are not said twice: with only autos on the list, the note on top says why there is no metro;
  // and the card has its own line for the same ride in another vehicle, the first reason of such a route.
  const onlyByRoad = routes.every((route) => transitSegments(route).length === 0)
  const topReason =
    (selectedIndex === 0 && !(noMetro && onlyByRoad) ? selected.whyFirst?.[0] : undefined) ??
    selected.profileFit?.reasons?.[selected.sameRideBy ? 1 : 0] ??
    selected.whyRecommended?.[0]
  const heroLabel = selectedIndex === 0 ? (group && group.people > 1 ? t("res.bestForGroup") : t("res.bestForYou")) : t("res.option", { n: selectedIndex + 1 })
  const quieterClock = quieterTime ? formatClock(new Date(quieterTime.leaveAtIso)) : ""
  const reportOf = (id: string) => {
    const check = failSafe?.[id]
    return check?.status === "done" ? check.report : undefined
  }
  const hasWhy = Boolean(
    selected.profileFit || (selected.whyFirst && selected.whyFirst.length) || (selected.whyRecommended && selected.whyRecommended.length) ||
      (profileRules && profileRules.length) || weatherEffect || busAlternativeNote || (excludedRoutes && excludedRoutes.length),
  )

  return (
    <div className="space-y-5">
      {/* The trip in one line, and where the data comes from (see "Explain this route") */}
      <div className="flex items-center justify-between gap-3 px-1 text-sm text-navy-600">
        <p className="min-w-0 truncate">
          <span className="font-semibold text-navy-800">{origin.name}</span> → <span className="font-semibold text-navy-800">{destination.name}</span>
        </p>
        <Badge variant="warning" dot className="flex-shrink-0">{t("res.dataBadge")}</Badge>
      </div>

      {/* Travel Together: who the route was planned for, and each combined rule with who needs it */}
      {group && group.people > 1 && (
        <section aria-label="Travelling together" className="rounded-panel border border-brand-200 bg-brand-50 px-4 py-3">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-2 text-sm font-semibold text-brand-900 [&::-webkit-details-marker]:hidden">
              <span className="flex items-start gap-2"><Users className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> {t("res.plannedFor", { n: group.people, who: group.description })}</span>
              <span className="flex-shrink-0 text-xs font-medium text-brand-700 group-open:hidden">{group.rules.length} rules</span>
            </summary>
          <ul className="mt-2 space-y-1">
            {group.rules.map((r) => (
              <li key={r.rule} className="flex items-start gap-1.5 text-sm text-brand-900">
                <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                <span>{r.rule}{r.for.length > 0 && !r.for.includes("everyone") ? <span className="text-brand-700"> — for {r.for.join(", ")}</span> : null}</span>
              </li>
            ))}
          </ul>
          </details>
        </section>
      )}

      {notice && (
        <p role="status" className="flex items-start gap-2 rounded-panel border border-go-200 bg-go-50 px-4 py-3 text-sm font-medium text-go-900">
          <Shuffle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}

      {/* The weather, in one line (the rule and what it changed are under "Why this route?") */}
      <WeatherBanner weather={weatherReport} />

      {/* Monsoon mode: the flooding spots avoided or near the route, and reporting flooding for other riders */}
      <MonsoonBanner monsoon={monsoon} onReport={onReportFlood} onSignIn={onReportFlood ? undefined : onSignInToSave} placeLabel={origin.name.split(",")[0]} />

      {/* Why there is no metro, and a time near this one when its trains have room */}
      {(noMetro || quieterTime) && (
        <div className="flex items-start gap-2 rounded-panel bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <TrainFront className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <div className="space-y-2">
            {noMetro && <p>{t(noMetro.reason === "closed" && leavingNow ? "plan.nightNote" : `res.noMetro.${noMetro.reason}`)}</p>}
            {quieterTime && <p>{t("res.quieter", { now: quieterTime.nowPercent, full: quieterTime.fullPercent, time: quieterClock })}</p>}
            {quieterTime && onRetime && (
              <Button variant="outline" onClick={() => onRetime(quieterTime.leaveAtIso.slice(11, 16))}>{t("res.planFor", { time: quieterClock })}</Button>
            )}
          </div>
        </div>
      )}

      {/* The answer */}
      <section aria-label={heroLabel} className="space-y-3">
        <RouteCard route={selected} selected index={selectedIndex} onSelect={() => onSelectRoute(selectedIndex)} variant="hero" heroLabel={heroLabel} groupFare={groupFares?.[selected.id]} failSafe={reportOf(selected.id)} />
        {topReason && (
          <p className="flex items-start gap-2 px-1 text-sm font-medium text-navy-700">
            <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-600" aria-hidden="true" />
            <span>{stripLeadingEmoji(topReason)}</span>
          </p>
        )}
        {actions}
      </section>

      {/* A new search starts with a fresh list */}
      <OtherOptions key={routes.map((route) => route.id).join()} routes={routes} selectedIndex={selectedIndex} onSelectRoute={onSelectRoute} groupFares={groupFares} reportOf={reportOf} />

      {/* What to do if the bus does not come, a lift is out or it pours: known before leaving */}
      <FailSafePanel check={failSafe?.[selected.id]} onRetry={onRetryFailSafe ? () => onRetryFailSafe(selected.id) : undefined} />

      {/* The journey leg by leg */}
      <SegmentTimeline route={selected} profile={selected.accessibility?.profile} />

      {/* Why this route? Everything that explains the choice, folded until asked for */}
      {hasWhy && (
        <details className="group rounded-panel border border-navy-100 bg-white shadow-card">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 font-display text-base font-semibold text-navy-800 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand-600" aria-hidden="true" /> {t("res.why")}</span>
            <span className="text-sm font-medium text-brand-700 group-open:hidden">{t("res.show")}</span>
            <span className="hidden text-sm font-medium text-brand-700 group-open:inline">{t("res.hide")}</span>
          </summary>
          <div className="space-y-4 border-t border-navy-100 px-4 pb-4 pt-4">
            {/* Accessibility profiles: why this route suits the rider (decided by the profile's own rules) */}
            {selected.profileFit && (
              <section aria-label="Why this route suits you" className="space-y-2 rounded-panel border border-go-200 bg-go-50 p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-go-900">
                  <Sparkles className="h-4 w-4 text-go-700" aria-hidden="true" />
                  {selected.profileFit.headline}
                </div>
                <ul className="space-y-1">
                  {selected.profileFit.reasons.map((reason) => (
                    <li key={reason} className="flex items-start gap-1.5 text-sm text-go-900">
                      <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-go-700" aria-hidden="true" />
                      <span>{stripLeadingEmoji(reason)}</span>
                    </li>
                  ))}
                </ul>
                {selected.profileFit.tips.length > 0 && (
                  <ul className="space-y-1 border-t border-go-200 pt-2">
                    {selected.profileFit.tips.map((tip) => (
                      <li key={tip} className="text-sm text-go-800">Tip: {tip}</li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {/* Why the first route beat the second (from the ranking's own score breakdown) */}
            {selectedIndex === 0 && selected.whyFirst && selected.whyFirst.length > 0 && (
              <section aria-label="Why this route is first" className="space-y-1 text-sm text-navy-700">
                <p className="font-semibold text-navy-900">Why this route beat the next one</p>
                <ul className="space-y-0.5">
                  {selected.whyFirst.map((reason) => <li key={reason}>• {reason}</li>)}
                </ul>
                {selected.isPersonalized && typeof selected.defaultRank === "number" && selected.defaultRank !== 1 && (
                  <p className="font-medium text-brand-800">Without your travel history this route would be #{selected.defaultRank} — TransitDNA moved it up for you.</p>
                )}
              </section>
            )}

            {/* The engine's plain reasons */}
            {!selected.profileFit && selected.whyRecommended && selected.whyRecommended.length > 0 && (
              <section aria-label="Why TransitSwap recommends this route" className="space-y-1.5">
                <p className="text-sm font-semibold text-navy-900">Why TransitSwap Recommends This Route</p>
                {selected.whyRecommended.map((reason, idx) => (
                  <p key={idx} className="flex items-start gap-1.5 text-sm text-navy-700">
                    <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-go-700" aria-hidden="true" />
                    <span>{stripLeadingEmoji(reason)}</span>
                  </p>
                ))}
                {selected.transitDnaScore !== undefined && (
                  <Badge variant="brand" className="font-bold">TransitDNA Match: {selected.transitDnaScore}%</Badge>
                )}
                {selected.transitDnaScore !== undefined && !selected.isPersonalized && <p className="text-sm text-navy-600">{t("res.matchNote")}</p>}
              </section>
            )}

            {busAlternativeNote && (
              <div className="flex items-start gap-2 rounded-panel bg-brand-50 px-3 py-2.5">
                <Bus className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-700" aria-hidden="true" />
                <p className="text-sm text-brand-800">{busAlternativeNote}</p>
              </div>
            )}

            {/* What the weather changed */}
            <WeatherEffect effect={weatherEffect} />

            {/* The rules this profile was planned with — so the result can be checked against them */}
            {profileRules && profileRules.length > 0 && (
              <section aria-label="How this profile was planned" className="space-y-1.5">
                <p className="text-sm font-semibold text-navy-900">How this profile was planned</p>
                <ul className="space-y-1">
                  {profileRules.map((rule) => (
                    <li key={rule} className="flex items-start gap-1.5 text-sm text-navy-700">
                      <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-brand-700" aria-hidden="true" />
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Routes that were ruled out for this profile, with the reason for each */}
            {excludedRoutes && excludedRoutes.length > 0 && (
              <ExcludedRoutes routes={excludedRoutes} profileLabel={profileLabel ?? "this profile"} variant="some-left" />
            )}

            {/* Where every fact on the route comes from, and how its score was built */}
            <ExplainRoute route={selected} />
          </div>
        </details>
      )}

      {/* Timing, crowding, weather and reports for the chosen route */}
      <details className="group rounded-panel border border-navy-100 bg-white shadow-card">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 font-display text-base font-semibold text-navy-800 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2"><Clock className="h-5 w-5 text-brand-600" aria-hidden="true" /> {t("res.timing")}</span>
          <span className="text-sm font-medium text-brand-700 group-open:hidden">{t("res.show")}</span>
          <span className="hidden text-sm font-medium text-brand-700 group-open:inline">{t("res.hide")}</span>
        </summary>
        <div className="space-y-4 border-t border-navy-100 px-4 pb-4 pt-4">
      {/* Reliability & Predictive Intelligence */}
      <div className="grid grid-cols-1 gap-3">
        {/* Confidence Interval Card */}
        <div className={`${PANEL} space-y-2`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
              <Clock className="h-4 w-4 text-brand-700" aria-hidden="true" /> Arrival Confidence Interval
            </div>
            <Badge variant="info">
              {!selected.confidenceInterval
                ? "Unavailable"
                : selected.confidenceInterval.isDataDriven === false
                ? "Prototype estimate"
                : `${selected.confidenceInterval.confidenceLevelPercent}% Confidence`}
            </Badge>
          </div>
          <p className="font-display text-lg font-bold text-navy-900">
            {selected.confidenceInterval
              ? `${selected.confidenceInterval.expectedArrivalMin} – ${selected.confidenceInterval.expectedArrivalMax}`
              : "Arrival estimate unavailable"}
          </p>
          <p className="text-xs text-navy-600">
            {selected.confidenceInterval?.explanation ?? "Estimated arrival window based on historical segment variance."}
          </p>
        </div>



        {/* Missed Connection Risk Card */}
        <div className={`${PANEL} space-y-2`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
              <Activity className="h-4 w-4 text-amber-700" aria-hidden="true" /> Missed Connection Risk (Monte Carlo)
            </div>
            <Badge variant={selected.missedConnectionRisk?.riskLevel === "HIGH" ? "danger" : selected.missedConnectionRisk?.riskLevel === "MEDIUM" ? "warning" : "success"}>
              {selected.missedConnectionRisk?.overallRiskPercent ?? 0}% Risk
            </Badge>
          </div>
          <p className="text-xs font-medium text-navy-700">
            {selected.missedConnectionRisk?.summary ?? "Direct journey with zero transfer risk."}
          </p>

          {selected.missedConnectionRisk?.transfers && selected.missedConnectionRisk.transfers.length > 0 && (
            <div className="space-y-1 border-t border-navy-100 pt-1">
              {selected.missedConnectionRisk.transfers.map((t, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-xs text-navy-600">
                  <span>Transfer at {t.transferStation} ({t.fromSegmentMode} → {t.toSegmentMode}):</span>
                  <span className="font-semibold">{t.estimatedRiskPercent}% risk</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Smart Departure Suggestion */}
      {selected.departureSuggestion ? (
        <div className="flex items-start gap-3 rounded-panel bg-brand-50 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-brand-700" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-brand-900">Smart Departure Recommendation</p>
            <p className="text-xs text-brand-800">
              Recommended departure: <span className="font-bold">{selected.departureSuggestion.suggestedDepartureTime}</span> (Expected arrival ~{selected.departureSuggestion.expectedArrival}).
            </p>
            <p className="text-xs text-brand-800">{selected.departureSuggestion.reason}</p>
            {selected.departureSuggestion.reliabilityGainPercent > 0 && (
              <p className="text-xs text-brand-800">
                Estimated missed-connection risk improvement: {selected.departureSuggestion.reliabilityGainPercent}%
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-panel bg-navy-100/60 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-navy-500" aria-hidden="true" />
          <p className="text-xs text-navy-600">
            Select a departure time to calculate a smart departure recommendation.
          </p>
        </div>
      )}

      {/* Weather, Accessibility, Crowd Context */}
      <div className="grid grid-cols-1 gap-3">
        <div className={`${PANEL} space-y-2`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
            <CloudSun className="h-4 w-4 text-brand-700" aria-hidden="true" /> Weather Context
          </div>
          {weather ? (
            <>
              <p className="font-display text-xl font-bold text-navy-900">{weather.temperatureC}°C</p>
              <p className="text-xs text-navy-600">{weather.condition} · wind {weather.windKph} km/h · rain {weather.rainMm} mm</p>
              <Badge variant={selected.weatherImpact?.level === "high" ? "danger" : selected.weatherImpact?.level === "medium" ? "warning" : "success"}>
                {selected.weatherImpact?.summary}
              </Badge>
              <p className="text-xs text-navy-500">{weather.source}</p>
            </>
          ) : (
            <p className="text-xs text-navy-600">Weather information temporarily unavailable.</p>
          )}
        </div>

        <div className={`${PANEL} space-y-2`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
            <ShieldCheck className="h-4 w-4 text-brand-700" aria-hidden="true" /> Accessibility Check
          </div>
          <Badge variant={selected.accessibility?.status === "accessible" ? "success" : selected.accessibility?.status === "not_accessible" ? "danger" : "warning"}>
            {selected.accessibility?.status.replace("_", " ") ?? "unknown"}
          </Badge>
          <p className="text-xs text-navy-600">{selected.accessibility?.summary}</p>
          {selected.accessibility && selected.accessibility.warnings.length > 0 && (
            <ul className="space-y-1 rounded-control border border-amber-200 bg-amber-50 px-2.5 py-2">
              {selected.accessibility.warnings.map((warning, i) => (
                <li key={i} className="flex items-start gap-1.5 text-xs text-amber-800">
                  <AlertCircle className="mt-0.5 h-3 w-3 flex-shrink-0" aria-hidden="true" />
                  <span>{warning}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-1">
            {checkedStations.slice(0, 3).map((station) => (
              <p key={station.stationId} className="text-xs text-navy-600">
                {station.stationName}: {station.status.replace("_", " ")}
              </p>
            ))}
          </div>
        </div>

        <div className={`${PANEL} space-y-2`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
            <Users className="h-4 w-4 text-amber-700" aria-hidden="true" /> Crowd on this route
          </div>
          <Badge variant={selected.crowd?.level === "LOW" ? "success" : selected.crowd?.level === "HIGH" ? "danger" : "warning"}>
            {selected.crowd?.level ?? "Unavailable"}
          </Badge>
          <p className="text-xs text-navy-600">{selected.crowd?.summary}</p>
          <p className="text-xs text-navy-500">{sourceLabel(selected.crowd?.source)}</p>
          <div className="space-y-1">
            {selected.crowd?.legs && selected.crowd.legs.length > 0
              ? selected.crowd.legs.map((leg) => (
                  <div key={leg.segmentId}>
                    <p className="text-xs text-navy-600">
                      <span className="font-semibold text-navy-700">{leg.label}</span> {leg.from} → {leg.to}:{" "}
                      <span className="font-semibold">{leg.level ?? "unknown"}</span>
                      {leg.onboardRidersPerHour !== undefined && <> · ~{leg.onboardRidersPerHour.toLocaleString("en-IN")} riders/hour on the busiest stretch</>}
                    </p>
                    {leg.hourlyLoads && <CrowdCurve loads={leg.hourlyLoads} hour={boardingHour(selected, leg.segmentId)} label={`${leg.label} ${leg.from} to ${leg.to}`} />}
                  </div>
                ))
              : crowdStations.slice(0, 2).map((station) => (
                  <p key={station.stationId} className="text-xs text-navy-600">
                    {station.stationName}: {station.crowdLevel ?? "unknown"} ({sourceLabel(station.source)})
                  </p>
                ))}
          </div>
          {onRetime && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-navy-100 pt-2" role="group" aria-label="Try another departure time">
              <span className="text-xs font-medium text-navy-600">Try another time:</span>
              {RETIME_CHOICES.map((t) => (
                <button key={t} type="button" onClick={() => onRetime(t)} className="min-h-8 rounded-full bg-navy-100 px-2.5 py-1 text-xs font-semibold text-navy-700 hover:bg-navy-200">
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Last-Mile Connectivity Section */}
      {selected.lastMileOptions && selected.lastMileOptions.length > 0 && (
        <div className={`${PANEL} space-y-2`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
            <Compass className="h-4 w-4 text-brand-700" aria-hidden="true" /> Last-Mile Connectivity Options
          </div>
          <div className="grid grid-cols-1 gap-2 pt-1">
            {selected.lastMileOptions.map((opt, idx) => (
              <div
                key={idx}
                className={`rounded-control border p-3 ${
                  opt.isRecommended ? "border-brand-300 bg-brand-50" : "border-navy-200 bg-navy-50/60"
                }`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-navy-800">{opt.mode}</span>
                  {opt.isRecommended && <Badge variant="brand">Recommended</Badge>}
                </div>
                <p className="text-xs font-medium text-navy-700">{opt.instruction}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* User Reporting Section */}
      {reportStation && (
        <div className={`${PANEL} space-y-3`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-navy-800">
            <Database className="h-4 w-4 text-navy-500" aria-hidden="true" /> Submit User Feedback / Crowd Report for {reportStation.from.name}
          </div>
          {onSignInToSave ? (
            <p className="text-xs text-navy-600">
              Rider reports change routes for everyone, so they need an account.{" "}
              <button type="button" onClick={onSignInToSave} className="font-semibold text-brand-700 underline underline-offset-2 hover:text-brand-800">
                Sign in to report
              </button>
            </p>
          ) : reportStationId ? (
            <div className="grid grid-cols-1 items-start gap-4">
              <div className="space-y-2">
                <p id="crowd-report-label" className="text-xs font-semibold text-navy-600">How crowded is it?</p>
                <div role="group" aria-labelledby="crowd-report-label" className="grid grid-cols-3 gap-1.5">
                  {CROWD_OPTIONS.map((opt) => {
                    const Icon = opt.icon
                    const isChosen = crowdLevel === opt.value
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isChosen}
                        onClick={() => setCrowdLevel(opt.value)}
                        className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-control px-2 py-2.5 text-center transition-colors ${
                          isChosen ? "bg-brand-500 text-white shadow-card" : "bg-navy-100 text-navy-700 hover:bg-navy-200"
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        <span className="text-xs font-semibold leading-tight">{opt.label}</span>
                      </button>
                    )
                  })}
                </div>
                <Button size="sm" variant="outline" fullWidth onClick={() => void submitCrowdReport()}>Report</Button>
              </div>
              <div className="space-y-2">
                <label htmlFor="accessibility-issue" className="block text-xs font-semibold text-navy-600">
                  Report an accessibility issue
                </label>
                <select
                  id="accessibility-issue"
                  value={accessibilityIssue}
                  onChange={(event) => setAccessibilityIssue(event.target.value)}
                  className="min-h-11 w-full rounded-control border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"
                >
                  <option value="lift_unavailable">Lift unavailable</option>
                  <option value="ramp_blocked">Ramp blocked</option>
                  <option value="escalator_not_working">Escalator not working</option>
                  <option value="stairs_issue">Stairs issue</option>
                  <option value="other">Other issue</option>
                  <option value="working_again">Working again (it is fixed)</option>
                </select>
                <Button size="sm" variant="outline" fullWidth icon={<ShieldAlert className="h-3.5 w-3.5" />} onClick={() => void submitAccessibilityReport()}>
                  Report issue
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-navy-600">
              This station is currently using demo station context. Reports are saved locally for evaluation.
            </p>
          )}
          {reportMessage && <p className="text-xs font-medium text-go-800">{reportMessage}</p>}
          {reportError && <p className="text-xs font-medium text-red-800">{reportError}</p>}
        </div>
      )}

        </div>
      </details>

      {/* The same trip for every profile — the profile rules at work, side by side */}
      {onCompareProfiles && <CompareProfiles onCompare={onCompareProfiles} />}

      <p className="flex items-center justify-center gap-1.5 pt-1 text-center text-xs text-navy-500">
        <Navigation className="h-3.5 w-3.5 flex-shrink-0 text-brand-600" aria-hidden="true" />
        {t("res.dataNote")}
      </p>
    </div>
  )
}
