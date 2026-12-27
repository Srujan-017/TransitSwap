import { useCallback, useState } from "react"

/**
 * State that is also kept on this phone, so a locked screen, a reload or a dead battery loses nothing. Works in memory
 * alone when the browser allows no storage; `kept` then turns false, so the page can say so.
 */
export function useStored<T>(key: string, empty: T): { value: T; set: (next: T | ((now: T) => T)) => void; kept: boolean } {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved ? (JSON.parse(saved) as T) : empty
    } catch {
      return empty
    }
  })
  const [kept, setKept] = useState(true)
  const set = useCallback((next: T | ((now: T) => T)) => {
    setValue((now) => {
      const updated = typeof next === "function" ? (next as (now: T) => T)(now) : next
      try {
        if (updated === null || (Array.isArray(updated) && updated.length === 0)) localStorage.removeItem(key)
        else localStorage.setItem(key, JSON.stringify(updated))
        queueMicrotask(() => setKept(true))
      } catch {
        queueMicrotask(() => setKept(false))
      }
      return updated
    })
  }, [key])
  return { value, set, kept }
}
