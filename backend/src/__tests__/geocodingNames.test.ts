import axios from "axios"
import { extractReverseName, extractShortName, geocodingService } from "../services/geocodingService"
import type { NominatimResult } from "../types/routing"

/**
 * Place names in search results. Bug: typing "Don Bosco" showed "Bengaluru-Mysuru Expressway" as the start, because the
 * short name preferred the road the college stands on over the college's own name. These fixtures are the real shape
 * Nominatim returns (no network: axios.get is replaced in this file).
 */
let passed = 0
let failed = 0
function assert(condition: boolean, msg: string): boolean {
  if (condition) { passed++; return true }
  failed++
  console.error(`   ❌ FAILED: ${msg}`)
  return false
}

const DBIT: NominatimResult = {
  place_id: 1, lat: "12.88226", lon: "77.44494", name: "Don Bosco Institute of Technology", class: "amenity", type: "college", addresstype: "amenity",
  display_name: "Don Bosco Institute of Technology, Bengaluru-Mysuru Expressway, Gerupalya, Kumbalagodu, Bangalore South, Bengaluru Urban, Karnataka, India",
  address: { amenity: "Don Bosco Institute of Technology", road: "Bengaluru-Mysuru Expressway", village: "Kumbalagodu", state: "Karnataka", country: "India" },
}
const ROAD: NominatimResult = {
  place_id: 2, lat: "12.9", lon: "77.5", name: "Bengaluru-Mysuru Expressway", class: "highway", type: "motorway", addresstype: "road",
  display_name: "Bengaluru-Mysuru Expressway, Kumbalagodu, Bengaluru Urban, Karnataka, India",
  address: { road: "Bengaluru-Mysuru Expressway", village: "Kumbalagodu" },
}
const UNNAMED_POINT: NominatimResult = {
  place_id: 3, lat: "12.88", lon: "77.44", class: "building", type: "yes",
  display_name: "Bengaluru-Mysuru Expressway, Kumbalagodu, Bengaluru Urban, Karnataka, India",
  address: { road: "Bengaluru-Mysuru Expressway", village: "Kumbalagodu" },
}
// What OpenStreetMap's search really returns for the short query "Don Bosco": one building in Cooke Town, not the college.
const COOKE_TOWN_DON_BOSCO: NominatimResult = {
  place_id: 5, lat: "13.0045", lon: "77.6290", name: "Don Bosco", class: "building", type: "yes", addresstype: "building",
  display_name: "Don Bosco, North Road, D'Costa Square, Cooke Town, Maruthi Seva Nagara, Bengaluru, Karnataka, India",
  address: { building: "Don Bosco", road: "North Road", suburb: "Cooke Town" },
}
// A map click at MG Road metro returns the platform.
const PLATFORM: NominatimResult = {
  place_id: 6, lat: "12.9755", lon: "77.6068", name: "Platform 1", class: "railway", type: "platform", addresstype: "railway",
  display_name: "Platform 1, Mahatma Gandhi Road, Ashok Nagar, Bengaluru, Karnataka, India",
  address: { railway: "Platform 1", road: "Mahatma Gandhi Road", suburb: "Ashok Nagar" },
}
const POI_IN_ADDRESS_ONLY: NominatimResult = {
  place_id: 4, lat: "12.97", lon: "77.57", class: "railway", type: "station",
  display_name: "Majestic, Gandhinagar, Bengaluru, Karnataka, India",
  address: { railway: "Nadaprabhu Kempegowda Station, Majestic", road: "Dhanvantri Road", suburb: "Gandhinagar" },
}

async function run() {
  console.log("🧪 Running place-name tests...\n")

  console.log("1️⃣ Search results are called by the place's own name, not the road...")
  assert(extractShortName(DBIT) === "Don Bosco Institute of Technology", `DBIT -> ${extractShortName(DBIT)}`)
  assert(extractShortName(ROAD) === "Bengaluru-Mysuru Expressway", "a road result is still called by the road's name")
  assert(extractShortName(UNNAMED_POINT) === "Kumbalagodu", `an unnamed building is called by its area (got ${extractShortName(UNNAMED_POINT)})`)
  assert(extractShortName(POI_IN_ADDRESS_ONLY) === "Nadaprabhu Kempegowda Station, Majestic", "a POI named only inside address uses that name")
  console.log("   ✅ search names\n")

  console.log("2️⃣ Map clicks are a named place, or 'Near <road>, <area>'...")
  assert(extractReverseName(DBIT) === "Don Bosco Institute of Technology", "clicking the college gives the college")
  assert(extractReverseName(UNNAMED_POINT) === "Near Bengaluru-Mysuru Expressway, Kumbalagodu", `unnamed point -> ${extractReverseName(UNNAMED_POINT)}`)
  assert(extractReverseName(ROAD) === "Near Bengaluru-Mysuru Expressway, Kumbalagodu", "clicking a road says 'Near' that road")
  assert(extractReverseName(PLATFORM) === "Platform 1, Mahatma Gandhi Road", `a generic name says where it is (got ${extractReverseName(PLATFORM)})`)
  assert(extractReverseName(COOKE_TOWN_DON_BOSCO) === "Don Bosco", "a real name is left alone")
  console.log("   ✅ reverse names\n")

  console.log("3️⃣ search() ranks strong local matches, then online places, then weak local matches...")
  const realGet = axios.get
  try {
    ;(axios as unknown as { get: unknown }).get = async () => ({ data: [DBIT] })
    const dbit = await geocodingService.search("Don Bosco Institute")
    assert(dbit[0]?.name === "Don Bosco Institute of Technology", `first result is the college (got ${dbit[0]?.name})`)
    assert(dbit.every((r) => r.name !== "Bengaluru-Mysuru Expressway"), "no result is named after the road")

    ;(axios as unknown as { get: unknown }).get = async () => ({ data: [ROAD] })
    const kengeri = await geocodingService.search("Kengeri")
    assert(kengeri[0]?.name === "Kengeri", `exact local locality first (got ${kengeri[0]?.name})`)

    ;(axios as unknown as { get: unknown }).get = async () => ({ data: [DBIT] })
    const weak = await geocodingService.search("galli")      // only appears inside locality names (e.g. ...galli...)
    const firstLocalIdx = weak.findIndex((r) => r.address.includes("Bengaluru Urban, Karnataka, India") && r.name !== "Don Bosco Institute of Technology")
    const remoteIdx = weak.findIndex((r) => r.name === "Don Bosco Institute of Technology")
    assert(remoteIdx === 0 || firstLocalIdx === -1 || remoteIdx < firstLocalIdx, "an online place beats a weak substring match")

    // "Don Bosco" alone: OpenStreetMap only knows the Cooke Town building, so the college comes from the offline list.
    ;(axios as unknown as { get: unknown }).get = async () => ({ data: [COOKE_TOWN_DON_BOSCO] })
    const short = await geocodingService.search("Don Bosco")
    assert(short[0]?.name === "Don Bosco Institute of Technology", `"Don Bosco" finds the college first (got ${short.map((r) => r.name).join(" | ")})`)
    assert(Math.abs((short[0]?.latitude ?? 0) - 12.8822649) < 1e-6, "at OpenStreetMap's position for the college")
    assert(short.some((r) => r.name === "Don Bosco" && r.address.includes("Cooke Town")), "the Cooke Town building is still listed")
    const alias = await geocodingService.search("DBIT")
    assert(alias[0]?.name === "Don Bosco Institute of Technology", `"DBIT" finds the college (got ${alias[0]?.name})`)

    ;(axios as unknown as { get: unknown }).get = async () => { throw new Error("network down") }
    const offline = await geocodingService.search("Kumbalagodu")
    assert(offline[0]?.name === "Kumbalagodu", "offline: local localities still answer")
  } finally {
    ;(axios as unknown as { get: unknown }).get = realGet
  }
  console.log("   ✅ ordering\n")

  console.log("═══════════════════════════════════════════════════════")
  console.log(failed === 0 ? `🎉 ALL ${passed} PLACE-NAME TESTS PASSED!` : `⚠️  ${passed} PASSED, ${failed} FAILED`)
  console.log("═══════════════════════════════════════════════════════\n")
  process.exit(failed === 0 ? 0 : 1)
}
run().catch((e) => { console.error(e); process.exit(1) })
