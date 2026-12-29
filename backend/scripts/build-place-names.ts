/**
 * Writes src/data/placeNames.json: every place the server's own search knows (name and position), so the phone can find a
 * place in a spoken or typed sentence by its sound, without the internet (src/voice/placeNames.ts).
 *
 *   npx ts-node --transpile-only scripts/build-place-names.ts [--check]
 */
import fs from "fs"
import path from "path"
import { LOCALITIES } from "../src/services/localityService"

const OUT = path.join(__dirname, "../../src/data/placeNames.json")
export const placeNamesText = () =>
  `[\n${LOCALITIES.map((p) => JSON.stringify([p.name, Number(p.latitude.toFixed(5)), Number(p.longitude.toFixed(5))])).join(",\n")}\n]\n`
export const placeNamesAreCurrent = () => fs.readFileSync(OUT, "utf8").replace(/\r/g, "") === placeNamesText()

if (require.main === module) {
  if (process.argv.includes("--check")) {
    const same = placeNamesAreCurrent()
    console.log(same ? "The place names match the server's list." : "The place names differ from the server's list: run this script without --check.")
    process.exit(same ? 0 : 1)
  }
  fs.writeFileSync(OUT, placeNamesText())
  console.log(`${LOCALITIES.length} place names written.`)
}
