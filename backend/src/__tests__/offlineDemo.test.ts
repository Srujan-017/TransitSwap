import net from "net"
import dns from "dns"

/** Upgrade plan, task 17: on exam day the demo trips still work with no internet, along real roads. */

// No internet: every connection that leaves this computer is refused, and counted.
let refused = 0
const local = /^(localhost|127\.|::1)/
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string; path?: string } | undefined
  if (first && typeof first === "object" && !first.path && first.host && !local.test(first.host)) {
    refused++
    process.nextTick(() => this.destroy(Object.assign(new Error("no internet"), { code: "ENETUNREACH" })))
    return this
  }
  return (connect as (...a: unknown[]) => net.Socket).apply(this, args)
} as typeof net.Socket.prototype.connect
const lookup = dns.lookup
;(dns as { lookup: unknown }).lookup = (host: string, ...rest: unknown[]) => {
  if (local.test(host)) return (lookup as (...a: unknown[]) => void)(host, ...rest)
  refused++
  ;(rest[rest.length - 1] as (e: Error) => void)(Object.assign(new Error("no internet"), { code: "ENOTFOUND" }))
}

import { PREWARM_TRIPS } from "../services/prewarm"
import { planTrip } from "../services/tripPlanner"

let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

async function run() {
  console.log("🧪 Running the demo trips with no internet...\n")
  assert(await fetch("https://example.com").then(() => false, () => true) && refused > 0, "the internet really is blocked in this test")
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  assert(JSON.stringify(require("../../../scripts/demo-trips.json")) === JSON.stringify(PREWARM_TRIPS), "npm run demo:local checks these same five trips")
  for (const weather of ["clear", "heavy_rain", undefined] as const) {
    for (const trip of PREWARM_TRIPS) {
      const plan = await planTrip({ ...trip, profile: "standard", ...(weather ? { weather } : {}) } as Parameters<typeof planTrip>[0])
      const name = `${trip.origin.name} → ${trip.destination.name} (${weather ?? "live weather, which cannot be fetched"})`
      const first = plan.rankedRoutes[0]
      assert(Boolean(first), `${name}: there is a route`)
      // One walk at Silk Board has no usable path in the road map, online or not: it is a straight line, and says so (pathNote).
      const road = (first?.segments ?? []).filter((s) => s.mode === "walking" || s.mode === "auto" || (s.mode as string) === "cab")
      assert(road.every((s) => !s.estimated && (s.geometry.coordinates.length > 2 || Boolean(s.pathNote))), `${name}: its road legs follow real streets (${road.map((s) => `${s.mode} ${s.distanceMeters} m${s.estimated ? " estimated" : ""}, ${s.geometry.coordinates.length} points`).join("; ")})`)
    }
  }
  console.log(failed === 0 ? `\n🎉 ALL ${passed} OFFLINE DEMO CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
