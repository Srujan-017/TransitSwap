/** One CSV row. Text that a spreadsheet would run as a formula (=, +, -, @) is made plain text. */
export function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells
    .map((cell) => {
      if (cell === null || cell === undefined) return ""
      if (typeof cell === "number") return String(cell)
      const plain = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell
      return `"${plain.replace(/"/g, '""')}"`
    })
    .join(",")
}

/** A whole file: the byte-order mark makes Excel read Kannada and the rupee sign correctly. */
export const csvFile = (rows: string[]) => `\uFEFF${rows.join("\r\n")}\r\n`
