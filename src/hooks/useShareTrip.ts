import { useCallback, useEffect, useRef, useState } from "react"
import { shareService, type ShareKeys, type SharedStep } from "../services/shareService"
import type { MultimodalRoute } from "../types/multimodal"

export const SHARE_EVERY_MS = 15_000
const STORE = "ts_sharing"
const LINE_POINTS = 60

export interface ShareSnapshot {
  to: string
  destination: { latitude: number; longitude: number }
  steps: SharedStep[]
  legIndex: number
  arriveAt: Date
  done: boolean
  simulated: boolean
  /** Null until the phone (or the practice journey) knows where the rider is. */
  position: { latitude: number; longitude: number } | null
}
export type ShareStatus = "off" | "starting" | "on" | "ended" | "error"

/** The journey as the family sees it: each step in words, and its line with few enough points to send over a weak signal. */
export function stepsOf(route: MultimodalRoute): SharedStep[] {
  return route.segments.slice(0, 12).map((s) => {
    const points = s.geometry?.coordinates ?? []
    const gap = Math.max(1, (points.length - 1) / (LINE_POINTS - 1))
    const count = Math.min(points.length, LINE_POINTS)
    const path = Array.from({ length: count }, (_, i) => points[Math.min(points.length - 1, Math.round(i * gap))])
      .map(([lng, lat]) => [Number(lng.toFixed(5)), Number(lat.toFixed(5))] as [number, number])
    return {
      mode: s.mode, from: (s.from.name || "Start").slice(0, 160), to: (s.to.name || "Next stop").slice(0, 160),
      minutes: Math.min(600, Math.round(s.durationSeconds / 60)), ...(path.length > 1 ? { path } : {}),
    }
  })
}

const remember = (keys: ShareKeys | null) => {
  try {
    if (keys) sessionStorage.setItem(STORE, JSON.stringify(keys))
    else sessionStorage.removeItem(STORE)
  } catch { /* private browsing: the link still ends by itself */ }
}

/**
 * Shares this journey with whoever has the link, only after the rider starts it. Everything here fails quietly: navigation never
 * waits for it. Leaving navigation ends the link; after arriving it stays until it expires, so the family can see the arrival.
 */
export function useShareTrip(snapshot: ShareSnapshot) {
  const [status, setStatus] = useState<ShareStatus>("off")
  const [keys, setKeys] = useState<ShareKeys | null>(null)
  const now = useRef(snapshot)
  now.current = snapshot
  const keysRef = useRef<ShareKeys | null>(null)
  const sentSteps = useRef<SharedStep[] | null>(null)
  const busy = useRef(false)
  const mounted = useRef(true)

  const end = useCallback((next: ShareStatus) => {
    keysRef.current = null
    remember(null)
    if (!mounted.current) return
    setKeys(null)
    setStatus(next)
  }, [])

  const send = useCallback(async () => {
    const mine = keysRef.current
    const { position, legIndex, arriveAt, done, simulated, steps } = now.current
    if (!mine || !position || busy.current) return
    busy.current = true
    const changed = steps !== sentSteps.current
    try {
      await shareService.move(mine, { latitude: position.latitude, longitude: position.longitude, legIndex, arriveAt: arriveAt.toISOString(), done, simulated, ...(changed ? { steps } : {}) })
      sentSteps.current = steps
    } catch (err) {
      if ((err as { status?: number }).status === 404 && keysRef.current === mine) end("ended")
    } finally {
      busy.current = false
    }
  }, [end])

  const start = useCallback(async () => {
    setStatus("starting")
    const { to, destination, steps, arriveAt, simulated } = now.current
    try {
      const made = await shareService.start({ to, destination, steps, arriveAt: arriveAt.toISOString(), simulated })
      if (!mounted.current) return void shareService.stop(made).catch(() => {}) // the rider left while it was being made
      sentSteps.current = steps
      keysRef.current = made
      remember(made)
      setKeys(made)
      setStatus("on")
      void send()
    } catch {
      if (mounted.current) setStatus("error")
    }
  }, [send])

  /** Off at once on this phone; the server is asked twice, and the link ends by itself if it cannot be reached. */
  const stop = useCallback(async () => {
    const mine = keysRef.current
    end("off")
    if (mine) await shareService.stop(mine).catch(() => shareService.stop(mine).catch(() => {}))
  }, [end])

  useEffect(() => {
    if (status !== "on") return
    const timer = setInterval(() => void send(), SHARE_EVERY_MS)
    return () => clearInterval(timer)
  }, [status, send])

  // The arrival is news: it does not wait for the next turn.
  useEffect(() => {
    if (snapshot.done) void send()
  }, [snapshot.done, send])

  useEffect(() => {
    mounted.current = true
    try {
      const old = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as ShareKeys | null
      if (old && !keysRef.current) { remember(null); void shareService.stop(old).catch(() => {}) }
    } catch { /* nothing to end */ }
    return () => {
      mounted.current = false
      const mine = keysRef.current
      keysRef.current = null
      remember(null)
      if (mine && !now.current.done) void shareService.stop(mine).catch(() => {})
    }
  }, [])

  return { status, link: keys ? `${window.location.origin}/follow/${keys.token}` : null, start, stop }
}
