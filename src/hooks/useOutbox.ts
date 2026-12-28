import { useState } from "react"
import type { ApiError } from "../services/api"
import { useStored } from "./useStored"

/** Refused for what it says (not found, too large...), so the next one may still be accepted. */
const refused = (err: unknown) => [400, 404, 409, 413].includes((err as ApiError | null)?.status ?? 0)

/**
 * Things filled in on the road and not yet confirmed by the server. Each stays on this phone, through reloads and dead
 * zones, until the server has it. Every item carries its own `clientId`, so sending one twice is harmless.
 */
export function useOutbox<T extends { clientId: string }>(key: string, sendOne: (item: T) => Promise<void>, onSent: (item: T) => void) {
  const { value: waiting, set, kept } = useStored<T[]>(key, [])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")

  async function send(items: T[]) {
    setSending(true)
    setError("")
    for (const item of items) {
      try {
        await sendOne(item)
        set((list) => list.filter((other) => other.clientId !== item.clientId))
        onSent(item)
      } catch (err) {
        setError(`Not sent yet, but it is safe on this phone. ${err instanceof Error ? err.message : "There is no connection."}`)
        if (!refused(err)) break
      }
    }
    setSending(false)
  }

  return {
    waiting, sending, error, kept,
    sendAll: () => void send(waiting),
    add(item: T) {
      const all = [...waiting.filter((other) => other.clientId !== item.clientId), item]
      set(all)
      void send(all)
    },
  }
}

export const newClientId = (kind: string) => `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
