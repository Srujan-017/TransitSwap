/** The list the phone searches by sound must be the server's own list of places. */
const { placeNamesAreCurrent } = require("../../scripts/build-place-names") as { placeNamesAreCurrent: () => boolean } // eslint-disable-line @typescript-eslint/no-require-imports

const same = placeNamesAreCurrent()
console.log(same ? "🎉 THE PLACE NAMES MATCH THE SERVER'S LIST" : "   ❌ FAILED: src/data/placeNames.json is old: run scripts/build-place-names.ts")
process.exit(same ? 0 : 1)
