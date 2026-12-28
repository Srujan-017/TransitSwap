/**
 * "Now", for everything that plans a trip leaving now. Tests stop it, so an answer never depends on the hour they run at:
 * scripts/run-tests.js sets TEST_CLOCK for every test file, and a test that needs another hour uses setTimeForTesting.
 */
let stoppedAt: number | null = null

export function setTimeForTesting(at: Date | null): void {
  stoppedAt = at ? at.getTime() : null
}

export function currentTime(): Date {
  if (stoppedAt !== null) return new Date(stoppedAt)
  return process.env.TEST_CLOCK ? new Date(process.env.TEST_CLOCK) : new Date()
}
