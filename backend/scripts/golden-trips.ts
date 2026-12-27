/**
 * Golden trips (see src/__tests__/helpers/goldenTrips.ts).
 *   npx ts-node --transpile-only scripts/golden-trips.ts --check [--all]   what changed since the recording
 *   npx ts-node --transpile-only scripts/golden-trips.ts --write           record today's answers (only on purpose)
 */
process.env.WEATHER_SOURCE = "clear"
import { buildGoldenTrips, compareGolden, readGoldenFile, writeGoldenFile } from "../src/__tests__/helpers/goldenTrips"

async function main() {
  const mode = process.argv.find((arg) => arg === "--write" || arg === "--check")
  if (!mode) {
    console.error("Use --check or --write.")
    process.exit(2)
  }
  const current = await buildGoldenTrips()
  if (mode === "--write") {
    writeGoldenFile(current)
    console.log(`Recorded ${Object.keys(current).length} answers.`)
    return
  }
  const differences = compareGolden(readGoldenFile(), current)
  const inWeather = (weather: string) => differences.filter((line) => line.split("\n")[0].endsWith(weather)).length
  console.log(`${differences.length} of ${Object.keys(current).length} answers changed (${inWeather("|clear")} in clear weather, ${inWeather("|heavy_rain")} in heavy rain).`)
  for (const line of process.argv.includes("--all") ? differences : differences.slice(0, 10)) console.log(line)
  process.exit(differences.length > 0 ? 1 : 0)
}
main().catch((error) => { console.error(error); process.exit(1) })
