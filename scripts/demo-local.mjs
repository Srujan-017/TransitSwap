#!/usr/bin/env node
// The whole app on this laptop, for exam day (upgrade plan, task 17): the real server on a temporary database, and the built site.
// Nothing goes to the live site or its database; everything is gone when it stops. The demo trips need no internet
// (their road legs are saved in the repo): only the map background is missing.
//
//   npm run demo:local             start it, then open http://localhost:5173 (stop with Ctrl+C)
//   npm run demo:local -- --check  start it, plan the five demo trips, say what was found, and stop
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const API = "http://localhost:5000/api"
const SITE = "http://localhost:5173"
const VITE = path.join(ROOT, "node_modules", "vite", "bin", "vite.js")
const BUILT = path.join("node_modules", ".cache", "demo-local")
const running = []

function stop(code) {
  for (const child of running) child.kill()
  process.exit(code)
}
process.on("SIGINT", () => stop(0))
process.on("SIGTERM", () => stop(0))

function start(name, args, options = {}) {
  let log = ""
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], ...options })
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { log = (log + text).slice(-4000) })
  child.failed = new Promise((_, reject) => child.on("exit", (code) => {
    if (code !== 0 && code !== null) reject(new Error(`${name} stopped (code ${code}).\n${log}`))
  }))
  child.failed.catch(() => {})
  child.done = new Promise((resolve) => child.on("exit", resolve))
  running.push(child)
  return child
}

const inUse = (port) => new Promise((resolve) => {
  const socket = net.connect({ port, host: "localhost" }, () => { socket.destroy(); resolve(true) })
  socket.on("error", () => resolve(false))
})

async function until(ready, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) {
    if (await ready().catch(() => false)) return
  }
  throw new Error(`Not ready after ${seconds} seconds.`)
}

async function checkTrips() {
  const trips = JSON.parse(readFileSync(path.join(ROOT, "scripts", "demo-trips.json"), "utf8"))
  let good = 0
  for (const trip of trips) {
    const response = await fetch(`${API}/routes/multimodal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...trip, profile: "standard", weather: "clear" }) })
    const { data } = await response.json()
    const first = data?.[0]
    const estimated = first?.segments.filter((s) => s.estimated).length
    if (first && estimated === 0) good++
    console.log(`  ${trip.origin.name} → ${trip.destination.name}: ${first ? `${Math.round(first.totalDurationSeconds / 60)} min, Rs ${first.totalFare}${estimated ? `, ${estimated} legs estimated` : ", real road legs"}` : "NO ROUTE"}`)
  }
  console.log(`${good} of ${trips.length} demo trips are ready.`)
  return good === trips.length
}

async function main() {
  for (const port of [5000, 5173]) {
    if (await inUse(port)) throw new Error(`Something is already using port ${port}. Close it (perhaps an earlier demo:local) and try again.`)
  }
  console.log("Starting TransitSwap on this laptop (about half a minute)...")
  const server = start("The server", ["scripts/e2e-launch.js"], {
    cwd: path.join(ROOT, "backend"),
    env: { ...process.env, PORT: "5000", NODE_ENV: "development", TS_NODE_TRANSPILE_ONLY: "true" },
  })
  const build = start("Building the site", [VITE, "build", "--outDir", BUILT, "--emptyOutDir", "--logLevel", "error"], { env: { ...process.env, VITE_API_URL: API } })
  await Promise.race([build.done, build.failed])
  const site = start("The site", [VITE, "preview", "--outDir", BUILT, "--port", "5173", "--strictPort"])
  const up = async () => (await (await fetch(`${API}/health`)).text()).includes('"connected"') && (await fetch(SITE)).ok
  await Promise.race([until(up, 120), server.failed, site.failed])

  if (process.argv.includes("--check")) return stop((await checkTrips()) ? 0 : 1)
  console.log(`\nReady: open ${SITE}\nThe demo account on the sign-in page works here too. Keep this window open; press Ctrl+C to stop.`)
  await Promise.race([server.failed, site.failed])
}

main().catch((error) => {
  console.error(`\n${error.message}`)
  stop(1)
})
