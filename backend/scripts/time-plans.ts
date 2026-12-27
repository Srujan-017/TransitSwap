/**
 * How long a journey search takes for a rider: the 5 demo trips and 15 of the evaluation trips, one after another, on a
 * running server (the live site by default), then "compare all profiles" once.
 *
 *   npx ts-node scripts/time-plans.ts [--base http://localhost:5000] [--out file.json]
 */
import fs from "node:fs"
import { EVALUATION_SCENARIOS } from "../src/services/evaluationService"
import { PREWARM_TRIPS } from "../src/services/prewarm"

const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined }
const base = (arg("--base") ?? "https://transitswap-backend.onrender.com").replace(/\/+$/, "")
const DEPARTURE = "2026-12-28T08:45"
const middle = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }

async function timed(path: string, body: unknown) {
  const t0 = performance.now()
  const response = await fetch(`${base}/api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const json = (await response.json().catch(() => null)) as any
  return { seconds: Math.round(performance.now() - t0) / 1000, status: response.status, json }
}

async function main() {
  await fetch(`${base}/api/health`) // wakes a sleeping server, so its start is not counted as a search
  const rows: Array<{ trip: string; demo: boolean; seconds: number; status: number; estimatedLegs: number; roadLegs: number }> = []
  for (const [i, trip] of [...PREWARM_TRIPS, ...EVALUATION_SCENARIOS.slice(0, 15)].entries()) {
    const { seconds, status, json } = await timed("/routes/multimodal", { origin: trip.origin, destination: trip.destination, departureTime: DEPARTURE, profile: "standard", weather: "clear" })
    const legs = ((Array.isArray(json?.data) ? json.data : []) as any[]).flatMap((r) => r.segments).filter((s) => s.mode === "walking" || s.mode === "auto")
    rows.push({ trip: `${trip.origin.name} > ${trip.destination.name}`, demo: i < PREWARM_TRIPS.length, seconds, status, estimatedLegs: legs.filter((s) => s.estimated).length, roadLegs: legs.length })
    console.log(`${seconds.toFixed(1).padStart(5)} s  ${status}  ${rows[i].estimatedLegs}/${legs.length} legs estimated  ${rows[i].trip}`)
  }
  const compare = await timed("/routes/multimodal/compare-profiles", { origin: EVALUATION_SCENARIOS[16].origin, destination: EVALUATION_SCENARIOS[16].destination, departureTime: DEPARTURE, weather: "clear" })
  const result = {
    base, measuredAt: new Date().toISOString(),
    middleSeconds: middle(rows.map((r) => r.seconds)),
    demoMiddleSeconds: middle(rows.filter((r) => r.demo).map((r) => r.seconds)),
    otherMiddleSeconds: middle(rows.filter((r) => !r.demo).map((r) => r.seconds)),
    slowestSeconds: Math.max(...rows.map((r) => r.seconds)),
    estimatedLegs: rows.reduce((n, r) => n + r.estimatedLegs, 0), roadLegs: rows.reduce((n, r) => n + r.roadLegs, 0),
    compareProfilesSeconds: compare.seconds, compareProfilesStatus: compare.status, rows,
  }
  console.log(JSON.stringify({ ...result, rows: undefined }, null, 1))
  const out = arg("--out")
  if (out) fs.writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`)
}
void main()
