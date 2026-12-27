import { useState } from "react"
import { Check, Undo2 } from "lucide-react"
import Button from "../components/ui/Button"
import Card from "../components/ui/Card"
import Input from "../components/ui/Input"
import PageHeader from "../components/ui/PageHeader"
import { ModeChips } from "../components/ui/ModeStrip"
import LocationSearch from "../components/routing/LocationSearch"
import { useAuthContext } from "../context/AuthContext"
import OutboxNotice from "../components/field/OutboxNotice"
import { newClientId, useOutbox } from "../hooks/useOutbox"
import { useStored } from "../hooks/useStored"
import { fieldService } from "../services/fieldService"
import { multimodalService } from "../services/multimodalService"
import type { GeoLocation } from "../types/map"
import type { MultimodalRoute } from "../types/multimodal"
import { formatTime } from "../utils/formatters"
import { planOf, rideSteps, toRide, type Ride, type RideDraft } from "../utils/rideLog"

/**
 * For the team: take a planned trip for real and log it by tapping (upgrade plan, task 7). The ride being taken and every
 * ride not yet confirmed by the server stay on the phone, so a locked screen or a dead zone loses nothing.
 */

function nowLocal(): string {
  const d = new Date(Date.now())
  const two = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:00`
}

function difference(ride: Ride): string {
  const off = Math.round(ride.actualMinutes - ride.plannedMinutes)
  if (off === 0) return "right on the planned time"
  return `${Math.abs(off)} ${Math.abs(off) === 1 ? "minute" : "minutes"} ${off > 0 ? "longer" : "shorter"} than planned`
}

export default function TestRidePage() {
  const { user } = useAuthContext()
  const owner = user?._id ?? user?.id ?? "me"
  const current = useStored<RideDraft | null>(`ts_ride:${owner}`, null)
  const [done, setDone] = useState("")
  const outbox = useOutbox<Ride>(`ts_rides_waiting:${owner}`, fieldService.saveRide, (ride) => setDone(`Ride saved: ${difference(ride)}.`))
  const [from, setFrom] = useState<GeoLocation | null>(null)
  const [to, setTo] = useState<GeoLocation | null>(null)
  const [routes, setRoutes] = useState<MultimodalRoute[]>([])
  const [planning, setPlanning] = useState(false)
  const [error, setError] = useState("")

  const draft = current.value
  const steps = draft ? rideSteps(draft) : []
  const nextStep = draft ? steps[draft.taps.length] : undefined
  const ride = draft ? toRide(draft) : null
  const tooShort = ride !== null && ride.actualMinutes < 1

  async function plan() {
    if (!from || !to) return
    setPlanning(true); setError(""); setDone(""); setRoutes([])
    try {
      const { routes: found } = await multimodalService.getRoutes(from, to, "standard", nowLocal())
      setRoutes(found)
      if (found.length === 0) setError("No route was found for this trip.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "The trip could not be planned. Try again.")
    } finally {
      setPlanning(false)
    }
  }

  function start(route: MultimodalRoute) {
    if (!from || !to) return
    current.set({ clientId: newClientId("ride"), from: from.name, to: to.name, plan: planOf(route), taps: [], fare: "" })
    setRoutes([])
  }

  function finish() {
    if (!ride || tooShort) return
    current.set(null)
    outbox.add(ride)
  }

  return (
    <div className="mx-auto max-w-xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader eyebrow="For the team" title="Log a test ride" subtitle="Take a planned trip for real. Tap as you go; the phone notes the times." />

      <OutboxNotice noun="ride" waiting={outbox.waiting.length} sending={outbox.sending} error={outbox.error} done={done} kept={current.kept && outbox.kept} onSend={outbox.sendAll} />
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}

      {draft ? (
        <Card>
          <h2 className="font-display font-semibold text-navy-900">{draft.from} to {draft.to}</h2>
          <p className="mb-4 text-sm text-navy-600">Planned: {Math.round(draft.plan.minutes)} minutes, ₹{draft.plan.fare}</p>
          <ol className="mb-4 space-y-2">
            {draft.taps.map((time, i) => (
              <li key={time + i} className="flex items-center gap-2 text-sm text-navy-800">
                <Check className="h-4 w-4 text-go-700" aria-hidden="true" />
                <span className="flex-1">{steps[i]?.label}</span>
                <time dateTime={time} className="tabular-nums">{formatTime(time)}</time>
              </li>
            ))}
          </ol>

          {nextStep ? (
            <>
              <p className="mb-2 text-sm text-navy-700">{nextStep.hint}</p>
              <Button
                variant="go" size="lg" fullWidth className="min-h-20 text-lg"
                onClick={() => current.set((now) => now && { ...now, taps: [...now.taps, new Date(Date.now()).toISOString()] })}
              >
                {nextStep.label}
              </Button>
            </>
          ) : (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); finish() }}>
              <Input
                id="fare-paid" label="Fare you paid, in rupees (all tickets and autos together)" inputMode="decimal" autoComplete="off" value={draft.fare}
                onChange={(e) => { const fare = e.target.value; current.set((now) => now && { ...now, fare }) }}
              />
              {tooShort && <p className="text-sm text-danger">This ride took less than a minute, so it cannot count. Start again when you ride.</p>}
              <Button type="submit" size="lg" fullWidth disabled={!ride || tooShort}>Save this ride</Button>
            </form>
          )}

          <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-navy-100 pt-3">
            <Button variant="ghost" icon={<Undo2 className="h-4 w-4" aria-hidden="true" />} disabled={draft.taps.length === 0}
              onClick={() => current.set((now) => now && { ...now, taps: now.taps.slice(0, -1) })}>
              Undo last tap
            </Button>
            <Button variant="ghost" onClick={() => { if (window.confirm("Throw this ride away?")) current.set(null) }}>Cancel ride</Button>
          </div>
        </Card>
      ) : (
        <Card>
          <div className="space-y-3">
            <div className="rounded-control border border-navy-200"><LocationSearch label="From" placeholder="Where do you start?" kind="origin" value={from} onSelect={setFrom} onClear={() => setFrom(null)} /></div>
            <div className="rounded-control border border-navy-200"><LocationSearch label="To" placeholder="Where are you going?" kind="destination" value={to} onSelect={setTo} onClear={() => setTo(null)} /></div>
            <Button fullWidth size="lg" loading={planning} disabled={!from || !to || planning} onClick={() => void plan()}>Find routes</Button>
            <p className="text-xs text-navy-600">Plan just before you leave: the plan assumes you start now. The start and end places are stored with the ride, so use a stop or landmark instead of a home address.</p>
          </div>
        </Card>
      )}

      {!draft && routes.length > 0 && (
        <ul className="space-y-3">
          {routes.map((route) => (
            <li key={route.id}>
              <Card>
                <ModeChips modes={route.segments.map((s) => s.mode)} />
                <p className="my-2 text-sm text-navy-800">{Math.round(route.totalDurationSeconds / 60)} minutes, ₹{Math.round(route.totalFare)}</p>
                <Button variant="outline" fullWidth onClick={() => start(route)}>
                  Ride this route: {planOf(route).legs.map((leg) => leg.name).join(", then ")}
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
