/**
 * The server keeps India Standard Time whatever the host's own zone. Bug found on the live site: Render runs in UTC, so a
 * typed 08:45 became 08:45 UTC (14:15 in India) — live countdowns and "now" were 5 h 30 min out — while a laptop in India
 * hid it. This test starts as a UTC host would, then loads the server's timezone setting.
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

async function run() {
  console.log("🧪 Running time-zone tests...\n")
  process.env.TZ = "UTC"
  const onUtcHost = new Date("2026-12-03T08:45:00").toISOString()
  assert(onUtcHost === "2026-12-03T08:45:00.000Z", `a UTC host reads 08:45 as 08:45 UTC (got ${onUtcHost}) — the bug`)

  console.log("1️⃣ After the server's timezone setting...")
  const { APP_TIME_ZONE } = await import("../config/timezone")
  assert(APP_TIME_ZONE === "Asia/Kolkata" && process.env.TZ === "Asia/Kolkata", "TZ is India Standard Time")
  const departure = new Date("2026-12-03T08:45:00")
  assert(departure.toISOString() === "2026-12-03T03:15:00.000Z", `a typed 08:45 is 08:45 in India = 03:15 UTC (got ${departure.toISOString()})`)
  assert(departure.getHours() === 8 && departure.getMinutes() === 45, "its hour is still 08:45 for crowding and timetables")

  const { parseLocalDateTime, formatClockTime } = await import("../utils/dateTime")
  const parsed = parseLocalDateTime("2026-12-03T08:45")
  assert(parsed?.toISOString() === "2026-12-03T03:15:00.000Z", "parseLocalDateTime reads the page's local time as IST")
  assert(formatClockTime(new Date("2026-12-03T03:20:00.000Z")) === "8:50 AM", "an instant is printed in India's clock time")
  console.log("   ✅ dates\n")

  console.log("2️⃣ Crowding uses the Indian hour...")
  const { crowdService } = await import("../services/crowdService")
  const station = await crowdService.stationEstimate("pl-12", "Majestic Metro", new Date("2026-12-03T08:45:00"))
  assert(/Typical for 08:00/.test(station?.summary ?? ""), `Majestic at 08:45 is described with the 08:00 ridership (got ${station?.summary?.slice(0, 40)})`)
  console.log("   ✅ crowding\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} TIME-ZONE TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
