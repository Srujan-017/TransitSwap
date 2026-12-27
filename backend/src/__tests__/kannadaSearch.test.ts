import axios from "axios"
import { BUS_STOPS, METRO_STATIONS } from "../data/transitData"
import { geocodingService } from "../services/geocodingService"
import { searchLocalities } from "../services/localityService"

/** Upgrade plan, task 14: Kannada place names are found without the internet. All 305 names were in the data, unused. */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): void {
  if (condition) { passed++; return }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
}

async function run() {
  console.log("🧪 Running Kannada place search tests...\n")
  const get = axios.get
  ;(axios as any).get = async () => { throw new Error("no internet") }
  try {
    const first = async (text: string) => (await geocodingService.search(text))[0]?.name
    assert(/Majestic/.test((await first("ಮೆಜೆಸ್ಟಿಕ್")) ?? ""), `ಮೆಜೆಸ್ಟಿಕ್ -> ${await first("ಮೆಜೆಸ್ಟಿಕ್")}`)
    assert(/Silk Board/.test((await first("ಸಿಲ್ಕ್ ಬೋರ್ಡ್")) ?? ""), `ಸಿಲ್ಕ್ ಬೋರ್ಡ್ -> ${await first("ಸಿಲ್ಕ್ ಬೋರ್ಡ್")}`)
    assert(/Silk Board/.test((await first("ಸಿಲ್ಕ್‌ಬೋರ್ಡ್ ಮೆಟ್ರೋ")) ?? ""), "joined up, and with the word metro")
    assert((await first("ಎಂ.ಜಿ. ರಸ್ತೆ")) === "MG Road Metro" && (await first("ಎಂಜಿ ರೋಡ್")) === "MG Road Metro", "MG Road by the short name everyone says")
    assert((await first("Majestic")) !== undefined && /Majestic/.test((await first("Majestic"))!), "English names are found as before")
  } finally { (axios as any).get = get }

  const missing = [...METRO_STATIONS, ...BUS_STOPS].filter((s) => s.nameKn && !searchLocalities(s.nameKn, 10).some((e) => e.name === s.name))
  assert(missing.length === 0, `every station and stop is found by its own Kannada name (missing: ${missing.slice(0, 5).map((s) => `${s.nameKn} ${s.name}`).join("; ")})`)
  assert(METRO_STATIONS.filter((s) => s.nameKn).length === 88 && BUS_STOPS.filter((s) => s.nameKn).length > 200, "the Kannada names are there")
  assert(searchLocalities("ಕ").length === 0 && searchLocalities("ಝಝಝಝ").length === 0, "one letter or nonsense finds nothing")

  console.log(failed === 0 ? `\n🎉 ALL ${passed} KANNADA SEARCH CHECKS PASSED!` : `\n⚠️  ${passed} PASSED, ${failed} FAILED`)
  process.exit(failed === 0 ? 0 : 1)
}
run()
