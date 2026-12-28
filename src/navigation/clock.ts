const clockText = (hours: number, minutes: number) => `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`

/** "8:36 AM" — the clock time the rest of the app shows (the backend formats times the same way). */
export function formatClock(date: Date): string {
  return clockText(date.getHours(), date.getMinutes())
}

/**
 * An exact moment sent by the server, as the clock shows it in India (UTC+5:30, no summer time). A trip in Bengaluru
 * arrives at 9:40 AM there, also for a family member who follows it from another country.
 */
export function formatIndiaClock(iso: string): string {
  const india = new Date(new Date(iso).getTime() + 330 * 60_000)
  return clockText(india.getUTCHours(), india.getUTCMinutes())
}
