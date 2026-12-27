// Scores the user study: docs/user-study/results.csv -> src/data/userStudy.json, which the Research page shows.
//
//   node scripts/score-user-study.mjs
//
// Only totals are written: no codes, comments or single answers reach the app.
import fs from "node:fs"
import { pathToFileURL } from "node:url"
import { parseCsv } from "./csv.mjs"

const TASKS = ["Plan a trip and choose a route", "Plan for travelling with an older person", "Find the dry route in heavy rain", "Get a Plan B when the bus does not come", "Use the app in Kannada"]
const OUTCOMES = ["alone", "helped", "failed"]
const AGE_GROUPS = ["18-39", "40-59", "60+"]

/** The System Usability Scale (Brooke, 1996): odd statements count up, even ones count down, times 2.5. */
export function scoreSus(answers) {
  if (answers.length !== 10) throw new Error(`The form needs 10 answers; this one has ${answers.length}.`)
  if (answers.some((a) => !Number.isInteger(a) || a < 1 || a > 5)) throw new Error("Every answer must be a whole number from 1 to 5.")
  return answers.reduce((sum, answer, i) => sum + (i % 2 === 0 ? answer - 1 : 5 - answer), 0) * 2.5
}

export function summariseStudy(csv) {
  const [head, ...lines] = parseCsv(csv)
  if (lines.length === 0) return null
  const people = lines.map((line, i) => {
    const row = Object.fromEntries(head.map((name, c) => [name.trim(), (line[c] ?? "").trim()]))
    const wrong = (what) => new Error(`Line ${i + 2}: ${what}`)
    if (!/^P\d+$/.test(row.person)) throw wrong("use a code such as P1, never a name.")
    if (!AGE_GROUPS.includes(row.age_group)) throw wrong(`age_group must be one of ${AGE_GROUPS.join(", ")}.`)
    const tasks = TASKS.map((_, t) => {
      const outcome = row[`task${t + 1}`]?.toLowerCase()
      if (!OUTCOMES.includes(outcome)) throw wrong(`task${t + 1} must be one of ${OUTCOMES.join(", ")}.`)
      return outcome
    })
    try {
      return { code: row.person, senior: row.age_group === "60+", tasks, sus: scoreSus(Array.from({ length: 10 }, (_, q) => (row[`q${q + 1}`] ? Number(row[`q${q + 1}`]) : NaN))) }
    } catch (err) {
      throw wrong(err.message)
    }
  })
  const twice = people.find((p, i) => people.findIndex((other) => other.code === p.code) !== i)
  if (twice) throw new Error(`${twice.code} is in the file twice.`)
  const scores = people.map((p) => p.sus)
  return {
    people: people.length,
    seniors: people.filter((p) => p.senior).length,
    meanSus: Math.round((10 * scores.reduce((a, b) => a + b, 0)) / scores.length) / 10,
    lowestSus: Math.min(...scores),
    highestSus: Math.max(...scores),
    tasks: TASKS.map((name, t) => ({ name, ...Object.fromEntries(OUTCOMES.map((o) => [o, people.filter((p) => p.tasks[t] === o).length])) })),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const source = new URL("../docs/user-study/results.csv", import.meta.url)
  if (!fs.existsSync(source)) {
    console.error("docs/user-study/results.csv is missing. Copy results-template.csv to that name and fill it in.")
    process.exit(1)
  }
  const study = summariseStudy(fs.readFileSync(source, "utf8"))
  fs.writeFileSync(new URL("../src/data/userStudy.json", import.meta.url), `${JSON.stringify(study, null, 2)}\n`)
  console.log(study ? `${study.people} people, average score ${study.meanSus} of 100` : "No results yet.")
}
