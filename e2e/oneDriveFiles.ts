import { Dirent } from "node:fs"

// Used by every Playwright configuration. When this folder is synced by OneDrive, Windows marks the synced files so that
// Node calls them links. Playwright skips links without a word: 5 of the 12 journeys ran, and the result still looked green.
const isFile = Dirent.prototype.isFile
Dirent.prototype.isFile = function (this: Dirent) {
  return isFile.call(this) || (this.isSymbolicLink() && this.name.endsWith(".spec.ts"))
}
