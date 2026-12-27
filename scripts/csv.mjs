// Reads and writes the small CSV files the team fills in. Written with a byte-order mark, so Excel shows Kannada correctly.
const RUNS_AS_FORMULA = /^[=+\-@\t\r]/

export function toCsv(rows) {
  const cell = (value) => {
    const text = RUNS_AS_FORMULA.test(value) ? `'${value}` : String(value)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`
}

export function parseCsv(text) {
  const rows = [[]]
  let cell = "", quoted = false
  const s = text.replace(/^\uFEFF/, "")
  const end = () => { rows.at(-1).push(cell.replace(/^'(?=[=+\-@\t\r])/, "")); cell = "" }
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ",") end()
    else if (c === "\n") { end(); rows.push([]) }
    else if (c !== "\r") cell += c
  }
  if (cell !== "" || rows.at(-1).length > 0) end()
  return rows.filter((row) => row.some((value) => value !== ""))
}
