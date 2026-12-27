/**
 * Which bus stops to survey first: the stops the demo trips use, then those the fastest routes of the accessibility study
 * use most (scripts/data/accessibility-study-88.json). Writes docs/field/stops-to-survey.md for printing and
 * src/data/surveyStops.json for the survey form.
 *
 *   npx ts-node --transpile-only scripts/rank-survey-stops.ts
 */
process.env.WEATHER_SOURCE = "clear"
import fs from "node:fs"
import path from "node:path"
import { BUS_STOPS } from "../src/data/transitData"
import { PREWARM_TRIPS } from "../src/services/prewarm"
import { routingService } from "../src/services/routingService"
import { planTrip } from "../src/services/tripPlanner"

const ROOT = path.join(__dirname, "../..")
const TOP = 30

async function main() {
  // The demo trips' road legs are saved in the repo, so the public router is not needed (or asked).
  routingService.getRoute = async () => { throw new Error("offline") }
  const uses = (JSON.parse(fs.readFileSync(path.join(__dirname, "data/accessibility-study-88.json"), "utf8")) as { fastestRouteStops: Record<string, number> }).fastestRouteStops
  const demo = new Map<string, number>()
  for (const trip of PREWARM_TRIPS) {
    for (const profile of ["standard", "cheapest", "senior"] as const) {
      const plan = await planTrip({ ...trip, profile, weather: "clear", departureTime: "2026-12-28T08:45" }, { skipWeatherEffect: true })
      for (const segment of plan.rankedRoutes.flatMap((route) => route.segments)) {
        if (segment.mode === "bus") for (const end of [segment.from.name, segment.to.name]) demo.set(end, (demo.get(end) ?? 0) + 1)
      }
    }
  }
  const ranked = BUS_STOPS
    .map((stop) => ({ id: stop.id, name: stop.name, latitude: stop.latitude, longitude: stop.longitude, uses: uses[stop.name] ?? 0, demo: demo.has(stop.name) }))
    .sort((a, b) => Number(b.demo) - Number(a.demo) || b.uses - a.uses || a.name.localeCompare(b.name))
  const trips = (JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/accessibilityStudy.json"), "utf8")) as { today: { trips: number } }).today.trips
  const covered = ranked.slice(0, TOP).reduce((n, s) => n + s.uses, 0), all = ranked.reduce((n, s) => n + s.uses, 0)

  fs.writeFileSync(path.join(ROOT, "src/data/surveyStops.json"), `[\n${ranked.map(({ demo: inDemo, ...s }, i) => JSON.stringify({ ...s, first: i < TOP, ...(inDemo ? { demo: true } : {}) })).join(",\n")}\n]\n`)
  fs.mkdirSync(path.join(ROOT, "docs/field"), { recursive: true })
  const map = (s: { latitude: number; longitude: number }) => `https://www.openstreetmap.org/?mlat=${s.latitude}&mlon=${s.longitude}#map=19/${s.latitude}/${s.longitude}`
  fs.writeFileSync(path.join(ROOT, "docs/field/stops-to-survey.md"), `# Bus stops to survey first

The ${TOP} stops that matter most: the ones our demo trips use, then the ones used most by the fastest routes of ${trips} sampled
trips. Together they are ${Math.round((100 * covered) / all)}% of all bus-stop uses in those routes. Written by \`backend/scripts/rank-survey-stops.ts\`.

1. Sign in on your phone and open **transit-swap.vercel.app/field/stop**.
2. Choose the stop, answer the six questions, and take one photo of the stop. **No faces and no number plates.**
3. Tap **Save this survey**. Without signal it stays on the phone; send it later from the same page.
4. An admin approves it in Admin > Stop surveys. Routes use it from then on.

If you are not sure about an answer, choose "Not sure". Never guess.

| Done | # | Stop | Used by | Map |
|---|---|---|---|---|
${ranked.slice(0, TOP).map((s, i) => `| ☐ | ${i + 1} | ${s.name} | ${s.demo ? "a demo trip, " : ""}${s.uses} routes | [open](${map(s)}) |`).join("\n")}
`)
  console.log(`${ranked.filter((s) => s.demo).length} demo stops; the top ${TOP} cover ${covered} of ${all} uses`)
  console.log(ranked.slice(0, TOP).map((s) => `${s.name}${s.demo ? "*" : ""} ${s.uses}`).join(" | "))
  const names = new Set(BUS_STOPS.map((s) => s.name)); if (names.size !== BUS_STOPS.length) console.log(`note: ${BUS_STOPS.length - names.size} stops share a name`)
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
