// Writes docs/kannada-review/strings.csv: every text the app shows, in English and Kannada, for a native speaker to check.
//
//   node scripts/kannada-review.mjs
//
// Run it again after texts are added: what the reviewer already wrote is kept, unless that Kannada has changed since.
import fs from "node:fs"
import { pathToFileURL } from "node:url"
import ts from "typescript"
import { parseCsv, toCsv } from "./csv.mjs"

const HEAD = ["key", "English", "Kannada", "correct?", "better wording"]

export function reviewRows(en, kn, before = []) {
  const reviewed = new Map(before.map((row) => [row.key, row]))
  return Object.keys(en).map((key) => {
    const old = reviewed.get(key)
    const same = old && old.english === en[key] && old.kannada === kn[key]
    return { key, english: en[key], kannada: kn[key], correct: same ? old.correct : "", better: same ? old.better : "" }
  })
}

async function load(file) {
  const js = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sheet = new URL("../docs/kannada-review/strings.csv", import.meta.url)
  const { en } = await load("../src/i18n/en.ts"), { kn } = await load("../src/i18n/kn.ts")
  let before = []
  if (fs.existsSync(sheet)) {
    const text = fs.readFileSync(sheet, "utf8")
    // Excel's plain "CSV" loses Kannada; writing over such a file would lose the reviewer's work too.
    if (!/[\u0C80-\u0CFF]/.test(text)) throw new Error('strings.csv has no Kannada letters left. In Excel, save it as "CSV UTF-8 (Comma delimited)".')
    before = parseCsv(text).slice(1).map(([key, english, kannada, correct = "", better = ""]) => ({ key, english, kannada, correct, better }))
  }
  const rows = reviewRows(en, kn, before)
  fs.mkdirSync(new URL(".", sheet), { recursive: true })
  fs.writeFileSync(sheet, toCsv([HEAD, ...rows.map((r) => [r.key, r.english, r.kannada, r.correct, r.better])]))
  console.log(`${rows.length} texts, ${rows.filter((r) => r.correct || r.better).length} already reviewed`)
}
