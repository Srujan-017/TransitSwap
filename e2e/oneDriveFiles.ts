import { Dirent } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Used by every Playwright configuration. When this folder is synced by OneDrive, Windows marks the synced files so that
// Node calls them links. Playwright skips links without a word: 5 of the 12 journeys ran, and the result still looked green.
const isFile = Dirent.prototype.isFile
Dirent.prototype.isFile = function (this: Dirent) {
  return isFile.call(this) || (this.isSymbolicLink() && this.name.endsWith(".spec.ts"))
}

// Traces and videos are written while a test runs. OneDrive locked one of them to upload it, and that journey failed for no
// reason of its own: they go to a folder that is not synced.
export const outputDir = join(tmpdir(), "transitswap-test-results")
